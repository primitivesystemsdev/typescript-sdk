import { Worker } from "node:worker_threads";
import type { ForecastInput, ForecastResult } from "./jobs/demand.ts";

// One worker per call. Wait for a clean exit so a crash cannot report success.
export function runForecast(input: ForecastInput): Promise<ForecastResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { workerData: input });
    let result: ForecastResult | undefined;
    worker.once("message", (value: ForecastResult) => { result = value; });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0 || !result) {
        reject(new Error(`Forecast worker exited without a usable result (code ${code})`));
      } else {
        resolve(result);
      }
    });
  });
}

if (import.meta.main) {
  const { default: sample } = await import("./input.json", { with: { type: "json" } });
  console.log(JSON.stringify(await runForecast(sample)));
}
