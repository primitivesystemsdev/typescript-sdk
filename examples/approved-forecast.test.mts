// Copy this file into a Node 24.20+ (24.x) project with @primitivesystemsdev/sdk.
// One trusted owner, job version and project in this fixture. No remote service.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { Jobs, JobsError, type Receipt, type Run } from "@primitivesystemsdev/sdk";

const input = {
  history: [42, 38, 51, 47, 40, 55, 49, 44, 53, 46, 50, 41],
  horizon: 4, trials: 5000, seed: 7,
};
const versionId = "ver_" + "a".repeat(32);

// Only the server handling an explicit approval calls this. The proposal
// already has a stable ID. The caller cannot supply a replacement workload.
async function approve(db: DatabaseSync, jobs: Jobs, owner: string, id: string) {
  if (db.isTransaction) throw new Error("Check the active version outside a transaction");
  const proposal = db.prepare(`SELECT payload FROM requests
    WHERE owner = ? AND id = ? AND version = ? AND state = 'pending_approval'`)
    .get(owner, id, versionId);
  if (!proposal) return;

  // The API submits by name. Stop if the approved version isn't visible as active.
  // This check cannot pin a version. A change before the POST can still cost credit.
  const active = (await jobs.jobs.list()).items.find(job => job.name === "forecast");
  if (active?.activeVersionId !== versionId) throw new Error("Cannot verify the active forecast version");

  // Recheck the proposal after the await. Commit the claim before sending.
  if (db.isTransaction) throw new Error("The claim must commit before submission");
  const claim = db.prepare(`UPDATE requests SET state = 'submission_unknown'
    WHERE owner = ? AND id = ? AND version = ? AND payload = ? AND state = 'pending_approval'
    RETURNING payload`).get(owner, id, versionId, proposal.payload);
  if (!claim) return;

  let receipt: Receipt;
  try {
    receipt = await jobs.runs.create("forecast", {
      input: JSON.parse(String(claim.payload)), idempotencyKey: id,
    });
  } catch (error) {
    if (error instanceof JobsError && error.error.outcome === "rejected") {
      db.prepare("UPDATE requests SET state = 'rejected' WHERE owner = ? AND id = ?")
        .run(owner, id);
    }
    throw error;
  }
  const matches = receipt.job === "forecast" && receipt.versionId === versionId;
  db.prepare("UPDATE requests SET state = ?, run_id = ? WHERE owner = ? AND id = ?")
    .run(matches ? "submitted" : "mismatch", receipt.id, owner, id);
}

// Each simulated total adds one historical count per week in the approved horizon.
function capacity(run: Pick<Run, "finishedAt" | "output">, approved: typeof input) {
  if (!run.finishedAt) return "finishing";
  if (!run.output || typeof run.output !== "object") return "unavailable";
  const { horizon, trials, p10, p50, p90, mean } = run.output as Record<string, unknown>;
  if (horizon !== approved.horizon || trials !== approved.trials) return "unavailable";
  const min = Math.min(...approved.history) * approved.horizon;
  const max = Math.max(...approved.history) * approved.horizon;
  const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n);
  if (typeof mean !== "number" || !(min <= mean && mean <= max) ||
      !count(p10) || !count(p50) || !count(p90) ||
      !(min <= p10 && p10 <= p50 && p50 <= p90 && p90 <= max)) return "unavailable";
  return { p90 };
}

async function check(db: DatabaseSync, jobs: Jobs, owner: string, id: string): Promise<string | { p90: number }> {
  const row = db.prepare("SELECT state, run_id, version, payload FROM requests WHERE owner = ? AND id = ?")
    .get(owner, id);
  if (!row) return "not_found";
  if (row.version !== versionId) return "mismatch";
  if (typeof row.state !== "string") return "unavailable";
  if (row.state !== "submitted") return row.state;
  if (typeof row.run_id !== "string" || typeof row.payload !== "string") return "unavailable";
  const run = await jobs.runs.get(row.run_id);
  if (run.id !== row.run_id || run.job !== "forecast" || run.versionId !== versionId)
    return "mismatch";
  if (typeof run.status !== "string") return "unavailable";
  if (run.status !== "succeeded") return run.status;
  // This fixture only stores proposals created from the trusted sample above.
  return capacity(run, JSON.parse(row.payload));
}

