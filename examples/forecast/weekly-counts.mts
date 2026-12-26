// Run a forecast on consecutive weekly totals, or print the validated input.
//   node weekly-counts.mts weeks.csv --forecast
//   node weekly-counts.mts weeks.csv --horizon 8 --seed 7 --trials 5000
//
// UTF-8, no quotes or spaces. Use one row per completed Monday-based week.
// Fill a true zero with 0. Reject gaps instead of guessing about missing sales.
// The optional worker thread runs locally and sends nothing to a service.

import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULTS, MAX_BYTES, weeklyForecastInput } from "./weekly-request.mts";

export { DEFAULTS, weeklyForecastInput };

const USAGE = "Use node weekly-counts.mts FILE [--forecast] [--horizon N] [--seed N] [--trials N]";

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
