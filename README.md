# Primitive TypeScript SDK

Return a durable run ID from a server route and let the user collect their report later. Use Node 24.20.0 or later on 24.x, or Node 26.15.1 or later on 26.x. Keep the API key in a server secret store. Use one project and environment, with `read,run` only. Deploy separately with the console or CLI.

**Does your CSV export time out?** [Download the offline example](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/sdk-report.zip) and verify its [SHA-256](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/SHA256SUMS). Extract outside your app, review the code and run `node save.mjs` in `sdk-report/` to save 21,504 synthetic rows in `report.csv`. No install or account needed. Use Node 24.24+ on 24.x or 26.15.1+ on 26.x. [Compare your own export](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/report#try-your-own-calculation).

**Adding your first background job to Next.js?** [Preview the 18 files with shadcn](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/next.md#add-the-example) and run 38 tests offline. Already installed? [Compare four weeks of demand](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/next.md#forecast-four-weeks-of-sales) without an account. The example saves an approved forecast in PostgreSQL so the owner can check it from another device. The installer leaves your routes and database alone.

**Checking a saved result?** [Read the run once and verify that snapshot](#how-do-i-check-the-same-result-i-just-read) with SDK 0.2.3 or later.

**Serving a report from a TypeScript route?** Version 0.2.2 fixes the types for `new Response(bytes)` and `new Blob([bytes])` after a download. An app using 0.2.1 can upgrade without changing its request or retry logic.

**Upgrading from 0.2.0?** Save a request key before calling `runs.create` or `runs.replay`. [A retry after a lost response](#what-can-i-do-after-a-lost-response) can start a second billable run if your application calls again without the same key. Version 0.2.1 changes the retry hint for uncertain submissions and [checks history filters before sending](#can-i-find-a-run-by-submission-key).

## Try it without credentials

Run a forecast in a worker thread on either supported Node version.
The example lives in the repository. No npm install or API key is needed.

```sh
git clone https://github.com/primitivesystemsdev/typescript-sdk.git
cd typescript-sdk
node examples/forecast/local.ts
```

Expect `"p90":199`. [Try the same forecast with your own weekly totals in the browser](https://primitive-stockroom.vercel.app/weekly/) or [run a CSV locally](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/forecast#try-a-csv-of-weekly-totals).

Want to see what the owner would approve? Run `sh examples/preview-forecast.sh` from the checkout for a [sample quote](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/review.md#try-it-offline). It uses fictional prices and sends no request. Already deployed the development job? [Read the current price](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/review.md#check-a-deployed-version-from-the-terminal) with a read-only key before setting up a database.

The thread stops when the app exits. To keep the request, choose where the worker runs.

- **One server with persistent disk** · [Save the forecast in SQLite](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/forecast#finish-after-the-app-exits) and finish it in another process.
- **Serverless app** · [Return 202 and check the forecast from another device](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/routes.md). Run `sh examples/check-routes.sh` from this checkout on macOS or Linux. Two approvals race, one job starts and the app reads the result after reopening. The tests use simulated HTTP and temporary SQLite.
- **Next.js App Router** · [Approve a forecast and check it after signing in on another device](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/next.md) with PostgreSQL and Better Auth.

[Compare three forecast examples with shadcn MCP](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/shadcn.md) in a private demo folder or [preview the project skill and routes](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/forecast/routes.md#try-it-in-an-existing-project) in an existing app.

[Run the same forecast in development](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/forecast#run-the-forecast-in-development). Preview the bundle, activate a reviewed version and check the credit reservation in the console before submitting.

The SDK has no runtime dependencies. Run `npm test` from the repository root to exercise it against a local HTTP server and synthetic data.
The first submission loses its reply. Check that the client sends the same key and body on retry and rejects a corrupted download. A second test shows why a single matching run cannot recover a lost receipt. For an interactive example with two browser sessions and persistent receipts, see [Next.js background jobs](https://github.com/primitivesystemsdev/nextjs-background-jobs).

## Add a private CSV recovery test to an existing Node app

What happens if the worker accepts a report and the app never gets the run ID? Try this in a standalone npm project on macOS or Linux with npm 11 and Git. Use Node 24.20+ on 24.x or 26.15.1+ on 26.x. You can use a plain Node project without React, a shadcn configuration or a Primitive account.

Review the [GitHub registry item](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/registry.json), [server helpers](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/report-file.mjs) and [test](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/report-recovery.test.mjs) first. Start with a clean working tree, no existing Primitive dependency and an unused `examples/primitive-report/` path. The command installs the SDK version pinned in `registry.json`, updates the npm manifest and lockfile and copies the two files and MIT license.

```sh
npm_config_ignore_scripts=true npm_config_save_exact=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add primitivesystemsdev/typescript-sdk/report-recovery --yes &&
node --test examples/primitive-report/report-recovery.test.mjs
```

The [shadcn CLI](https://ui.shadcn.com/docs/registry/github) reads the default branch. To use a reviewed revision, append `#` and its full commit SHA to `report-recovery`. Installation needs network access. Both tests run locally with temporary SQLite storage and a simulated Jobs API on loopback.

The first app process loses the reply. The second reuses the saved input and key to recover the HTTP 202 receipt. A third reads the saved ID without submitting again. The test denies a second owner, selects the CSV after an unrelated file and rejects changed bytes of the same length.

Use `submitReport` and `readReport` from `examples/primitive-report/report-file.mjs` on your server. Supply your own authorization and durable request storage. The test allows a new execution if the first request never arrived. [Check that recovery is still authorized](#what-can-i-do-after-a-lost-response) before repeating a real submission.

### Build the shadcn registry offline

From a reviewed checkout with Node 24.24+ on the 24.x line, run the tests
and build into an empty directory outside the repository.

```sh
node --test scripts/build-registry.test.mjs &&
  out=$(mktemp -d) &&
  node scripts/build-registry.mjs "$out" &&
  printf 'Registry files in %s\n' "$out"
```

The build copies `registry.json` unchanged. The four sibling JSON files
include the source for `report-recovery`, `forecast-routes`,
`forecast-postgres` and `forecast-nextjs`. Compare `SHA256SUMS` between
builds. If you host these files, serve them together in the same directory.
Installing an item needs npm access. The PostgreSQL and Next.js items also
use pinned dependencies from GitHub.

The builder reads the files listed in `scripts/registry-sources.sha256`.
After an intentional change, review the changed bytes and update the
matching SHA-256 line. Check the file counts, targets and dependencies in
`scripts/build-registry.mjs` when changing the registry layout.

## Install in an application

For the [public npm package](https://www.npmjs.com/package/@primitivesystemsdev/sdk), install the SDK on the server and use the imports below. Version 0.2.5 keeps the HTTP status and sets `JobsError.code` to `BAD_RESPONSE` if a gateway returns an error without a string code and message. For a failed download, keep the original run ID.

```sh
npm install --ignore-scripts --save-exact @primitivesystemsdev/sdk@0.2.5
```

**Try a CSV worker with the SDK you just installed.** Use macOS or Linux with Node 24.24+ on 24.x or 26.15.1+ on 26.x. Extract the [source ZIP](https://github.com/primitivesystemsdev/typescript-sdk/archive/aa9bcba402097f3b7e367b517de3b19350cc0130.zip) outside your app. Set `src` to the extracted folder’s absolute path. From your development app, review and run the [copy and check commands](https://github.com/primitivesystemsdev/typescript-sdk/blob/aa9bcba402097f3b7e367b517de3b19350cc0130/examples/report/README.md#use-the-sdk-already-in-your-app). They create `report-check/` and test the worker locally. Expect three passing tests and `Local match: report.csv, 424052 bytes. Nothing uploaded.` No API key needed.

**Writing your first worker in a CommonJS app?** [Run the forecast job locally](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/forecast#run-the-job-in-a-commonjs-app) without changing the app’s package type. Keep the entry at `jobs/NAME.ts` with a matching `jobs/NAME.json` for the CLI. A successful bundle preview alone does not test the local import.

The [signed installation guide](https://primitivesystems.dev/docs/install) covers the CLI and an alternative SDK archive. The archive uses `@primitivesystems/sdk`. If your app uses the signed archive, keep that import path and its lockfile checks. Choose one distribution per app. To migrate to npm, replace the SDK dependency and its imports together.

The signed 0.2.0 archive matches the npm 0.2.0 runtime and declarations. The 0.2.2 runtime is identical to 0.2.1. This [MIT license](LICENSE) covers the public SDK. The CLI and hosted service have separate terms.

## What happens if the chat closes after approval?

In the app where you installed the SDK, review and save [approved-forecast.test.mts](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/approved-forecast.test.mts) with the `.mts` extension.

```sh
node --test approved-forecast.test.mts
```

This runs two tests with the installed SDK, temporary SQLite storage and simulated HTTP. No API key, model, deployment or other dependency is needed. The app records a proposed forecast and waits for the owner. Both tests close and reopen SQLite, then repeat the approval.

| What the app saved | What happens after reopening |
| --- | --- |
| The run ID | One read returns the forecast. The 90th percentile is 199 units. |
| A submission attempt with no reply | The state stays `submission_unknown`. There is no second submission. |

The fixture uses one project, one version and a simulated result. [Run the calculation locally](https://github.com/primitivesystemsdev/typescript-sdk/tree/main/examples/forecast) to check the numbers. In an app, authenticate the owner, bind the approved input, target and cost to the request, and recheck permission before submitting. The [AI SDK example](https://github.com/primitivesystemsdev/examples/tree/909cdc988fdcb1fa21d8e80d7d3a348fad92bd86/ai-sdk-worker) connects these steps to tool approval.

## Can I try the published SDK without the CLI?

Yes. The examples repository requires Node 24.20+ on the 24.x line. Start in a separate directory with npm 11 or 12. This uses the **published SDK** with the actual price comparison job, a local HTTP server and temporary SQLite databases. No project key or credit is needed.

```sh
git clone https://github.com/primitivesystemsdev/examples.git
cd examples
npm install --ignore-scripts --save-exact @primitivesystemsdev/sdk@0.2.5
node --test examples/accept-prices.test.mjs
```

The [first test](https://github.com/primitivesystemsdev/examples/blob/main/examples/accept-prices.test.mjs) drops a reply, reopens the database and recovers the run. It rejects a damaged file before saving the original CSV. Another test repeats an approval while the reply is pending. Both requests use one saved key.

To run that example in a development project, [review the same files in the console](https://github.com/primitivesystemsdev/examples/blob/main/docs/browser-prices.md#review-a-job-without-building-a-bundle) and stop after activation. Follow the [server example](https://github.com/primitivesystemsdev/examples/blob/main/docs/accept-prices.md#connect-the-example-to-a-shop) for `prepared-prices`. Submitting from the console as well can start a second billable run.

## Submit from your backend

Save this JavaScript as `submit.mjs`. The `.mjs` extension lets Node load the import even when `npm init -y` set the project type to `commonjs`. Use `.mts` for a TypeScript caller run directly by Node in the same project.

The snippet below uses a different job named `report`. Deploy and activate it separately. Set `JOBS_API_URL` to the exact origin and `JOBS_API_KEY` only on the server. Use a unique request ID per user action. Persist it before submission so a restart can reuse the original key and input.

```js
import { Jobs } from "@primitivesystemsdev/sdk"
const jobs = new Jobs({ apiKey: process.env.JOBS_API_KEY, retries: 0 })

// Pass the authorized request from your database, including its saved input.
export async function submitReport(request) {
  const { input, idempotencyKey } = request
  if (input === undefined || typeof idempotencyKey !== "string" || !idempotencyKey.trim())
    throw new Error("Missing saved request input or key")
  const receipt = await jobs.runs.create("report", { input, idempotencyKey })
  if (typeof receipt?.id !== "string" || !receipt.id)
    throw new Error("Missing run ID. Keep the original request unresolved.")
  return receipt
}
```

If you restore a request from JSON, check that both the original input and key survived. Omitting the key lets the SDK generate a new one on each call. From this repository, run `node --test --test-name-pattern="README report" sdk.test.mjs` to simulate a lost reply and an incomplete restore offline.

Save the returned receipt ID against the authenticated owner’s request before responding with HTTP 202. The server deduplicates matching requests with the same key and input. An input change requires a different key. Repeating an interrupted request with its original key is distinct from a replay, which starts another billed run. A network error can leave the original outcome unknown.

## What can I do after a lost response?

**A single matching run cannot prove that your request was accepted.** The [loopback test](sdk.test.mjs) drops a response in two synthetic histories. In one, your request created the run. In the other, an earlier request created it. Both return exactly the same page, including the run ID, job, version and timestamp.

| What you know | Next step |
| --- | --- |
| Your application saved the receipt against the authorized request | Use `jobs.runs.get(receipt.id)` in the original project and environment. Check the version and result before delivery. |
| You lost the receipt and a first execution is still approved | Resend the exact stored input and original key to the same origin, workspace, project, environment and job. A matching retained request returns its receipt. If the first submission never arrived, this can start work on the currently active version and consume credit. |
| The deadline passed, the version may no longer be acceptable, or you cannot establish the original scope and request | Keep the request unresolved. Stop automatic resubmission. Reconcile it from a trusted receipt. A new key or a replay can create another billable run. |

**Never resubmit based on a retry hint alone.** If you catch a `JobsError` as `err`, read `err.error.outcome` and `err.error.retryable`. In 0.2.0 you may see `retryable: true` when all replies were lost. The SDK reuses its generated key inside one call. A queue redelivery, restart or second call can generate a different key. Even a rejection on the final attempt cannot rule out earlier acceptance.

Save the original action, scope, input and key together before the first send. For an intentional replay, save the source run ID and a separate key for that action. Use `jobs.runs.replay(sourceId, replayKey)` with the original pair only to recover that replay. Never replay to recover a missing create receipt. Interruption or cancellation of the local wait can also leave acceptance unknown.

SDK versions 0.2.1 through 0.2.5 report `outcome: "unknown"` and `retryable: false` on ambiguous submission errors returned as `JobsError`. A direct rejection with no earlier uncertainty keeps the service hint. The client has no memory of calls made in another process. Persist uncertainty until you reconcile the original request.

SDK versions 0.2.0 through 0.2.5 allow two retries by default. For a single submission attempt, construct the client with `retries: 0` **before** sending. Persist that attempt in your application so a queue retry or restart also respects the limit. This setting does not cancel accepted work or change the job's own retry budget.

### Can I find a run by submission key?

No. `runs.list` searches history. Build a new object with only the [filters](index.d.ts) you need, such as `await jobs.runs.list({ job: "report" })`. Never pass your saved request. In 0.2.0 extra fields can put private inputs or keys in the URL, and passing a `URLSearchParams` object can leave the search unfiltered.

SDK versions 0.2.1 through 0.2.5 accept a plain object with optional string fields `job`, `status`, `cursor`, `from`, `to` and `runId`. Class instances, extra fields (even when set to `undefined`) and non-string values other than `undefined` throw `TypeError` before the request. If you handle validation failures, put the call itself inside `try/catch`.

## Retrieve a result

After checking application ownership of the requested run, poll `jobs.runs.get(id)` or wait outside the web request with `jobs.runs.wait(id, {timeoutMs: 30000})`. A `PENDING` error leaves the job intact. Handle failed, timed-out and cancelled states before downloading anything. Inspect attempts, usage, progress or `jobs.runs.logs(id)`. A successful run can publish several files.

### How do I check the same result I just read?

In 0.2.3 through 0.2.5, use `runs.snapshot` when you need both the output and the
execution evidence. It reads the run once. Keep the snapshot on the server
for this request. Pass the receipt saved for the authorized owner in the
original project and environment.

```ts
async function checkForecast(jobs: Jobs, receipt: Receipt, signal?: AbortSignal) {
  const { run, verify } = await jobs.runs.snapshot(receipt.id, signal)
  if (run.id !== receipt.id || run.job !== receipt.job ||
      run.versionId !== receipt.versionId) throw new Error("Different receipt")
  if (run.status !== "succeeded") return { status: run.status }
  await verify()
  if (run.contentExpiresAt !== undefined &&
      !(Date.parse(run.contentExpiresAt ?? "") > Date.now())) {
    throw new Error("Check the saved copy")
  }
  return { status: run.status, output: run.output }
}
```

Import `Jobs` and `Receipt` as types from `@primitivesystemsdev/sdk`.
`verify()` fetches fresh evidence and checks the original attempts and files.
Editing the returned copy of `run` won't change what gets checked. Keep it
unchanged. Validate the output against your application’s expected result
before using it. A run can be successful even if the calculation is wrong.

For a later status update, read a new snapshot. If you only need evidence,
`await jobs.runs.verify(id)` still returns it without including the output.

### Which file is the report?

If your job returns `{ artifactId: file.id }`, find that exact ID in `run.artifacts`. File order can change. The first entry might be an audit log. A commit receipt identifies a separate write and cannot select the file.

See the [server example](https://github.com/primitivesystemsdev/typescript-sdk/blob/main/examples/report-file.mjs) for a job named `report`. It checks the run, returned ID, name, MIME type and expiry. It then calls `jobs.artifacts.downloadVerified(file)` to check the length and SHA-256 against the selected file’s metadata. For a deterministic CSV, you can also supply an independently computed digest to catch a valid but incorrect report.

Keep the API key on your server. Check ownership on each read and serve the verified bytes as a private, uncached attachment with a fixed filename. Pass the byte view directly to `new Response(bytes, { headers })`. Its `.buffer` can contain unrelated bytes from the same allocation. Stop if the selected file is missing. `jobs.runs.verify(id)` checks platform completion, evidence and available promoted files. It cannot confirm the business result or delivery to the owner.

Call `await jobs.usage()` for workspace seconds, remaining project budget and current execution limits, including concurrency. Capacity can change. A queued run reserves capacity for the maximum attempts. At settlement, inspect `run.usage` for the reservation, used and released seconds and `run.costMicroUsd` for actual compute credit consumed. `run.queueMs` measures time to initial scheduling and `run.executionMs` sums measured attempts. Either can be null before measurement. A launched attempt has a 60-second billing minimum. CLI deployment authorization stays separate from the application key.

### The job succeeded. Why is the file missing?

A run can stay `succeeded` after its files expire. Check the selected file’s `expiresAt` while it is listed. The clock starts when the file is written. The run’s `contentExpiresAt` covers the input, output and progress message. That deadline is measured from completion, so the file can disappear first. Each run keeps the `retentionDays` set at submission. Trial access can end sooner.

If verification reports `UNVERIFIED`, read the original run again. A missing file alone cannot establish expiry. Check any saved copy against the expected contents. Starting another run can use more credit.

SDK versions 0.2.1 through 0.2.5 include both run fields in the TypeScript declarations. When using 0.2.0, the API can return them even though the declarations omit them. Older clients can report a disagreement when both reads omit the selected file.

## Worker contract

Export a `defineJob` definition with a synchronous input parser, timeout, maximum attempts and an async run function. The adjacent JSON manifest controls admission. The server submits JSON only. Use `ctx.signal`, `ctx.log` and `ctx.progress`. `ctx.artifacts.put` accepts strings, byte arrays and async iterables. Every attempt stages its own output. Return the accepted artifact ID in `{artifactId: file.id}`.

When a durable, run-scoped artifact receipt matters, call `await ctx.artifacts.commit(file.id)` before returning. After a failure, restage the same name, content type and bytes. The matching receipt has the same ID with `committed: false`. A mismatch is a permanent conflict. This receipt counts one server-side write only. For a different business effect use the stable run ID with a uniqueness constraint in the authoritative database.

## Signed completion events

Polling remains available without a webhook. For an eligible workspace, register an HTTPS endpoint in Settings, store the displayed signing secret securely and prove control using the specified DNS record. Owners can request another DNS check. Once enabled, delivery can repeat. Redelivery retains the event ID and never restarts the job. The administrative SDK methods require separate owner authority. Ordinary server keys cannot enable webhooks, issue keys or perform billing actions.

Use the original bytes and request headers. Enforce a 4,096-byte limit on the inbound stream before buffering. The helper checks the HMAC-SHA256 over the timestamp, a period and the exact body, with a five-minute freshness window. It then checks the event version, IDs, terminal type and event time.

```js
import { verifyWebhook } from "@primitivesystemsdev/sdk"

export function parseCompletion(rawBytes, headers) {
  return verifyWebhook(rawBytes, headers, process.env.PRIMITIVE_SIGNING_SECRET)
}
```

Reject malformed or stale events without changing state. In one transaction, insert `event.id` with a unique constraint and apply your business action only on a new insert. Respond with 2xx after commit, including for an already recorded event. A delivery failure does not change the run. Never use an event alone to authorize a download. Recheck the current user's ownership and retrieve the artifact using the correct project key.

See [the developer guide](https://primitivesystems.dev/docs) and `index.d.ts` for the complete method signatures. Before removing the SDK, restore your original route, stop new submissions, drain active runs and revoke the application key. Uninstall with `npm remove @primitivesystemsdev/sdk`.
