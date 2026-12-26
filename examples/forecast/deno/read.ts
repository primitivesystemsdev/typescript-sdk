import { forecast, parseForecastInput } from "../jobs/demand.ts";

type Submitted = {
  state: "submitted";
  runId: string;
  versionId: string;
  payload: string;
};

type Runtime = {
  readKey: () => string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
};

const runtime: Runtime = {
  readKey: () => Deno.env.get("JOBS_READ_KEY"),
  fetch: (url, init) => fetch(url, init),
};

function reply(state: string, status = 200, p90?: number) {
  return Response.json({ state, p90 }, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Pass the submitted row from an owner-scoped lookup, never request JSON.
export async function readSubmittedForecast(saved: Submitted, io = runtime) {
  try {
    const { state, runId, versionId, payload } = saved;
    if (
      state !== "submitted" || typeof runId !== "string" ||
      !/^run_[a-f0-9]{32}$/.test(runId) || typeof versionId !== "string" ||
      !/^ver_[a-f0-9]{32}$/.test(versionId) || typeof payload !== "string" ||
      payload.length > 16_384
    ) return reply("unavailable", 503);

    const input = parseForecastInput(JSON.parse(payload));
    const key = io.readKey();
    if (!key) return reply("unavailable", 503);
    const response = await io.fetch(
      `https://primitivesystems.dev/v1/runs/${runId}`,
      {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status !== 200) {
      await response.body?.cancel();
      return reply("unavailable", 503);
    }

    const run: unknown = await response.json();
    if (!record(run)) return reply("unavailable", 503);
    if (
      run.id !== runId || run.job !== "forecast" || run.versionId !== versionId
    ) return reply("mismatch", 409);

    const { status, finishedAt, contentExpiresAt, output } = run;
    if (typeof status !== "string") return reply("unavailable", 503);
    if (
      ["queued", "starting", "running", "retry_wait", "cancel_requested"]
        .includes(status)
    ) {
      return reply(status);
    }
    if (!["succeeded", "failed", "cancelled", "timed_out"].includes(status)) {
      return reply("unavailable", 503);
    }
    if (finishedAt == null) return reply("finishing");
    if (
      typeof finishedAt !== "string" || !Number.isFinite(Date.parse(finishedAt))
    ) {
      return reply("unavailable", 503);
    }
    if (status !== "succeeded") return reply(status);
    if (contentExpiresAt !== undefined) {
      const expiry = typeof contentExpiresAt === "string"
        ? Date.parse(contentExpiresAt)
        : NaN;
      if (!Number.isFinite(expiry)) return reply("unavailable", 503);
      if (expiry <= Date.now()) return reply("expired", 410);
    }

    const expected = await forecast(input);
    if (
      !record(output) ||
      Object.keys(output).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([k, value]) => output[k] !== value)
    ) return reply("mismatch", 409);
    return reply("succeeded", 200, expected.p90);
  } catch {
    return reply("unavailable", 503);
  }
}
