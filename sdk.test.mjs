import test from "node:test";
import { readReport } from "./examples/report-file.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { Jobs, JobsError, origin } from "./index.mjs";

test("reject ambiguous origins and insecure remote transport", () => {
  assert.equal(origin("https://example.org/"), "https://example.org");
  for (const url of ["http://example.org", "https://user@example.org", "https://example.org/v1"])
    assert.throws(() => origin(url), TypeError);
});

test("recover an accepted job and verify private bytes", async (t) => {
  const attempts = [];
  let csv = Buffer.from("item,qty\npen,3\n");
  const file = {
    id: "art_demo", name: "report.csv", contentType: "text/csv",
    size: csv.length, digest: hash("sha256", csv), expiresAt: "2099-01-01T00:00:00Z",
  };
  const audit = { ...file, id: "art_audit", name: "audit.csv" };
  const output = { artifactId: file.id };
  let downloads = 0;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer local-test")
      return res.writeHead(401).end();
    if (req.url === "/v1/jobs/report/runs" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      attempts.push([req.headers["idempotency-key"], body]);
      if (attempts.length === 1) return req.socket.destroy();
      return res.writeHead(202).end(JSON.stringify({ id: "run_demo", status: "queued" }));
    }
    if (req.url === "/v1/runs/run_demo")
      return res.end(JSON.stringify({
        id: "run_demo", job: "report", status: "succeeded", artifacts: [audit, file], output,
      }));
    if (req.url.includes("/artifacts/")) downloads++;
    if (req.url === "/v1/artifacts/art_demo/download") return res.end(csv);
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const jobs = new Jobs({
    baseUrl: "http://127.0.0.1:" + server.address().port,
    apiKey: "local-test",
    retries: 1,
  });
  const input = { month: "2026-11" };
  const receipt = await jobs.runs.create("report", { input, idempotencyKey: "r:42" });
  assert.equal(receipt.id, "run_demo");
  const expected = ["r:42", JSON.stringify({ input })];
  assert.deepEqual(attempts, [expected, expected]);
  const run = await jobs.runs.get(receipt.id);
  assert.equal(run.status, "succeeded");
  output.artifactId = audit.id;
  await assert.rejects(readReport(jobs, receipt.id), /No unique matching report/);
  output.artifactId = "art_missing";
  await assert.rejects(readReport(jobs, receipt.id), /No unique matching report/);
  output.artifactId = file.id;
  await assert.rejects(readReport(jobs, receipt.id, hash("sha256", "item,qty\npen,4\n")),
    /Unexpected report contents/);
  assert.equal(downloads, 0);
  const bytes = await readReport(jobs, receipt.id, file.digest);
  assert.deepEqual(bytes, csv);
  assert.ok(bytes.buffer instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(await new Response(bytes).arrayBuffer()), csv);
  assert.equal(downloads, 1);
  csv = Buffer.alloc(csv.length);
  await assert.rejects(readReport(jobs, receipt.id),
    e => e instanceof JobsError && e.code === "DIGEST_MISMATCH");
});

test("a gateway error during a report download still has a code and message", async (t) => {
  const jobs = new Jobs({ baseUrl: "https://fixture.invalid", apiKey: "synthetic", retries: 0 });
  const fallback = { code: "BAD_RESPONSE", message: "Invalid API response" };
  const busy = { code: "BUSY", message: "Try later", retryable: true };
  const fetchMock = t.mock.method(globalThis, "fetch");
  for (const [error, expected] of [
    ["Service Unavailable", fallback],
    [{ code: 503, message: "Busy" }, fallback],
    [{ code: "BUSY" }, fallback],
    [busy, busy],
  ]) {
    fetchMock.mock.mockImplementation(async () => Response.json({ error }, { status: 503 }));
    await assert.rejects(jobs.artifacts.download("art_report"), {
      name: "JobsError", status: 503, code: expected.code, message: expected.message, error: expected,
    });
  }
});

