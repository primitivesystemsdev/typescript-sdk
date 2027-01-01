# My CSV export times out in an HTTP request

Can the slow part run from a fixed input alone? Keep sign-in, access checks and
database reads in the app. A hosted job has no outbound network access. If
the function needs a live database cursor, run it beside that database.
Keep a fast export in the request.

## Compare a file before deciding

Use Node 24.24+ on 24.x or 26.15.1+ on 26.x. No install or account needed.

**Want a file you can open?** [Download sdk-report.zip](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/sdk-report.zip)
and check its SHA-256 against [SHA256SUMS](https://github.com/primitivesystemsdev/typescript-sdk/releases/download/csv-report-550cd7b7/SHA256SUMS).
Extract outside your app, review the code and run `node save.mjs` in
`sdk-report/`. It saves 21,504 synthetic rows and a header in `report.csv`
and refuses to replace an existing file.

**Already have a checkout?** On macOS or Linux, review and run the
[local check](../check-report.sh) from the checkout root. It uses the
checkout’s SDK and a temporary directory.

```sh
sh examples/check-report.sh
```

Expect `Local match: report.csv, 424052 bytes. Nothing uploaded.` The
[original function](jobs/slots.ts) lists 21 weekdays in November 2026,
32 start times each day and 32 rooms. The [SDK job](jobs/report.ts)
streams 21,504 rows to `ctx.artifacts.put`. The [check](check.mts) hashes
the chunks instead of uploading them. It checks the filename, content type,
byte count and SHA-256. It also checks that the job returns the ID supplied
by the local test.

## Try your own calculation

Edit `examples/report/` in a private checkout or `report-check/` in a fresh ZIP extraction.
Keep `save.mjs` for the November demo.

1. Keep a small synthetic input and the exact CSV your original function
   produced. Replace `availability` in `jobs/slots.ts`.
   Keep this file self-contained. Yield bounded strings, including the
   header and line endings. Keep the calculation deterministic and check
   cancellation between chunks.
2. Update the synchronous parser and [manifest](jobs/report.json) together
   if your input changes. For example, if you rename `month` to `period`,
   change the parser and both `required` and `properties` in `jobs/report.json`.
   The check looks at top-level keys before the parser can rename them.
   The sample parser also checks the month and the fixed `demo` label.
   Never use a caller-supplied account ID as authorization.
3. Review all imports first. This **executes your code with your permissions**.
   From the extracted `sdk-report/` folder, substitute your paths in
   `node report-check/check.mts ./sample.json ./original.csv`.
   From the checkout root, use this command instead.

```sh
sh examples/check-report.sh ./sample.json ./original.csv
```

Stop on a mismatch. Check row order, quoting, encoding and the final newline.
The check compares the name, timeout and attempt count with the manifest.
It does not validate the full admission schema, enforce a hard timeout,
or prove the code can run remotely.

## Use the SDK already in your app

The npm package contains the SDK. Copy this example separately. In a
development app with `@primitivesystemsdev/sdk` installed, set `src` to
the absolute path of the **unmodified** SDK checkout. This creates a new
isolated folder, including an ES module boundary for CommonJS apps.

```sh
(
  test -f "${src:?Set src to the SDK checkout}/examples/report/check.mts" &&
  mkdir report-check &&
  cd report-check &&
  cp "$src/examples/forecast/jobs/package.json" . &&
  cp -R "$src/examples/report/jobs" . &&
  cp "$src/examples/report/check.mts" "$src/examples/report/check.test.mts" . &&
  cp "$src/examples/report/review.mts" "$src/examples/report/review.test.mts" . &&
  cp "$src/examples/report/input.json" . &&
  node --test check.test.mts &&
  node check.mts
)
```

Expect three passes and the same byte count. Use Node 24 for SDK 0.2.0.
SDK 0.2.4 also supports Node 26. The sample uses `defineJob` and
`JobContext` from both versions. The cancellation and changed-file tests
use local streams. The [recovery test](../report-recovery.test.mjs) has its own
small CSV fixture.

## Check the estimate for a development report

Already sent a request? [Recover that request](../../README.md#what-can-i-do-after-a-lost-response)
before starting a new review.

From the app folder above, try [the estimate check](review.test.mts) with
SDK 0.2.4 and simulated responses. No project or key needed.

```sh
node --test report-check/review.test.mts
```

A 120-second attempt plus a 60-second start allowance gives a 180-second
hold. The fixture quotes $0.018. A changed CSV stops before any HTTP.

Already have an approved development deployment of `report`? Skip this
build. Otherwise use Node 24.24+ on 24.x and npm 11. Set `cli` to the full
path of `primitivectl` from a [verified CLI 0.2.0](https://primitivesystems.dev/docs/install)
install outside your app. Local tests can use the parent app’s SDK, but
the bundler rejects that import. From the app folder, with permission to
download dependencies, install both packages inside `report-check/`.

```sh
(
  cd report-check &&
  test -x "${cli:?Set cli to the full path of primitivectl}" &&
  npm install --prefix . --workspaces=false --ignore-scripts --include=optional \
    --save-exact @primitivesystemsdev/sdk@0.2.4 esbuild@0.28.2 &&
  "$cli" validate jobs/report.ts --json
)
```

Stop at `status: preview`, `mode: offline`. Ignore the suggested apply
command. Check `files` for the SDK and all three `jobs/` files. Expect
`timeoutSeconds: 120`, `maxAttempts: 1` and `reservedSeconds: 180`.
Nothing was uploaded or reserved.

Before uploading, review a separate [deploy preview](https://primitivesystems.dev/docs/cli)
from `report-check/` with the same `digest` and limits. Confirm the
development project, check that `report` is unused and get approval to
upload and activate. Stop if activation is uncertain. From the
`status: active` result, save `versionId` and the matching `digest` as
`bundleDigest` for the check below.

With permission to read that project, call [reviewReport](review.mts)
from a trusted, one-off server script outside the request. It reruns your
calculation locally. Supply the same plain JSON input and original CSV
bytes or stream, both synthetic. Inject a **read-only** key on the server.

```ts
import { reviewReport } from "./report-check/review.mts";

const review = await reviewReport({
  workspaceId, projectId, versionId, bundleDigest, readKey, ceilingMicroUsd: 18000,
}, input, originalCsv);
console.log(review.decision, review.estimate, review.blockers);
```

Only the limits go to the estimate endpoint. Input and CSV stay local.
On `stop` or error, resolve the mismatch or budget issue first. On
`review`, show the authorized owner the exact saved input, version and
estimate. This reserves nothing and does not approve a run. Prices and
the active version can change. If separately approved, save the original
request and idempotency key [before submission](../../README.md#submit-from-your-backend).
Keep `review.csvSha256` with that request. Pass it to the [server reader](../report-file.mjs)
as `readReport(jobs, savedRunId, review.csvSha256)`. The reader expects
job `report`, filename `report.csv`, MIME type `text/csv` and
`{ artifactId: file.id }`.

### Recover the CSV after a lost 202

Try one approval and download with simulated HTTP, a private temporary
SQLite file and SDK 0.2.4. In the fresh app folder above, keep `src` set
to the same checkout. Add the [approval handlers](approved.mts) and
their test together with the [reader](../report-file.mjs) they import.
If an earlier setup already copied the two `approved` files, compare them
with the checkout. If both match, omit the three lines for those files.

```sh
test ! -e report-file.mjs && test ! -L report-file.mjs &&
  test ! -e report-check/approved.mts && test ! -L report-check/approved.mts &&
  test ! -e report-check/approved.test.mts && test ! -L report-check/approved.test.mts &&
  cp -n "${src:?}/examples/report/approved.mts" "$src/examples/report/approved.test.mts" report-check/ &&
  cp -n "${src:?}/examples/report-file.mjs" . &&
  node --test report-check/approved.test.mts
```

The [test](approved.test.mts) reopens SQLite. If the app saved the run ID
but the customer missed the 202, the owner sees `queued`, then downloads
424,052 verified bytes. If the **app** lost the service reply,
`submission_unknown` persists. Reconcile it without another submission.

The handlers import a JavaScript reader and use `Array.prototype.toSorted`. For a
TypeScript check, use the ES2023 library or later with NodeNext module
resolution, `allowJs`, `allowImportingTsExtensions` and `noEmit`.

To reuse the [handlers](approved.mts), keep your sign-in, authorization
and CSRF checks. Use one persistent private disk or port the atomic claim
to your database. Save a new review once with `saveReportReview`. Keep the
ID and exact review digest with the owner's approval. Only an authorized
POST may call `approveReport` with a server key scoped to read and run.
It can spend credit. It rechecks the version and quote, but cannot lock
either. Skip manual submission. For status and download call `reportStatus`
with read-only access and the original ID.
