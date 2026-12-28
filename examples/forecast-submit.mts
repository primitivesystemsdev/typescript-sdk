import { Jobs, JobsError, type Receipt } from "@primitivesystemsdev/sdk";
import { parseForecastInput } from "./forecast/jobs/demand.ts";

export type Proposal = {
  payload: string;
  versionId: string;
  baseUrl: string;
  workspaceId: string;
  projectId: string;
  environment: string;
  maxMicroUsd: number;
};

export type Decision =
  | { state: "submitted" | "mismatch"; runId: string }
  | { state: "rejected" };

export interface Store {
  pending(owner: string, id: string): Promise<Proposal | undefined>;
  // Commit submission_unknown only for this still-approved, unchanged request.
  claim(owner: string, id: string, approved: Proposal): Promise<boolean>;
  // Commit only against the same claim. Throw if the write isn't confirmed.
  record(owner: string, id: string, decision: Decision): Promise<void>;
}

function reply(status: number, state: string) {
  return Response.json({ state }, { status, headers: { "Cache-Control": "private, no-store" } });
}

// The estimates API reserves startup time for every possible attempt.
// Check the same duration at review and immediately before the claim.
export function forecastHoldSeconds(timeoutSeconds: number, maxAttempts: number): number {
  return (timeoutSeconds + 60) * maxAttempts;
}

// Missing or invalid usage cannot establish whether a new hold fits.
export async function forecastShortfalls(reader: Pick<Jobs, "usage">, hold: number) {
  const usage = await reader.usage().catch(() => null);
  if (!usage || ![usage.availableSeconds, usage.remainingProjectSeconds].every(
    seconds => Number.isSafeInteger(seconds) && seconds >= 0,
  )) return undefined;

  const shortfalls: string[] = [];
  if (usage.availableSeconds < hold) shortfalls.push("workspace credit");
  if (usage.remainingProjectSeconds < hold) shortfalls.push("project budget");
  return shortfalls;
}

// Recheck before claiming. Another request can use the balance before submission.
async function ready(jobs: Jobs, approved: Proposal) {
  const { baseUrl, workspaceId, projectId, environment, versionId, maxMicroUsd } = approved;
  if (jobs.baseUrl !== baseUrl || !workspaceId || !projectId || !environment ||
      typeof versionId !== "string" || !/^ver_[a-f0-9]{32}$/.test(versionId) ||
      !Number.isSafeInteger(maxMicroUsd) || maxMicroUsd < 0) return false;

  const me = await jobs.me();
  if (me.workspaceId !== workspaceId || me.projectId !== projectId || me.environment !== environment ||
      !Array.isArray(me.scopes) || me.scopes.length !== 2 ||
      !me.scopes.includes("read") || !me.scopes.includes("run")) return false;

  const job = (await jobs.jobs.list()).items.find(item => item.name === "forecast");
  if (job?.activeVersionId !== versionId) return false;
  const version = job.versions.find(v => v.id === versionId);
  if (!version || version.active !== true || version.name !== "forecast" ||
      version.timeoutSeconds !== 120 || version.maxAttempts !== 2) return false;

  const { timeoutSeconds, maxAttempts } = version;
  const quote = await jobs.estimate({ timeoutSeconds, maxAttempts });
  if (quote.reservedSeconds !== forecastHoldSeconds(timeoutSeconds, maxAttempts) ||
      ![quote.costMicroUsd, quote.maxCreditMicroUsd].every(
        n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= maxMicroUsd,
      )) return false;
  const shortfalls = await forecastShortfalls(jobs, quote.reservedSeconds);
  if (!shortfalls) throw new Error("Usage unavailable");
  return shortfalls.length === 0;
}

// Call only from an authenticated, authorized approval POST. The server issued
// the globally unique request ID and saved the proposal shown to this owner.
export async function submitForecast(
  owner: string,
  id: string,
  store: Store,
  server: { baseUrl: string; apiKey: string },
): Promise<Response> {
  if (typeof owner !== "string" || !owner || typeof id !== "string" || !/^[\w-]{1,128}$/.test(id))
    return reply(404, "not_found");
  let jobs: Jobs;
  let approved: Proposal;
  let input: ReturnType<typeof parseForecastInput>;
  try {
    const proposal = await store.pending(owner, id);
    if (!proposal) return reply(404, "not_found");
    approved = proposal;
    input = parseForecastInput(JSON.parse(approved.payload));
    jobs = new Jobs({ baseUrl: server.baseUrl, apiKey: server.apiKey, retries: 0, timeoutMs: 2_000 });
    if (!await ready(jobs, approved)) return reply(409, "review_required");
  } catch {
    return reply(503, "unavailable");
  }

  // Never leave a transaction open across an HTTP call. A crash after this
  // commit can leave the request unresolved even if the POST never went out.
  try {
    if (!await store.claim(owner, id, approved)) return reply(409, "review_required");
    let receipt: Receipt;
    try {
      receipt = await jobs.runs.create("forecast", { input, idempotencyKey: id });
    } catch (error) {
      if (!(error instanceof JobsError && error.error.outcome === "rejected"))
        return reply(200, "submission_unknown");
      await store.record(owner, id, { state: "rejected" });
      return reply(409, "rejected");
    }

    if (!/^run_[a-f0-9]{32}$/.test(receipt.id)) return reply(200, "submission_unknown");
    const matches = receipt.job === "forecast" && receipt.versionId === approved.versionId;
    const state = matches ? "submitted" : "mismatch";
    await store.record(owner, id, { state, runId: receipt.id });
    return reply(matches ? 202 : 409, state);
  } catch {
    // Read the saved state next. A database write may have committed.
    return reply(200, "submission_unknown");
  }
}
