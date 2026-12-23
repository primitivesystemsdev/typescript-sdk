import assert from "node:assert/strict";
import test from "node:test";
import { forecast } from "./jobs/demand.ts";
import { runForecast } from "./local.ts";

// Keep this fixture fixed so you can change input.json without rewriting the test.
const sample = {
  history: [42, 38, 51, 47, 40, 55, 49, 44, 53, 46, 50, 41],
  horizon: 4, trials: 5000, seed: 7,
};

test("two workers reproduce the seeded four-week forecast", async () => {
  const expected = { horizon: 4, trials: 5000, mean: 185.32, p10: 171, p50: 185, p90: 199 };
  assert.deepEqual(await runForecast(sample), expected);
  assert.deepEqual(await runForecast(sample), expected);
});

test("at the upper limits a constant history has no spread", async () => {
  const input = { history: Array(520).fill(1000000), horizon: 104, trials: 20000, seed: 4294967295 };
  const total = 104000000;
  assert.deepEqual(await runForecast(input), {
    horizon: 104, trials: 20000, mean: total, p10: total, p50: total, p90: total,
  });
});

test("worker errors reach the caller", async () => {
  await assert.rejects(runForecast({ ...sample, history: [1, 2, 3, -1] }), /history count/);
});

test("the calculation honors cancellation between trial batches", async () => {
  const controller = new AbortController();
  const pending = forecast(sample, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
