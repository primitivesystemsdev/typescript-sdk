import assert from "node:assert/strict";
import test from "node:test";
import { formatForecastReview } from "./forecast-print.mts";
import { sampleReview } from "./forecast-preview.mts";

test("shows the sample proposal, exact amounts and the full 360 second hold", async () => {
  assert.equal(formatForecastReview(await sampleReview()), [
    'Forecast review',
    'Request ID: "SIMULATED-NOT-SAVED"',
    'Workspace: "Fictional workspace"',
    'Project: "Fictional project"',
    'Environment: "Simulated"',
    'Version: "ver_00000000000000000000000000000000"',
    'Input: {"history":[42,38,51,47,40,55,49,44,53,46,50,41],"horizon":4,"trials":5000,"seed":7}',
    'Each attempt: up to 120 seconds, plus a 60 second start allowance',
    'Total hold: 360 seconds for up to 2 attempts',
    'Current quote: $0.011111',
    'Maximum credit: $0.022222',
    'Shared ceiling: $0.022222 (quote and credit must each fit)',
    'For review only. This submits nothing and reserves no credit. Version and price can still change.',
  ].join("\n"));
});

test("text fields cannot add lines or control the terminal", async () => {
  const review = await sampleReview();
  const hostile = "x\r\n\u001b[2J\u007f\u009b\u2028\u202e\u200b\u{e0001}\"\\";
  const shown = String.raw`"x\r\n\u001b[2J\u{7f}\u{9b}\u{2028}\u{202e}\u{200b}\u{e0001}\"\\"`;
  const lines = formatForecastReview({
    ...review, id: hostile, versionId: hostile,
    destination: { workspace: hostile, project: hostile, environment: hostile },
  }).split("\n");
  assert.equal(lines.length, 13);
  assert.deepEqual(lines.slice(1, 6),
    ["Request ID", "Workspace", "Project", "Environment", "Version"].map(name => `${name}: ${shown}`));
});

test("keeps every micro-USD at both ends of the range", async () => {
  const max = Number.MAX_SAFE_INTEGER;
  const text = formatForecastReview({
    ...await sampleReview(), costMicroUsd: 1, maxCreditMicroUsd: max, sharedCapMicroUsd: max,
  });
  assert.match(text, /^Current quote: \$0\.000001$/m);
  assert.match(text, /^Maximum credit: \$9007199254\.740991$/m);
  assert.match(text, /^Shared ceiling: \$9007199254\.740991 /m);
});

test("rejects a wrong ceiling, inexact money or changed input without echoing it", async () => {
  const review = await sampleReview();
  for (const change of [
    { sharedCapMicroUsd: 22221 },
    { sharedCapMicroUsd: 33333 }, // the sum
    { maxCreditMicroUsd: 2 ** 53, sharedCapMicroUsd: 2 ** 53 },
    { costMicroUsd: 0.5 },
    { costMicroUsd: -1 },
    { timeoutSeconds: 0 },
    { maxAttempts: 3 },
    { input: " " + review.input },
    { input: "\u001b[2J" },
    { input: JSON.stringify({ ...JSON.parse(review.input), "\u001b[2J": 1 }) },
    { input: JSON.stringify({ ...JSON.parse(review.input), horizon: 0 }) },
  ])
    assert.throws(() => formatForecastReview({ ...review, ...change }), { message: "Review unavailable" });
});
