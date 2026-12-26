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
2. **One persistent server.** [Save requests in SQLite](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/README.md#finish-after-the-app-exits) on private, durable disk and run a separate worker process. A worker thread stops with the app and loses unfinished work.
3. **Serverless, temporary disk, no worker.** Consider a hosted Primitive job for a bounded, pure TypeScript calculation with small JSON input. It has no outbound network access. Choose another runtime for live databases, external APIs or native binaries.

The steps below cover only option 3.

## 3. Run the fixture

On macOS or Linux, use Git and Node 24.24+ on 24.x. Only the checkout needs network access. The tests need no account, dependency install or key.

```sh
scratch=$(mktemp -d) && cd "$scratch" &&
git clone --no-checkout https://github.com/primitivesystemsdev/typescript-sdk.git sdk &&
cd sdk &&
git checkout --detach ef4d9c70baadb54b241151c04c29f0f914de7ae6
```

Review `examples/check-routes.sh`, the tests it runs, both handlers and `examples/forecast/jobs/demand.ts`. Then run this from the checkout root.

```sh
sh examples/check-routes.sh
```

Expect 21 passing tests. Simultaneous approvals create one run. After reopening, the owner reads 199 units and another owner gets a 404. A lost reply stays `submission_unknown` with no second send. A quote over budget stops the review. HTTP is simulated.

## 4. Save requests in the app

**Next.js 16 App Router.** For a clean npm app with shadcn, React 19, sign-in and PostgreSQL, [review the complete example](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/next.md#add-the-example). In a project without the Primitive SDK or forecast files, use shadcn 4.24.1 to add `primitivesystemsdev/typescript-sdk/forecast-nextjs#ef4d9c70baadb54b241151c04c29f0f914de7ae6` with `--dry-run` first. Check for 18 files under `examples/primitive-forecast/`, one SDK dependency and no conflicts. With permission to add those files, install the same item. Run `node --test examples/primitive-forecast/*.test.mts` and expect 36 passing tests. [Connect the session and routes](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/next.md#connect-the-server) and [keep the result view read-only](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/next.md#reopen-the-forecast-in-react). Skip the other installs and use the included review helper.

**Other TypeScript apps.** In a clean npm project with shadcn and no Primitive SDK, follow the [shadcn setup](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/routes.md#add-the-example-with-shadcn). Use `primitivesystemsdev/typescript-sdk/forecast-postgres#ef4d9c70baadb54b241151c04c29f0f914de7ae6` in both commands. Expect nine files and one dependency. Compare the pinned route files with the checkout before using them.

Otherwise, check dependencies and the lockfile, add `@primitivesystemsdev/sdk@0.2.3` and copy the `forecast-routes` and `forecast-postgres` files to their `registry.json` targets.

Follow the [PostgreSQL store](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/postgres.md) to review and apply the SQL in an empty, disposable database, run its two-connection check and save the `forecastApp` adapter. For another durable database, implement `pending`, `claim`, `record` and `find` to the same rules. `claim` must atomically recheck approval and commit `submission_unknown` before sending.

## 5. Review, approve and read

Check the installed handlers together. Two 120-second attempts include 60 seconds of overhead each, for 360 reserved seconds. If a copy still checks for 240, [compare both helpers](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/review.md) before continuing. Keep the app's credit ceiling and current request IDs. Read the existing status before considering a new approval.

If missing, copy `examples/forecast-proposal.mts` beside `forecast-submit.mts` and add the helper from the [cost review](https://github.com/primitivesystemsdev/typescript-sdk/blob/ef4d9c70baadb54b241151c04c29f0f914de7ae6/examples/forecast/review.md). Take the owner from the session and check permission on every request.

1. `createForecastReview` saves a proposal under a server-issued ID. Show its destination, version, escaped input, limits, cost and maximum credit.
2. After confirmation, `POST /forecasts/:id/approve` calls `approve(owner, id)`. Block cross-site requests. In the Next.js app the path starts with `/api`. A 202 means the receipt is saved. The job can still be running.
3. In a fresh request, `GET /forecasts/:id` calls `status(owner, id)`. Add the same `/api` prefix in Next.js. Back off while it runs and stop on a terminal state. Show `p90` only on `succeeded`.

Check the same ID by GET even if the POST reply was lost. A `pending_approval` may still be in flight. Recheck and wait for expiry before a new review. Leave `submission_unknown` unresolved until a trusted receipt settles it. Never resubmit automatically. A new run needs a separate decision and can cost credit.

Run the included route tests before adapting the example. Then replace the sample calculation, parser, job name, limits, output checks and tests together. Compare local results with the original route and confirm another owner gets a 404 before any service call.

## 6. Keep hosted calls separate

A live review needs a deployed version. Confirm permission before any hosted call, including a quote. Start with `jobs.me()` and confirm workspace, project, environment and scopes. Use server keys with `read` for quotes and status and `read,run` for submission. Set `retries: 0`. Deployment and submission each need the owner's approval of the version, input, destination, limits and current cost. Version and price can change after the checks. Stop if either must be fixed.

To back out, stop new submissions. Keep the read route and receipts until all requests are accounted for. Restore the earlier path for new work only if it can still meet the deadline.
