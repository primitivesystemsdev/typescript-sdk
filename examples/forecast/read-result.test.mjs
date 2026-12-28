import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readResult } from "./read-result.mjs";

const id = "run_" + "1".repeat(32);
const versionId = "ver_" + "2".repeat(32);
const env = {
  JOBS_READ_KEY: "test-only", JOBS_WORKSPACE_ID: "shop", JOBS_PROJECT_ID: "store",
  JOBS_FORECAST_RUN: id, JOBS_FORECAST_VERSION: versionId,
};
const args = ["--development", fileURLToPath(new URL("./input.json", import.meta.url))];
const output = { horizon: 4, trials: 5000, mean: 185.32, p10: 171, p50: 185, p90: 199 };
const path = "/v1/runs/" + id;
const reads = ["/v1/me", path, path + "/evidence"];

function fixture(t) {
  const execution = { status: "succeeded", attempts: [{ id: "attempt", exitCode: 0 }], artifacts: [] };
  const me = { workspaceId: "shop", projectId: "store", environment: "development", scopes: ["read"] };
  const run = { ...execution, id, versionId, job: "forecast", output, finishedAt: "2024-01-01T00:00:00Z" };
  const evidence = { ...execution, runId: id, attemptCount: 1 };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    calls.push([request.method, url, request.headers.authorization]);
    return Response.json([me, run, evidence][calls.length - 1]);
  });
  function checked(count) {
    assert.deepEqual(calls, reads.slice(0, count).map(path =>
      ["GET", "https://primitivesystems.dev" + path, "Bearer test-only"]));
  }
  return { me, run, evidence, checked };
}

test("one snapshot checks the saved forecast against the input and evidence", async t => {
  const { checked } = fixture(t);
  assert.deepEqual(await readResult(args, env), { output });
  checked(3);
});

test("no request without explicit permission and no run read with a broader key", async t => {
  const { checked, me } = fixture(t);
  await assert.rejects(readResult([], env));
  await assert.rejects(readResult(args, { ...env, JOBS_ENVIRONMENT: "production" }));
  checked(0);
  me.scopes.push("run");
  await assert.rejects(readResult(args, env));
  checked(1);
});

test("an unfinished run returns only its status", async t => {
  const { checked, run } = fixture(t);
  run.status = "running";
  assert.deepEqual(await readResult(args, env), { pending: "running" });
  checked(2);
});

for (const [label, count, change] of [
  ["different receipt", 2, ({ run }) => { run.id = "run_" + "3".repeat(32); }],
  ["different version", 2, ({ run }) => { run.versionId = "ver_" + "4".repeat(32); }],
  ["same p90 but different median", 2, ({ run }) => { run.output = { ...output, p50: 186 }; }],
  ["expired result", 3, ({ run }) => { run.contentExpiresAt = "2024-01-02T00:00:00Z"; }],
  ["different execution", 3, ({ evidence }) => { evidence.attemptCount = 2; }],
  ["different project", 1, ({ me }) => { me.projectId = "other"; }],
]) {
  test(`withhold output (${label})`, async t => {
    const state = fixture(t);
    change(state);
    await assert.rejects(readResult(args, env));
    state.checked(count);
  });
}
