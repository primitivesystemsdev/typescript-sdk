# Approve and check a forecast in Next.js

A shop owner sees a quote, approves it once, then closes the tab. On a
second device the owner signs in and opens the same saved request. In this
example the app returns the forecast from that run.

Use an existing Next.js 16 App Router app with sign-in and PostgreSQL.
The owner must see [the saved input, destination and cost](review.md)
before approving. The browser only needs your app's request ID.

## Add the example

Already have forecast files? Skip the installer. [Try the local forecast](#forecast-four-weeks-of-sales)
or [check what to copy](#keep-your-existing-files).

Start with a clean npm 11 project that uses shadcn, TypeScript and React 19.
If `components.json` sets `"tsx": false`, shadcn renames `demand.ts` to
`demand.js` but leaves the `.ts` imports unchanged. Keep your app’s settings.
[Create a private demo folder](shadcn.md#start-in-a-private-demo-folder),
then return here to preview and test this revision in that folder.

Use Node 24.24+ on 24.x or 26.15.1+ on 26.x. Check that
`examples/primitive-forecast/` is unused and the project has no dependency on
`@primitivesystemsdev/sdk`. Review [shadcn 4.24.1](https://www.npmjs.com/package/shadcn/v/4.24.1),
[the registry item](https://github.com/primitivesystemsdev/typescript-sdk/blob/ff82f1d5f35b569109d2042199887762076120f6/registry.json) and its two pinned registry dependencies.
Preview the changes from the app root in Bash or Zsh.

```sh
npm_config_ignore_scripts=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add 'primitivesystemsdev/typescript-sdk/forecast-nextjs#ff82f1d5f35b569109d2042199887762076120f6' --dry-run
```

Expect **18 files and one npm dependency**. The files include the server
handlers, PostgreSQL store, price review, React view and tests. If the
preview matches, run the install command below. It
copies them and installs SDK 0.2.5. It leaves the routes unmounted and the
SQL unapplied. Review the package and lockfile changes afterward.

```sh
npm_config_ignore_scripts=true npm_config_save_exact=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add 'primitivesystemsdev/typescript-sdk/forecast-nextjs#ff82f1d5f35b569109d2042199887762076120f6' --yes
```

From that project root, run these checks.
They use temporary storage and simulated replies.

```sh
node --test examples/primitive-forecast/*.test.mts
```

Expect 38 passing tests.

## Forecast four weeks of sales

Both shops sold 300 units over four weeks. How much stock would cover
the next four weeks in 90% of the simulations?

From the app root, review the installed `forecast/jobs/demand.ts` under
`examples/primitive-forecast/`. If it’s missing or renamed, stop and check
the install preview. This runs only that calculation, without a network
request, database, account or charge.

```sh
node --input-type=module <<'JS'
import { forecast } from "./examples/primitive-forecast/forecast/jobs/demand.ts";
for (const history of [[75, 75, 75, 75], [40, 60, 90, 110]]) {
  const { p10, p50, p90 } = await forecast({ history, horizon: 4, trials: 1000, seed: 41 });
  console.log(p10, p50, p90);
}
JS
```

Each simulation samples four weeks from the shop’s history with replacement.
The 10th, 50th and 90th percentiles are `300 300 300` for the first shop
and `230 300 370` for the second. The median is the same. Covering the
90th percentile takes 70 more units at the second shop.

Stop here for a local check. To connect the app, [create the table](postgres.md#create-the-table)
in a disposable database and try the connection there. The example uses
`pg` and `@types/pg` 8.23.1. Install them if your project needs them.

## Keep your existing files

If you already have the [PostgreSQL example](postgres.md), keep your store
and the saved requests. Check earlier approvals by their original IDs.
Compare `forecast-submit.mts` and `forecast-review.mts` together. The
review now imports `forecastShortfalls` from the submit handler. For a
copy that expects a 240-second reservation, also update
[`forecast-proposal.mts`](review.md). Keep your authorization and budget checks.

Copy [forecast-wire.mts](../forecast-wire.mts) as `wire.mts` and
[forecast-next.mts](../forecast-next.mts) beside `forecast-store.mts`.
For the cost step, use the [review helper](review.md#add-the-review-to-your-app).
For the file list, choose
[the current example](https://github.com/primitivesystemsdev/typescript-sdk/blob/ff82f1d5f35b569109d2042199887762076120f6/registry.json),
[the previous GitHub install](https://github.com/primitivesystemsdev/typescript-sdk/blob/f9ef17fd0cfbd1505278f7304ed6bdf687e382e4/registry.json)
or [registry-v1.0.1](https://github.com/primitivesystemsdev/typescript-sdk/blob/dc74709d19831ab443bcb7c9e778165470c8ec68/registry.json).
The [React view](#reopen-the-forecast-in-react) is optional. If you only
have the two routes, [add the PostgreSQL files first](postgres.md).

## Connect the server

In `tsconfig.json`, enable `noEmit` and `allowImportingTsExtensions` and map `@/*` to the app root.

This `lib/forecast.ts` example uses Better Auth with its existing server
instance exported from `@/auth`. A signed-in user can approve and read only
their own requests. Pass that same user ID when saving the proposal. The
store checks ownership. For team roles, also check current membership and
permission for the requested ID and action inside `authorize`. Return
`null` on denial.

```ts
import { Jobs } from "@primitivesystemsdev/sdk";
import { Pool } from "pg";
import { auth } from "@/auth";
import { forecastApp } from "@/examples/primitive-forecast/wire.mts";
import type { Authorize } from "@/examples/primitive-forecast/forecast-next.mts";

const pool = new Pool({ max: 2 });
const baseUrl = process.env.JOBS_ORIGIN!;
const read = new Jobs({ baseUrl, apiKey: process.env.JOBS_READ_KEY!, retries: 0 });
const authorize: Authorize = async request => {
  const session = await auth.api.getSession({
    headers: request.headers,
    query: { disableCookieCache: true, disableRefresh: true },
  });
  return session?.user.id ?? null;
};

export const forecastOptions = {
  app: forecastApp(pool, { baseUrl, apiKey: process.env.JOBS_RUN_KEY! }, read),
  origin: process.env.APP_ORIGIN!,
  authorize,
};
```

Keep this module on the server. Reuse your app's pool if it has one. The
example uses the standard `PG*` environment variables. It checks the session
against the database on every request so a cached cookie can't outlive
sign-out.

- Set `APP_ORIGIN` to the exact app origin, such as `https://shop.example`.
  Omit the trailing slash. Use HTTP only on loopback.
- Set `JOBS_ORIGIN` to the API origin. Use two separate server secrets for
  the same project and environment. Give `JOBS_READ_KEY` only `read` and
  `JOBS_RUN_KEY` only `read,run`. Never use a `NEXT_PUBLIC_` prefix.
- Next.js can load route modules during the build. Supply valid origins
  there too. Local builds can use dummy key strings. The example makes no
  calls to the job service during the build.

## Add two routes

Save this as `app/api/forecasts/[id]/approve/route.ts`.

```ts
import { approveForecastRoute } from "@/examples/primitive-forecast/forecast-next.mts";
import { forecastOptions } from "@/lib/forecast";

export const runtime = "nodejs";
export const POST = approveForecastRoute(forecastOptions).POST;
```

Save this as `app/api/forecasts/[id]/route.ts`.

```ts
import { forecastStatusRoute } from "@/examples/primitive-forecast/forecast-next.mts";
import { forecastOptions } from "@/lib/forecast";

export const runtime = "nodejs";
export const GET = forecastStatusRoute(forecastOptions).GET;
```

## Approve with one click

Using OpenAPI? [Try losing the 202 Accepted reply or the first status check](openapi.md) with a typed client. For a plain fetch client, keep reading.

Put this in a separate browser file. Pass the UUID saved with the proposal.
Serve the page and routes from the same origin. Don't add CORS headers.

```ts
export async function approveForecast(id: string): Promise<string> {
  try {
    const response = await fetch(`/api/forecasts/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      headers: { "x-forecast-intent": "approve" },
      redirect: "error",
    });
    const { state } = await response.json();
    return typeof state === "string" ? state : "reply_unknown";
  } catch {
    return "reply_unknown";
  }
}
```

The browser adds `Origin`. Send no body. Disable the Approve button, then call
this once from its click handler. Never call it on page load or retry it.

## Check the saved request

Whatever the POST returns, read `GET /api/forecasts/<id>` next. The owner can
reopen the same ID later. Repeating the GET never starts a run. Space out
reads. Stop on `succeeded`, `failed`, `cancelled`, `timed_out`, `rejected` or `mismatch`.

If the POST reply was lost, `pending_approval` may mean it is still in flight.
Check again without resending. An unclaimed proposal expires after 15 minutes.
A 404 can also mean the session or permission changed. Check access and the
saved record before creating a new proposal.

If the state is `submission_unknown`, the job may have run and used credit.
Check a few more times, then show it as unresolved and
[reconcile it](routes.md#before-spending-credit). Never create a replacement
automatically.

A quote reserves nothing. Price or version can change after the last check.
Even synthetic input can use credit against a live project.

## Reopen the forecast in React

If you already have a result page, keep it. The `forecast-nextjs` item
includes a read-only view. For a manual install, copy
[forecast-watch.mts](../forecast-watch.mts) and
[forecast-result.tsx](../forecast-result.tsx) into
`examples/primitive-forecast/`. The component uses React 19. It has no
access to the server keys and never submits work.

```tsx
import { ForecastResult } from "@/examples/primitive-forecast/forecast-result";

export function SavedForecast({ id, viewKey }: {
  id: string;
  viewKey: string | null;
}) {
  if (!viewKey) return <p>Sign in to check this forecast.</p>;
  return <ForecastResult id={id} viewKey={viewKey} />;
}
```

Pass the saved request UUID as `id`. Use a fresh, opaque display key for
each login or account switch. A random UUID works. Keep it stable while
the same account is active. Clear it on sign-out, during transitions or
when access changes. Never pass a token or session cookie. The key clears
old results from the view. The server still checks permission for each GET.

The first check starts on mount. Later checks back off to about one every
15 seconds. The helper makes at most 40 reads and stops after five minutes
or sooner on a final response. Closing the view stops polling. The worker
can finish while you're away. **Check again** only reads the original
request.

You can also use `watchForecast(id, { signal })` directly in a browser.
It resolves to the latest known state, including `succeeded` with `p90`.
If you abort, it rejects with the signal's reason. Treat `not_found` as a
reason to check access before displaying or replacing anything.

## Run the wrapper tests

From the SDK checkout, use Node 24.24 on the 24.x line.

```sh
node --test examples/forecast-next.test.mts examples/forecast-watch.test.mts
```

These tests inject an app, a session check and a simulated clock. The
[offline forecast checks](review.md#try-it-offline) exercise the worker
logic separately. Neither command submits a hosted job.
