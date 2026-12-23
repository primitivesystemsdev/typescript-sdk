# Forecast demand in a Node worker

How much capacity will you need over the next four weeks? Start with 12
synthetic weekly counts. A worker thread samples four weeks with replacement,
adds their counts and repeats that 5,000 times.

## Run without installing anything

From this directory, use Node 24.20+ on the 24.x line. No queue, API key or
service is involved.

```sh
node local.ts
node --test local.test.ts
```

```json
{"horizon":4,"trials":5000,"mean":185.32,"p10":171,"p50":185,"p90":199}
```

The median simulated total is 185. At least 90% of these simulated totals
fit within 199 units. These are sample percentiles. Resampling weeks
independently ignores trends and seasonality.

Change the counts in [input.json](input.json) and run again. Keep the seed
fixed for reproducible comparisons. The [calculation](jobs/demand.ts) accepts
4–520 historical counts, a horizon of 1–104 periods and 100–20,000 trials.

To call it from your Node application, import `runForecast` from
[local.ts](local.ts) and await the result. Each call creates one thread.
Use this for occasional work and bound concurrent calls. Thread startup can
cost more than a small forecast. A process exit loses the work.

## Check the SDK job locally

When work needs to outlive the application, keep the calculation and
change the entry point. [forecast.ts](jobs/forecast.ts) uses `defineJob`
from the published SDK 0.2.0 with a strict Zod input and a cancellation
signal. It calls the same calculation directly, without starting a nested
worker.

```sh
npm ci --ignore-scripts
npm test
```

This installs dependencies only in this example. The tests type-check
the TypeScript, compare the job's full input schema and settings with
[forecast.json](jobs/forecast.json), and run the adapter with a local
context against the worker result. They also check invalid inputs and
cancellation. Nothing is submitted or deployed.

## Check the bundle before you deploy

The example pins esbuild 0.28.2 because the CLI looks for the build tool
in the app. For this optional check, use npm 11 on macOS or Linux. Keep the
[verified 0.2.0 CLI](https://primitivesystems.dev/docs/install) in a separate
project and use its full path. From the forecast directory, run

```sh
/path/to/tool/node_modules/.bin/primitivectl validate jobs/forecast.ts --json
```

Look for `status` set to `preview` and `mode` set to `offline`. Check that the
file list includes `jobs/demand.ts` and the npm SDK. The preview builds the
job without submitting it. The tests above check the calculation.
