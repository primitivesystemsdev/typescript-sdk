import { defineJob } from "@primitivesystemsdev/sdk";
import { z } from "zod";
import { forecast, LIMITS } from "./demand.ts";

export const schema = z.strictObject({
  history: z.array(z.int().min(0).max(LIMITS.countMax)).min(LIMITS.historyMin).max(LIMITS.historyMax),
  horizon: z.int().min(1).max(LIMITS.horizonMax),
  trials: z.int().min(LIMITS.trialsMin).max(LIMITS.trialsMax),
  seed: z.int().min(0).max(LIMITS.seedMax),
});

export default defineJob({
  name: "forecast",
  timeoutSeconds: 120,
  maxAttempts: 2,
  input: schema,
  run(input, ctx) {
    return forecast(input, ctx.signal);
  },
});
