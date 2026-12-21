# Primitive TypeScript SDK

Return a durable run ID from a server route and let the user collect their report later. This TypeScript SDK targets Node 24. Keep the API key in a server secret store. Use one project and environment, with `read,run` only. Use a separately authorized CLI session for deployment.

## Try it without credentials

Use Node 24.20+ on the 24.x line. The SDK has no runtime dependencies. The tests use a local HTTP server and synthetic data.

```sh
git clone https://github.com/primitivesystemsdev/typescript-sdk.git
cd typescript-sdk
npm test
```

The first submission loses its reply. Check that the client sends the same key and body on retry and rejects a corrupted download. For an interactive example with two browser sessions and persistent receipts, see [Next.js background jobs](https://github.com/primitivesystemsdev/nextjs-background-jobs).

## Install in an application

For the [public npm package](https://www.npmjs.com/package/@primitivesystemsdev/sdk), install the SDK on the server and use the imports below.

```sh
npm install --ignore-scripts --save-exact @primitivesystemsdev/sdk@0.2.0
```

The [signed installation guide](https://primitivesystems.dev/docs/install) covers the CLI and an alternative SDK archive. The archive uses `@primitivesystems/sdk`. If your app uses the signed archive, keep that import path and its lockfile checks. Choose one distribution per app. To migrate to npm, replace the SDK dependency and its imports together.

Both distributions contain identical 0.2.0 runtime and declaration files. The package metadata, license and README differ. This [MIT license](LICENSE) covers the public SDK. The CLI and hosted service have separate terms.

## Submit from your backend

Deploy a job named report with the CLI first. Set `JOBS_API_URL` to the exact origin and `JOBS_API_KEY` only on the server. Use a unique request ID per user action. Persist it before submission so a restart can reuse the original key and input.

```js
import { Jobs } from "@primitivesystemsdev/sdk"
const jobs = new Jobs({ apiKey: process.env.JOBS_API_KEY })
const receipt = await jobs.runs.create("report", {
  input: { accountId: "demo", month: "2026-11" },
  idempotencyKey: "report-demo-01"
})
// Save receipt.id against the authenticated owner's request.
// Respond now with Response.json({ runId: receipt.id }, { status: 202 }).
```

The server deduplicates requests with the same key and input. An input change requires a different key. Repeating an interrupted request with its original key is distinct from a replay, which starts another billed run. A network error can leave the original outcome unknown.

After checking application ownership of the requested run, poll `jobs.runs.get(id)` or wait outside the web request with `jobs.runs.wait(id, {timeoutMs: 30000})`. A `PENDING` error leaves the job intact. Handle failed, timed-out and cancelled states before downloading anything. Inspect attempts, usage, progress or `jobs.runs.logs(id)`. Use `jobs.artifacts.downloadVerified(run.artifacts[0])` to check the file length and SHA-256, then force a private attachment with a safe filename. `jobs.runs.verify(id)` checks platform completion, evidence and every promoted file. It cannot establish external delivery.

Call `await jobs.usage()` for workspace seconds, remaining project budget and current execution limits, including concurrency. Capacity can change. A queued run reserves capacity for the maximum attempts. At settlement, inspect `run.usage` for the reservation, used and released seconds and `run.costMicroUsd` for actual compute credit consumed. `run.queueMs` measures time to initial scheduling and `run.executionMs` sums measured attempts. Either can be null before measurement. A launched attempt has a 60-second billing minimum. CLI deployment authorization stays separate from the application key.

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
