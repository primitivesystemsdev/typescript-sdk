// Shared by the file CLI and server-side request reader.
import { LIMITS, parseForecastInput } from "./jobs/demand.ts";

export const DEFAULTS = Object.freeze({ horizon: 4, seed: 7, trials: 5000 });
export const MAX_BYTES = 16_384; // 520 of the longest valid rows need less than 11 KB
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ROW = /^\d{4}-\d{2}-\d{2},(0|[1-9]\d{0,6})$/;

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
  if (week.startsWith("0000-") || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== week) return undefined;
  return date.getUTCDay() === 1 ? date.getTime() : undefined;
}

// Use inside an authenticated, same-origin server handler before createForecastReview.
// Only the selected horizon varies. The CSV cannot set the owner, target, price or seed.
export async function readWeeklyRequest(request: Request, horizon: number) {
  const type = request.headers.get("content-type") ?? "";
  if (request.method !== "POST" || !/^text\/csv(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i.test(type))
    throw new RangeError("POST a UTF-8 text/csv body.");
  if (!request.body || request.bodyUsed || request.body.locked)
    throw new RangeError("A fresh CSV body is required.");

  // A chunked upload may have no Content-Length. Stop before copying an oversized chunk.
  const length = request.headers.get("content-length");
  const bytes = new Uint8Array(MAX_BYTES);
  const reader = request.body.getReader();
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  // A disconnected client can leave the pending read without another chunk.
  request.signal.addEventListener("abort", cancel, { once: true });
  try {
    request.signal.throwIfAborted();
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) throw new RangeError();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > MAX_BYTES) throw new RangeError();
      bytes.set(value, size);
      size += value.byteLength;
    }
    if (request.signal.aborted || (length !== null && size !== Number(length))) throw new RangeError();
  } catch {
    cancel();
    throw new RangeError(`Use a complete CSV body of at most ${MAX_BYTES} bytes.`);
  } finally {
    request.signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  return weeklyForecastInput(bytes.subarray(0, size), { ...DEFAULTS, horizon });
}
