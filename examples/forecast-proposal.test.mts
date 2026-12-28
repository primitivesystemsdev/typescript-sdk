// Real SDK client. Only the service's HTTP replies are simulated.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { inspect } from "node:util";
import { Jobs } from "@primitivesystemsdev/sdk";
import {
  prepareForecast, ProposalError, type ForecastTarget, type ProposalProblem,
} from "./forecast-proposal.mts";
import { createForecastReview } from "./forecast-review.mts";
import type { Proposal } from "./forecast-submit.mts";

const secret = "fixture-secret";
const input = { history: [42, 38, 51, 47], horizon: 4, trials: 5000, seed: 7 };
const account = { workspaceId: "workspace-1", projectId: "project-1", environment: "production" };
const target: ForecastTarget = {
  baseUrl: "https://forecast.invalid", ...account, versionId: "ver_" + "a".repeat(32), maxMicroUsd: 36000,
};
const workload = { timeoutSeconds: 120, maxAttempts: 2 };
const ME = "GET /v1/me", JOBS = "GET /v1/jobs", ESTIMATE = "POST /v1/estimates";

type Changes = { me?: object; version?: object; quote?: object; usage?: object; failAt?: string };

function setup(t: TestContext, changes: Changes = {}) {
  const calls: string[] = [], estimates: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    const call = request.method + " " + request.url.replace(target.baseUrl, "");
    calls.push(call);
    if (call === changes.failAt)
      return Response.json({ error: { code: "internal", message: secret } }, { status: 500 });
    if (call === ME)
      return Response.json({ ...account, scopes: ["read"], expiresAt: null, backend: "fixture", ...changes.me });
    if (call === JOBS) {
      const version = { name: "forecast", id: target.versionId, active: true, ...workload, ...changes.version };
      return Response.json({ items: [{ name: "forecast", activeVersionId: version.id, versions: [version] }] });
    }
    if (call === "GET /v1/usage") return Response.json(changes.usage);
    if (call === ESTIMATE) {
      estimates.push(await request.json());
      return Response.json({
        reservedSeconds: 360, costMicroUsd: 36000, maxCreditMicroUsd: 36000,
        minimumCreditMicroUsd: 6000, microUsdPerSecond: 100, incrementalMicroUsd: 0, ...changes.quote,
      });
    }
    throw new Error("Unexpected request: " + call);
  });
  const client = new Jobs({ baseUrl: target.baseUrl, apiKey: secret, retries: 0 });
  return { client, calls, estimates };
}

async function expectProblem(result: Promise<unknown>, code: ProposalProblem) {
  await assert.rejects(result, error => {
    assert.ok(error instanceof ProposalError);
    assert.equal(error.code, code);
    assert.equal(error.message, "Forecast proposal failed: " + code);
    assert.ok(!inspect(error).includes(secret));
    return true;
  });
}

for (const [costMicroUsd, maxCreditMicroUsd] of [[36000, 36000], [900, 1200], [1200, 900], [0, 0]] as const) {
  test(`cost ${costMicroUsd} and credit ${maxCreditMicroUsd} set the shared approval cap`, async t => {
    const { client, calls, estimates } = setup(t, { quote: { costMicroUsd, maxCreditMicroUsd } });
    const payload = JSON.stringify(input), { versionId } = target;
    assert.deepEqual(await prepareForecast(client, target, input), {
      proposal: { ...target, payload, maxMicroUsd: Math.max(costMicroUsd, maxCreditMicroUsd) },
      review: { payload, versionId, ...workload, costMicroUsd, maxCreditMicroUsd },
    });
    assert.deepEqual(calls, [ME, JOBS, ESTIMATE]);
    assert.deepEqual(estimates, [workload]); // The payload never leaves the app.
  });
}

test("check both balances with the read key before saving an owner's request", async t => {
  const usage = { availableSeconds: 359, remainingProjectSeconds: 360 };
  const { client, calls } = setup(t, { usage });
  const saved: string[] = [];
  const app = {
    async propose(owner: string, proposal: Proposal) {
      saved.push(owner);
      return { id: "order-1", proposal };
    },
  };
  const labels = { workspace: "Store", project: "Stock", environment: account.environment };
  const review = () => createForecastReview(app, client, target, labels, "shop", input);
  await expectProblem(review(), "quote_rejected");
  usage.availableSeconds = 360;
  usage.remainingProjectSeconds = 359;
  await expectProblem(review(), "quote_rejected");
  usage.remainingProjectSeconds = NaN;
  await expectProblem(review(), "unavailable");
  assert.deepEqual(saved, []);
  usage.remainingProjectSeconds = 360;
  assert.equal((await review()).id, "order-1");
  assert.deepEqual(saved, ["shop"]);
  assert.deepEqual(calls, Array(4).fill([ME, JOBS, ESTIMATE, "GET /v1/usage"]).flat());
});

type Stop = Changes & {
  name: string; code: ProposalProblem; calls: string[]; target?: Partial<ForecastTarget>; input?: unknown;
};
const stops: Stop[] = [
  { name: "invalid input", input: { ...input, [secret]: 1 }, code: "invalid_input", calls: [] },
  { name: "another service", target: { baseUrl: "https://other.invalid" }, code: "target_rejected", calls: [] },
  { name: "a fractional budget", target: { maxMicroUsd: 0.5 }, code: "target_rejected", calls: [] },
  { name: "another project", me: { projectId: "project-2" }, code: "target_rejected", calls: [ME] },
  { name: "a key that can run jobs", me: { scopes: ["read", "run"] }, code: "target_rejected", calls: [ME] },
  { name: "another active version", version: { id: "ver_" + "c".repeat(32) }, code: "version_rejected", calls: [ME, JOBS] },
  { name: "changed settings", version: { timeoutSeconds: 300 }, code: "version_rejected", calls: [ME, JOBS] },
  { name: "a cost over budget", quote: { costMicroUsd: 36001 }, code: "quote_rejected", calls: [ME, JOBS, ESTIMATE] },
  { name: "a credit over budget", quote: { maxCreditMicroUsd: 36001 }, code: "quote_rejected", calls: [ME, JOBS, ESTIMATE] },
  { name: "a missing maximum credit", quote: { maxCreditMicroUsd: undefined }, code: "quote_rejected", calls: [ME, JOBS, ESTIMATE] },
  { name: "a quote missing the per-attempt overhead", quote: { reservedSeconds: 240 }, code: "quote_rejected", calls: [ME, JOBS, ESTIMATE] },
  { name: "an identity failure", failAt: ME, code: "unavailable", calls: [ME] },
  { name: "a version failure", failAt: JOBS, code: "unavailable", calls: [ME, JOBS] },
  { name: "a quote failure", failAt: ESTIMATE, code: "unavailable", calls: [ME, JOBS, ESTIMATE] },
];

for (const stop of stops) {
  test("stops on " + stop.name, async t => {
    const { client, calls } = setup(t, stop);
    await expectProblem(prepareForecast(client, { ...target, ...stop.target }, stop.input ?? input), stop.code);
    assert.deepEqual(calls, stop.calls);
  });
}
