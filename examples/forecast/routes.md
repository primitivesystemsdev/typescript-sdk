# Move a forecast out of a TypeScript request

A shop approves a forecast, closes the tab and comes back on another device.
The app can show the forecast from the original run. The browser only needs
the shop’s request ID.

If the calculation comfortably finishes in the request, keep it there. Use
your existing worker if you have one. For a serverless app with temporary
disk and no worker, this example separates two short server routes from a
bounded calculation. The app owns the database. The job gets a small JSON
input and has no outbound network access.

Already using Next.js with PostgreSQL? [Connect the two App Router handlers](next.md)
to check a fresh session on every request.

## Run it offline

From the checkout root on macOS or Linux with Node 24.24+ on 24.x, run

```sh
sh examples/check-routes.sh
```

The [route tests](../forecast-routes.test.mts) use the SDK from this checkout,
a temporary SQLite file and simulated HTTP. No account, install or credit is
needed. The [worker calculation](jobs/demand.ts) runs locally.

- Two approvals arrive together. One submission gets a receipt. After the
  app closes its database connections, the worker finishes. A new request
  reads **199 units** at the 90th percentile. Another owner gets a 404.
- The worker accepts the job but the reply gets lost. A repeat approval
  sends nothing. The owner sees `submission_unknown` even though the
  calculation finished.

The same command checks the [review before approval](review.md). A
read-only client asks for a quote without sending the forecast input.

## Try it in an existing project

The [project skill](https://github.com/primitivesystemsdev/typescript-sdk/blob/9962ed78b41ea99d82594ead86f67ad003c602c1/skills/serverless-worker-routes/SKILL.md)
gives your coding agent the steps. The [shadcn item](https://github.com/primitivesystemsdev/typescript-sdk/blob/ff82f1d5f35b569109d2042199887762076120f6/registry.json)
copies working TypeScript files into your app. You can use either on its own.

### Ask a coding agent to try the routes

> The app times out while preparing a forecast. Can it save one approved
> request and let the owner check the result later? Show me which work
> could leave the request. Test a double click and a lost reply locally.
> Leave my existing worker and hosted services alone.

To add the skill, use a trusted Git project and check for an existing
`serverless-worker-routes` first. With GitHub CLI 2.94.0, preview it before
installing. Replace `codex` with `claude-code` for Claude Code.

```sh
gh skill preview primitivesystemsdev/typescript-sdk skills/serverless-worker-routes@9962ed78b41ea99d82594ead86f67ad003c602c1
```

```sh
gh skill install primitivesystemsdev/typescript-sdk skills/serverless-worker-routes --pin 9962ed78b41ea99d82594ead86f67ad003c602c1 --scope project --agent codex
```

If you use the Skills CLI instead, review [skills 1.12.2](https://www.npmjs.com/package/skills/v/1.12.2).
Choose **Project** and confirm the copy. If asked to install `find-skills`,
choose **No**. Check the project copy and its revision in `skills-lock.json`.
The CLI can also remember your choice in your home directory.

```sh
npx --workspaces=false --ignore-scripts skills@1.12.2 add primitivesystemsdev/typescript-sdk@9962ed78b41ea99d82594ead86f67ad003c602c1 --skill serverless-worker-routes --agent codex --copy --no-telemetry
```

### Add the example with shadcn

For Next.js with PostgreSQL, [preview all 18 files and run the 38 tests](next.md#add-the-example)
instead of adding the two handlers separately.

Start with a clean npm project that already uses shadcn and TypeScript, no
existing Primitive SDK dependency and an unused `examples/primitive-forecast/`
directory. Use npm 11 with Node 24.24+ on 24.x or 26.15.1+ on 26.x. Review
[shadcn 4.24.1](https://www.npmjs.com/package/shadcn/v/4.24.1) and preview
the changes first. If `components.json` sets `"tsx": false`, use a
[private demo folder](shadcn.md#start-in-a-private-demo-folder) so the
installer keeps the `demand.ts` filename.

```sh
npm_config_ignore_scripts=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add 'primitivesystemsdev/typescript-sdk/forecast-routes#ff82f1d5f35b569109d2042199887762076120f6' --dry-run
```

Expect six new files and one dependency. If you use the shadcn MCP server,
you can also search for “background worker” with `search_items_in_registries`.
Pass `registries: ["primitivesystemsdev/typescript-sdk#ff82f1d5f35b569109d2042199887762076120f6"]`.
The query `background worker` finds the two routes. Search for `forecast`
to compare all three items, including the PostgreSQL and Next.js versions.
A new project won’t search this registry by default.
[Set up a project alias](shadcn.md) to compare the three forecasts with MCP.

To install the two handlers, calculation, module settings, tests and license,
run

```sh
npm_config_ignore_scripts=true npm_config_save_exact=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add 'primitivesystemsdev/typescript-sdk/forecast-routes#ff82f1d5f35b569109d2042199887762076120f6' --yes
```

Check that the manifest and lockfile added `@primitivesystemsdev/sdk@0.2.5`.
Review the files, then run the local tests.

```sh
node --test examples/primitive-forecast/forecast-routes.test.mts
```

Expect four passing tests. A changed quote stops approval before the claim.
A short or unavailable balance leaves the original proposal pending.
The tests simulate the service. Nothing is mounted in your app until you
connect the handlers.

## Wire up two routes

Already have PostgreSQL? [Use your existing pool](postgres.md) to
save the approval and receipt across serverless requests. If you plan to
use shadcn, `forecast-postgres` gives you both routes and the store.
`forecast-nextjs` also includes a price check and a read-only view.
Choose one item.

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
   This checkout allows two seconds per approval API call. Budget for up to
   five calls including the usage check, plus database writes. Reading a
   saved run needs no new credit check.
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
