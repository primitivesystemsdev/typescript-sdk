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

## Finish after the app exits

On Vercel Functions or another host with temporary disk, skip this section.
Keep requests in durable application storage. For a self-contained job,
[check SDK approval and recovery offline](#check-approval-and-read-the-saved-result).

If the app and worker share a private, persistent local disk on one machine,
save the request in SQLite. For this generator use Node 24.24+ on 24.x
and npm 11. Start in this directory with no `first-job/` folder.
Review [the calculation](jobs/demand.ts) first. Both processes load this
code with your normal Node permissions.
npm downloads the generator on first use. Use `input.json` here in place
of the generator's generic sample. The worker runs locally without a key.

```sh
npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.11.0 --init --from './jobs/demand.ts#forecast' &&
node request.mts forecast-1
```

[The caller](request.mts) checks `input.json` with the calculation's parser
before saving the original bytes. For example, `"trials": 2` fails before it
can block later work. Close the terminal after saving the request. If the
reply was lost, keep the original files. Back in this directory, check the
ID, job definition and exact input bytes without submitting again.

```sh
node first-job/worker.mjs confirm forecast-1 < input.json
```

Read the JSON status. Stop on `conflict` or error and check the original
queue and input. A conflict can exit with code zero. On `pending`, run
both lines if no worker is active. On `succeeded`, run just the second.

```sh
node first-job/worker.mjs work-next --id forecast-1 &&
node first-job/worker.mjs result forecast-1
```

Expect the same forecast as `node local.ts`. Use a fresh ID for a different
forecast. Keep the code and input unchanged until the request finishes.
For a queue created with 0.4.0, keep its worker and use the original
`node request.mts forecast-1` to retry an approved request with the same
input. That version has no `confirm` command.

## Check the SDK job locally

For a hosted worker, keep the calculation and change the entry point.
[forecast.ts](jobs/forecast.ts) uses `defineJob`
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

## Run the job in a CommonJS app

A new `npm init -y` app can have `"type": "commonjs"`. In that app, Node
can reject the `import` in `forecast.ts` even when the CLI builds the job.
Keep the `.ts` extension for the CLI. Copy [jobs/package.json](jobs/package.json)
too. It makes the job files ES modules while the app stays CommonJS.

Use a development copy of your app with **no existing `jobs/` path**.
If the versions below conflict with your app, start in a fresh npm project.
Run from its root on macOS or Linux. Point `src` at this example in your
reviewed SDK checkout. These commands add the published SDK and Zod to
your app and update its npm lockfile.

```sh
src=$(cd "/path/to/typescript-sdk/examples/forecast" && pwd) &&
  mkdir jobs &&
  cp "$src/jobs/package.json" "$src/jobs/demand.ts" \
    "$src/jobs/forecast.ts" "$src/jobs/forecast.json" jobs/ &&
  npm install --ignore-scripts --save-exact @primitivesystemsdev/sdk@0.2.3 zod@4.6.7 &&
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import job from "./jobs/forecast.ts";
    const input = job.input.parse(JSON.parse(readFileSync(0, "utf8")));
    console.log(await job.run(input, { signal: AbortSignal.timeout(5000) }));
  ' < "$src/input.json"
```

Expect `p90: 199` with the original sample. This forecast only uses the
cancellation signal from the job context. It runs locally without a key.
For the optional bundle check below, install the pinned build tool in
the app root first.

```sh
npm install --ignore-scripts --save-dev --save-exact esbuild@0.28.2
```

## Check approval and read the saved result

Building a serverless app? [Try the two TypeScript routes](routes.md) to
return 202 after saving a receipt and check the result from another device.
The smaller example below covers one approval at a time.

To try the SDK in this checkout on macOS or Linux, run the following from
`examples/forecast`. The [runner](../check-approval.sh) copies the SDK and
test into a temporary app. The tests simulate HTTP and use SQLite only for
local test data. No install, credentials or deployment are needed.

```sh
sh ../check-approval.sh
```

To test an app where you installed SDK 0.2.3, save
[approved-forecast.test.mts](../approved-forecast.test.mts) beside the app’s
`package.json`. Run this from that directory. The test uses SQLite and
simulated HTTP, with no key or deployment.

```sh
node --test approved-forecast.test.mts
```

After reopening SQLite, `check` returns a status string or `{ p90: 199 }` for
the original sample. If approval lost its reply, the request stays
`submission_unknown`. Reconcile it before considering another submission.

The [Jobs API](https://primitivesystems.dev/openapi.json) lists the 200 newest
non-retired versions. Stop if the approved version isn't visible as active.
The API submits by job name, so a change between the check and submission
can still cost credit. Check the version again on the receipt.

## Check the bundle before you deploy

The example pins esbuild 0.28.2 because the CLI looks for the build tool
in the app. For this optional check, use npm 11 on macOS or Linux. Keep the
[verified 0.2.0 CLI](https://primitivesystems.dev/docs/install) in a separate
project and use its full path. From the directory containing `jobs/`, run

```sh
/path/to/tool/node_modules/.bin/primitivectl validate jobs/forecast.ts --json
```

Look for `status` set to `preview` and `mode` set to `offline`. Check that the
file list includes `jobs/demand.ts` and the npm SDK. The preview builds the
job without submitting it. Stop at the preview for this local check.
The tests above check the calculation.
