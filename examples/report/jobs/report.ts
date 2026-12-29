import { defineJob } from "@primitivesystemsdev/sdk";
import { availability } from "./slots.ts";

function parse(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !("accountId" in value) || value.accountId !== "demo" ||
      !("month" in value) || typeof value.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)) {
    throw new Error("Expected the demo account and a month in YYYY-MM format");
  }
  return { accountId: "demo", month: value.month };
}

async function* chunks(month: string, signal: AbortSignal) {
  for (const chunk of availability(month)) {
    // Let cancellation arrive even if the sink can keep up with the producer.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal.throwIfAborted();
    yield chunk;
  }
}

export default defineJob({
  name: "report",
  timeoutSeconds: 120,
  maxAttempts: 1,
  input: { parse },
  async run({ month }, ctx) {
    ctx.signal.throwIfAborted();
    const file = await ctx.artifacts.put("report.csv", chunks(month, ctx.signal), "text/csv");
    ctx.signal.throwIfAborted();
    return { artifactId: file.id };
  },
});
