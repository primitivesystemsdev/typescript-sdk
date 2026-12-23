import assert from "node:assert/strict";
import test from "node:test";
import type { JobContext } from "@primitivesystemsdev/sdk";
import { z } from "zod";
import sample from "./input.json" with { type: "json" };
import manifest from "./jobs/forecast.json" with { type: "json" };
import { forecast } from "./jobs/demand.ts";
import job, { schema } from "./jobs/forecast.ts";
import { runForecast } from "./local.ts";

test("the whole manifest matches the job and its Zod input", () => {
  const { $schema, ...inputSchema } = z.toJSONSchema(schema, { target: "draft-7" });
  const { name, timeoutSeconds, maxAttempts } = job;
  assert.equal(job.input, schema);
  assert.deepEqual(manifest, { name, timeoutSeconds, maxAttempts, inputSchema });
});

test("the adapter and standalone calculation reject the same bad inputs", async () => {
  for (const bad of [
    { ...sample, extra: true }, { ...sample, history: [1, 2, 3] },
    { ...sample, horizon: 105 }, { ...sample, trials: 99 }, { ...sample, seed: 1.5 },
  ]) {
    assert.throws(() => job.input.parse(bad), z.ZodError);
    await assert.rejects(forecast(bad), /unknown input field|history|integer/);
  }
});

test("the SDK job returns the worker result and respects its context signal", async () => {
  const unexpected = () => { throw new Error("Unexpected side effect"); };
  const controller = new AbortController();
  const ctx: JobContext = {
    runId: "local", attemptId: "local-1", attempt: 1, signal: controller.signal,
    log: unexpected, progress: unexpected, artifacts: { put: unexpected, commit: unexpected },
  };
  const input = job.input.parse(sample);
  assert.deepEqual(await job.run(input, ctx), await runForecast(sample));
  controller.abort();
  await assert.rejects(job.run(input, ctx), { name: "AbortError" });
});
