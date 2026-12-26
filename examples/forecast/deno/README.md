# Check one saved forecast from a Deno app

A shop owner closes the tab after approving a forecast. When they come back,
the app can look up the original run with one GET. [The reader](read.ts)
uses Deno 2 and Web APIs. It can’t start, retry or cancel a job.

## Try it offline

Run this from `examples/forecast/deno` in the checkout.

```sh
deno test --no-config --no-lock --cached-only --no-prompt read_test.ts fresh_test.ts
```

The [tests](read_test.ts) simulate the API and use the real
[calculation](../jobs/demand.ts). The [sample](../input.json) returns
`{"state":"succeeded","p90":199}`. Changing the saved seed without
changing the result gives a 409. No key, permissions or package install
are needed.

## Return from another device with Fresh 2

In your Fresh app, keep [fresh.ts](fresh.ts) and [read.ts](read.ts) in
`deno/` and keep [demand.ts](../jobs/demand.ts) in a sibling `jobs/` folder.
Use the same [store](../../forecast-store.mts) and [approval flow](../postgres.md)
as the submitting server. Register this [route](https://usefresh.dev/docs/concepts/routing)
after your [session middleware](https://usefresh.dev/docs/concepts/middleware)
and before any matching catch-all.

```ts
import { freshForecast } from "./deno/fresh.ts";

// Your existing middleware verifies the session and sets ctx.state.ownerId.
app.get("/api/forecasts/:requestId", freshForecast(db.find));
```

Add `ownerId?: string` to the state type passed to `new App<State>()`.
Registering middleware with `app.use` doesn’t extend that type. Set the
owner only from the verified session. `db.find(ownerId, requestId)` must
check access every time. Keep the store and read key on the server.
Exclude this route from shared caches and preserve `private, no-store`
when middleware wraps the response.

Link to `/api/forecasts/<requestId>` from the owner’s saved forecasts.
Use the app’s request ID from approval. On another device, sign in and
open that same link. The handler returns 401 without an owner and
404 for another owner’s request. Only a submitted row triggers a run lookup. A
`submission_unknown` response means the original attempt needs reconciliation.

[Route tests](fresh_test.ts) use real requests, simulated session state
and a fake store and provider. They run without installing Fresh.

## Connect an existing authenticated GET

Keep `deno/read.ts` and `jobs/demand.ts` together under the same parent
directory on your server. The [approval flow](../postgres.md) saves the
normalized input JSON as `payload`, the approved `versionId` and the
original `runId`. Use a private store for one project and environment.

In your GET handler, verify the session and access on every request.
Use the app’s request ID for the lookup. Never accept a run ID, version
or input from the browser.

```ts
import { readSubmittedForecast } from "./deno/read.ts";

// Call from your authenticated GET. Derive ownerId from the current session.
async function statusFor(ownerId: string, requestId: string) {
  const saved = await db.find(ownerId, requestId);
  const headers = { "Cache-Control": "private, no-store" };
  if (!saved) return new Response(null, { status: 404, headers });
  if (saved.state !== "submitted") {
    return Response.json({ state: saved.state }, { headers });
  }
  return readSubmittedForecast(saved);
}
```

`db.find` follows the [owner-scoped store](../../forecast-store.mts).
Supply your own session and store. If the approval response was lost
and the state is `submission_unknown`, reconcile the original attempt.

Set `JOBS_READ_KEY` to a project key with **only** the `read` scope for
the original environment. On [Deno Deploy](https://docs.deno.com/deploy/reference/env_vars_and_contexts/),
use an app secret in the intended runtime context only. Keep production
keys out of builds and previews. Deploy [runs with all permissions](https://docs.deno.com/deploy/reference/runtime/).
On the [local CLI](https://docs.deno.com/runtime/fundamentals/security/),
the reader needs only `--allow-env=JOBS_READ_KEY` and
`--allow-net=primitivesystems.dev:443` in addition to your app’s permissions.

The reader checks the [run](https://primitivesystems.dev/openapi.json),
job and version. Wait for `finishedAt` before using the output. A
successful run must match all six numbers computed from the saved input.
This small example repeats the calculation on success. The API doesn’t
echo the input, so equal numbers alone can’t establish input identity.

On 410 (`expired`), stop polling. Check for a result your app already
saved. If the owner needs another hosted run, ask for fresh approval.
A missing optional `contentExpiresAt` still allows a verified result.
For a successful run, a null or unreadable deadline gives 503.

On 409, investigate the receipt and saved result. On 503, check access
and connectivity. To check progress later, read the same ID.
