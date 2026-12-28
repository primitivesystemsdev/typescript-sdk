// Submit an approved forecast once, then check it from another device.
// Real handlers, SDK and SQLite file. Only the service's HTTP replies are simulated.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { Jobs, type Receipt } from "@primitivesystemsdev/sdk";
import { forecast, type ForecastInput } from "./forecast/jobs/demand.ts";
import { readForecast, type SavedForecast } from "./forecast-status.mts";
import { submitForecast, type Proposal, type Store } from "./forecast-submit.mts";

const input: ForecastInput = {
  history: [42, 38, 51, 47, 40, 55, 49, 44, 53, 46, 50, 41],
  horizon: 4, trials: 5000, seed: 7,
};
const shop = "shop", orderId = "order-1", runId = "run_" + "b".repeat(32);
const server = { baseUrl: "https://forecast.invalid", apiKey: "fixture" };
const account = { workspaceId: "workspace-1", projectId: "project-1", environment: "production" };
const proposal: Proposal = {
  payload: JSON.stringify(input), versionId: "ver_" + "a".repeat(32),
  baseUrl: server.baseUrl, ...account, maxMicroUsd: 36000,
};
const proposalText = JSON.stringify(proposal);
const workload = { timeoutSeconds: 120, maxAttempts: 2 };
// Two attempts at 120 seconds plus 60 seconds of overhead each. Keep this
// independent of the handler so a regression cannot update the fixture too.
const prepaid = {
  reservedSeconds: 360, costMicroUsd: 36000, maxCreditMicroUsd: 36000,
  minimumCreditMicroUsd: 6000, microUsdPerSecond: 100, incrementalMicroUsd: 0,
};
const receipt: Receipt = {
  id: runId, job: "forecast", versionId: proposal.versionId, status: "queued",
  createdAt: "2026-01-01T00:00:00Z", statusUrl: "/v1/runs/" + runId,
};
const createCall = "POST /v1/jobs/forecast/runs";
const checkCalls = ["GET /v1/jobs", "GET /v1/me", "POST /v1/estimates", "GET /v1/usage"];

type Row = { state: SavedForecast["state"]; run_id: string | null; proposal: string };
type Connection = ReturnType<typeof openStore>;

function openStore(file: string) {
  const db = new DatabaseSync(file);
  const row = (owner: string, id: string): Row | undefined =>
    db.prepare("SELECT state, run_id, proposal FROM requests WHERE owner = ? AND id = ?")
      .get(owner, id) as Row | undefined;
  const store: Store = {
    async pending(owner, id) {
      const saved = row(owner, id);
      if (saved?.state !== "pending_approval") return undefined;
      const approved: Proposal = JSON.parse(saved.proposal);
      return Object.freeze(approved); // A handler that edits the approval throws.
    },
    // Parsing and stringifying keeps key order, so one text comparison covers every approved field.
    // With no open transaction, this UPDATE commits before claim() resolves.
    async claim(owner, id, approved) {
      if (db.isTransaction) throw new Error("Commit the claim before sending");
      return db.prepare(`UPDATE requests SET state = 'submission_unknown'
        WHERE owner = ? AND id = ? AND proposal = ? AND state = 'pending_approval'`)
        .run(owner, id, JSON.stringify(approved)).changes === 1;
    },
    async record(owner, id, decision) {
      if (db.isTransaction) throw new Error("Commit before returning the receipt");
      const savedRunId = decision.state === "rejected" ? null : decision.runId;
      const { changes } = db.prepare(`UPDATE requests SET state = ?, run_id = ?
        WHERE owner = ? AND id = ? AND state = 'submission_unknown'`)
        .run(decision.state, savedRunId, owner, id);
      if (changes !== 1) throw new Error("The decision was not saved");
    },
  };
  const find = async (owner: string, id: string): Promise<SavedForecast | undefined> => {
    const saved = row(owner, id);
    if (!saved) return undefined;
    if (saved.state !== "submitted") return { state: saved.state };
    if (!saved.run_id) throw new Error("A submitted request needs a run ID");
    const { versionId, payload }: Proposal = JSON.parse(saved.proposal);
    return { state: saved.state, runId: saved.run_id, versionId, payload };
  };
  return { db, row, store, find };
}

