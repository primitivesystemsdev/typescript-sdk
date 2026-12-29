# My CSV export times out in an HTTP request

Can the slow part run from a fixed input alone? Keep sign-in, access checks and
database reads in the app. A hosted job has no outbound network access. If
the function needs a live database cursor, run it beside that database.
Keep a fast export in the request.

## Compare a file before deciding

From the SDK checkout on macOS or Linux with Node 24.24+ on 24.x or
26.15.1+ on 26.x, review and run the [local check](../check-report.sh).
It uses the checkout’s SDK and a temporary directory. No install, key,
listener or hosted call.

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

1. Keep a small synthetic input and the exact CSV your original function
   produced. In a private copy, replace `availability` in `jobs/slots.ts`.
   Keep this file self-contained. Yield bounded strings, including the
   header and line endings. Keep the calculation deterministic and check
   cancellation between chunks.
2. Update the synchronous parser and [manifest](jobs/report.json) together
   if your input changes. The parser also checks the calendar month and
   fixed `demo` label. Never use a caller-supplied account ID as authorization.
3. From the checkout root, substitute your two paths. This **executes your
   code with your permissions**. Review all imports first.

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
  cp "$src/examples/report/"*.mts "$src/examples/report/input.json" . &&
  node --test check.test.mts &&
  node check.mts
)
```

Expect three passes and the same byte count. Use Node 24 for SDK 0.2.0.
SDK 0.2.4 also supports Node 26. The sample uses `defineJob` and
`JobContext` from both versions. The cancellation and changed-file tests
use local streams. The [recovery test](../report-recovery.test.mjs) has its own
small CSV fixture.

Keep `jobs/report.ts`, `jobs/slots.ts` and `jobs/report.json` together.
The [server reader](../report-file.mjs) expects job `report`, filename
`report.csv`, MIME type `text/csv` and `{ artifactId: file.id }`.
Before any deployment, review the bundle and get approval. A run needs
separate approval for its version, input and cost. If a reply went missing,
[check the original request](../../README.md#what-can-i-do-after-a-lost-response)
before doing anything else.
