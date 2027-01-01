import {
  randomUUID,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export const defineJob = (job) => job;
export class PermanentError extends Error {
  permanent = true;
}
export class JobsError extends Error {
  constructor(status, error) {
    super(error.message);
    this.name = "JobsError";
    this.status = status;
    this.code = error.code;
    this.error = error;
  }
}
export function origin(value) {
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    )
  )
    throw new TypeError("Expected an HTTPS API origin or loopback HTTP origin");
  return u.origin;
}
const slugPattern = /^[a-zA-Z0-9_-]{1,128}$/;
function slug(value) {
  if (!slugPattern.test(value || ""))
    throw new TypeError("Expected a job name or id");
  return value;
}
const run = (id) => "/runs/" + slug(id);
const trial = (id) => "/trials/" + slug(id);
const job = (name) => "/jobs/" + slug(name);
const runFilters = ["status", "job", "cursor", "from", "to", "runId"];
const params = (options = {}, allowed) => {
  if (
    allowed &&
    (!options ||
      ![null, Object.prototype].includes(Object.getPrototypeOf(options)))
  )
    throw new TypeError("Expected a plain object of run filters.");
  const entries = Object.entries(options ?? {});
  if (
    allowed &&
    (Object.getOwnPropertyNames(options).length !== entries.length ||
      entries.some(
        ([key, value]) =>
          !allowed.includes(key) ||
          (value !== undefined && typeof value !== "string"),
      ))
  )
    throw new TypeError(
      "Use job, status, cursor, from, to or runId. Run history cannot look up a submission key.",
    );
  const query = new URLSearchParams(
    entries.filter(([, value]) => value !== undefined),
  );
  return query.size ? "?" + query : "";
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Call with the original bytes before parsing. Persist this event's ID and
// the application action in one transaction to deduplicate redelivery.
export function verifyWebhook(raw, headers, secret) {
  const reject = () => {
    throw new JobsError(403, {
      code: "INVALID_WEBHOOK",
      message: "Check the signature, raw body, event version and clock.",
    });
  };
  const timestamp = headers?.get?.("x-jobs-timestamp");
  const signature = headers?.get?.("x-jobs-signature");
  if (
    (typeof raw !== "string" && !(raw instanceof Uint8Array)) ||
    Buffer.byteLength(raw) > 4096 ||
    typeof secret !== "string" ||
    secret.length < 32 ||
    !/^[0-9]{10}$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    reject();
  const expected = createHmac("sha256", secret)
    .update(timestamp + ".")
    .update(raw)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) reject();
  let event;
  try {
    event = JSON.parse(Buffer.from(raw).toString("utf8"));
  } catch {
    reject();
  }
  if (
    event?.version !== 1 ||
    typeof event.id !== "string" ||
    typeof event.runId !== "string" ||
    !/^evt_[0-9]{1,20}$/.test(event.id) ||
    !/^run_[a-f0-9]{32}$/.test(event.runId) ||
    !["succeeded", "failed", "timed_out", "cancelled"].includes(event.type) ||
    typeof event.at !== "string" ||
    !Number.isFinite(Date.parse(event.at))
  )
    reject();
  const { version, id, runId, type, at } = event;
  return { version, id, runId, type, at };
}

async function responseBytes(response, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.length;
    if (total > limit)
      throw new JobsError(413, {
        code: "LIMIT",
        message: "Response exceeded the client size limit.",
      });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export class Jobs {
  #key;
  constructor({
    apiKey,
    baseUrl = process.env.JOBS_API_URL,
    timeoutMs = 15000,
    retries = 2,
  } = {}) {
    if (!baseUrl)
      throw new TypeError("Set JOBS_API_URL to the intended API origin");
    Object.defineProperty(this, "baseUrl", {
      value: origin(baseUrl),
      enumerable: true,
    });
    this.#key = apiKey;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 120000 ||
      !Number.isSafeInteger(retries) ||
      retries < 0 ||
      retries > 3
    )
      throw new TypeError("Use 1–120000 ms per request and 0–3 retries");
    this.timeoutMs = timeoutMs;
    this.retries = retries;
  }
  async #request(
    path,
    {
      method = "GET",
      data,
      key,
      signal,
      binary = false,
      guest = false,
      trialToken,
      runSubmission = false,
    } = {},
  ) {
    const headers = { accept: binary ? "*/*" : "application/json" };
    if (!guest) {
      if (!this.#key)
        throw new JobsError(401, {
          code: "AUTH_REQUIRED",
          message: "Provide a project key or trial credential.",
        });
      headers.authorization = "Bearer " + this.#key;
    }
    if (trialToken) headers["x-trial-token"] = trialToken;
    if (key !== undefined) {
      if (typeof key !== "string" || !/^[\w.:/-]{1,128}$/.test(key))
        throw new TypeError(
          "Use a stable idempotency key of 1–128 plain characters.",
        );
      headers["idempotency-key"] = key;
    }
    if (data !== undefined) headers["content-type"] = "application/json";
    const body = JSON.stringify(data);
    const canRetry = method === "GET" || !!key;
    let unconfirmed = false;
    for (let i = 0; ; i++) {
      let wait = 200 * 2 ** i + Math.random() * 100;
      try {
        const timeout = AbortSignal.timeout(this.timeoutMs);
        const response = await fetch(this.baseUrl + "/v1" + path, {
          method,
          headers,
          body,
          redirect: "error",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        if (response.ok && binary)
          return await responseBytes(response, 50 * 1024 * 1024);
        const content = (
          await responseBytes(
            response,
            response.ok ? 16 * 1024 * 1024 : 64 * 1024,
          )
        ).toString("utf8");
        let json;
        try {
          json = content
            ? JSON.parse(content)
            : response.status === 204
              ? {}
              : undefined;
        } catch {
          // Non-JSON provider errors are converted to BAD_RESPONSE below.
        }
        if (
          response.ok &&
          runSubmission &&
          (typeof json?.id !== "string" || !slugPattern.test(json.id))
        )
          throw new JobsError(response.status, {
            code: "UNCONFIRMED_RECEIPT",
            message: "The response did not contain a usable run ID.",
          });
        if (
          response.ok &&
          json &&
          typeof json === "object" &&
          !Array.isArray(json)
        )
          return json;
        const retryAfter = response.headers.get("retry-after");
        if (retryAfter)
          wait = Math.max(
            wait,
            Number(retryAfter) * 1000 ||
              Date.parse(retryAfter) - Date.now() ||
              wait,
          );
        const problem = json?.error;
        if (typeof problem?.code === "string" && typeof problem.message === "string")
          throw new JobsError(response.status, problem);
        throw new JobsError(response.status, {
          code: "BAD_RESPONSE",
          message: "Invalid API response",
        });
      } catch (error) {
        signal?.throwIfAborted();
        const retryable =
          !(error instanceof JobsError) ||
          [408, 429, 502, 503, 504].includes(error.status);
        if (!canRetry || !retryable || i >= this.retries || wait > 5000) {
          // Internal retries reuse a key. A new call can generate another
          // one, and a rejected retry cannot rule out earlier acceptance.
          const failure =
            error instanceof JobsError
              ? error
              : new JobsError(0, {
                  code: "UNREACHABLE",
                  message: "Check the API origin and connectivity.",
                  retryable: canRetry,
                  outcome: method === "GET" ? "read_failed" : "unknown",
                });
          if (
            runSubmission &&
            (unconfirmed || failure.error.outcome !== "rejected")
          )
            throw new JobsError(failure.status, {
              ...failure.error,
              message:
                "Run acceptance is unknown. Check the original request before retrying.",
              outcome: "unknown",
              retryable: false,
              recovery:
                "Reconcile the original request. Do not resubmit without its saved key.",
            });
          throw failure;
        }
        if (runSubmission && error?.error?.outcome !== "rejected")
          unconfirmed = true;
        await sleep(wait, undefined, { signal });
      }
    }
  }
  me = () => this.#request("/me");
  usage = () => this.#request("/usage");
  estimate = (data) => this.#request("/estimates", { method: "POST", data });
  runs = {
    create: (name, { input, idempotencyKey = randomUUID(), signal }) =>
      this.#request(job(name) + "/runs", {
        method: "POST",
        data: { input },
        runSubmission: true,
        key: idempotencyKey,
        signal,
      }),
    get: (id, signal) => this.#request(run(id), { signal }),
    list: (filters, signal) =>
      this.#request("/runs" + params(filters, runFilters), { signal }),
    logs: (id, filters, signal) =>
      this.#request(run(id) + "/logs" + params(filters), { signal }),
    evidence: (id, signal) => this.#request(run(id) + "/evidence", { signal }),
    cancel: (id, signal) =>
      this.#request(run(id) + "/cancel", { method: "POST", data: {}, signal }),
    replay: (id, key = randomUUID(), signal) =>
      this.#request(run(id) + "/replay", {
        method: "POST",
        runSubmission: true,
        data: {},
        key,
        signal,
      }),
    wait: async (id, { timeoutMs = 30000, signal } = {}) => {
      if (
        !Number.isSafeInteger(timeoutMs) ||
        timeoutMs < 1 ||
        timeoutMs > 24 * 3600000
      )
        throw new TypeError("Specify a bounded wait of 1 ms to 24 hours.");
      const deadline = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([deadline, signal]) : deadline;
      try {
        for (;;) {
          const record = await this.runs.get(id, combined);
          if (
            ["succeeded", "cancelled", "failed", "timed_out"].includes(
              record.status,
            )
          )
            return record;
          await sleep(500, undefined, { signal: combined });
        }
      } catch (e) {
        signal?.throwIfAborted();
        if (deadline.aborted)
          throw new JobsError(408, {
            code: "PENDING",
            message: "Wait elapsed. Resume with this run ID.",
            details: { runId: id },
          });
        throw e;
      }
    },
    verify: async (id, signal) => (await this.#readForVerification(id, signal)).verify(),
    snapshot: async (id, signal) => {
      const { state, verify } = await this.#readForVerification(id, signal);
      // Keep the verifier's original separate from the caller's working copy.
      return { run: structuredClone(state), verify };
    },
  };
  async #readForVerification(id, signal) {
    const state = await this.runs.get(id, signal);
    const verify = async () => {
      if (
        state.id === id &&
        state.status === "succeeded" &&
        state.output === null &&
        typeof state.contentExpiresAt === "string" &&
        Date.parse(state.contentExpiresAt) <= Date.now()
      )
        throw new JobsError(409, {
          code: "UNVERIFIED",
          message: "Run content expired. Check for a saved result.",
        });
      if (
        state.status !== "succeeded" ||
        !Array.isArray(state.attempts) ||
        !Array.isArray(state.artifacts) ||
        state.attempts.some((a) => !a?.id) ||
        state.artifacts.some((a) => !a?.id) ||
        state.attempts.at(-1)?.exitCode !== 0 ||
        state.output == null
      )
        throw new JobsError(409, {
          code: "UNVERIFIED",
          message: "No successful final execution with output.",
        });
      const evidence = await this.runs.evidence(id, signal);
      if (
        state.id !== id ||
        evidence.runId !== id ||
        evidence.status !== "succeeded" ||
        evidence.attemptCount !== state.attempts.length ||
        !Array.isArray(evidence.attempts) ||
        !Array.isArray(evidence.artifacts) ||
        evidence.attempts.length !== state.attempts.length ||
        evidence.attempts.some(
          (attempt, index) =>
            attempt?.id !== state.attempts[index].id ||
            attempt.exitCode !== state.attempts[index].exitCode,
        ) ||
        state.artifacts.length !== evidence.artifacts.length ||
        state.artifacts.some(
          (file) =>
            !evidence.artifacts.some(
              (v) =>
                v?.id === file.id &&
                v.digest === file.digest &&
                v.size === file.size,
            ),
        )
      )
        throw new JobsError(409, {
          code: "UNVERIFIED",
          message:
            "Run state and evidence disagree. Read back before delivery.",
        });
      // Both reads can omit a file before its parent output expires.
      if (
        state.output?.artifactId &&
        !state.artifacts.some((file) => file.id === state.output.artifactId)
      )
        throw new JobsError(409, {
          code: "UNVERIFIED",
          message:
            "The output names an unavailable file. Check the original run and any saved copy.",
        });
      const digests = [];
      for (const file of state.artifacts) {
        await this.artifacts.downloadVerified(file, signal);
        digests.push(file.digest);
      }
      return { ...evidence, digests, platformVerified: true };
    };
    return { state, verify };
  }
  jobs = {
    list: () => this.#request("/jobs"),
    deploy: (name, data, { idempotencyKey, signal } = {}) =>
      this.#request(job(name) + "/versions", {
        method: "POST",
        data,
        key: idempotencyKey,
        signal,
      }),
    activate: (name, id) =>
      this.#request(job(name) + "/versions/" + slug(id) + "/activate", {
        method: "POST",
        data: {},
      }),
    retire: (name, id) =>
      this.#request(job(name) + "/versions/" + slug(id), { method: "DELETE" }),
  };
  artifacts = {
    download: (id, signal) =>
      this.#request("/artifacts/" + slug(id) + "/download", {
        binary: true,
        signal,
      }),
    downloadVerified: async (file, signal) => {
      const bytes = await this.artifacts.download(file.id, signal);
      if (bytes.length !== Number(file.size) || digest(bytes) !== file.digest)
        throw new JobsError(409, {
          code: "DIGEST_MISMATCH",
          message: "Artifact integrity check failed.",
        });
      return bytes;
    },
  };
  trials = {
    create: () =>
      this.#request("/trials", { guest: true, method: "POST", data: {} }),
    get: (id) => this.#request(trial(id)),
    delete: (id) => this.#request(trial(id), { method: "DELETE" }),
    claim: (id, workspaceId) =>
      this.#request(trial(id) + "/claims", {
        method: "POST",
        data: { workspaceId },
      }),
  };
  keys = {
    list: () => this.#request("/keys"),
    issue: (scopes) =>
      this.#request("/keys", { method: "POST", data: { scopes } }),
    revoke: (id) => this.#request("/keys/" + slug(id), { method: "DELETE" }),
  };
  webhooks = {
    list: () => this.#request("/webhooks"),
    add: (destination) =>
      this.#request("/webhooks", { method: "POST", data: { destination } }),
    requestVerification: (id) =>
      this.#request("/webhooks/" + slug(id) + "/verify", {
        method: "POST",
        data: {},
      }),
    disable: (id) =>
      this.#request("/webhooks/" + slug(id), { method: "DELETE" }),
    redeliver: (id) =>
      this.#request("/deliveries/" + slug(id) + "/redeliver", {
        method: "POST",
        data: {},
      }),
  };
  operations = {
    get: (id) => this.#request("/operations/" + slug(id)),
    approve: (id, trialToken) =>
      this.#request("/operations/" + slug(id) + "/approve", {
        method: "POST",
        trialToken,
        data: {},
      }),
  };
}
