// Check a saved forecast from any tab or device. Only sends same-origin GETs.
//
//   const forecast = await watchForecast(id, { signal, onProgress: ({ state }) => show(state) });
//   if (forecast.state === "succeeded") show(forecast.p90);

// May still change. As a final result, it means the watch ended first. Call again to keep watching.
export type ForecastUpdate = {
  state: "pending_approval" | "submission_unknown" | "running" | "unavailable";
};
export type Forecast =
  | ForecastUpdate
  | { state: "succeeded"; p90: number }
  | { state: "failed" | "cancelled" | "rejected" | "mismatch" | "not_found" | "denied" };

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
export type WatchOptions = {
  signal?: AbortSignal;
  onProgress?: (update: ForecastUpdate) => void; // Called when a non-final state changes.
  maxMs?: number;
  // Replace these in tests. sleep must reject when its signal aborts.
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  sleep?: Sleep;
  random?: () => number;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_MS = 300_000; // The job allows two 120-second attempts. Leave time to queue.
const MAX_READS = 40;
const READ_MS = 10_000;
const MAX_DELAY_MS = 15_000;

// Server states, reduced to what the owner needs. "succeeded" also needs a valid p90.
const STATES = new Map<unknown, Exclude<Forecast["state"], "succeeded">>([
  ["pending_approval", "pending_approval"],
  ["submission_unknown", "submission_unknown"],
  ["queued", "running"],
  ["starting", "running"],
  ["running", "running"],
  ["retry_wait", "running"],
  ["cancel_requested", "running"],
  ["finishing", "running"],
  ["failed", "failed"],
  ["timed_out", "failed"],
  ["cancelled", "cancelled"],
  ["rejected", "rejected"],
  ["mismatch", "mismatch"],
]);
const WAITING = new Set<string>(["pending_approval", "submission_unknown", "running", "unavailable"]);
const isWaiting = (forecast: Forecast): forecast is ForecastUpdate => WAITING.has(forecast.state);

// Resolves with a final state, or the last read when time runs out. Rejects with signal.reason on abort.
export async function watchForecast(id: string, options: WatchOptions = {}): Promise<Forecast> {
  const {
    signal, onProgress, maxMs = MAX_MS, fetch = globalThis.fetch,
    now = () => performance.now(), sleep = wait, random = Math.random,
  } = options;
  signal?.throwIfAborted();
  if (typeof id !== "string" || !UUID.test(id)) return { state: "not_found" };

  if (!Number.isFinite(maxMs) || maxMs <= 0) throw new RangeError("maxMs must be positive and finite");
  const deadline = now() + Math.min(MAX_MS, maxMs);
  let last: ForecastUpdate | undefined;
  for (let reads = 0; reads < MAX_READS; reads++) {
    if (reads > 0) {
      const delay = Math.min(1000 * 2 ** (reads - 1), MAX_DELAY_MS) * (0.75 + random() * 0.25);
      if (now() + delay >= deadline) break;
      await sleep(delay, signal);
    }
    signal?.throwIfAborted();
    const left = deadline - now();
    if (left <= 0) break;

    const next = await readOnce(`/api/forecasts/${id}`, Math.min(READ_MS, left), fetch, sleep, signal);
    signal?.throwIfAborted();
    if (!isWaiting(next)) return next;
    if (next.state !== last?.state) onProgress?.({ state: next.state });
    signal?.throwIfAborted();
    last = next;
  }
  return last ?? { state: "unavailable" };
}

// The time limit covers headers and body. Leaving this function aborts whatever is still open.
async function readOnce(
  path: string, ms: number, fetch: typeof globalThis.fetch, sleep: Sleep, signal?: AbortSignal,
): Promise<Forecast> {
  const stop = new AbortController();
  const cancel = () => stop.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await Promise.race([
      request(path, fetch, stop.signal),
      sleep(ms, stop.signal).then((): Forecast => ({ state: "unavailable" })),
    ]);
  } finally {
    signal?.removeEventListener("abort", cancel);
    stop.abort();
  }
}

async function request(path: string, fetch: typeof globalThis.fetch, signal: AbortSignal): Promise<Forecast> {
  try {
    const response = await fetch(path, {
      method: "GET", mode: "same-origin", credentials: "same-origin", cache: "no-store",
      redirect: "manual", // Never followed. Browsers report an opaque redirect.
      signal,
    });
    const { status, type } = response;
    if (status === 404) return { state: "not_found" };
    // A redirect here usually means the login expired.
    if (status === 401 || status === 403 || type === "opaqueredirect" || (status >= 300 && status < 400))
      return { state: "denied" };

    const body = (await response.json()) as { state?: unknown; p90?: unknown } | null;
    const state = body?.state;
    if (status !== 200 && !(status === 409 && state === "mismatch")) return { state: "unavailable" };
    if (state === "succeeded") {
      const p90 = body?.p90;
      return typeof p90 === "number" && Number.isSafeInteger(p90) && p90 >= 0
        ? { state, p90 }
        : { state: "unavailable" };
    }
    return { state: STATES.get(state) ?? "unavailable" };
  } catch {
    return { state: "unavailable" }; // Transport failure, abort or corrupt JSON.
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const cancel = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal?.addEventListener("abort", cancel, { once: true });
  });
}
