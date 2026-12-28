// What getting only a price sends. Real SDK client, simulated HTTP replies, no network.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { developmentPrice } from "./forecast-quote.mts";

const origin = "https://primitivesystems.dev";
const line = (method: string, path: string) => method + " " + new URL(path, origin).href;
const ME = line("GET", "/v1/me"), JOBS = line("GET", "/v1/jobs"), ESTIMATE = line("POST", "/v1/estimates");
const USAGE = line("GET", "/v1/usage");
const steps = [ME, JOBS, ESTIMATE, USAGE];
const enough = { availableSeconds: 360, remainingProjectSeconds: 360 };

const apiKey = "fixture-read-only-key";
const account = { workspaceId: "workspace-1", projectId: "project-1", environment: "development" };
const versionId = "ver_" + "a".repeat(32);
const workload = { timeoutSeconds: 120, maxAttempts: 2 };
const args = ["--development"];
const env = {
  JOBS_READ_KEY: apiKey, JOBS_PROJECT_ID: account.projectId, JOBS_WORKSPACE_ID: account.workspaceId,
  JOBS_FORECAST_VERSION: versionId, JOBS_MAX_MICRO_USD: "36000",
};
const price = (changes: NodeJS.ProcessEnv = {}) => developmentPrice(args, { ...env, ...changes });

function setup(t: TestContext, { scopes = ["read"], limitAt = "", usage = enough } = {}) {
  const sent: { call: string; headers: unknown; redirect: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    const call = request.method + " " + request.url, text = await request.text();
    // Record before replying. The client hides errors thrown in here.
    sent.push({ call, headers: init.headers, redirect: request.redirect, body: text && JSON.parse(text) });
    // A long retry-after would stop the client retrying and hide a wrong retries setting.
    if (call === limitAt)
      return Response.json({ error: { code: "rate_limited", message: "Slow down" } },
        { status: 429, headers: { "retry-after": "0" } });
    if (call === ME) return Response.json({ ...account, scopes, expiresAt: null, backend: "fixture" });
    if (call === JOBS) {
      const version = { name: "forecast", id: versionId, active: true, ...workload };
      return Response.json({ items: [{ name: "forecast", activeVersionId: versionId, versions: [version] }] });
    }
    if (call === USAGE) return Response.json(usage);
    if (call === ESTIMATE)
      return Response.json({ reservedSeconds: 360, costMicroUsd: 36000, maxCreditMicroUsd: 36000, incrementalMicroUsd: 0 });
    throw new Error("Unexpected request: " + call);
  });
  return { sent, calls: () => sent.map(s => s.call) };
}

test("a price sends three reads and the run limits, nothing else", async t => {
  const { sent } = setup(t);
  const { quote: result, shortfalls } = await price();
  assert.deepEqual(shortfalls, []);
  assert.match(result, /^Unsaved forecast estimate/);
  assert.ok(result.includes("Current quote: $0.036000"));
  assert.ok(result.includes("Total hold: 360 seconds"));
  assert.ok(!result.includes(apiKey) && !result.includes("history") && !result.includes("Request ID"));
  const headers = { accept: "application/json", authorization: "Bearer " + apiKey };
  // Check every method, path, header and body, including the absence of input data.
  assert.deepEqual(sent, [
    { call: ME, headers, redirect: "error", body: "" },
    { call: JOBS, headers, redirect: "error", body: "" },
    { call: ESTIMATE, headers: { ...headers, "content-type": "application/json" }, redirect: "error", body: workload },
    { call: USAGE, headers, redirect: "error", body: "" },
  ]);
});

for (const [workspace, project, missing] of [
  [359, 360, ["workspace credit"]],
  [360, 359, ["project budget"]],
  [0, 0, ["workspace credit", "project budget"]],
] as const) {
  test(`show the maximum but flag a shortfall at ${workspace}/${project} seconds`, async t => {
    const { calls } = setup(t, { usage: { availableSeconds: workspace, remainingProjectSeconds: project } });
    const { quote, shortfalls } = await price();
    assert.ok(quote.includes("Maximum credit: $0.036000"));
    assert.deepEqual(shortfalls, missing);
    assert.deepEqual(calls(), steps);
  });
}

test("an incomplete or invalid usage response cannot confirm the hold", async t => {
  const usage = { ...enough };
  setup(t, { usage });
  Reflect.deleteProperty(usage, "remainingProjectSeconds");
  await assert.rejects(price(), { code: "unavailable" });
  for (const value of [NaN, -1, 360.5]) {
    usage.remainingProjectSeconds = value;
    await assert.rejects(price(), { code: "unavailable" });
  }
});

for (const [index, limitAt] of steps.entries()) {
  test("a 429 is not retried at " + limitAt, async t => {
    const { calls } = setup(t, { limitAt });
    await assert.rejects(price(), { code: "unavailable" });
    assert.deepEqual(calls(), steps.slice(0, index + 1));
  });
}

for (const scopes of [["read", "run"], ["read", "deploy"], ["read", "run", "deploy"]]) {
  test("no estimate for a key with scopes " + scopes.join(", "), async t => {
    const { calls } = setup(t, { scopes });
    await assert.rejects(price(), { code: "target_rejected" });
    assert.deepEqual(calls(), [ME]);
  });
}


test("an explicit development target and integer budget are required before any call", async t => {
  const { calls } = setup(t);
  for (const flags of [[], ["--approve"], [...args, "weeks.csv"]]) {
    await assert.rejects(developmentPrice(flags, env), { code: "target_rejected" });
  }
  for (const bad of [
    { JOBS_API_URL: "https://wrong.invalid" }, { JOBS_ORIGIN: "http://localhost:9999" },
    { JOBS_ENVIRONMENT: "production" }, { JOBS_READ_KEY: "", JOBS_API_KEY: "fixture" },
    { JOBS_FORECAST_VERSION: "main" }, { JOBS_MAX_MICRO_USD: "1.4" },
    { JOBS_MAX_MICRO_USD: "9999999999999999" },
  ]) await assert.rejects(price(bad), { code: "target_rejected" });
  assert.deepEqual(calls(), []);
});

test("stop at the first mismatch and never silently increase the budget", async t => {
  const { calls } = setup(t);
  await assert.rejects(price({ JOBS_WORKSPACE_ID: "another" }), { code: "target_rejected" });
  await assert.rejects(price({ JOBS_FORECAST_VERSION: "ver_" + "b".repeat(32) }), { code: "version_rejected" });
  await assert.rejects(price({ JOBS_MAX_MICRO_USD: "35999" }), { code: "quote_rejected" });
  assert.deepEqual(calls(), [ME, ME, JOBS, ME, JOBS, ESTIMATE]);
});
