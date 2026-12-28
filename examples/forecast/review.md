# Show the price before a forecast runs

A shop wants to see the input and maximum cost before approving a forecast.
After deploying a version you trust, check the price with a read-only
project key. Set up the [PostgreSQL store](postgres.md) when you’re
ready to save requests for approval.
The app sends only the timeout and attempt count to the estimate endpoint.
The forecast input stays in the app.

The [estimate endpoint](https://primitivesystems.dev/openapi.json) includes
60 seconds of overhead for each possible attempt. With two attempts of
120 seconds each, the quote covers **360 seconds**. At 100 micro-USD per
second the maximum prepaid hold would be $0.036000. Show the actual quote
to the owner and keep the app's spending limit in place.

If you copied the earlier example, update both
[forecast-proposal.mts](../forecast-proposal.mts) and
[forecast-submit.mts](../forecast-submit.mts) together. The earlier check
expected 240 seconds and rejected a valid quote. Keep your stored requests.
Look up any prior approval by its original ID before deciding what to do next.

## Try it offline

From a reviewed SDK checkout on macOS or Linux with Node 24.24+ on 24.x,
[show the sample quote](../forecast-preview.mts) in the terminal.

```sh
sh examples/preview-forecast.sh
```

The [script](../preview-forecast.sh) copies the local SDK and the
[sample sales](input.json) to a temporary folder. It runs the proposal
checks with a simulated reader. It needs no install, account or network.
No approval, hold or job is created.

Look for a 360 second hold and two amounts. The example uses **invented**
prices of $0.011111 and $0.022222. Each must fit under the same $0.022222
ceiling. A real quote can change before approval.

The [plain text formatter](../forecast-print.mts) also accepts the result
of `createForecastReview` below. It includes the exact input, so show it
only to the authorized owner. Keep the text out of logs and render it as
text in your UI.

Run `sh examples/check-routes.sh` for the [formatter tests](../forecast-print.test.mts)
and the [proposal checks](../forecast-proposal.test.mts) with simulated HTTP.
An unexpected project, a key with run access, a different version or a
quote over budget stops the review.

## Check a deployed version from the terminal

If you’ve [deployed the development forecast](README.md#run-the-forecast-in-development),
you can check its price before setting up a database. This contacts
`https://primitivesystems.dev`. For an offline walkthrough, use the
[sample preview](#try-it-offline).

Check the active version and digest in Jobs against the deployment you
reviewed. In a trusted server shell, supply these values for that project.

| Variable | Value |
| --- | --- |
| `JOBS_WORKSPACE_ID` and `JOBS_PROJECT_ID` | The IDs in Settings |
| `JOBS_FORECAST_VERSION` | The full active version ID beginning with `ver_` |
| `JOBS_MAX_MICRO_USD` | A whole number of millionths of a dollar. For example, `40000` limits each quoted amount to $0.04. |
| `JOBS_READ_KEY` | A key scoped to that development project with only `read` access |

In the development project, open **Settings → API keys** and choose
**Read only**. The command rejects keys with additional permissions.

Inject the key through your secret manager. Keep it out of shell history,
chat, logs and client code. Leave run and deploy keys out of this shell.
From the root of a reviewed SDK checkout on macOS or Linux with Node
24.24+ on 24.x, run

```sh
sh examples/read-forecast-price.sh --development
```

The [command](../forecast-quote.mts) checks your account and the active
`forecast` version. It sends only the timeout and attempt count to
`POST /v1/estimates`. It validates the sample input locally and reads
`GET /v1/usage` with the same key. The terminal shows the project,
version, total hold, current quote and maximum credit.

The workspace (`availableSeconds`) and project (`remainingProjectSeconds`)
each need at least 360 seconds for this forecast. If either is short,
the command prints the quote, names the limit and exits 1. Check Usage.
If the project budget is short, ask the workspace owner to review the cap.
Adding workspace credit won’t raise that cap.

A passing check reserves nothing. There is no request ID. Other runs can
use the credit and other quotas still apply. Recheck before approval.

On `target_rejected`, check IDs, origin, environment and key scope.
On `version_rejected`, check the active deployment and its limits.
On `quote_rejected`, review the amounts and budget before continuing.
On `unavailable`, check key validity and project access before retrying.
If the service is down, wait until it recovers. Each request runs
once. A quote can change before you save a review.

## Add the review to your app

The `forecast-nextjs` item includes the review files. For `forecast-postgres`,
add [forecast-proposal.mts](../forecast-proposal.mts) and
[forecast-review.mts](../forecast-review.mts) beside
[forecast-submit.mts](../forecast-submit.mts) in `examples/primitive-forecast/`.
Use SDK 0.2.4. Existing Node 24 projects can keep SDK 0.2.3.

Check for `forecastShortfalls` in both the review and submit files. If either
lacks it, compare the three files with this checkout and update them together.
Keep your authorization checks and saved requests.

Here's the review helper.

```ts
import type { Jobs } from "@primitivesystemsdev/sdk";
import { prepareForecast, ProposalError, type ForecastTarget } from "./forecast-proposal.mts";
import { forecastHoldSeconds, forecastShortfalls, type Proposal } from "./forecast-submit.mts";

type App = { propose(owner: string, proposal: Proposal): Promise<{ id: string; proposal: Proposal }> };
type Labels = { workspace: string; project: string; environment: string };
const fields = ["payload", "versionId", "baseUrl", "workspaceId", "projectId", "environment", "maxMicroUsd"] as const;

export async function createForecastReview(
  app: App, readJobs: Jobs, target: ForecastTarget, labels: Labels, owner: string, input: unknown,
) {
  const { proposal, review } = await prepareForecast(readJobs, target, input);
  const { costMicroUsd, maxCreditMicroUsd, timeoutSeconds, maxAttempts } = review;
  const shortfalls = await forecastShortfalls(readJobs, forecastHoldSeconds(timeoutSeconds, maxAttempts));
  if (!shortfalls) throw new ProposalError("unavailable");
  if (shortfalls.length) throw new ProposalError("quote_rejected");
  const { id, proposal: saved } = await app.propose(owner, proposal);
  if (fields.some(field => saved[field] !== proposal[field]) ||
      review.payload !== saved.payload || review.versionId !== saved.versionId ||
      Math.max(costMicroUsd, maxCreditMicroUsd) !== saved.maxMicroUsd)
    throw new Error("Review unavailable");
  return {
    id,
    destination: { workspace: labels.workspace, project: labels.project, environment: labels.environment },
    input: saved.payload, versionId: saved.versionId, timeoutSeconds, maxAttempts,
    costMicroUsd, maxCreditMicroUsd, sharedCapMicroUsd: saved.maxMicroUsd,
  };
}
```

On the server, check the session and current permission. Use the result of
`forecastApp(...)` for `app`. Pass a `Jobs` client with only `read` and
`retries: 0` for `readJobs`.

Supply `target` and its display labels from the same trusted server
configuration. Pin the API origin, workspace, project, environment and
version ID. Set `target.maxMicroUsd` to your app’s spending ceiling.
Derive `owner` from the session. Start with [synthetic input](input.json).

Return the review only to the authorized owner with
`Cache-Control: private, no-store`. Use a generic error if it fails.

## Review a weekly CSV

Start with the [server and store](next.md#connect-the-server) and an
[active forecast version](README.md#run-the-forecast-in-development).
For a shadcn `forecast-nextjs` install, copy [weekly-request.mts](weekly-request.mts)
to `examples/primitive-forecast/forecast/weekly-request.mts`. It imports the
installed `./jobs/demand.ts`. No CLI files are needed.

Send the [sample](weeks.csv) or one product’s completed weekly totals as
the raw POST body with `Content-Type: text/csv` and UTF-8 encoding. The app
receives the CSV. Use your host’s request timeout and upload limits as well. Before reading it, verify the exact app origin, apply
your CSRF check and authorize the signed-in owner to create a review.
Keep request bodies out of logs. Pass the untouched Request to the reader.

```ts
import { readWeeklyRequest } from "@/examples/primitive-forecast/forecast/weekly-request.mts";

// Inside the authorized handler, with the server values above
const input = await readWeeklyRequest(request, 10);
const review = await createForecastReview(app, readJobs, target, labels, owner, input);
```

The reader checks the [CSV rules](README.md#try-a-csv-of-weekly-totals)
and stops at 16,384 bytes even without a length header. Map invalid uploads
to a generic 400. The second argument sets the lead time in weeks. With
10 weeks, 5,000 trials and seed 7, the sample’s p90 is **484 units**.

Only counts and settings enter the saved input. Creating the review starts
no run. After [explicit approval](#get-explicit-approval), submission sends
that input to Primitive and can reserve workspace credit. Keep the approval
POST body empty. If the reply goes missing, [read by the saved ID](next.md#check-the-saved-request).

To try the reader offline, run `node --test examples/forecast/weekly-counts.test.mts`
from the SDK root with Node 24.24+ on 24.x.

## Get explicit approval

Display the destination, version ID, saved input as escaped text, timeout per
attempt and maximum attempts. Show the quoted cost, maximum credit and the
shared cap. Divide micro-USD by 1,000,000 for US dollars. Keep six decimals.

The shared cap is the larger of the two amounts. Each must fit under it when
the owner approves. The app checks both balances before saving the review
and again before claiming the request. If either is short at approval,
the handler returns `review_required` without claiming the request.
Check Usage and the saved request. Never retry approval automatically.
These checks reserve nothing. Version, price and balances can change.

Only after the owner confirms, send the saved ID to the
[approval route](routes.md#wire-up-two-routes). Protect the POST against
cross-site requests. If the proposal changes, expire the pending approval
before asking again. For a lost reply, [check the original
request](postgres.md#propose-approve-check) and leave it unresolved.