function setup(t: TestContext, loseReply: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "forecast-routes-"));
  const file = join(dir, "requests.sqlite");
  const opened: Connection[] = [];
  t.after(() => {
    for (const { db } of opened) if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const connect = (): Connection => {
    const connection = openStore(file);
    opened.push(connection);
    return connection;
  };
  const { db } = connect();
  db.exec("CREATE TABLE requests (id TEXT PRIMARY KEY, owner TEXT, proposal TEXT, state TEXT, run_id TEXT)");
  db.prepare("INSERT INTO requests VALUES (?, ?, ?, 'pending_approval', NULL)").run(orderId, shop, proposalText);
  db.close();

  const quote = { ...prepaid };
  const usage = { availableSeconds: 360, remainingProjectSeconds: 360 };
  const calls: string[] = [], estimates: unknown[] = [];
  const creates: { key: string | null; body: unknown; stateAtSend: unknown }[] = [];
  let accepted: ForecastInput | undefined;
  let output: Awaited<ReturnType<typeof forecast>> | undefined;
  async function finish() {
    assert.ok(accepted);
    output = await forecast(accepted);
  }
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    const call = request.method + " " + request.url.replace(server.baseUrl, "");
    calls.push(call);
    if (call === "GET /v1/me")
      return Response.json({ ...account, scopes: ["read", "run"], expiresAt: null, backend: "fixture" });
    if (call === "GET /v1/jobs") {
      const version = { name: "forecast", id: proposal.versionId, active: true, ...workload };
      return Response.json({ items: [{ name: "forecast", activeVersionId: version.id, versions: [version] }] });
    }
    if (call === "POST /v1/estimates") {
      estimates.push(await request.json());
      return Response.json(quote);
    }
    if (call === "GET /v1/usage") return Response.json(usage);
    if (call === createCall) {
      // A separate connection sees only committed data.
      const observer = new DatabaseSync(file, { readOnly: true });
      let stateAtSend: unknown;
      try {
        stateAtSend = observer.prepare("SELECT state FROM requests WHERE id = ?").get(orderId)?.state;
      } finally {
        observer.close();
      }
      const body: { input: ForecastInput } = JSON.parse(await request.text());
      creates.push({ key: request.headers.get("idempotency-key"), body, stateAtSend });
      accepted = body.input;
      if (loseReply) throw new TypeError("Reply lost"); // The service accepted the run.
      return Response.json(receipt, { status: 202 });
    }
    if (call === "GET " + receipt.statusUrl && accepted) {
      return Response.json({
        ...receipt, status: output ? "succeeded" : "running",
        finishedAt: output ? "2026-01-01T00:01:00Z" : null, output: output ?? null,
      });
    }
    throw new Error("Unexpected request: " + call);
  });
  return { connect, calls, estimates, creates, finish, quote, usage };
}

const submit = (owner: string, store: Store): Promise<Response> => submitForecast(owner, orderId, store, server);
const read = (owner: string, { find }: Connection): Promise<Response> =>
  readForecast(owner, orderId, find, new Jobs({ baseUrl: server.baseUrl, apiKey: "read-fixture", retries: 0 }));

async function expectReply(response: Response, status: number, body: { state: string; p90?: number }) {
  assert.deepEqual({ status: response.status, body: await response.json() }, { status, body });
  assert.equal(response.headers.get("cache-control"), "private, no-store");
}

const expectedCreate = { key: orderId, body: { input }, stateAtSend: "submission_unknown" };

test("a different reservation or higher price stops approval before the claim", async t => {
  const { connect, quote, creates } = setup(t, false);
  const { store, row } = connect();
  for (const change of [
    { reservedSeconds: 240 }, { reservedSeconds: 361 },
    { costMicroUsd: 36001 }, { maxCreditMicroUsd: 36001 },
  ]) {
    Object.assign(quote, prepaid, change);
    await expectReply(await submit(shop, store), 409, { state: "review_required" });
    assert.equal(row(shop, orderId)?.state, "pending_approval");
    assert.deepEqual(creates, []);
  }
});

