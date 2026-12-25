---
name: serverless-worker-routes
description: Build an approval POST and a status GET for a TypeScript background worker. Use when a serverless route needs to return HTTP 202, let the owner check a result from another device and handle duplicate approvals or a lost receipt.
license: MIT
---

# Add approval and status routes

## 1. Check the request

If a request might already have started, read its saved state first. Look up the record by authenticated owner and app request ID. Check a known run by its saved ID. With no receipt, keep the outcome unresolved and reconcile from trusted records. A trial cannot recover an earlier run.

For a new worker, find the slow calculation. Check the measured duration, deadline, input size, imports, host, database and existing queue.

## 2. Choose where the job runs

Keep fast work in the request. For longer work, use the first option that fits.

1. **Existing worker.** Use it if it meets the deadline.
2. **One persistent server.** [Save requests in SQLite](https://github.com/primitivesystemsdev/typescript-sdk/blob/a77904ff9384ccffca8ff2507115093c26dc7efb/examples/forecast/README.md#finish-after-the-app-exits) on private, durable disk and run a separate worker process. A worker thread stops with the app and loses unfinished work.
3. **Serverless, temporary disk, no worker.** Consider a hosted Primitive job for a bounded, pure TypeScript calculation with small JSON input. It has no outbound network access. Choose another runtime for live databases, external APIs or native binaries.

For options 1 and 2, build and test there. The steps below cover option 3.

## 3. Try the routes locally

On macOS or Linux, use Git and Node 24.24+ on 24.x. Only the checkout needs network access. The test needs no account, dependency install or key.

```sh
scratch=$(mktemp -d) && cd "$scratch" &&
git clone --no-checkout https://github.com/primitivesystemsdev/typescript-sdk.git sdk &&
cd sdk &&
git checkout --detach a77904ff9384ccffca8ff2507115093c26dc7efb
```

Review `examples/check-routes.sh`, `examples/forecast-routes.test.mts`, the two handlers below and `examples/forecast/jobs/demand.ts`. Then run this from the checkout root.

```sh
sh examples/check-routes.sh
```

Expect two passing tests. Simultaneous approvals create one run. After reopening, the owner reads 199 units. A lost reply stays `submission_unknown` with no second send. The calculation runs locally with simulated HTTP.

## 4. Adapt the two routes

Follow the [pinned route guide](https://github.com/primitivesystemsdev/typescript-sdk/blob/a77904ff9384ccffca8ff2507115093c26dc7efb/examples/forecast/routes.md). Keep its relative file layout. Check existing dependencies and the lockfile before adding `@primitivesystemsdev/sdk@0.2.3`.

- `POST /forecasts/:id/approve` calls `submitForecast` in `examples/forecast-submit.mts`. Return 202 only after the matching receipt is saved.
- `GET /forecasts/:id` calls `readForecast` in `examples/forecast-status.mts`. Read once, verify the job, version, completion and output before showing the result.

Use a server-issued, unique request ID. Bind the approved input, target and estimate to that ID. Implement `pending`, `claim`, `record` and `find` in the app's durable database. `claim` must atomically commit `submission_unknown` before sending. Take the owner from the session, protect the POST against cross-site requests and keep keys on the server.

Replace the sample calculation, parser, job name, limits and output checks together. Compare local results with the original route. Repeat the two tests in the app and confirm another owner sees a 404 before any service call.

## 5. Keep hosted calls separate

Confirm permission before any hosted call. Start with `jobs.me()` and confirm workspace, project, environment and scopes. Use server keys with `read` for status and `read,run` for submission. Set `retries: 0`. Deployment and submission each need the owner's approval of the version, input, destination, limits and current cost. Version and price can change after the checks. Stop if either must be fixed.

Never resubmit automatically. A new run needs a separate decision and can cost credit.

To back out, stop new submissions. Keep the read route and existing receipts until all requests are accounted for. Restore the earlier path for new work only if it can still meet the deadline.
