#!/bin/sh
# Exercise the same package import as an installed app, using this checkout.
set -eu
CDPATH= cd "$(dirname "$0")/.."
app="$(mktemp -d "${TMPDIR:-/tmp}/primitive-approval.XXXXXXXX")"
trap 'rm -rf "$app"' EXIT
sdk="$app/node_modules/@primitivesystemsdev/sdk"
mkdir -p "$sdk"
cp package.json index.mjs index.d.ts "$sdk/"
cp examples/approved-forecast.test.mts "$app/"
TMPDIR="$app" node --test "$app/approved-forecast.test.mts"
