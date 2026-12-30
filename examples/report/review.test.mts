// Real SDK and report, simulated service. No keys, listener, uploads or runs.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { reviewReport } from "./review.mts";
import { availability } from "./jobs/slots.ts";

const account = { workspaceId: "ws_" + "a".repeat(32), projectId: "prj_" + "b".repeat(32) };
const target = { ...account, readKey: "fixture", versionId: "ver_" + "c".repeat(32),
  bundleDigest: "d".repeat(64), ceilingMicroUsd: 18000 };
const input = { accountId: "demo", month: "2027-02" };
const saved = Buffer.from([...availability(input.month)].join(""));
const limits = { timeoutSeconds: 120, maxAttempts: 1 };

function service(t: TestContext) {
  const me = { ...account, scopes: ["read"], environment: "development", expiresAt: null };
  const version = { ...limits, name: "report", id: target.versionId, digest: target.bundleDigest, active: true };
  const quote = { reservedSeconds: 180, costMicroUsd: 18000, maxCreditMicroUsd: 18000, incrementalMicroUsd: 0 };
  const usage = { availableSeconds: 180, remainingProjectSeconds: 180, currency: "USD" };
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const req = new Request(url, init);
    const { origin, pathname } = new URL(req.url);
    calls.push([req.method, pathname, await req.text()]);
    assert.equal(origin, "https://primitivesystems.dev");
    assert.equal(req.headers.get("authorization"), "Bearer fixture");
    if (pathname === "/v1/me") return Response.json(me);
    if (pathname === "/v1/jobs") return Response.json({
      items: [{ name: "report", activeVersionId: target.versionId, versions: [version] }],
    });
    if (pathname === "/v1/estimates") return Response.json(quote);
    if (pathname === "/v1/usage") return Response.json(usage);
    throw new Error("Unexpected request");
  });
  return { calls, me, version, quote, usage };
}

test("match app bytes, then send only the report limits for a development quote", async t => {
  const { calls } = service(t);
  const sample = { ...input };
  const pending = reviewReport(target, sample, saved);
  sample.month = "2026-11";
  const review = await pending;
  assert.equal(review.decision, "review");
  t.diagnostic("Simulated " + review.decision + ". " + review.estimate);
  assert.equal(review.inputSha256, hash("sha256", JSON.stringify(input)));
  assert.equal(review.csvSha256, hash("sha256", saved));
  assert.equal(review.bytes, saved.length);
  assert.match(review.estimate, /\$0\.018000.*180s hold/);
  assert.ok(!JSON.stringify(review).includes("fixture"));
  assert.deepEqual(calls, [
    ["GET", "/v1/me", ""], ["GET", "/v1/jobs", ""],
    ["POST", "/v1/estimates", JSON.stringify(limits)], ["GET", "/v1/usage", ""],
  ]);
});

test("a changed CSV or lossy input stops before the first read", async t => {
  const { calls } = service(t);
  const wrong = Buffer.from(saved);
  wrong[0] ^= 1;
  await assert.rejects(reviewReport(target, input, wrong), /CSV differs/);
  await assert.rejects(reviewReport(target, { ...input, extra: undefined }, saved), /plain JSON/);
  assert.deepEqual(calls, []);
});

test("reject a run key and a different bundle before requesting a quote", async t => {
  const { me, version, calls } = service(t);
  me.scopes.push("run");
  await assert.rejects(reviewReport(target, input, saved), /read-only/);
  me.scopes.pop();
  version.digest = "0".repeat(64);
  await assert.rejects(reviewReport(target, input, saved), /active report/);
  assert.deepEqual(calls, [["GET", "/v1/me", ""], ["GET", "/v1/me", ""], ["GET", "/v1/jobs", ""]]);
});

test("check both dollar limits and both seconds balances", async t => {
  const { quote, usage } = service(t);
  usage.availableSeconds--;
  usage.remainingProjectSeconds--;
  quote.maxCreditMicroUsd++;
  const review = await reviewReport(target, input, saved);
  assert.equal(review.decision, "stop");
  assert.deepEqual(review.blockers, ["app ceiling", "workspace credit", "project budget"]);
  quote.maxCreditMicroUsd--;
  quote.costMicroUsd++;
  assert.ok((await reviewReport(target, input, saved)).blockers.includes("app ceiling"));
  quote.reservedSeconds = 120;
  await assert.rejects(reviewReport(target, input, saved), /prepaid/);
});
