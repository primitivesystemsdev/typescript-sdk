#!/bin/sh
set -eu
cd "$(dirname "$0")"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/primitive-sdk.XXXXXXXX")"
tmp="$(CDPATH= cd "$tmp" && pwd -P)"
trap 'rm -rf "$tmp"' EXIT
archive="$(npm pack --silent --ignore-scripts --pack-destination "$tmp")"
tar -tf "$tmp/$archive" | LC_ALL=C sort > "$tmp/contents"
printf '%s\n' package/LICENSE package/README.md package/index.d.ts package/index.mjs package/package.json > "$tmp/expected"
diff "$tmp/expected" "$tmp/contents"
mkdir "$tmp/app"
printf '%s\n' '{"private":true,"type":"commonjs"}' > "$tmp/app/package.json"
npm install --prefix "$tmp/app" --offline --ignore-scripts --no-audit --no-fund "$tmp/$archive"
cp examples/report-file.mjs examples/report-recovery.test.mjs examples/approved-forecast.test.mts "$tmp/app/"
mkdir -p "$tmp/app/forecast/jobs"
cp examples/forecast/jobs/demand.ts examples/forecast/jobs/package.json "$tmp/app/forecast/jobs/"
cp examples/forecast-status.mts examples/forecast-submit.mts examples/forecast-routes.test.mts "$tmp/app/"
cd "$tmp/app"
node --test report-recovery.test.mjs approved-forecast.test.mts forecast-routes.test.mts
node --input-type=module -e 'import { Jobs, defineJob, verifyWebhook } from "@primitivesystemsdev/sdk"
for (const fn of [Jobs, defineJob, verifyWebhook]) if (typeof fn !== "function") process.exit(1)'
