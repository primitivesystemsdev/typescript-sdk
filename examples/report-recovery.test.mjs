// Node 24.20+. Only synthetic data, a temporary SQLite database and loopback.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Jobs } from "@primitivesystemsdev/sdk";
import { readReport, submitReport } from "./report-file.mjs";

function client(port) {
  return new Jobs({ baseUrl: "http://127.0.0.1:" + Number(port), apiKey: "local-test", retries: 0 });
}

// A fresh app process for each attempt. Use a trusted session for the owner in a real app.
async function attempt(port) {
  const db = new DatabaseSync("app.sqlite");
  try {
    const row = db.prepare("SELECT * FROM requests WHERE id=1 AND owner=?").get("alice");
    assert(row);
    if (row.run) return row.run;
    const receipt = await submitReport(client(port), {
      input: JSON.parse(row.input), idempotencyKey: row.request_key,
    });
    const result = db.prepare("UPDATE requests SET run=? WHERE id=1 AND owner=? AND run IS NULL")
      .run(receipt.id, "alice");
    assert.equal(result.changes, 1);
    return receipt.id;
  } catch (error) {
    if (error.error?.outcome === "unknown") return "unknown";
    throw error;
  } finally {
    db.close();
  }
}

if (process.argv[2] === "--local-attempt") {
  console.log(await attempt(process.argv[3]));
} else {
  test("recover a private report after a lost reply and an app restart", checkRecovery);
  test("require saved inputs and a usable run ID", checkInputs);
}

async function checkRecovery(t) {
  const dir = mkdtempSync(join(tmpdir(), "report-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "app.sqlite");
  const input = { accountId: "demo", month: "2026-11" };
  const key = "report:42";
  const app = new DatabaseSync(path);
  try {
    app.exec("CREATE TABLE requests (id INTEGER PRIMARY KEY, owner TEXT, input TEXT, request_key TEXT UNIQUE, run TEXT)");
    app.prepare("INSERT INTO requests VALUES (1,?,?,?,NULL)").run("alice", JSON.stringify(input), key);
  } finally {
    app.close();
  }

  const csv = Buffer.from("item,qty\npen,3\n");
  const file = {
    id: "art_report", name: "report.csv", contentType: "text/csv",
    size: csv.length, digest: hash("sha256", csv), expiresAt: "2099-01-01T00:00:00Z",
  };
  const requests = [];
  const accepted = new Map();
  const runId = "run_" + "1".repeat(32);
  let damaged = false;
  const server = createServer(async (req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.method === "POST" && req.url === "/v1/jobs/report/runs") {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (req.headers["idempotency-key"] !== key || body !== JSON.stringify({ input }))
        return res.writeHead(409).end();
      const saved = accepted.get(key);
      if (!saved) {
        accepted.set(key, { id: runId, job: "report", status: "queued" });
        return req.socket.destroy(); // Accepted. Lose the reply.
      }
      return res.writeHead(202).end(JSON.stringify(saved));
    }
    if (req.url === "/v1/runs/" + runId) {
      const audit = { ...file, id: "art_audit", name: "audit.csv" };
      return res.end(JSON.stringify({
        id: runId, job: "report", status: "succeeded",
        artifacts: [audit, file], output: { artifactId: file.id },
      }));
    }
    if (req.url === "/v1/artifacts/art_report/download")
      return res.end(damaged ? Buffer.alloc(csv.length) : csv);
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();
  async function submit() {
    const { stdout } = await promisify(execFile)(
      process.execPath, [import.meta.filename, "--local-attempt", String(port)],
      { cwd: dir, env: {}, timeout: 10000 },
    );
    return stdout.trim();
  }

  async function download(owner) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const row = db.prepare("SELECT run FROM requests WHERE id=1 AND owner=?").get(owner);
      if (!row?.run) throw new Error("Not found");
      return await readReport(client(port), row.run, file.digest);
    } finally {
      db.close();
    }
  }

  assert.equal(await submit(), "unknown");
  await assert.rejects(download("alice"), /Not found/);
  // This fixed local example allows another attempt even if the first never arrived.
  assert.equal(await submit(), runId);
  assert.equal(await submit(), runId);
  await assert.rejects(download("bob"), /Not found/);
  assert.deepEqual(requests, ["POST /v1/jobs/report/runs", "POST /v1/jobs/report/runs"]);
  assert.equal(accepted.size, 1);
  assert.deepEqual(await download("alice"), csv);
  damaged = true;
  await assert.rejects(download("alice"), { code: "DIGEST_MISMATCH" });
}

async function checkInputs() {
  const input = { accountId: "demo", month: "2026-11" };
  await assert.rejects(submitReport(null, { input }), /Missing saved/);
  await assert.rejects(submitReport(null, { idempotencyKey: "report:42" }), /Missing saved/);
  for (const receipt of [
    { status: "queued" },
    { job: "report", id: "incomplete" },
    { job: "other", id: "run_" + "1".repeat(32) },
  ]) {
    const jobs = { runs: { create: async () => receipt } };
    await assert.rejects(submitReport(jobs, { input, idempotencyKey: "report:42" }), /report receipt/);
  }
}