test("one matching run cannot identify a lost submission", async (t) => {
  const input = { month: "2026-11" };
  const requestKey = "report:42";
  const summary = {
    id: "run_" + "a".repeat(32),
    job: "report",
    versionId: "ver_" + "1".repeat(32),
    status: "succeeded",
    createdAt: "2026-11-30T12:00:00.000Z",
  };

  async function simulate(accepted) {
    // Two separate histories. In the second an earlier request has
    // the same input, job and version as ours.
    const records = new Map();
    if (!accepted) records.set("report:41", summary);
    const posts = [];
    const server = createServer(async (req, res) => {
      if (req.method === "POST" && req.url === "/v1/jobs/report/runs") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const key = req.headers["idempotency-key"];
        posts.push([key, body]);
        if (accepted) records.set(key, summary);
        return req.socket.destroy();
      }
      if (req.method === "GET" && req.url === "/v1/runs?job=report")
        return res.end(JSON.stringify({ items: [...records.values()] }));
      res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise(resolve => server.close(resolve)));
    const jobs = new Jobs({
      baseUrl: "http://127.0.0.1:" + server.address().port,
      apiKey: "local-test",
      retries: 0,
    });
    await assert.rejects(
      jobs.runs.create("report", { input, idempotencyKey: requestKey }),
      e => e instanceof JobsError && e.error.outcome === "unknown",
    );
    const page = await jobs.runs.list({ job: "report" });
    assert.deepEqual(posts, [[requestKey, JSON.stringify({ input })]]);
    assert.equal(records.has(requestKey), accepted);
    assert.equal(page.items.length, 1);
    return page;
  }

  assert.deepEqual(await simulate(true), await simulate(false));
});

test("README report stops on a partial restore after a lost reply", async (t) => {
  const markdown = readFileSync(new URL("./README.md", import.meta.url), "utf8");
  const [, code] = markdown.match(/```js\nimport \{ Jobs \} from "@primitivesystemsdev\/sdk"\n([\s\S]*?)\n```/);
  const baseUrl = "https://fixture.invalid";
  const submit = runInNewContext(code.replace("export async", "async") + "\nsubmitReport", {
    Jobs: class extends Jobs {
      constructor(options) { super({ ...options, baseUrl }); }
    },
    process: { env: { JOBS_API_KEY: "synthetic" } },
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, { method, headers, body }) => {
    calls.push([url, method, headers["idempotency-key"], JSON.parse(body)]);
    if (calls.length === 1) throw new TypeError("Reply lost");
    return Response.json({ id: "run_demo" }, { status: 202 });
  });
  const input = { accountId: "demo", month: "2026-11" };
  const saved = JSON.stringify({ input, idempotencyKey: "report:42" });
  await assert.rejects(submit(JSON.parse(saved)), (e) => e.error?.outcome === "unknown");
  for (const partial of [
    { input },
    { input, idempotencyKey: " " },
    { input, idempotencyKey: 42 },
    { idempotencyKey: "report:42" },
  ]) {
    await assert.rejects(submit(JSON.parse(JSON.stringify(partial))), /Missing saved/);
  }
  const post = [baseUrl + "/v1/jobs/report/runs", "POST", "report:42", { input }];
  assert.deepEqual(calls, [post]);
  // Only this synthetic fixture still permits a first execution.
  assert.equal((await submit(JSON.parse(saved))).id, "run_demo");
  assert.deepEqual(calls, [post, post]);
});

test("An uncertain run must not invite a fresh submission", async (t) => {
  const options = { baseUrl: "https://fixture.invalid", apiKey: "synthetic" };
  const { runs } = new Jobs({ ...options, retries: 0 });
  const keys = [];
  const limit = {
    code: "limit",
    message: "Busy",
    outcome: "rejected",
    retryable: true,
  };
  let loseNext = true;
  const fetchMock = t.mock.method(globalThis, "fetch", async (_, { headers }) => {
    keys.push(headers["idempotency-key"]);
    if (loseNext) {
      loseNext = false;
      throw new TypeError("reply lost");
    }
    return Response.json({ error: limit }, { status: 429 });
  });
  const uncertain = (e) =>
    e.error.outcome === "unknown" && e.error.retryable === false;
  await assert.rejects(runs.create("report", { input: {} }), uncertain);
  loseNext = true;
  await assert.rejects(runs.replay("run_test"), uncertain);
  assert.ok(keys[0] && keys[1] && keys[0] !== keys[1]);
  const request = { input: {}, idempotencyKey: "saved" };
  await assert.rejects(runs.create("report", request), { error: limit });
  loseNext = true;
  const api = new Jobs({ ...options, retries: 1 });
  await assert.rejects(
    api.runs.create("report", request),
    (e) => e.status === 429 && e.code === "limit" && uncertain(e),
  );
  assert.deepEqual(keys.slice(2), ["saved", "saved", "saved"]);
  // A successful response needs an ID the client can use in runs.get.
  for (const id of [undefined, "", 42, "run 1", "x".repeat(129)]) {
    fetchMock.mock.mockImplementation(async () => Response.json({ id }, { status: 202 }));
    await assert.rejects(runs.create("report", request), uncertain);
    await assert.rejects(runs.replay("run_test", "replay-key"), uncertain);
  }
});

