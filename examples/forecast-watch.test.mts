// Fake HTTP and time. One test runs the real readForecast handler.
import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as idle } from "node:timers/promises";
import { readForecast, type SavedForecast } from "./forecast-status.mts";
import { watchForecast, type ForecastUpdate, type WatchOptions } from "./forecast-watch.mts";

const id = "3f2b8c1e-5d4a-4e6f-9a7b-0c1d2e3f4a5b";
const done = { state: "succeeded", p90: 199 };

type Step = (signal: AbortSignal) => Response | Promise<Response>;
const json = (body: unknown, status = 200, headers = {}): Step => () => Response.json(body, { status, headers });
const text = (body: string): Step => () => new Response(body);
const hang: Step = signal =>
  new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

// The last step repeats. Time moves to the next timer only when nothing else can run.
function setup(...steps: Step[]) {
  let time = 0, active = 0;
  const timers = new Set<{ at: number; fire: () => void }>();
  const calls: { at: number; path: unknown; init: RequestInit }[] = [];
  const progress: ForecastUpdate["state"][] = [];
  const options: WatchOptions = {
    onProgress: ({ state }) => progress.push(state),
    now: () => time,
    random: () => 0,
    sleep: (ms, signal) => new Promise((resolve, reject) => {
      const timer = { at: time + ms, fire: resolve };
      timers.add(timer);
      signal?.addEventListener("abort", () => {
        timers.delete(timer);
        reject(signal.reason);
      }, { once: true });
    }),
    fetch: async (path, init) => {
      assert.equal(active, 0, "Requests overlap");
      assert.ok(init?.signal);
      const step = steps[Math.min(calls.length, steps.length - 1)];
      calls.push({ at: time, path, init });
      active++;
      try {
        return await step(init.signal);
      } finally {
        active--;
      }
    },
  };
  async function run(extra: WatchOptions = {}) {
    let settled = false;
    const watch = watchForecast(id, { ...options, ...extra }).finally(() => { settled = true; });
    watch.catch(() => {}); // The caller still sees the rejection.
    for (;;) {
      await idle();
      if (settled) return watch;
      const [next] = [...timers].sort((a, b) => a.at - b.at);
      assert.ok(next, "The watch stalled");
      timers.delete(next);
      time = next.at;
      next.fire();
    }
  }
  return { options, calls, progress, timers, run, time: () => time };
}

test("follows a saved forecast to its result with same-origin GETs", async () => {
  const { calls, progress, timers, run } = setup(
    json({ state: "pending_approval" }), json({ state: "submission_unknown" }), json({ state: "queued" }),
    json({ state: "running" }), json({ state: "finishing" }),
    json({ ...done, runId: "private", url: "https://elsewhere.invalid" }),
  );
  assert.deepEqual(await run(), done);
  assert.deepEqual(progress, ["pending_approval", "submission_unknown", "running"]);
  assert.deepEqual(calls.map(call => call.at), [0, 750, 2250, 5250, 11250, 22500]);
  for (const { path, init } of calls) {
    const { signal, ...rest } = init;
    assert.equal(path, "/api/forecasts/" + id);
    assert.deepEqual(rest, {
      method: "GET", mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "manual",
    });
  }
  assert.equal(timers.size, 0);
});

test("reads final, denied and redirected replies once", async () => {
  const opaqueRedirect: Step = () => Object.defineProperties(new Response(), {
    type: { value: "opaqueredirect" }, status: { value: 0 },
  });
  const cases: [Step, string][] = [
    [json({ state: "failed" }), "failed"],
    [json({ state: "timed_out" }), "failed"],
    [json({ state: "cancelled" }), "cancelled"],
    [json({ state: "rejected" }), "rejected"],
    [json({ state: "mismatch" }), "mismatch"],
    [json({ state: "mismatch" }, 409), "mismatch"],
    [json({ state: "not_found" }, 404), "not_found"],
    [json({}, 401), "denied"],
    [json({}, 403), "denied"],
    [json(done, 307, { Location: "https://elsewhere.invalid" }), "denied"],
    [opaqueRedirect, "denied"],
  ];
  for (const [step, state] of cases) {
    const { calls, progress, run } = setup(step);
    assert.deepEqual(await run(), { state });
    assert.equal(calls.length, 1, state);
    assert.deepEqual(progress, []);
  }
});

test("retries bad replies on its own schedule and never shows them as a result", async () => {
  const bad: Step[] = [
    () => { throw new TypeError("Network down"); },
    text("{"), text("<html>"), text("null"), text("7"),
    json({ state: "constructor" }),
    json({ state: "succeeded" }),
    ...[null, "199", -1, 1.5, 2 ** 53].map(p90 => json({ state: "succeeded", p90 })),
    json({ state: "running" }, 409),
    json(done, 500),
    json({ state: "unavailable" }, 502),
    json({ state: "unavailable" }, 503, { "Retry-After": "0", Location: "https://elsewhere.invalid" }),
    json({}, 429, { "Retry-After": "86400" }),
  ];
  for (const step of bad) {
    const { calls, progress, run } = setup(step, json(done));
    assert.deepEqual(await run(), done);
    assert.deepEqual(progress, ["unavailable"]);
    assert.deepEqual(calls.map(call => call.at), [0, 750]);
  }
});

