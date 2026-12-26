// Run a forecast on consecutive weekly totals, or print the validated input.
//   node weekly-counts.mts weeks.csv --forecast
//   node weekly-counts.mts weeks.csv --horizon 8 --seed 7 --trials 5000
//
// UTF-8, no quotes or spaces. Use one row per completed Monday-based week.
// Fill a true zero with 0. Reject gaps instead of guessing about missing sales.
// The optional worker thread runs locally and sends nothing to a service.

import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { parseArgs } from "node:util";
import { LIMITS, parseForecastInput } from "./jobs/demand.ts";

export const DEFAULTS = Object.freeze({ horizon: 4, seed: 7, trials: 5000 });
const MAX_BYTES = 16_384; // 520 of the longest valid rows need less than 11 KB
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ROW = /^\d{4}-\d{2}-\d{2},(0|[1-9]\d{0,6})$/;
const USAGE = "Use node weekly-counts.mts FILE [--forecast] [--horizon N] [--seed N] [--trials N]";

// RangeError messages are safe to print. They never contain input values.
export function weeklyForecastInput(bytes: Uint8Array, settings: { horizon: number; seed: number; trials: number } = DEFAULTS) {
  if (bytes.byteLength > MAX_BYTES) throw new RangeError(`File must be at most ${MAX_BYTES} bytes.`);
  const lines = decode(bytes).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines[0] !== "week,units") throw new RangeError("Line 1 must be exactly week,units.");

  const history: number[] = [];
  let previous: number | undefined;
  for (const [index, line] of lines.slice(1).entries()) {
    const label = `Line ${index + 2}`;
    const units = Number(line.slice(11));
    if (!ROW.test(line) || units > LIMITS.countMax) {
      throw new RangeError(`${label} must be YYYY-MM-DD,UNITS with whole units from 0 to ${LIMITS.countMax}.`);
    }
    const time = mondayTime(line.slice(0, 10));
    if (time === undefined) throw new RangeError(`${label} must start with a real Monday date.`);
    if (previous !== undefined && time !== previous + WEEK_MS) {
      throw new RangeError(`${label} must be exactly one week after the line before it.`);
    }
    previous = time;
    history.push(units);
  }
  return parseForecastInput({ history, ...settings });
}

function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes); // also drops one BOM
  } catch {
    throw new RangeError("File must be valid UTF-8.");
  }
}

function mondayTime(week: string): number | undefined {
  const date = new Date(`${week}T00:00:00Z`);
  // The round trip rejects dates such as February 30 that could roll over.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== week) return undefined;
  return date.getUTCDay() === 1 ? date.getTime() : undefined;
}

function readBounded(path: string): Uint8Array {
  // Nonblocking open lets a named pipe reach the file check instead of hanging.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new RangeError("Input must be a regular file.");
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size, null);
      if (count === 0) break;
      size += count;
    }
    return buffer.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}

function integer(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^\d{1,10}$/.test(value)) throw new RangeError("Options must be whole numbers.");
  return Number(value);
}

async function run(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { forecast: { type: "boolean" }, horizon: { type: "string" }, seed: { type: "string" }, trials: { type: "string" } },
  });
  const [path] = positionals;
  if (!path || positionals.length !== 1) throw new RangeError(USAGE);
  const settings = {
    horizon: integer(values.horizon, DEFAULTS.horizon),
    seed: integer(values.seed, DEFAULTS.seed),
    trials: integer(values.trials, DEFAULTS.trials),
  };
  const input = weeklyForecastInput(readBounded(path), settings);
  if (!values.forecast) return input;
  const { runForecast } = await import("./local.ts");
  return runForecast(input);
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await run(process.argv.slice(2))));
  } catch (error) {
    // Other errors can quote the path or arguments, so replace their message.
    console.error(error instanceof RangeError ? error.message : `Check the file path and options. ${USAGE}`);
    process.exitCode = 1;
  }
}
