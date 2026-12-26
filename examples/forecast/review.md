# Show the price before a forecast runs

A shop wants to see the input and maximum cost before approving a forecast.
Use this step after setting up the [PostgreSQL store](postgres.md) and
deploying a version you trust. A read-only key is enough for the quote.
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

In the SDK checkout on macOS or Linux with Node 24.24+ on 24.x, run
`sh examples/check-routes.sh`. The [proposal checks](../forecast-proposal.test.mts)
use simulated HTTP. An unexpected project, a key with run access, a different
version or a quote over budget stops the review. No database or account is needed.

## Add the review to your app

The `forecast-nextjs` item includes both files below. If you installed
`forecast-postgres`, add them from the same SDK checkout.
Review [forecast-proposal.mts](../forecast-proposal.mts) and save it beside
`forecast-submit.mts` in `examples/primitive-forecast/`. Use SDK 0.2.3.

[forecast-review.mts](../forecast-review.mts) goes in that same folder.
Here's the function it provides.

```ts
import type { Jobs } from "@primitivesystemsdev/sdk";
import { prepareForecast, type ForecastTarget } from "./forecast-proposal.mts";
import type { Proposal } from "./forecast-submit.mts";

type App = { propose(owner: string, proposal: Proposal): Promise<{ id: string; proposal: Proposal }> };
type Labels = { workspace: string; project: string; environment: string };
const fields = ["payload", "versionId", "baseUrl", "workspaceId", "projectId", "environment", "maxMicroUsd"] as const;

export async function createForecastReview(
  app: App, readJobs: Jobs, target: ForecastTarget, labels: Labels, owner: string, input: unknown,
) {
  const { proposal, review } = await prepareForecast(readJobs, target, input);
  const { id, proposal: saved } = await app.propose(owner, proposal);
  const { costMicroUsd, maxCreditMicroUsd, timeoutSeconds, maxAttempts } = review;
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

## Get explicit approval

Display the destination, version ID, saved input as escaped text, timeout per
attempt and maximum attempts. Show the quoted cost, maximum credit and the
shared cap. Divide micro-USD by 1,000,000 for US dollars. Keep six decimals.

The shared cap is the larger of the two amounts. Each must fit under it when
the owner approves. The estimate reserves nothing. A version or price can
change between the last check and submission.

Only after the owner confirms, send the saved ID to the
[approval route](routes.md#wire-up-two-routes). Protect the POST against
cross-site requests. If the proposal changes, expire the pending approval
before asking again. For a lost reply, [check the original
request](postgres.md#propose-approve-check) and leave it unresolved.
