import { readFile } from "node:fs/promises";
import { requestJob } from "./first-job/client.mjs";
import { parseForecastInput } from "./jobs/demand.ts";

// Reject bad forecasts before they can hold up the oldest pending request.
// Keep the original bytes so a retry can recover the same receipt.
export async function requestForecast(id: string, bytes: Buffer) {
  try {
    parseForecastInput(JSON.parse(bytes.toString("utf8")));
  } catch (error) {
    const reason = error instanceof RangeError ? error.message : "Check the forecast JSON and fields.";
    return { ok: false, outcome: "invalid_input", reason } as const;
  }
  return requestJob(id, bytes);
}

if (import.meta.main) {
  const [id, ...extra] = process.argv.slice(2);
  if (!id || extra.length) throw new Error("Use node request.mts FORECAST_ID");
  const bytes = await readFile(new URL("./input.json", import.meta.url));
  const reply = await requestForecast(id, bytes);
  if (reply.ok) {
    console.log(JSON.stringify(reply.receipt));
  } else if (reply.outcome === "invalid_input") {
    console.error(reply.reason);
    process.exitCode = 1;
  } else {
    console.error(reply.outcome === "unknown"
      ? "Check the saved status. Retry only with the original ID and input bytes."
      : "Request not started. Check the ID and input size.");
    process.exitCode = 1;
  }
}