test("limits each request, the number of reads and the total time", async () => {
  const slow = setup(hang, json(done));
  assert.deepEqual(await slow.run(), done);
  assert.equal(slow.calls[0].init.signal?.aborted, true);
  assert.deepEqual(slow.calls.map(call => call.at), [0, 10_750]);

  const stuck = setup(hang);
  assert.deepEqual(await stuck.run({ maxMs: 5000 }), { state: "unavailable" });
  assert.equal(stuck.time(), 5000);
  assert.equal(stuck.calls.length, 1);

  const long = setup(json({ state: "running" }));
  assert.deepEqual(await long.run(), { state: "running" });
  assert.ok(long.time() > 280_000 && long.time() < 300_000);

  const endless = setup(json({ state: "submission_unknown" }));
  // A stationary injected clock still cannot trigger unbounded reads.
  assert.deepEqual(await endless.run({ now: () => 0 }), { state: "submission_unknown" });
  assert.equal(endless.calls.length, 40);
});

test("a bad or excessive time budget never starts an unbounded watch", async () => {
  const { calls, options } = setup(json(done));
  for (const maxMs of [Infinity, NaN, -1, 0]) {
    await assert.rejects(watchForecast(id, { ...options, maxMs }), RangeError);
  }
  assert.equal(calls.length, 0);
  const long = setup(json({ state: "running" }));
  await long.run({ maxMs: 900_000 });
  assert.ok(long.time() < 300_000);
});

test("cancels before a read, during a read and between reads", async () => {
  const reason = new Error("Closed");
  const isReason = (error: unknown) => error === reason;

  const early = setup(json(done));
  await assert.rejects(early.run({ signal: AbortSignal.abort(reason) }), isReason);
  assert.equal(early.calls.length, 0);

  for (const step of [hang, json({ state: "running" })]) {
    const { options, calls, timers } = setup(step);
    const caller = new AbortController();
    const watch = watchForecast(id, { ...options, signal: caller.signal });
    await idle();
    assert.equal(timers.size, 1);
    caller.abort(reason);
    await assert.rejects(watch, isReason);
    assert.equal(timers.size, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.signal?.aborted, true);
  }

  // The default timer, cancelled from the progress callback.
  const caller = new AbortController();
  await assert.rejects(watchForecast(id, {
    signal: caller.signal,
    onProgress: () => caller.abort(reason),
    fetch: async () => Response.json({ state: "running" }),
  }), isReason);
});

test("sends nothing for an ID that is not a UUID", async () => {
  const { options, calls } = setup(json(done));
  for (const bad of ["", "order-1", "../admin", "//elsewhere.invalid", id + "/approve", id + "?x=1", id + "\n"])
    assert.deepEqual(await watchForecast(bad, options), { state: "not_found" });
  assert.equal(calls.length, 0);
});

test("understands every reply from readForecast", async () => {
  const runId = "run_" + "b".repeat(32), versionId = "ver_" + "a".repeat(32);
  const payload = JSON.stringify({ history: [1, 2, 3, 4], horizon: 1, trials: 100, seed: 1 });
  const submitted: SavedForecast = { state: "submitted", runId, versionId, payload };
  const output = { horizon: 1, trials: 100, mean: 2.5, p10: 1, p50: 2, p90: 4 };
  const finishedAt = "2026-01-01T00:00:00Z";
  const check = async (saved: SavedForecast | undefined, run: object, expected: object) => {
    const jobs = { runs: { get: async () => ({ id: runId, job: "forecast", versionId, ...run }) as never } };
    const { calls, run: watch } = setup(() => readForecast("shop", id, async () => saved, jobs));
    assert.deepEqual(await watch({ maxMs: 1 }), expected); // Time for one read.
    assert.equal(calls.length, 1);
  };

  await check(undefined, {}, { state: "not_found" });
  for (const state of ["pending_approval", "submission_unknown", "rejected", "mismatch"] as const)
    await check({ state }, {}, { state });
  for (const status of ["queued", "starting", "running", "retry_wait", "cancel_requested"])
    await check(submitted, { status }, { state: "running" });
  for (const status of ["failed", "timed_out"]) await check(submitted, { status }, { state: "failed" });
  await check(submitted, { status: "cancelled" }, { state: "cancelled" });
  await check(submitted, { status: "running", job: "other" }, { state: "mismatch" });
  await check(submitted, { status: "succeeded", output }, { state: "running" }); // Not finished yet.
  await check(submitted, { status: "succeeded", finishedAt }, { state: "unavailable" }); // No output.
  await check(submitted, { status: "succeeded", finishedAt, output }, { state: "succeeded", p90: 4 });
});
