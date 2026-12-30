// Run with node --test. The SDK uses fake fetch and a temporary SQLite file only.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { approveReport, reportStatus, saveReportReview } from "./approved.mts";
import { reviewReport } from "./review.mts";
import { availability } from "./jobs/slots.ts";
import input from "./input.json" with { type: "json" };

const owner = "shop-1";
const readKey = "fixture-read", runKey = "fixture-run";
const account = { workspaceId: "ws_" + "a".repeat(32), projectId: "prj_" + "b".repeat(32) };
const versionId = "ver_" + "c".repeat(32), bundleDigest = "d".repeat(64);
const csv = Buffer.from([...availability(input.month)].join(""));
const runId = "run_" + "e".repeat(32);
const artifact = { id: "art_csv", name: "report.csv", contentType: "text/csv", size: csv.length,
  digest: hash("sha256", csv), expiresAt: "2099-01-01T00:00:00Z" };

async function app(t: TestContext, loseReply = false) {
  const dir = mkdtempSync(join(tmpdir(), "report-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "private.sqlite");
  const db = new DatabaseSync(path);
  t.after(() => { if (db.isOpen) db.close(); });
  db.exec(`CREATE TABLE reports (id TEXT PRIMARY KEY, owner TEXT NOT NULL, proposal TEXT NOT NULL,
    state TEXT NOT NULL, run_id TEXT)`);

  const quote = { reservedSeconds: 180, costMicroUsd: 18000, maxCreditMicroUsd: 18000, incrementalMicroUsd: 0 };
  const limits = { timeoutSeconds: 120, maxAttempts: 1 };
  const version = { ...limits, name: "report", active: true, id: versionId, digest: bundleDigest };
  const run = { job: "report", id: runId, versionId, status: "queued",
    output: { artifactId: artifact.id }, artifacts: [artifact] };
  const calls: string[] = [];
  const submissions: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const req = new Request(url, init);
    const { origin, pathname } = new URL(url);
    assert.equal(origin, "https://primitivesystems.dev");
    const auth = req.headers.get("authorization");
    const call = req.method + " " + pathname;
    calls.push(call);
    switch (call) {
      case "GET /v1/me":
        return Response.json({ ...account, environment: "development", expiresAt: null,
          scopes: auth === "Bearer " + runKey ? ["read", "run"] : ["read"] });
      case "GET /v1/jobs":
        return Response.json({ items: [{ name: "report", activeVersionId: versionId, versions: [version] }] });
      case "POST /v1/estimates":
        assert.deepEqual(await req.json(), limits);
        return Response.json(quote);
      case "GET /v1/usage":
        return Response.json({ currency: "USD", availableSeconds: 180, remainingProjectSeconds: 180 });
      case "POST /v1/jobs/report/runs": {
        const check = new DatabaseSync(path, { readOnly: true });
        try {
          const key = req.headers.get("idempotency-key");
          const committed = check.prepare("SELECT state FROM reports WHERE id=?").get(key)?.state;
          submissions.push({ key, auth, committed, body: await req.json() });
        } finally { check.close(); }
        if (loseReply) throw new Error("Reply lost");
        return Response.json(run, { status: 202 });
      }
      case "GET /v1/runs/" + runId: return Response.json(run);
      case "GET /v1/artifacts/art_csv/download": return new Response(csv);
      default: throw new Error("Unexpected request");
    }
  });
  const review = await reviewReport({ ...account, versionId, bundleDigest, readKey, ceilingMicroUsd: 18000 }, input, csv);
  assert.throws(() => saveReportReview(db, owner, { ...input, month: "2026-12" }, review));
  const { id, reviewSha256 } = saveReportReview(db, owner, input, review);
  const approve = (digest = reviewSha256) => approveReport(db, owner, id, digest, runKey);
  async function read(user = owner) {
    const reopened = new DatabaseSync(path, { readOnly: true });
    try { return await reportStatus(reopened, user, id, readKey); }
    finally { reopened.close(); }
  }
  return { db, approve, read, run, quote, version, calls, submissions, id };
}

test("two approvals, one claim, then pending and a private CSV after reopening", async t => {
  const { db, approve, read, run, calls, submissions, id } = await app(t);
  const results = await Promise.all([approve(), approve()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 202]);
  assert.deepEqual(submissions, [{ key: id, auth: "Bearer " + runKey, committed: "submission_unknown", body: { input } }]);
  db.close(); // The user never saw the 202.
  const count = calls.length;
  assert.equal((await read("shop-2")).status, 404);
  assert.equal(calls.length, count);
  assert.deepEqual(await (await read()).json(), { state: "queued" });
  run.status = "succeeded";
  run.versionId = "ver_" + "f".repeat(32);
  assert.equal((await read()).status, 409);
  run.versionId = versionId;
  const result = await read();
  assert.equal(result.headers.get("content-type"), "text/csv");
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal(result.headers.get("content-disposition"), 'attachment; filename="report.csv"');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), csv);
  assert.equal(calls.filter(c => c.includes("/download")).length, 1);
  run.artifacts = [{ ...artifact, digest: "0".repeat(64) }];
  assert.equal((await read()).status, 503);
  assert.equal(calls.filter(c => c.includes("/download")).length, 1);
  assert.equal(submissions.length, 1);
  t.diagnostic("One simulated submission. GET queued, then report.csv (" + csv.length + " bytes).");
});

test("a lost service reply stays unresolved after repeat approval and reopen", async t => {
  const { db, approve, read, calls, submissions } = await app(t, true);
  assert.deepEqual(await (await approve()).json(), { state: "submission_unknown" });
  const count = calls.length;
  await approve();
  db.close();
  assert.deepEqual(await (await read()).json(), { state: "submission_unknown" });
  assert.equal(calls.length, count);
  assert.equal(submissions.length, 1);
});

test("reject a different approval, quote or deployment before claiming", async t => {
  const { db, approve, read, quote, version, submissions } = await app(t);
  assert.equal((await approve("0".repeat(64))).status, 409);
  quote.costMicroUsd++;
  assert.equal((await approve()).status, 409);
  quote.costMicroUsd--;
  version.digest = "0".repeat(64);
  assert.equal((await approve()).status, 409);
  db.close();
  assert.deepEqual(await (await read()).json(), { state: "waiting" });
  assert.deepEqual(submissions, []);
});

test("a version change during submission keeps the ID for reconciliation only", async t => {
  const { db, approve, read, run, calls } = await app(t);
  run.versionId = "ver_" + "f".repeat(32);
  assert.equal((await approve()).status, 409);
  assert.equal(db.prepare("SELECT run_id FROM reports").get()?.run_id, runId);
  const count = calls.length;
  db.close();
  assert.equal((await read()).status, 409);
  assert.equal(calls.length, count);
});
