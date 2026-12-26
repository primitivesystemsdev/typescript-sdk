// Run a forecast on consecutive weekly totals, or print the validated input.
//   node weekly-counts.mts weeks.csv --forecast
//   node weekly-counts.mts weeks.csv --horizon 8 --seed 7 --trials 5000
//   node weekly-counts.mts weeks.csv --horizon 10 --prepare PATH
//
// --prepare runs the forecast, then saves its exact input to a new private .json file.
// PATH must be in an existing directory that only you can access (macOS and Linux).
//
// UTF-8, no quotes or spaces. Use one row per completed Monday-based week.
// Fill a true zero with 0. Reject gaps instead of guessing about missing sales.
// The optional worker thread runs locally and sends nothing to a service.

import { closeSync, constants, fstatSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULTS, MAX_BYTES, weeklyForecastInput } from "./weekly-request.mts";

export { DEFAULTS, weeklyForecastInput };

const USAGE = "Use node weekly-counts.mts FILE [--forecast | --prepare PATH] [--horizon N] [--seed N] [--trials N]";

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

function checkOutput(path: string) {
  const uid = process.getuid?.();
  if (uid === undefined) throw new RangeError("--prepare requires macOS or Linux.");
  if (!/[^/]\.json$/.test(path)) throw new RangeError("--prepare must name a new .json file.");
  const parent = statSync(dirname(path));
  if (parent.uid !== uid || (parent.mode & 0o077) !== 0) {
    throw new RangeError("--prepare requires a directory that you own with no group or other access.");
  }
}

function createPrivate(path: string, text: string) {
  let fd: number;
  try {
    fd = openSync(path, "wx", 0o600); // Exclusive: never opens an existing file, symlink or pipe.
  } catch {
    throw new RangeError("Could not create the --prepare file. Use a new path in a writable directory.");
  }
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Leave the file. By now the path could name something else.
    throw new RangeError("Could not finish the --prepare file. It may be incomplete. Do not use it.");
  }
}

async function run(args: string[]) {
  const { values, positionals, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      forecast: { type: "boolean" }, prepare: { type: "string" },
      horizon: { type: "string" }, seed: { type: "string" }, trials: { type: "string" },
    },
  });
  const [path] = positionals;
  if (!path || positionals.length !== 1) throw new RangeError(USAGE);
  const output = values.prepare;
  if (output !== undefined) {
    const names = tokens.flatMap((token) => token.kind === "option" ? [token.name] : []);
    if (values.forecast || new Set(names).size !== names.length) {
      throw new RangeError("Use --prepare without --forecast and give each option only once.");
    }
    checkOutput(output);
  }
  const settings = {
    horizon: integer(values.horizon, DEFAULTS.horizon),
    seed: integer(values.seed, DEFAULTS.seed),
    trials: integer(values.trials, DEFAULTS.trials),
  };
  const input = weeklyForecastInput(readBounded(path), settings);
  if (!values.forecast && output === undefined) return input;
  const { runForecast } = await import("./local.ts");
  const result = await runForecast(input);
  if (output !== undefined) createPrivate(output, `${JSON.stringify(input)}\n`);
  return result;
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
