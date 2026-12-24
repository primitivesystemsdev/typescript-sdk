export interface JobContext {
  runId: string;
  attemptId: string;
  attempt: number;
  signal: AbortSignal;
  log(message: string): void;
  progress(percent: number, message?: string): Promise<void>;
  artifacts: {
    put(
      name: string,
      content: string | Uint8Array | AsyncIterable<Uint8Array | string>,
      contentType: string,
    ): Promise<{ id: string }>;
    /** Record this run's first durable artifact write. Restage identical bytes before retrying. */
    commit(artifactId: string): Promise<{ id: string; committed: boolean }>;
  };
}
export interface Job<Input, Output> {
  name: string;
  input: { parse(value: unknown): Input };
  maxAttempts: number;
  timeoutSeconds: number;
  run(input: Input, ctx: JobContext): Promise<Output>;
}
export function defineJob<I, O>(definition: Job<I, O>): Job<I, O>;
export class PermanentError extends Error {
  permanent: true;
}
export type ErrorBody = {
  message: string;
  code: string;
  requestId?: string;
  details?: unknown;
  /** A transport hint. Never resubmit a run from this flag alone. */
  retryable?: boolean;
  retryAfterSeconds?: number;
  recovery?: string;
  docs?: string;
  outcome?: string;
};
export class JobsError extends Error {
  constructor(status: number, error: ErrorBody);
  status: number;
  code: string;
  error: ErrorBody;
}
export function origin(value: string): string;
export interface CompletionEvent {
  version: 1;
  id: string;
  runId: string;
  type: "succeeded" | "cancelled" | "timed_out" | "failed";
  at: string;
}
/** Verify the original signed body. Deduplicate the event ID in the application's database. */
export function verifyWebhook(
  raw: string | Uint8Array,
  headers: Pick<Headers, "get">,
  secret: string,
): CompletionEvent;
export type Status =
  | "queued"
  | "starting"
  | "running"
  | "retry_wait"
  | "succeeded"
  | "failed"
  | "cancel_requested"
  | "cancelled"
  | "timed_out";
export interface Receipt {
  id: string;
  job: string;
  versionId: string;
  status: Status;
  createdAt: string;
  statusUrl: string;
}
export interface Attempt {
  id: string;
  number: number;
  status: string;
  scheduledAt: string;
  exitCode: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  executionMs: number | null;
  executionStartedAt: string | null;
  executionFinishedAt: string | null;
  launchRequestedAt: string | null;
  launched: boolean;
  billedSeconds: number | null;
  error: ErrorBody | null;
}
// Buffer.concat returns ArrayBuffer-backed bytes. Derive the
// type to support compilers before typed arrays became generic (TS 5.7).
type ArtifactBytes = ReturnType<typeof Uint8Array.of>;

