#!/bin/sh
# Resolve the public package import without an install. Keep caller paths intact.
set -eu
umask 077
root=$(CDPATH= cd "$(dirname "$0")/.." && pwd -P)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/primitive-report.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
sdk="$tmp/node_modules/@primitivesystemsdev/sdk"
mkdir -p "$sdk" "$tmp/jobs"
cp "$root/package.json" "$root/index.mjs" "$root/index.d.ts" "$sdk/"
source_dir="$root/examples/report"
cp "$source_dir/check.mts" "$source_dir/input.json" "$tmp/"
cp "$source_dir/jobs/report.ts" "$source_dir/jobs/report.json" "$source_dir/jobs/slots.ts" "$tmp/jobs/"
printf '%s\n' '{"private":true,"type":"module"}' > "$tmp/package.json"
node "$tmp/check.mts" "$@"
