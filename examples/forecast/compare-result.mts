// Compare a saved forecast result with a local recalculation. Runs offline.
//   node compare-result.mts INPUT.json OUTPUT.json
//
// INPUT.json is the forecast input: history, horizon, trials and seed.
// OUTPUT.json is only the six-field result, copied unchanged without any envelope.
// Exit status: 0 all fields equal, 3 valid files but a field differs, 2 bad usage or file.
// Status 1 is left for Node's own failures, so a crash cannot look like a difference.
//
// This is a local numerical cross-check. A match cannot prove which run, identity,
// code version or file the server processed.
//
// Files must be UTF-8 without a byte order mark, at most 64 KiB each.
// Repeated fields make the input or output ambiguous and are rejected.
// Numbers are compared after parsing, so 185 and 185.0 are equal.

import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { forecast, parseForecastInput } from "./jobs/demand.ts";
import type { ForecastResult } from "./jobs/demand.ts";

const MAX_BYTES = 64 * 1024;
const FIELDS = ["horizon", "trials", "mean", "p10", "p50", "p90"] as const;

function readJson(path: string): unknown {
  // Nonblocking open lets a named pipe reach the file check instead of hanging.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new TypeError("not a regular file");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size > MAX_BYTES) throw new RangeError("file too large");
    // ignoreBOM keeps the mark in the text, so JSON.parse rejects it.
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const text = decoder.decode(buffer.subarray(0, size));
    const value: unknown = JSON.parse(text);
    // Both schemas contain only fixed field names, numbers and a number array.
    // Each colon must introduce one distinct key. JSON.parse alone loses repeats.
    if (value === null || typeof value !== "object" || Array.isArray(value) ||
        text.split(":").length !== Object.keys(value).length + 1) {
      throw new TypeError("expected one flat object without duplicate fields");
    }
    return value;
  } finally {
    closeSync(fd);
  }
}

function parseResult(value: unknown): ForecastResult {
  if (value === null || typeof value !== "object") throw new TypeError("not an object");
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).length !== FIELDS.length) throw new TypeError("wrong fields");
  for (const name of FIELDS) {
    // Number.isFinite also rejects strings, null and overflow such as 1e999.
    if (!Object.hasOwn(fields, name) || !Number.isFinite(fields[name])) throw new TypeError("bad field");
  }
  return value as ForecastResult;
}

export function localForecast(inputPath: string): Promise<ForecastResult> {
  return forecast(parseForecastInput(readJson(inputPath)));
}

export function matchesForecast(expected: ForecastResult, output: unknown): boolean {
  const actual = parseResult(output);
  return FIELDS.every((name) => actual[name] === expected[name]);
}

async function run(args: string[]): Promise<boolean> {
  const [inputPath, outputPath] = args;
  if (args.length !== 2 || !inputPath || !outputPath) throw new TypeError("wrong arguments");
  return matchesForecast(await localForecast(inputPath), readJson(outputPath));
}

if (import.meta.main) {
  try {
    if (await run(process.argv.slice(2))) {
      console.log("All six values match the local calculation.");
    } else {
      console.log("At least one value differs from the local calculation.");
      process.exitCode = 3;
    }
  } catch {
    // Underlying errors can quote paths or file contents, so never print them.
    console.error("Check both files. Use node compare-result.mts INPUT.json OUTPUT.json");
    process.exitCode = 2;
  }
}
