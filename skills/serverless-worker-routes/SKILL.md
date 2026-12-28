---
name: serverless-worker-routes
description: Add the first long-running job to a serverless TypeScript app with an approval POST and a status GET. Use when work outlasts a request and needs saved approval, cost review, duplicate protection or recovery from a lost reply.
license: MIT
---

# Add approval and status routes

## 1. Check the request

If a request might already have started, read its saved state first. Look up the record by authenticated owner and app request ID. Check a known run by its saved ID. With no receipt, keep the outcome unresolved and reconcile from trusted records. A trial cannot recover an earlier run.

For a new worker, find the slow calculation. Check the measured duration, deadline, input size, imports, host, database and existing queue.

## 2. Choose where the job runs

Keep fast work in the request. For longer work, use the first option that fits.

1. **Existing worker.** Use it if it meets the deadline.
2. **One persistent server.** [Save requests in SQLite](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/README.md#finish-after-the-app-exits) on private, durable disk and run a separate worker process. A worker thread stops with the app and loses unfinished work.
3. **Serverless, temporary disk, no worker.** Consider a hosted Primitive job for a bounded, pure TypeScript calculation with small JSON input. It has no outbound network access. Choose another runtime for live databases, external APIs or native binaries.

The steps below cover only option 3.

## 3. Run the fixture

On macOS or Linux, use Git and Node 24.24+ on 24.x or 26.15.1+ on 26.x. Only the checkout needs network access. The tests need no account, dependency install or key.

```sh
scratch=$(mktemp -d) && cd "$scratch" &&
git clone --no-checkout https://github.com/primitivesystemsdev/typescript-sdk.git sdk &&
cd sdk &&
git checkout --detach 785d27e3d4d99276487f76ef59581c2dcd40726b
```

Review `examples/check-routes.sh`, the tests it runs, both handlers and `examples/forecast/jobs/demand.ts`. Then run this from the checkout root.

```sh
sh examples/check-routes.sh
```

Expect 41 passing tests. Simultaneous approvals create one run. After reopening, the owner reads 199 units and another owner gets a 404. A lost reply stays `submission_unknown` with no second send. An over-budget quote or a short balance blocks approval. HTTP is simulated.

## 4. Save requests in the app

Existing files? Skip installation and [keep saved requests](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/next.md#keep-your-existing-files).

Use npm 11 and shadcn 4.24.1 in a clean TypeScript project without the SDK. If `components.json` has `"tsx": false`, use a private demo with `"tsx": true` to keep `demand.ts`. Leave the app unchanged.

In MCP, search for `forecast` in `primitivesystemsdev/typescript-sdk#7be977238425be2fa5eb7e381ed07a56724c5ade`. Keep these pins. Preview one item with `--dry-run`. Require no conflicts and only `@primitivesystemsdev/sdk@0.2.4` as a new dependency. Install only with permission.

**Next.js 16 App Router** with React 19, sign-in and PostgreSQL. [Install and test](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/next.md#add-the-example) `primitivesystemsdev/typescript-sdk/forecast-nextjs#7be977238425be2fa5eb7e381ed07a56724c5ade`. Expect 18 files and 38 passes from `node --test examples/primitive-forecast/*.test.mts`. The two shops give 300 and 370 units at p90 offline. Follow the same guide to connect the server and read-only view. Skip other installs.

**Other TypeScript apps.** In both [shadcn commands](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/routes.md#add-the-example-with-shadcn), use `primitivesystemsdev/typescript-sdk/forecast-postgres#7be977238425be2fa5eb7e381ed07a56724c5ade` in place of the routes item. Expect nine files. Run `node --test examples/primitive-forecast/forecast-routes.test.mts` and expect four passes.

**Without shadcn.** In a clean project, review the dependencies and lockfile, add `@primitivesystemsdev/sdk@0.2.4` and copy the `forecast-routes` and `forecast-postgres` files to their `registry.json` targets. Leave existing SDK installs and files alone. Run the four route tests.

Follow the [PostgreSQL store](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/postgres.md) to review and apply the SQL in an empty, disposable database, run its two-connection check and save the `forecastApp` adapter. For another durable database, implement `pending`, `claim`, `record` and `find` to the same rules. `claim` must atomically recheck approval and commit `submission_unknown` before sending.

## 5. Review, approve and read

The Next.js item includes the review. Add any missing `examples/forecast-proposal.mts` and `examples/forecast-review.mts` from the checkout beside `forecast-submit.mts`. If review or submit lacks `forecastShortfalls`, compare all three with the [checked source](https://github.com/primitivesystemsdev/typescript-sdk/blob/785d27e3d4d99276487f76ef59581c2dcd40726b/examples/forecast/review.md#add-the-review-to-your-app) and update them together. Keep existing IDs, permissions and credit limits.

Two 120-second attempts with 60 seconds of overhead each need 360 seconds. Check workspace credit and remaining project budget before saving and again before claiming. These checks reserve nothing. A shortfall stops review with `quote_rejected` or approval with `review_required`. Stop on missing usage (`unavailable`). Reading a saved result needs no new credit.

Take the owner from the session and check permission on every request.

1. `createForecastReview` saves a proposal under a server-issued ID. Show its destination, version, escaped input, limits, cost, maximum credit and the shared cap.
2. After confirmation, `POST /forecasts/:id/approve` calls `approve(owner, id)`. Block cross-site requests. In the Next.js app the path starts with `/api`. A 202 means the receipt is saved. The job can still be running.
3. In a fresh request, `GET /forecasts/:id` calls `status(owner, id)`. Add the same `/api` prefix in Next.js. Back off while it runs and stop on a terminal state. Show `p90` only on `succeeded`.

Check the same ID by GET even if the POST reply was lost. A `pending_approval` may still be in flight. Recheck and wait for expiry before a new review. Leave `submission_unknown` unresolved until a trusted receipt settles it. Never resubmit automatically. A new run needs a separate decision and can cost credit.

Run the included route tests before adapting the example. Then replace the sample calculation, parser, job name, limits, output checks and tests together. Compare local results with the original route and confirm another owner gets a 404 before any service call.

## 6. Keep hosted calls separate

A live review needs a deployed version. Confirm permission before any hosted call, including a quote. Start with `jobs.me()` and confirm workspace, project, environment and scopes. Use server keys with `read` for quotes and status and `read,run` for submission. Set `retries: 0`. Deployment and submission each need the owner's approval of the version, input, destination, limits and current cost. Version and price can change after the checks. Stop if either must be fixed.

To back out, stop new submissions. Keep the read route and receipts until all requests are accounted for. Restore the earlier path for new work only if it can still meet the deadline.
