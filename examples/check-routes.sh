#!/bin/sh
# Run the two routes as a CommonJS app would consume the SDK, without an install.
set -eu
CDPATH= cd "$(dirname "$0")/.."
app="$(mktemp -d "${TMPDIR:-/tmp}/primitive-routes.XXXXXXXX")"
trap 'rm -rf "$app"' EXIT
sdk="$app/node_modules/@primitivesystemsdev/sdk"
mkdir -p "$sdk" "$app/forecast/jobs"
cp package.json index.mjs index.d.ts "$sdk/"
printf '%s\n' '{"private":true,"type":"commonjs"}' > "$app/package.json"
cp examples/forecast/jobs/demand.ts examples/forecast/jobs/package.json "$app/forecast/jobs/"
cp examples/forecast-status.mts examples/forecast-submit.mts examples/forecast-routes.test.mts "$app/"
cp examples/forecast-proposal.mts examples/forecast-proposal.test.mts "$app/"
cp examples/forecast/input.json "$app/forecast/"
cp examples/forecast-review.mts examples/forecast-preview.mts examples/forecast-print.mts examples/forecast-print.test.mts "$app/"
cp examples/forecast-quote.mts examples/forecast-quote.test.mts "$app/"
TMPDIR="$app" node --test "$app/forecast-quote.test.mts" "$app/forecast-routes.test.mts" "$app/forecast-proposal.test.mts" "$app/forecast-print.test.mts"
