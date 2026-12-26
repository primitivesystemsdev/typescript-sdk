#!/bin/sh
# From a reviewed checkout. Use the local SDK source without an npm install.
set -eu
if [ "$#" != 0 ]; then
  echo 'The preview only uses examples/forecast/input.json. Pass no arguments.' >&2
  exit 2
fi
CDPATH= cd "$(dirname "$0")/.."
app="$(mktemp -d "${TMPDIR:-/tmp}/primitive-quote.XXXXXXXX")"
trap 'rm -rf -- "$app"' EXIT
sdk="$app/node_modules/@primitivesystemsdev/sdk"
mkdir -p "$sdk" "$app/forecast/jobs"
cp package.json index.mjs index.d.ts "$sdk/"
printf '%s\n' '{"private":true,"type":"commonjs"}' > "$app/package.json"
cp examples/forecast/input.json "$app/forecast/"
cp examples/forecast/jobs/demand.ts examples/forecast/jobs/package.json "$app/forecast/jobs/"
cp examples/forecast-submit.mts examples/forecast-proposal.mts examples/forecast-review.mts "$app/"
cp examples/forecast-print.mts examples/forecast-preview.mts "$app/"
node --permission --allow-fs-read="$app" "$app/forecast-preview.mts"
