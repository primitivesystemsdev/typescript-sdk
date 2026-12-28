# Generate a browser client for your saved forecast

Already use [the Next.js approval and status routes](next.md)? Generate types for the two requests your page can make. The [contract](next.openapi.json) describes your own app. The session stays in the browser and the job service keys stay on the server.

The [openapi-typescript project](https://github.com/openapi-ts/openapi-typescript/blob/7e922d10e2972f101bae2e9bf6128a1b4a1a7157/README.md) has stopped releasing updates. This walkthrough pins the versions it uses. If you're starting a new app, take the contract and generate a client with your own tools.

## Try losing the approval reply

Use Bash or Zsh, npm 11 and Node 24.24+ on 24.x. From the SDK repository root, copy the files into a private demo directory. npm downloads the tools. The test calls the actual Next route wrappers in memory with a simulated session, saved request and job response.

```sh
demo="$(mktemp -d "${TMPDIR:-/tmp}/forecast.XXXXXXXX")" &&
  mkdir "$demo/forecast" &&
  cp examples/forecast-next.mts examples/forecast-openapi.test.mts "$demo/" &&
  cp examples/forecast/{next.openapi.json,next-client.mts,next-client.test.mts} "$demo/forecast/" &&
  cd "$demo" &&
  printf '%s\n' '{"private":true,"type":"module"}' > package.json &&
  npm install --workspaces=false --ignore-scripts --no-audit --no-fund --save-exact \
    openapi-typescript@7.13.0 openapi-fetch@0.17.0 typescript@5.9.3 @types/node@24.19.5 &&
  ./node_modules/.bin/openapi-typescript forecast/next.openapi.json -o forecast/forecast.d.ts &&
  ./node_modules/.bin/tsc --noEmit --strict --target es2023 --module nodenext \
    --allowImportingTsExtensions forecast/next-client.test.mts &&
  node --test forecast-openapi.test.mts forecast/next-client.test.mts
```

Expect eleven passing tests. In the client test the owner approves one request. The simulated browser drops the 202 reply. A GET returns `running`. A fresh client checks the same ID and sees `succeeded` with a p90 of 484 units. No worker runs in this test.

## Connect an existing page

Add `openapi-fetch` to the app and copy [next-client.mts](next-client.mts) and the generated `forecast.d.ts` together. Regenerate the types when your routes change. Use one client per reviewed ID and signed-in session. Abort the session controller and clear displayed results on logout or account change.

```ts
import { savedForecast } from "./next-client.mts";

const session = new AbortController();
const client = savedForecast(review.id, session.signal);

// Bind only to the owner's explicit approval click. Disable the button first.
async function onApprove() {
  // Either reply can be missing. Never turn a failed check into a second POST.
  const { approval, status } = await client.approveOnce();
  return { approval, status };
}

// Bind this separately to "Check again". Reopening the page also starts here.
async function checkAgain() {
  const { data, error, response } = await client.read();
  if (response.status === 200 && data?.state === "succeeded") return data.p90;
  return data?.state ?? error?.state ?? "unavailable";
}
```

**Approval can consume credit.** Show the [exact saved input and cost](review.md) first. Preserve the server-issued ID. The browser supplies the required Origin header. Keep automatic retries off. The one-click guard lasts only for this client instance. The store still needs to enforce ownership and claim the request once.

If the first GET fails after a reply to the POST, `status` is undefined. Keep `approval` and read its HTTP status and body together. With 202 and `submitted`, the app saved the receipt. With 409 and `mismatch`, the run may still use credit. Use **Check again** for the same ID.

If both replies are lost, `approveOnce()` throws. A missing `approval` or `submission_unknown` leaves acceptance uncertain. Continue with spaced reads of the same ID only. A pending approval can still be in flight. [Reconcile a missing receipt](next.md#check-the-saved-request) before considering new work. Generated types don't validate response bodies at runtime.
