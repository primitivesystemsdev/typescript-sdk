// Monte Carlo demand forecast from historical counts. Pure and deterministic, no imports or I/O.
// Each trial resamples past periods at random to simulate the next horizon periods.
// The spread of trial totals gives a p10, p50 and p90 range for planning capacity.

export type ForecastInput = {
  history: number[]; // counts per period, oldest first, such as weekly signups or job runs
  horizon: number; // periods ahead to simulate
  trials: number; // number of simulated futures
  seed: number; // the same input and seed always give the same result
};

export type ForecastResult = { horizon: number; trials: number; mean: number; p10: number; p50: number; p90: number };

export const LIMITS = {
  historyMin: 4,
  historyMax: 520,
  countMax: 1000000,
  horizonMax: 104,
  trialsMin: 100,
  trialsMax: 20000,
  seedMax: 4294967295,
} as const;

const CHUNK = 1000; // trials between cancellation checks

export async function forecast(input: ForecastInput, signal?: AbortSignal): Promise<ForecastResult> {
  const { history, horizon, trials, seed } = parseForecastInput(input);
  const random = mulberry32(seed);
  const totals = new Float64Array(trials);
  let sum = 0;
  for (let i = 0; i < trials; i++) {
    if (signal && i % CHUNK === 0) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 0)); // let an abort arrive
      signal.throwIfAborted();
    }
    let total = 0;
    for (let h = 0; h < horizon; h++) total += history[Math.floor(random() * history.length)];
    totals[i] = total;
    sum += total;
  }
  totals.sort();
  const mean = Math.round((sum / trials) * 100) / 100;
  return { horizon, trials, mean, p10: percentile(totals, 10), p50: percentile(totals, 50), p90: percentile(totals, 90) };
}

// Nearest rank percentile of an ascending array.
function percentile(sorted: Float64Array, p: number): number {
  return sorted[Math.max(0, Math.ceil((p * sorted.length) / 100) - 1)];
}

// Small seeded generator so results are reproducible across machines.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function parseForecastInput(input: unknown): ForecastInput {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('input must be an object');
  const fields = input as Record<string, unknown>;
  for (const key of Object.keys(fields)) {
    if (!['history', 'horizon', 'trials', 'seed'].includes(key)) throw new TypeError('unknown input field ' + key);
  }
  const { history, horizon, trials, seed } = fields;
  if (!Array.isArray(history) || history.length < LIMITS.historyMin || history.length > LIMITS.historyMax) {
    throw new RangeError('history must hold ' + LIMITS.historyMin + ' to ' + LIMITS.historyMax + ' counts');
  }
  for (const count of history) checkInt('history count', count, 0, LIMITS.countMax);
  checkInt('horizon', horizon, 1, LIMITS.horizonMax);
  checkInt('trials', trials, LIMITS.trialsMin, LIMITS.trialsMax);
  checkInt('seed', seed, 0, LIMITS.seedMax);
  return { history: [...history], horizon, trials, seed };
}

function checkInt(label: string, value: unknown, min: number, max: number): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(label + ' must be an integer from ' + min + ' to ' + max);
  }
}
