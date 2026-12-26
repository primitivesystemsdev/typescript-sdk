import input from "../input.json" with { type: "json" };
import { readSubmittedForecast } from "./read.ts";

const saved = {
  state: "submitted" as const,
  runId: "run_" + "1".repeat(32),
  versionId: "ver_" + "2".repeat(32),
  payload: JSON.stringify(input),
};
const output = {
  horizon: 4,
  trials: 5000,
  mean: 185.32,
  p10: 171,
  p50: 185,
  p90: 199,
};
const run = {
  id: saved.runId,
  versionId: saved.versionId,
  job: "forecast",
  status: "succeeded",
  finishedAt: new Date().toISOString(),
  contentExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  output,
  message: "private",
};

function check(ok: boolean) {
  if (!ok) throw new Error("Unexpected forecast response");
}

async function expect(response: Response, state: string, status = 200) {
  check(response.status === status);
  check(response.headers.get("cache-control") === "private, no-store");
  const p90 = state === "succeeded" ? 199 : undefined;
  check(await response.text() === JSON.stringify({ state, p90 }));
}

function read(overrides: Record<string, unknown>, receipt = saved) {
  return readSubmittedForecast(receipt, {
    readKey: () => crypto.randomUUID(),
    fetch: () => Promise.resolve(Response.json({ ...run, ...overrides })),
  });
}

Deno.test("one authorized GET returns only the checked p90", async () => {
  const key = crypto.randomUUID();
  let calls = 0;
  const response = await readSubmittedForecast(saved, {
    readKey: () => key,
    fetch: (url, init) => {
      calls++;
      check(url === "https://primitivesystems.dev/v1/runs/" + saved.runId);
      check(init.method === "GET" && init.body === undefined);
      check(new Headers(init.headers).get("authorization") === "Bearer " + key);
      check(init.redirect === "error" && init.signal instanceof AbortSignal);
      return Promise.resolve(Response.json(run));
    },
  });
  await expect(response, "succeeded");
  check(calls === 1);
});

Deno.test("intermediate and unsuccessful states never reveal output", async () => {
  for (
    const status of [
      "queued",
      "starting",
      "running",
      "retry_wait",
      "cancel_requested",
      "failed",
      "cancelled",
      "timed_out",
    ]
  ) {
    await expect(await read({ status }), status);
  }
  await expect(
    await read({ finishedAt: null, contentExpiresAt: null, output: null }),
    "finishing",
  );
  await expect(await read({ finishedAt: "bad" }), "unavailable", 503);
  await expect(await read({ status: "private" }), "unavailable", 503);
});

Deno.test("distinguish expired output from a missing optional deadline", async () => {
  const expired = {
    finishedAt: "2026-01-01T00:00:00Z",
    contentExpiresAt: "2026-01-02T00:00:00Z",
  };
  await expect(await read({ ...expired, output: null }), "expired", 410);
  await expect(await read(expired), "expired", 410);
  await expect(await read({ contentExpiresAt: undefined }), "succeeded");
  for (const contentExpiresAt of [null, "invalid"]) {
    await expect(await read({ contentExpiresAt }), "unavailable", 503);
  }
});

Deno.test("check receipt, all six fields and the original seed", async () => {
  for (
    const other of [{ id: "other" }, { versionId: "other" }, { job: "other" }]
  ) {
    await expect(await read(other), "mismatch", 409);
  }
  for (const field of Object.keys(output)) {
    await expect(
      await read({ output: { ...output, [field]: -1 } }),
      "mismatch",
      409,
    );
  }
  const payload = JSON.stringify({ ...input, seed: input.seed + 1 });
  await expect(await read({}, { ...saved, payload }), "mismatch", 409);
});

Deno.test("bad saved data and missing secrets stop before a request", async () => {
  let reads = 0;
  let calls = 0;
  const io = {
    readKey: () => {
      reads++;
      return undefined;
    },
    fetch: () => {
      calls++;
      return Promise.resolve(Response.json(run));
    },
  };
  for (
    const invalid of [{ runId: "../" }, { versionId: "" }, { payload: "{}" }]
  ) {
    await expect(
      await readSubmittedForecast({ ...saved, ...invalid }, io),
      "unavailable",
      503,
    );
  }
  check(reads === 0);
  await expect(await readSubmittedForecast(saved, io), "unavailable", 503);
  check(reads === 1 && calls === 0);
});

Deno.test("provider errors stay private and never trigger another call", async () => {
  for (
    const fetch of [
      () => Promise.resolve(new Response("private", { status: 403 })),
      () => Promise.resolve(new Response("private")),
      () => Promise.reject(new DOMException("private", "TimeoutError")),
    ]
  ) {
    let calls = 0;
    const response = await readSubmittedForecast(saved, {
      readKey: () => crypto.randomUUID(),
      fetch: () => {
        calls++;
        return fetch();
      },
    });
    await expect(response, "unavailable", 503);
    check(calls === 1);
  }
});