async function exercise(t: TestContext, loseReply: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "forecast-"));
  const file = join(dir, "requests.sqlite");
  let db = new DatabaseSync(file);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`CREATE TABLE requests (
    id TEXT PRIMARY KEY, owner TEXT, version TEXT, payload TEXT, state TEXT, run_id TEXT
  )`);
  const id = "order-1";
  db.prepare("INSERT INTO requests VALUES (?, ?, ?, ?, 'pending_approval', NULL)")
    .run(id, "shop", versionId, JSON.stringify(input));
  db.close();

  const baseUrl = "https://forecast.invalid";
  const client = () => new Jobs({ baseUrl, apiKey: "fixture", retries: 0 });
  const runId = "run_" + "b".repeat(32);
  const receipt: Receipt = {
    id: runId, job: "forecast", versionId, status: "queued",
    createdAt: "2026-01-01T00:00:00Z", statusUrl: "/v1/runs/" + runId,
  };
  const output = { horizon: 4, trials: 5000, mean: 185.32, p10: 171, p50: 185, p90: 199 };
  const finishedAt = "2026-01-01T00:01:00Z";
  const target = { name: "forecast", activeVersionId: versionId };
  const requests: Request[] = [];
  const claimsAtSend: unknown[] = [];
  // Replace only HTTP. Return just the fields this example reads.
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    if (request.url === baseUrl + "/v1/jobs") return Response.json({ items: [target] });
    if (request.method === "POST") {
      // Another process must be able to see the claim before the POST leaves.
      const observer = new DatabaseSync(file, { readOnly: true });
      try {
        claimsAtSend.push(observer.prepare("SELECT state FROM requests WHERE id = ?").get(id)?.state);
      } finally {
        observer.close();
      }
      if (loseReply) throw new TypeError("Reply lost");
      return Response.json(receipt, { status: 202 });
    }
    return Response.json({ ...receipt, status: "succeeded", finishedAt, output });
  });

  db = new DatabaseSync(file);
  assert.equal(await check(db, client(), "shop", id), "pending_approval");
  await approve(db, client(), "other", id);
  assert.equal(requests.length, 0);
  target.activeVersionId = "ver_" + "c".repeat(32);
  await assert.rejects(approve(db, client(), "shop", id), /active forecast version/);
  assert.equal(await check(db, client(), "shop", id), "pending_approval");
  assert.deepEqual(requests.map(r => r.method), ["GET"]);

  target.activeVersionId = versionId;
  const submission = approve(db, client(), "shop", id);
  if (loseReply) {
    await assert.rejects(submission, e => e instanceof JobsError && e.error.outcome === "unknown");
  } else {
    await submission;
  }
  db.close();

  db = new DatabaseSync(file);
  await approve(db, client(), "shop", id); // Same approval delivered twice.
  assert.equal(await check(db, client(), "other", id), "not_found");
  const result = await check(db, client(), "shop", id);
  const statusOrUnits = typeof result === "string" ? result : result.p90;
  assert.equal(statusOrUnits, loseReply ? "submission_unknown" : 199);

  assert.deepEqual(claimsAtSend, ["submission_unknown"]);
  const expected = ["GET", "GET", "POST"];
  if (!loseReply) expected.push("GET");
  assert.deepEqual(requests.map(r => r.method), expected);
  const [, preflight, submissionRequest, lookup] = requests;
  assert.equal(preflight?.url, baseUrl + "/v1/jobs");
  assert.ok(submissionRequest);
  assert.equal(submissionRequest.url, baseUrl + "/v1/jobs/forecast/runs");
  assert.equal(submissionRequest.headers.get("idempotency-key"), id);
  assert.deepEqual(await submissionRequest.json(), { input });
  if (!loseReply) {
    assert.equal(lookup?.url, baseUrl + receipt.statusUrl);
    assert.equal(capacity({ finishedAt: null, output }, input), "finishing");
    for (const bad of [null, { p90: 199 }, { ...output, horizon: 8 }, { ...output, p90: 999 }]) {
      assert.equal(capacity({ finishedAt, output: bad }, input), "unavailable");
    }
  }
}

test("after approval, reopen SQLite and read 199 units at p90 from the saved run", t => exercise(t, false));
test("after a lost reply, leave the request unresolved on duplicate approval", t => exercise(t, true));
