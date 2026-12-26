#!/bin/sh
# Uses a read-only project key to contact the official API. No package install.
set -eu
if [ "$#" != 1 ] || [ "$1" != "--development" ]; then
  echo 'To request a development quote, first read examples/forecast/review.md.' >&2
  exit 2
fi
CDPATH= cd "$(dirname "$0")/.."
app="$(mktemp -d "${TMPDIR:-/tmp}/primitive-estimate.XXXXXXXX")"
trap 'rm -rf -- "$app"' EXIT
sdk="$app/node_modules/@primitivesystemsdev/sdk"
mkdir -p "$sdk" "$app/forecast/jobs"
cp package.json index.mjs index.d.ts "$sdk/"
printf '%s\n' '{"private":true,"type":"commonjs"}' > "$app/package.json"
cp examples/forecast/input.json "$app/forecast/"
cp examples/forecast/jobs/demand.ts examples/forecast/jobs/package.json "$app/forecast/jobs/"
cp examples/forecast-submit.mts examples/forecast-proposal.mts examples/forecast-review.mts "$app/"
cp examples/forecast-print.mts examples/forecast-quote.mts "$app/"
NODE_DISABLE_COMPILE_CACHE=1 node "$app/forecast-quote.mts" --development
