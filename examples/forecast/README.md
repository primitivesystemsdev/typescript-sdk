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

## Check a report before changing your app

From `examples/forecast/` in a reviewed checkout, use Node 24.24+ on 24.x
on macOS or Linux. Both checks use the checkout’s SDK in temporary folders.
Keep your app’s npm or signed archive imports unchanged.

```sh
sh ../check-report.sh && sh ../check-routes.sh
```

- **CSV export.** Expect a 424,052-byte match. Then [compare your own CSV](../report/README.md#try-your-own-calculation).
- **Next.js.** The [route tests](routes.md#run-it-offline) simulate HTTP.
  Concurrent approvals create one run. A lost reply stays unresolved.
  Already have the SDK? Preview the [App Router example](next.md#add-the-example)
  in a [separate project](shadcn.md#start-in-a-private-demo-folder).

## Try a CSV of weekly totals

[Try the weekly planner](https://primitive-stockroom.vercel.app/weekly/) with
the sample or your own totals. That page runs the calculation in your tab.
The CSV stays on your device. As a check, try four weeks with 180 units
available. A target of 199 leaves a gap of 19.

In this folder, with Node 24.24+ on 24.x, run the [sample CSV](weeks.csv).
No packages, account or network connection are needed.

```sh
node weekly-counts.mts weeks.csv --forecast
node weekly-counts.mts weeks.csv --horizon 10 --forecast
node --test weekly-counts.test.mts
```

The four-week p90 is **199 units**. Ten weeks gives **484 units**. The
[converter](weekly-counts.mts) checks the weeks, then passes the counts
to the same worker thread as `node local.ts`.

Replace `weeks.csv` in the command with a path to a private file outside
this checkout. Use the exact header `week,units`. Include 4–520 completed
weeks, oldest first, with consecutive Mondays in years 0001–9999
and whole counts from 0 to 1,000,000. Use UTF-8 without spaces, quotes or
blank rows. Write `0` only for a known zero. A missing week stops the calculation.

To inspect the job input, omit `--forecast`. This prints the counts,
horizon, trials and seed to your terminal. Dates stay out of the job.
Keep the file and output private. Nothing is uploaded.

To accept a CSV in an existing server app, [review the weekly totals](review.md#review-a-weekly-csv).
The owner sees the counts and price before approving a hosted run.

### Prepare a weekly forecast for Jobs

In this folder on macOS or Linux, use Bash or Zsh to save the exact input
that the local worker tested. Choose a new private directory outside the
checkout. For your own case, use a quoted path to a non-sensitive CSV and
the lead time you selected in Stockroom.

```sh
weekly="$(mktemp -d "$HOME/stockroom.XXXXXXXX")" &&
  node weekly-counts.mts weeks.csv --horizon 10 --prepare "$weekly/weekly.json" &&
  printf '%s\n' "$weekly/weekly.json"
```

Expect **484** for the ten-week sample. Keep the printed path and p90.
The JSON file contains the counts and settings. Dates stay out of the job.
Keep both files private. This step runs locally and sends nothing to Jobs.

The directory must belong to you with no group or other access. The command
refuses to replace a file. If it stops early, discard any incomplete output
and start with a fresh folder. The output of `--forecast` and a Stockroom
replay are different formats. Use only the file created by `--prepare`.

[Set up the development job](#run-the-forecast-in-development) from the
checkout root, or [review one run](#review-one-run) if your reviewed
`forecast` version is already active in development.

### Save one request outside the checkout

To continue with SQLite, start here in Bash or Zsh on macOS or Linux.
This copies the caller and calculation into a fresh private directory.
The last command writes the ten-week sample there. Stop if any step fails.

```sh
work="$(mktemp -d "${TMPDIR:-/tmp}/forecast.XXXXXXXX")" &&
  mkdir "$work/jobs" &&
  cp jobs/demand.ts "$work/jobs/" &&
  cp request.mts "$work/" &&
  node weekly-counts.mts weeks.csv --horizon 10 > "$work/input.json" &&
  cd "$work" &&
  pwd -P
```

Keep the printed directory for the next terminal. This is a temporary
demo. For a real worker use a private directory on persistent local disk.
Continue below from the new directory. The job has yet to be queued.

## Finish after the app exits

On Vercel Functions or another host with temporary disk, skip this section.
Keep requests in durable application storage. For a self-contained job,
[check SDK approval and recovery offline](#check-approval-and-read-the-saved-result).

If the app and worker share a private, persistent local disk on one machine,
save the request in SQLite. For this generator use Node 24.24+ on 24.x
and npm 11. Start in this directory or the fresh CSV directory above.
Continue only if `first-job/` does not exist. For an existing queue, keep
the original worker, code and request files and follow its instructions.
Review [the calculation](jobs/demand.ts) first. Both processes load this
code with your normal Node permissions.
npm downloads the generator on first use. Use `input.json` here in place
of the generator's generic sample. The worker runs locally without a key.

```sh
npx --workspaces=false --ignore-scripts --yes @primitivesystemsdev/first-worker@0.28.0 --init --from './jobs/demand.ts#forecast' &&
node request.mts forecast-1
```

[The caller](request.mts) checks `input.json` with the calculation's parser
before saving the original bytes. For example, `"trials": 2` fails before it
can block later work. Close the terminal after saving the request. If the
reply was lost, keep the original files. Back in this directory, check the
ID, job definition and exact input bytes without submitting again.
For the CSV example, return to the directory printed by `pwd -P` first.

```sh
node first-job/worker.mjs confirm forecast-1 < input.json
```

Read the JSON status. Stop on `conflict` or error and check the original
queue and input. A conflict can exit with code zero. On `pending`, run
both lines if no worker is active. On `succeeded`, run just the second.

```sh
node first-job/worker.mjs work-checked forecast-1 < input.json &&
node first-job/worker.mjs result-checked forecast-1 < input.json
```

Expect the same forecast as the local calculation, 199 units at p90 with
the original sample or 484 with the ten-week CSV. Both commands check
the exact input. Use a fresh ID for a different forecast. Keep each
request’s original file and code for later checks.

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

Does your route return a file? [Compare a streaming CSV with your original
export](../report/README.md#use-the-sdk-already-in-your-app) with an existing
`@primitivesystemsdev/sdk` installation.

A new `npm init -y` app can have `"type": "commonjs"`. In that app, Node
can reject the `import` in `forecast.ts` even when the CLI builds the job.
Keep the `.ts` extension for the CLI. Copy [jobs/package.json](jobs/package.json)
too. It makes the job files ES modules while the app stays CommonJS.

Use Node 24.20+ on 24.x or 26.15.1+ on 26.x with npm 11 on macOS or Linux.
Start in a development copy of your app with **no existing `jobs/` path**.
If the versions below conflict with your app, start in a fresh npm project.
From the app root, point `src` at this example in your reviewed SDK checkout.
These commands install the SDK and Zod and update your npm lockfile.

```sh
src=$(cd "/path/to/typescript-sdk/examples/forecast" && pwd) &&
  mkdir jobs &&
  cp "$src/jobs/package.json" "$src/jobs/demand.ts" \
    "$src/jobs/forecast.ts" "$src/jobs/forecast.json" jobs/ &&
  npm install --ignore-scripts --save-exact @primitivesystemsdev/sdk@0.2.4 zod@4.6.7 &&
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import job from "./jobs/forecast.ts";
    const input = job.input.parse(JSON.parse(readFileSync(0, "utf8")));
    console.log(await job.run(input, { signal: AbortSignal.timeout(5000) }));
  ' < "$src/input.json"
```

If an earlier install stopped at `EBADENGINE` for SDK 0.2.3, it may have
already copied the four job files. Compare them with the reviewed originals
in `$src/jobs`. Only if all four match, keep `jobs/` and resume at
`npm install` in the same shell with `src` still set.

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

On Deno, [check a saved forecast](deno/README.md) with one GET and
compare all six values against the approved input.
In [Fresh 2](deno/README.md#return-from-another-device-with-fresh-2), let the
signed-in owner reopen the same request on a second device.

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

## Run the forecast in development

Use the same [forecast](jobs/forecast.ts) and [synthetic input](input.json)
as the local test. You can stop after the preview. **Submitting a run
reserves workspace credit.** Keep keys, device codes and IDs private.

### Check the project and bundle

From the SDK checkout root on macOS or Linux, use Node 24.24+ on 24.x and
npm 11. Run each step separately. Stop on any failed check.

```sh
cd examples/forecast &&
  npm ci --ignore-scripts &&
  npm test
```

Stay in this directory. [Install and verify CLI 0.2.0](https://primitivesystems.dev/docs/install)
in a separate project. Skip `init` because this folder already has a job.

[Sign up](https://primitivesystems.dev/signup), verify your email and create a
[project](https://primitivesystems.dev/console). Select development. In Settings,
check eligibility, available credit and the workspace and project IDs. Stop
if `forecast` is already in use.

In a private shell, replace the CLI path and `PROJECT_ID`. Use a fresh
[CLI profile](https://primitivesystems.dev/docs/cli) with only read and deploy access.

```sh
unset JOBS_API_KEY JOBS_WEB_URL
cli=/absolute/path/to/node_modules/.bin/primitivectl
export JOBS_API_URL=https://primitivesystems.dev JOBS_PROJECT_ID=PROJECT_ID
"$cli" login --profile forecast-upload --project "$JOBS_PROJECT_ID" --environment development --scopes read,deploy --json
```

A pending login exits 1. Open the returned `verificationUrl` at
`https://primitivesystems.dev/device`. Check the project, environment and
scopes. Approve only your own `userCode`, then replace `OP_ID` below with
the returned `operationId`.

```sh
"$cli" resume OP_ID --profile forecast-upload --wait 90 --json
```

If the status is still `pending` (exit 1), repeat the same resume command.
Stop on denial or expiry (exit 3). Only after `approved` (exit 0), check
the connected account.

```sh
"$cli" doctor --connect --profile forecast-upload --project "$JOBS_PROJECT_ID" --environment development --json
```

Confirm the workspace, project and development environment. Check that
the scopes are exactly `read` and `deploy`. Use the grant expiry from the
approved resume response.

```sh
"$cli" validate jobs/forecast.ts --profile forecast-upload --project "$JOBS_PROJECT_ID" --environment development --json &&
  "$cli" deploy --dry-run jobs/forecast.ts --profile forecast-upload --project "$JOBS_PROJECT_ID" --environment development --json
```

Both commands build locally and report `mode: offline`. Ignore the plan ID
and suggested command from `validate`. In the **deploy --dry-run** preview,
check that `target` shows `https://primitivesystems.dev`, your project ID
and `development`. Stop if anything is missing or wrong.

Inspect `files`, the bundle `digest` and the [manifest](jobs/forecast.json).
Expect `forecast`, a 120-second timeout and at most two attempts. The
preview reserves no credit. The estimate covers 360 seconds including
[overhead for each attempt](review.md). Only the bundle, digest, schema
and limits will be uploaded.

### Activate the reviewed version

Only with permission to upload this bundle and change the active version,
replace `DEPLOY_PLAN_ID` with the `planId` from **deploy --dry-run**.
Use the same directory, shell and profile. Preview again if the plan
expires (15 minutes), the grant changes or you edit any files.

```sh
"$cli" deploy --apply DEPLOY_PLAN_ID --profile forecast-upload --project "$JOBS_PROJECT_ID" --environment development --json
```

Expect `status: active`. Save `versionId` and `digest`. In [Jobs](https://primitivesystems.dev/console/jobs),
check that the reviewed version of `forecast` is active in the same project
and environment. Stop on any mismatch or uncertain deployment.

For your SDK target, `baseUrl` is `https://primitivesystems.dev`. Use the IDs
from Settings for `workspaceId` and `projectId`, `development` for `environment`
and the active version ID for `versionId`. Set `maxMicroUsd` from your
app’s budget, in millionths of a US dollar.

To check the active version and estimated hold without a database,
[read its price in the terminal](review.md#check-a-deployed-version-from-the-terminal)
with a separate read-only project key.

### Review one run

Already have a saved app review? [Use that request ID](next.md#check-the-saved-request).
Submitting in Jobs would create a separate run.

In [Jobs](https://primitivesystems.dev/console/jobs), select `forecast`
in development and choose **Open JSON file**.
Select [your checked weekly file](#prepare-a-weekly-forecast-for-jobs)
or `examples/forecast/input.json` for the original four-week sample.
Opening the file uses no credit. Review the input, active version and current reservation.
Submission uses the version active when the service accepts it. Stop if
approval requires a guaranteed version or hard price cap.

Only after the owner approves the spend, submit once. Keep the run ID and
check its version against the deployment. Compare `p90` with the local
result (199 for the original sample). If the reply is lost, check Runs
first and keep the original tab.
[A retry can start a billable run](https://primitivesystems.dev/docs/browser).

### Read a saved run in a fresh terminal

Keep the original input file, run ID and approved version ID together.
If you lost the receipt, stop here and reconcile the request in Runs.
A new submission can cost credit.

From `examples/forecast` in a reviewed checkout, test the
[reader](read-result.mjs) offline with Node 24.24+ on 24.x.

```sh
node --test read-result.test.mjs
```

With permission to read this development project, open a private server
shell. Set `JOBS_WORKSPACE_ID` and `JOBS_PROJECT_ID` from Settings,
`JOBS_FORECAST_RUN` to the saved run ID and `JOBS_FORECAST_VERSION` to
the version approved for that run, even if a newer version is active.
Inject a project key scoped to `read` alone as `JOBS_READ_KEY` through
your secret manager. Keep keys out of commands and chat.

Pass the exact input you submitted. For the original sample, run

```sh
node read-result.mjs --development input.json
```

This uses the checkout’s SDK. The job’s pinned SDK lacks `runs.snapshot`.
The reader checks the account, run and execution evidence with GETs to
`https://primitivesystems.dev`. It prints the six values only when they
match the local calculation. Expect `"p90":199` for the original sample.
The comparison cannot prove which input file was submitted.

Exit 1 means check the same run later. On exit 2, check the target,
saved receipt and result availability in Jobs. Keep any saved copy if
the hosted output has expired.

### Compare all six values

Two results can agree on the stock target and disagree on the median.
From `examples/forecast`, try the ten-week sample offline in Bash or Zsh.
You need Node 24.24+ on 24.x.

```sh
pair="$(mktemp -d "$HOME/comparison.XXXXXXXX")" &&
  node weekly-counts.mts weeks.csv --horizon 10 --prepare "$pair/input.json" > "$pair/result.json" &&
  node compare-result.mts "$pair/input.json" "$pair/result.json"
```

Expect **All six values match the local calculation.** The [comparison](compare-result.mts)
checks the horizon, trial count, mean, p10, p50 and p90. The sample uses
the same calculation for both steps.

For a completed run, first check the project, environment, run ID and
version in Jobs. Keep the original input. Copy only the six-field result
object into a new private file. Pass the original input and that file to
`node compare-result.mts` in that order. Both files must be UTF-8 JSON
without a byte order mark or repeated keys, up to 64 KiB each.

A match checks the numbers. It can’t identify which run produced them.
Exit code 3 means a value differs. Code 2 means to check the files and
arguments. Keep the receipt and investigate before submitting another job.
