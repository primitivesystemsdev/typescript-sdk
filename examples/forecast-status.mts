import type { Jobs } from "@primitivesystemsdev/sdk";
import { parseForecastInput, type ForecastInput } from "./forecast/jobs/demand.ts";

export type SavedForecast =
  | { state: "pending_approval" | "submission_unknown" | "rejected" | "mismatch" }
  | { state: "submitted"; runId: string; versionId: string; payload: string };

const LOCAL_STATES = new Set(["pending_approval", "submission_unknown", "rejected", "mismatch"]);
// Every SDK status except "succeeded", which also needs a valid result.
const OTHER_STATUSES = new Set([
  "queued", "starting", "running", "retry_wait", "failed", "cancel_requested", "cancelled", "timed_out",
]);

const reply = (status: number, state: string, result: { p90?: number } = {}) =>
  Response.json({ state, ...result }, { status, headers: { "Cache-Control": "private, no-store" } });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isId = (value: unknown, prefix: "run" | "ver"): value is string =>
  typeof value === "string" && value.startsWith(prefix + "_") && /^[0-9a-f]{32}$/.test(value.slice(4));
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);

function parsePayload(payload: unknown): ForecastInput | undefined {
  if (typeof payload !== "string") return;
  try {
    return parseForecastInput(JSON.parse(payload));
  } catch {
    return;
  }
}

// Same bounds as capacity() in approved-forecast.test.mts.
function readP90(output: unknown, approved: ForecastInput): number | undefined {
  if (!isObject(output)) return;
  const { horizon, trials, mean, p10, p50, p90 } = output;
  if (horizon !== approved.horizon || trials !== approved.trials) return;
  const min = Math.min(...approved.history) * approved.horizon;
  const max = Math.max(...approved.history) * approved.horizon;
  if (typeof mean !== "number" || !(min <= mean && mean <= max)) return;
  if (!isCount(p10) || !isCount(p50) || !isCount(p90)) return;
  return min <= p10 && p10 <= p50 && p50 <= p90 && p90 <= max ? p90 : undefined;
}

// Call only from authenticated GET middleware. Owner must come from the session.
export async function readForecast(
  owner: string,
  id: string,
  find: (owner: string, id: string) => Promise<SavedForecast | undefined>,
  jobs: { runs: Pick<Jobs["runs"], "get"> },
): Promise<Response> {
  if (typeof owner !== "string" || !owner || typeof id !== "string" || !id) return reply(404, "not_found");

  // Treat both reads as unknown because runtime values can differ from their types.
  let saved: unknown;
  try {
    saved = await find(owner, id);
  } catch {
    return reply(503, "unavailable");
  }
  if (saved === undefined || saved === null) return reply(404, "not_found");
  if (!isObject(saved) || typeof saved.state !== "string") return reply(502, "unavailable");
  if (LOCAL_STATES.has(saved.state)) return reply(200, saved.state);

  const { state, runId, versionId, payload } = saved;
  const approved = parsePayload(payload);
  if (state !== "submitted" || !isId(runId, "run") || !isId(versionId, "ver") || !approved)
    return reply(502, "unavailable");

  let run: unknown;
  try {
    run = await jobs.runs.get(runId);
  } catch {
    return reply(503, "unavailable");
  }
  if (!isObject(run)) return reply(502, "unavailable");
  if (run.id !== runId || run.job !== "forecast" || run.versionId !== versionId) return reply(409, "mismatch");

  const { status, finishedAt, output } = run;
  if (typeof status === "string" && OTHER_STATUSES.has(status)) return reply(200, status);
  if (status !== "succeeded") return reply(502, "unavailable");
  if (finishedAt === undefined || finishedAt === null || finishedAt === "") return reply(200, "finishing");
  if (typeof finishedAt !== "string" || Number.isNaN(Date.parse(finishedAt))) return reply(502, "unavailable");
  const p90 = readP90(output, approved);
  return p90 === undefined ? reply(502, "unavailable") : reply(200, "succeeded", { p90 });
}
