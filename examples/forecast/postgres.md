# Store forecast requests in PostgreSQL

Save a proposal, show it to its owner and submit it only after approval.
A later request can read its status independently. Set up the
[two routes](routes.md) with the offline test first.

**Using Next.js?** The [Next.js item](next.md#add-the-example) includes
the routes, store and `wire.mts`. Install just that item, then create the
table below.

**Using shadcn without Next.js?** If you're starting in a clean project, review
`forecast-postgres` in the [registry](../../registry.json) and pin it to the
commit you checked. It includes `forecast-routes` plus three store files.
The install copies the SQL without applying it. If you already installed
the routes, copy only the three store files into `examples/primitive-forecast/`.
Keep all the `.mts` files together.

## Create the table

Review [forecast-store.sql](../forecast-store.sql). Start with an empty,
disposable test database and apply the file once using a private role. It
creates the `primitive_example` schema and `primitive_forecast_requests`
table together, and fails if the schema exists. It adds no grants or row
policies. Keep the schema private and out of every generated REST API.

## Connect the handlers

This example uses `pg` and `@types/pg` 8.23.1. Use your existing server
pool. This is [forecast-wire.mts](../forecast-wire.mts). In a manual
install save it as `wire.mts` beside [forecast-store.mts](../forecast-store.mts).

```ts
import type { Jobs } from "@primitivesystemsdev/sdk";
import type { Pool } from "pg";
import { readForecast } from "./forecast-status.mts";
import { forecastStore } from "./forecast-store.mts";
import { submitForecast, type Proposal } from "./forecast-submit.mts";

export function forecastApp(
  pool: Pool,
  server: { baseUrl: string; apiKey: string },
  readJobs: Jobs,
) {
  const db = forecastStore((sql, values) => pool.query(sql, values));
  return {
    async propose(owner: string, proposal: Proposal) {
      const id = await db.propose(owner, proposal);
      const saved = await db.store.pending(owner, id);
      if (!saved) throw new Error("Proposal unavailable");
      return { id, proposal: saved };
    },
    approve: (owner: string, id: string) =>
      submitForecast(owner, id, db.store, server),
    status: (owner: string, id: string) =>
      readForecast(owner, id, db.find, readJobs),
  };
}
```

Keep the pool on the server and connect it to the primary. Autocommit each
statement at `READ COMMITTED`. Never hold a transaction over HTTP. Use one
project and environment. Never log query parameters or provider keys.

## Propose, approve, check

1. [Check the version and quote](review.md) with a read-only key, then
   call `propose` on the server. It accepts at most 16,384 bytes of input
   JSON and saves the normalized request under a fresh UUID. Show the owner
   the saved inputs, target, version, limits and cost for review. No job has
   been submitted. Keep the server configuration private.
2. Call `approve` only from the owner's explicit approval POST.
3. Call `status` from a separate, later GET.

Get the owner from the session and check current permission on each
request. Protect approval against cross-site requests. To cancel a pending
approval, expire it in the same database before it is claimed. Once a job
is submitted, expiring its approval cannot stop it.

Pending rows disappear from `pending` and `find` 15 minutes after insertion.
`claim` checks expiry after acquiring the lock. Recorded claims, rejections
and confirmed runs stay readable. Set a retention policy for the saved inputs
and receipts. Nothing is purged automatically.

## Exercise the store

Use the disposable database from the first step. Save this file beside
the adapter. Pass two distinct connected clients to `exercise` and await
its completion. Release both clients in a `finally` block.

```ts
import type { Client } from "pg";
import { checkForecastStore } from "./forecast-store-check.mts";

export const exercise = (left: Client, right: Client) =>
  checkForecastStore(
    (sql, values) => left.query(sql, values),
    (sql, values) => right.query(sql, values),
  );
```

The [check](../forecast-store-check.mts) covers one winning claim, an unknown
outcome, wrong-owner denial, changed approvals and final stored decisions. It
leaves three synthetic rows and makes no hosted calls.
