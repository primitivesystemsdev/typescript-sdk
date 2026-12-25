// PostgreSQL store for the forecast routes. Create the table with forecast-store.sql.
// Use only under these conditions.
// - The app enforces authorization and visibility. Owner comes from an authenticated session.
// - The approval route's middleware confirms the approval is still current before each submit.
// - One trusted project and environment.
// - Query runs one autocommit statement per call on the primary, at READ COMMITTED.
//   Never wrap these calls in a transaction or hold one across HTTP.
import { randomUUID } from "node:crypto";
import { origin } from "@primitivesystemsdev/sdk";
import { parseForecastInput } from "./forecast/jobs/demand.ts";
import type { SavedForecast } from "./forecast-status.mts";
import type { Proposal, Store } from "./forecast-submit.mts";

export type Query = (sql: string, values: string[]) => Promise<{ rows: Record<string, unknown>[] }>;

type Row = { state: SavedForecast["state"]; run_id: string | null; proposal: string };

// Same rule as the approval route. PostgreSQL text rejects NUL, so check before querying.
const isRequestId = (id: string) => typeof id === "string" && /^[\w-]{1,128}$/.test(id);

// Fixed fields in a fixed order, so one text comparison covers the whole approval.
const serialize = ({ payload, versionId, baseUrl, workspaceId, projectId, environment, maxMicroUsd }: Proposal) =>
  JSON.stringify({ payload, versionId, baseUrl, workspaceId, projectId, environment, maxMicroUsd });

// Rebuild the payload from parsed input to drop duplicate keys and other hidden text.
// An origin-only baseUrl can't carry credentials, a path or a query.
function checked(proposal: Proposal): Proposal {
  try {
    const { versionId, baseUrl, workspaceId, projectId, environment, maxMicroUsd } = proposal;
    if (typeof proposal.payload !== "string" || Buffer.byteLength(proposal.payload) > 16_384)
      throw new TypeError("Invalid payload");
    const payload = JSON.stringify(parseForecastInput(JSON.parse(proposal.payload)));
    const strings = [versionId, baseUrl, workspaceId, projectId, environment];
    if (strings.every(s => typeof s === "string" && s.length > 0 && s.length <= 256 && !s.includes("\0")) &&
        /^ver_[a-f0-9]{32}$/.test(versionId) && origin(baseUrl) === baseUrl &&
        Number.isSafeInteger(maxMicroUsd) && maxMicroUsd >= 0)
      return { payload, versionId, baseUrl, workspaceId, projectId, environment, maxMicroUsd };
  } catch {
    // Parser errors can quote the input. Throw a fixed message instead.
  }
  throw new TypeError("Invalid proposal");
}

export function forecastStore(query: Query) {
  // Show the owner the normalized proposal from store.pending() for approval.
  async function propose(owner: string, proposal: Proposal): Promise<string> {
    if (typeof owner !== "string" || !owner || owner.includes("\0")) throw new TypeError("Invalid owner");
    const id = randomUUID();
    const { rows } = await query(`INSERT INTO primitive_example.primitive_forecast_requests (id, owner, proposal)
      VALUES ($1, $2, $3) RETURNING id`, [id, owner, serialize(checked(proposal))]);
    if (rows.length !== 1 || rows[0]?.id !== id) throw new Error("The proposal was not saved");
    return id;
  }

  // An expired pending approval is hidden. Claimed and completed requests stay readable.
  async function read(owner: string, id: string): Promise<Row | undefined> {
    if (!isRequestId(id)) return undefined;
    const { rows } = await query(`SELECT state, run_id, proposal
      FROM primitive_example.primitive_forecast_requests
      WHERE id = $1 AND owner = $2 AND (state <> 'pending_approval' OR expires_at > clock_timestamp())`,
      [id, owner]);
    return rows[0] as Row | undefined;
  }

  const store: Store = {
    async pending(owner, id) {
      const saved = await read(owner, id);
      if (saved?.state !== "pending_approval") return undefined;
      return Object.freeze(JSON.parse(saved.proposal) as Proposal);
    },

    // Lock first, then check the clock, so waiting on the lock can't let an expired claim through.
    async claim(owner, id, approved) {
      const { rows } = await query(`WITH held AS MATERIALIZED (
          SELECT id, expires_at FROM primitive_example.primitive_forecast_requests
          WHERE id = $1 AND owner = $2 AND proposal = $3 AND state = 'pending_approval'
          FOR UPDATE
        )
        UPDATE primitive_example.primitive_forecast_requests AS request
        SET state = 'submission_unknown'
        FROM held
        WHERE request.id = held.id AND held.expires_at > clock_timestamp()
        RETURNING request.id`, [id, owner, serialize(approved)]);
      return rows.length === 1 && rows[0]?.id === id;
    },

    // Each ID can be claimed only once, so owner and ID identify the attempt.
    async record(owner, id, decision) {
      const runId = decision.state === "rejected" ? "" : decision.runId;
      const { rows } = await query(`UPDATE primitive_example.primitive_forecast_requests
        SET state = $3::text, run_id = NULLIF($4::text, '')
        WHERE id = $1 AND owner = $2 AND state = 'submission_unknown'
          AND $3::text IN ('submitted', 'mismatch', 'rejected')
        RETURNING id`, [id, owner, decision.state, runId]);
      if (rows.length !== 1 || rows[0]?.id !== id) throw new Error("The decision was not saved");
    },
  };

  async function find(owner: string, id: string): Promise<SavedForecast | undefined> {
    const saved = await read(owner, id);
    if (!saved) return undefined;
    if (saved.state !== "submitted") return { state: saved.state };
    if (!saved.run_id) throw new Error("A submitted request needs a run ID");
    const { versionId, payload } = JSON.parse(saved.proposal) as Proposal;
    return { state: saved.state, runId: saved.run_id, versionId, payload };
  }

  return { propose, store, find };
}
