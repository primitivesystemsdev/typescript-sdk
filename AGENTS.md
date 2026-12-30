# Choose where a TypeScript job runs

Start with the app's existing worker if it meets the deadline.

- On **one persistent server**, [save requests in SQLite](examples/forecast/README.md#finish-after-the-app-exits) when the app and a separate worker share the same private, durable disk. A worker thread stops with the app.
- On **Vercel Functions or another serverless host with temporary disk**, skip the local SQLite generator. Keep requests, owners and run IDs in durable application storage. For a bounded, self-contained calculation, [test the hosted job locally](examples/forecast/README.md#check-the-sdk-job-locally). A hosted Primitive job has no outbound network access. Choose another runtime if the job needs a live database, an external API or native binaries.

Already submitted a development forecast? [Check the saved run from a fresh terminal](examples/forecast/README.md#read-a-saved-run-in-a-fresh-terminal) with its original input, run ID and version ID. If you lost the receipt, reconcile it in Runs before doing anything else.

## Try the SDK offline

For a CSV export that times out, [compare the streamed file](examples/report/README.md)
with `sh examples/check-report.sh` from this checkout. Expect 424,052 bytes for
the sample. Without a checkout, verify the [ZIP](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/sdk-report.zip)
against [SHA256SUMS](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/SHA256SUMS).
Review it outside the app and run `node save.mjs` in `sdk-report/` to
save the synthetic CSV. For [your own calculation](examples/report/README.md#try-your-own-calculation),
use one synthetic input to compare the worker’s bytes with the original CSV.

From the checkout root on macOS or Linux with Node 24.24+ on 24.x, run
`sh examples/check-approval.sh`. No install, API key or server is needed.
The [two tests](examples/approved-forecast.test.mts) use this SDK with simulated
HTTP and temporary SQLite. Expect a saved forecast of 199 units and an unresolved
lost reply with no second submission. To calculate the forecast locally,
run `node examples/forecast/local.ts`.

## Return a receipt from a serverless route

For an approval POST and a status GET, see the [two routes](examples/forecast/routes.md).
Run `sh examples/check-routes.sh` from this checkout. Simultaneous approvals
create one run. A separate read returns 199 units after the app reopens.
The second test loses the receipt and leaves the request unresolved.
Both use simulated HTTP and temporary SQLite.

Already using Next.js with a PostgreSQL database and sign-in? [Connect
the App Router routes](examples/forecast/next.md) and [reopen a saved
request in React](examples/forecast/next.md#reopen-the-forecast-in-react).
Keep the browser on status reads until the owner explicitly approves.
Use a new display key on every login and clear it on sign-out.

## Show a quote before asking for approval

For a [sample review](examples/forecast/review.md#try-it-offline), run
`sh examples/preview-forecast.sh` in this checkout. The prices are fictional.
Two 120-second attempts with 60 seconds of overhead each reserve 360 seconds
in the estimate. Use a fresh server quote for the actual decision.

For an already deployed development forecast, the
[read-only price check](examples/forecast/review.md#check-a-deployed-version-from-the-terminal)
uses the official API. Get permission to read that project before running
it. Keep the key in the server environment and the estimate separate
from any approval.

## Before any hosted call

With permission to read a project, use the [server SDK](README.md#install-in-an-application)
with the approved API origin, a read-scoped server key and `retries: 0`.
Call `await jobs.me()` first. Verify the workspace, project, environment and
scopes. Keep keys on the server.

Before deploying or running anything, check that the owner has approved the
version, input and current cost. Save the approved request and key
before sending. After a [lost reply](README.md#what-can-i-do-after-a-lost-response),
keep the outcome unresolved until reconciled. Never start a new run to
look up an old one.