test("a short or unknown balance leaves the same proposal pending without a claim", async t => {
  const { connect, usage, creates } = setup(t, false);
  const { store, row } = connect();
  const claim = t.mock.method(store, "claim");
  usage.remainingProjectSeconds = 359;
  await expectReply(await submit(shop, store), 409, { state: "review_required" });
  usage.remainingProjectSeconds = 360;
  usage.availableSeconds = 359;
  await expectReply(await submit(shop, store), 409, { state: "review_required" });
  usage.availableSeconds = NaN;
  await expectReply(await submit(shop, store), 503, { state: "unavailable" });
  assert.equal(claim.mock.callCount(), 0);
  assert.deepEqual(creates, []);
  assert.deepEqual({ ...row(shop, orderId) },
    { state: "pending_approval", run_id: null, proposal: proposalText });

  usage.availableSeconds = 360;
  await expectReply(await submit(shop, store), 202, { state: "submitted" });
  assert.deepEqual(creates, [expectedCreate]);
});

test("concurrent approvals create one run, readable after reopening the database", async t => {
  const { connect, calls, estimates, creates, finish, usage } = setup(t, false);
  const first = connect(), second = connect();
  await expectReply(await submit("other", first.store), 404, { state: "not_found" });
  await expectReply(await read("other", first), 404, { state: "not_found" });
  await expectReply(await read(shop, first), 200, { state: "pending_approval" });
  assert.deepEqual(calls, []);

  // Neither claim proceeds until both requests have passed their checks.
  let arrived = 0;
  let release: () => void;
  const bothArrived = new Promise<void>(resolve => { release = resolve; });
  const overlap = (store: Store): Store => ({
    ...store,
    async claim(owner, id, approved) {
      if (++arrived === 2) release();
      await bothArrived;
      return store.claim(owner, id, approved);
    },
  });
  const replies = await Promise.all([submit(shop, overlap(first.store)), submit(shop, overlap(second.store))]);
  first.db.close();
  second.db.close();
  const [winner, loser] = replies.sort((a, b) => a.status - b.status);
  assert.ok(winner && loser);
  await expectReply(winner, 202, { state: "submitted" });
  await expectReply(loser, 409, { state: "review_required" });
  assert.deepEqual(creates, [expectedCreate]);
  assert.deepEqual(estimates, [workload, workload]);

  const reopened = connect();
  await expectReply(await read("other", reopened), 404, { state: "not_found" });
  assert.deepEqual([...calls].sort(), [...checkCalls, ...checkCalls, createCall].sort());
  const callsBeforeRead = calls.length;
  usage.availableSeconds = usage.remainingProjectSeconds = 0; // Reads do not need a new hold.
  await expectReply(await read(shop, reopened), 200, { state: "running" });
  reopened.db.close();
  await finish(); // Simulate the worker after all app connections have closed.
  await expectReply(await read(shop, connect()), 200, { state: "succeeded", p90: 199 });
  assert.deepEqual(calls.slice(callsBeforeRead), Array(2).fill("GET " + receipt.statusUrl));
});

test("a lost reply stays unknown and a later approval creates nothing", async t => {
  const { connect, calls, creates, finish } = setup(t, true);
  const before = connect();
  await expectReply(await submit(shop, before.store), 200, { state: "submission_unknown" });
  before.db.close();
  await finish(); // The calculation can finish even if the receipt never arrived.

  const reopened = connect();
  await expectReply(await submit(shop, reopened.store), 404, { state: "not_found" });
  await expectReply(await read(shop, reopened), 200, { state: "submission_unknown" });
  assert.deepEqual({ ...reopened.row(shop, orderId) },
    { state: "submission_unknown", run_id: null, proposal: proposalText });
  assert.deepEqual(creates, [expectedCreate]);
  assert.deepEqual([...calls].sort(), [...checkCalls, createCall].sort());
});
