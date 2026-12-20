import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { hash } from "node:crypto";
import { Jobs, JobsError, origin } from "./index.mjs";

test("reject ambiguous origins and insecure remote transport", () => {
  assert.equal(origin("https://example.org/"), "https://example.org");
  for (const url of ["http://example.org", "https://user@example.org", "https://example.org/v1"])
    assert.throws(() => origin(url), TypeError);
});

test("recover an accepted job and verify private bytes", async (t) => {
  const attempts = [];
  let csv = Buffer.from("item,qty\npen,3\n");
  const file = { id: "art_demo", size: csv.length, digest: hash("sha256", csv) };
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
      return res.end(JSON.stringify({ id: "run_demo", status: "succeeded", artifacts: [file] }));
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
  assert.deepEqual(await jobs.artifacts.downloadVerified(run.artifacts[0]), csv);
  csv = Buffer.alloc(csv.length);
  await assert.rejects(jobs.artifacts.downloadVerified(file),
    e => e instanceof JobsError && e.code === "DIGEST_MISMATCH");
});