test("run history rejects unsupported receipt filters before fetch", async (t) => {
  const baseUrl = "https://fixture.invalid";
  const { runs } = new Jobs({ baseUrl, apiKey: "synthetic", retries: 0 });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    return Response.json({ items: [] });
  });

  // A saved request held in a variable can pass TypeScript's structural checks.
  const saved = { job: "report", idempotencyKey: "demo-request" };
  for (const filters of [
    saved,
    { job: "report", versionId: "demo-version" },
    { job: "report", input: { quantity: 4 } },
    { job: ["report"] },
    { job: "report", other: undefined },
    new (class { job = "report" })(),
    new URLSearchParams({ job: "report" }),
  ]) {
    assert.throws(
      () => runs.list(filters),
      (e) =>
        e instanceof TypeError && !e.message.includes(saved.idempotencyKey),
    );
  }
  assert.deepEqual(calls, []);

  const filters = {
    job: saved.job,
    status: "succeeded",
    cursor: "run_" + "a".repeat(32),
    runId: "run_" + "b".repeat(32),
    from: "2026-10-01",
    to: "2026-11-01",
  };
  await runs.list();
  await runs.list({ job: saved.job, cursor: undefined });
  await runs.list(filters);
  assert.deepEqual(calls, [
    baseUrl + "/v1/runs",
    baseUrl + "/v1/runs?job=report",
    baseUrl + "/v1/runs?" + new URLSearchParams(filters),
  ]);
});

test("verify the run used for a local result comparison without reading it twice", async (t) => {
  const baseUrl = "https://fixture.invalid";
  const { runs } = new Jobs({ baseUrl, apiKey: "synthetic", retries: 0 });
  const id = "run_forecast";
  const url = baseUrl + "/v1/runs/" + id;
  const attempts = [{ id: "attempt_1", exitCode: 0 }];
  const calls = [];
  const saved = { stockouts: 623 };
  const run = { id, status: "succeeded", output: saved, attempts, artifacts: [] };
  const evidence = { runId: id, status: "succeeded", attemptCount: 1, attempts, artifacts: [] };
  t.mock.method(globalThis, "fetch", async (path) => {
    calls.push(path);
    return Response.json(path === url ? run : evidence);
  });

  const snapshot = await runs.snapshot(id);
  assert.deepEqual(calls, [url]);
  const proof = await snapshot.verify();
  assert.equal(proof.platformVerified, true);
  assert.deepEqual(snapshot.run.output, saved);
  assert.deepEqual(calls, [url, url + "/evidence"]);

  // Existing callers receive only platform evidence, without the run or output.
  assert.deepEqual(await runs.verify(id), proof);
  assert.ok(!("output" in proof) && !("run" in proof));
  // Mutating a working copy must not rewrite the original attempt.
  snapshot.run.attempts[0].exitCode = 1;
  assert.deepEqual(await snapshot.verify(), proof);
  evidence.attemptCount = 2;
  await assert.rejects(snapshot.verify(), (e) => e.code === "UNVERIFIED");
});

test("a successful report can outlive its files and output", async (t) => {
  const id = "run_" + "1".repeat(32);
  const attempts = [{ id: "attempt_1", exitCode: 0 }];
  const record = {
    id,
    status: "succeeded",
    job: "report",
    retentionDays: 1,
    contentExpiresAt: "2099-01-01T00:00:00Z",
    output: { artifactId: "file_report" },
    attempts,
    artifacts: [],
  };
  const evidence = {
    runId: id,
    status: "succeeded",
    attemptCount: 1,
    attempts,
    artifacts: [],
  };
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.url === "/v1/runs/" + id)
      return res.end(JSON.stringify(record));
    if (req.url === "/v1/runs/" + id + "/evidence")
      return res.end(JSON.stringify(evidence));
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const jobs = new Jobs({
    baseUrl: "http://127.0.0.1:" + server.address().port,
    apiKey: "local-test",
    retries: 0,
  });
  const unverified = (text) => assert.rejects(
    jobs.runs.verify(id),
    (e) => e instanceof JobsError && e.status === 409 &&
      e.code === "UNVERIFIED" && text.test(e.message),
  );
  const result = await jobs.runs.get(id);
  assert.equal(result.retentionDays, 1);
  assert.equal(result.contentExpiresAt, record.contentExpiresAt);
  await unverified(/unavailable file/i);
  evidence.attemptCount = 2;
  await unverified(/disagree/i);
  evidence.attemptCount = 1;
  record.output = null;
  record.contentExpiresAt = "2000-01-01T00:00:00Z";
  await unverified(/content expired/i);
  delete record.contentExpiresAt;
  await unverified(/execution with output/i);
  assert.deepEqual(requests, [
    "GET /v1/runs/" + id,
    "GET /v1/runs/" + id,
    "GET /v1/runs/" + id + "/evidence",
    "GET /v1/runs/" + id,
    "GET /v1/runs/" + id + "/evidence",
    "GET /v1/runs/" + id,
    "GET /v1/runs/" + id,
  ]);
});
