# Move a forecast out of a TypeScript request

A shop approves a forecast, closes the tab and comes back on another device.
The app can show the forecast from the original run. The browser only needs
the shop’s request ID.

If the calculation comfortably finishes in the request, keep it there. Use
your existing worker if you have one. For a serverless app with temporary
disk and no worker, this example separates two short server routes from a
bounded calculation. The app owns the database. The job gets a small JSON
input and has no outbound network access.

## Run it offline

From the checkout root on macOS or Linux with Node 24.24+ on 24.x, run

```sh
sh examples/check-routes.sh
```

The [two tests](../forecast-routes.test.mts) use the SDK from this checkout,
a temporary SQLite file and simulated HTTP. No account, install or credit is
needed. The [worker calculation](jobs/demand.ts) runs locally.

- Two approvals arrive together. One submission gets a receipt. After the
  app closes its database connections, the worker finishes. A new request
  reads **199 units** at the 90th percentile. Another owner gets a 404.
- The worker accepts the job but the reply gets lost. A repeat approval
  sends nothing. The owner sees `submission_unknown` even though the
  calculation finished.

## Try it in an existing project

- **Using a coding agent?** [Review the project skill](../../skills/serverless-worker-routes/SKILL.md).
  It covers the runtime decision, the offline test and the two routes.
- **Already using shadcn?** Review `forecast-routes` in the
  [GitHub registry](../../registry.json). It copies the handlers, calculation,
  module settings, tests and license into `examples/primitive-forecast/`
  and adds `@primitivesystemsdev/sdk@0.2.3`. Start with a clean TypeScript
  project, no existing SDK dependency and an unused destination. Pin the
  [GitHub item](https://ui.shadcn.com/docs/registry/github) to the full
  commit you reviewed. Inspect the manifest and lockfile changes before
  running `node --test examples/primitive-forecast/forecast-routes.test.mts`.

## Wire up two routes

[Install the server SDK](../../README.md#install-in-an-application) and keep
these files in the same relative layout. The small
[jobs package file](jobs/package.json) lets Node load `demand.ts` as an ES
module inside a CommonJS app.

| App route | Handler | What it returns |
| --- | --- | --- |
| `POST /forecasts/:id/approve` | [submitForecast](../forecast-submit.mts) | 202 after the app saves the matching run ID. The worker can still be running. |
| `GET /forecasts/:id` | [readForecast](../forecast-status.mts) | Local state or one read of the saved run. Only a finished, matching forecast with valid output can return `p90`. |

Use the authenticated session for the owner. Check current permission and
protect the POST against cross-site requests. The URL carries an app request
ID. Keep the API origin, project keys, approved input and run ID on the server.

1. Issue a unique, opaque request ID. Save the owner and an immutable
   `Proposal` in your durable database before showing it for approval. Show
   the exact input, destination, version, limits and estimated cost. Give a
   changed proposal a new ID and expire the old approval.
2. Implement `pending`, `claim`, `record` and `find` using the
   [example store](../forecast-routes.test.mts). Use one atomic update to
   move the still-approved row to `submission_unknown` and commit it before
   sending. Recheck authorization and expiry in that update. Keep the
   request ID unique across owners. Never reuse a deleted ID.
3. Use a single preconfigured project and environment. Check `jobs.me()`
   against your expected target and scopes before use. Give the approval
   route a server key with just `read` and `run`. Give the status route a
   separate `read` key and construct its `Jobs` client with `retries: 0`.
   The example uses two seconds per approval API call. Allow for all four
   calls and database writes in your request budget.
4. After approval, read the app’s GET route. Back off while the run is
   queued or running. Stop on terminal states. If a response gets lost,
   reopen the same request. Avoid automatic POST retries.

## Before spending credit

[Check the job locally](README.md#check-the-sdk-job-locally) first.
Deploy separately with the owner’s approval. This example checks the
active version, a 120-second timeout, two attempts and the current estimate.
The sample price is synthetic. The API accepts a job name and input. The
version and price can change after the checks, and a mismatched run can
still cost credit. If a fixed version or a hard price limit is required,
stop before submitting.

The claim can also commit just before a crash that prevents the send. With
`submission_unknown`, check saved state again in case the first request is
still finishing. If it stays unresolved, [reconcile a trusted receipt](../../README.md#what-can-i-do-after-a-lost-response).
A new execution needs a separate decision. Never infer the run from a
nearby timestamp or a similar input.