export interface Artifact {
  id: string;
  name: string;
  size: number;
  digest: string;
  contentType: string;
  expiresAt: string;
}
export interface RunEvent {
  id: string;
  at: string;
  type: string;
  attemptId: string | null;
}
export interface Run extends Receipt {
  lineage: string | null;
  events: RunEvent[];
  startedAt: string | null;
  finishedAt: string | null;
  /** Days set at submission. Files and logs expire separately from their write times. */
  retentionDays?: 1 | 3 | 7;
  /** Input, output and progress message expiry. Null until the run finishes. */
  contentExpiresAt?: string | null;
  progress: number;
  message: string | null;
  output: unknown;
  error: ErrorBody | null;
  costMicroUsd: number;
  queueMs: number | null;
  executionMs: number | null;
  usage: {
    reservedSeconds: number;
    usedSeconds: number | null;
    releasedSeconds: number;
    settledAt: string | null;
    priceRevision: string;
    settlementCount: number;
  };
  attempts: Attempt[];
  artifacts: Artifact[];
}
export type Page<T> = { items: T[]; nextCursor?: string };
export interface LedgerTrace {
  schemaVersion: 1;
  runId: string;
  effect: string;
  attempts: { id: string; exitCode: number | null }[];
  events: {
    id: string;
    attemptId: string;
    type: "committed" | "suppressed";
    recordId: string;
  }[];
  coverage: "complete" | "partial" | "none";
  missing: string[];
}
export interface Evidence {
  events: RunEvent[];
  trace: LedgerTrace;
  runId: string;
  attemptCount: number;
  status: Status;
  backend: string;
  observedAt: string;
  queueMs: number | null;
  executionMs: number | null;
  costMicroUsd: number;
  usage: Run["usage"];
  verification: {
    effect: string;
    verdict: "unknown" | "duplicate" | "one_confirmed";
    observedCount: number | null;
    evidence: string[];
    limits: string[];
    coverage?: LedgerTrace["coverage"];
    missing: string[];
  };
  attempts: Attempt[];
  artifacts: Artifact[];
}
type VerifiedEvidence = Evidence & { platformVerified: true; digests: string[] };
export interface Manifest {
  inputSchema: Record<string, unknown>;
  timeoutSeconds: number;
  maxAttempts: number;
}
export interface Version extends Manifest {
  id: string;
  digest: string;
  name: string;
  active: boolean;
  createdAt: string;
}
export interface WebhookEndpoint {
  id: string;
  destination: string;
  enabled: boolean;
  pending: boolean;
  checkedAt: string | null;
  verification: { record: string; value: string } | null;
}
export interface Delivery {
  id: string;
  eventId: string;
  attempts: number;
  nextAt: string;
  deliveredAt: string | null;
  lastError: string | null;
}
export interface Trial {
  id: string;
  expiresAt: string;
  remaining: number;
  backend: string;
  projectId: string;
}
export type Operation = {
  id: string;
  status: "pending" | "approved" | "expired" | "denied";
  projectId?: string;
};
export interface Limits {
  inputBytes: number;
  outputBytes: number;
  bundleBytes: number;
  artifactBytes: number;
  logBytes: number;
  timeoutSeconds: number;
  maxAttempts: number;
  projectConcurrency: number;
  globalConcurrency: number;
  backlog: number;
}
export class Jobs {
  constructor(config?: {
    apiKey?: string;
    baseUrl?: string;
    timeoutMs?: number;
    retries?: number;
  });
  readonly baseUrl: string;
  me(): Promise<{
    projectId: string;
    environment: string;
    workspaceId: string;
    scopes: string[];
    expiresAt: string | null;
    backend: string;
  }>;
  usage(): Promise<{
    usedSeconds: number;
    reservedSeconds: number;
    allowanceSeconds: number;
    availableSeconds: number;
    remainingProjectSeconds: number;
    microUsdPerSecond: number;
    minimumSeconds: number;
    limits: Limits;
    plan: string;
    periodEnd: string | null;
    budgetSeconds: number;
    priceCents: number;
    currency: string;
  }>;
  estimate(input: { timeoutSeconds: number; maxAttempts: number }): Promise<{
    reservedSeconds: number;
    costMicroUsd: number;
    incrementalMicroUsd: number;
    maxCreditMicroUsd?: number;
    minimumCreditMicroUsd?: number;
    microUsdPerSecond?: number;
  }>;
  runs: {
    /** Save a unique key and the exact request before calling. An omitted key
     * survives internal retries only. A new call can start another run. */
    create(
      name: string,
      params: { input: unknown; idempotencyKey?: string; signal?: AbortSignal },
    ): Promise<Receipt>;
    get(id: string, signal?: AbortSignal): Promise<Run>;
    list(
      filters?: {
        status?: Status;
        job?: string;
        cursor?: string;
        from?: string;
        to?: string;
        runId?: string;
      },
      signal?: AbortSignal,
    ): Promise<Page<Run>>;
    logs(
      id: string,
      filters?: { cursor?: string },
      signal?: AbortSignal,
    ): Promise<
      Page<{ id: string; at: string; message: string; attemptId: string }>
    >;
    evidence(id: string, signal?: AbortSignal): Promise<Evidence>;
    cancel(id: string, signal?: AbortSignal): Promise<Receipt>;
    /** Starts a new run. Persist a distinct key per intended replay and
     * reuse it only to recover that replay of the same source. */
    replay(id: string, key?: string, signal?: AbortSignal): Promise<Receipt>;
    wait(
      id: string,
      options?: { timeoutMs?: number; signal?: AbortSignal },
    ): Promise<Run>;
    verify(id: string, signal?: AbortSignal): Promise<VerifiedEvidence>;
    /** Read once. verify() checks the original run against fresh evidence and
     * files using the same signal. Compare the unedited output yourself. */
    snapshot(
      id: string,
      signal?: AbortSignal,
    ): Promise<{ run: Run; verify(): Promise<VerifiedEvidence> }>;
  };
  jobs: {
    list(): Promise<
      Page<{
        name: string;
        activeVersionId: string | null;
        versions: Version[];
      }>
    >;
    deploy(
      name: string,
      data: Manifest & { bundle: string; digest: string },
      options?: { idempotencyKey?: string; signal?: AbortSignal },
    ): Promise<Version>;
    activate(name: string, id: string): Promise<Version>;
    /** Retire an inactive version after its replay window. This cannot be undone. */
    retire(
      name: string,
      id: string,
    ): Promise<{ id: string; status: "retired" }>;
  };
  artifacts: {
    download(id: string, signal?: AbortSignal): Promise<ArtifactBytes>;
    downloadVerified(
      file: Pick<Artifact, "id" | "size" | "digest">,
      signal?: AbortSignal,
    ): Promise<ArtifactBytes>;
  };
  trials: {
    create(): Promise<Trial & { token: string }>;
    get(id: string): Promise<Trial & { runs: Run[] }>;
    delete(id: string): Promise<{ id: string; status: "deleting" }>;
    claim(id: string, workspaceId: string): Promise<Operation>;
  };
  keys: {
    list(): Promise<
      Page<{
        id: string;
        prefix: string;
        scopes: string[];
        createdAt: string;
        lastUsedAt: string | null;
        expiresAt: string | null;
        revokedAt: string | null;
      }>
    >;
    issue(
      scopes: ("read" | "run" | "deploy")[],
    ): Promise<{ id: string; token: string; expiresAt: string }>;
    revoke(id: string): Promise<{ id: string }>;
  };
  webhooks: {
    list(): Promise<Page<WebhookEndpoint & { deliveries: Delivery[] }>>;
    add(destination: string): Promise<WebhookEndpoint & { secret: string }>;
    /** Request the asynchronous DNS ownership check. Requires owner authority. */
    requestVerification(id: string): Promise<WebhookEndpoint>;
    disable(id: string): Promise<{ id: string }>;
    redeliver(id: string): Promise<{ id: string }>;
  };
  operations: {
    get(id: string): Promise<Operation>;
    approve(id: string, trialToken: string): Promise<Operation>;
  };
}
