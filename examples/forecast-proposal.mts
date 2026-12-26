// Check the target and price, then build a proposal for the owner to review. Submits nothing.
import type { Jobs } from "@primitivesystemsdev/sdk";
import { parseForecastInput } from "./forecast/jobs/demand.ts";
import { forecastHoldSeconds, type Proposal } from "./forecast-submit.mts";

// Pass a server-side Jobs client with a read-only key and retries: 0.
export type ForecastReader = Pick<Jobs, "baseUrl" | "me" | "estimate"> & {
  jobs: Pick<Jobs["jobs"], "list">;
};

// Trusted server configuration. Here maxMicroUsd is the app's budget ceiling.
export type ForecastTarget = Omit<Proposal, "payload">;

export type ForecastReview = {
  payload: string; // the exact JSON saved in the proposal
  versionId: string;
  maxAttempts: number;
  timeoutSeconds: number; // per attempt
  costMicroUsd: number; // current quote, 1,000,000 = 1 USD
  maxCreditMicroUsd: number; // current maximum credit, same unit
};

export type ProposalProblem =
  | "invalid_input"
  | "target_rejected"
  | "version_rejected"
  | "quote_rejected"
  | "unavailable";

// Carries only a fixed code, never the underlying error.
export class ProposalError extends Error {
  readonly code: ProposalProblem;
  constructor(code: ProposalProblem) {
    super("Forecast proposal failed: " + code);
    this.code = code;
  }
}

function within(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

// Keep the version and quote checks in step with ready() in forecast-submit.mts.
export async function prepareForecast(
  client: ForecastReader,
  target: ForecastTarget,
  input: unknown,
): Promise<{ proposal: Proposal; review: ForecastReview }> {
  try {
    const { baseUrl, workspaceId, projectId, environment, versionId, maxMicroUsd: budget } = target;
    if (!baseUrl || client.baseUrl !== baseUrl || !workspaceId || !projectId || !environment ||
        typeof versionId !== "string" || versionId.length !== 36 || !/^ver_[a-f0-9]{32}$/.test(versionId) ||
        !within(budget, Number.MAX_SAFE_INTEGER)) throw new ProposalError("target_rejected");

    let payload: string;
    try {
      payload = JSON.stringify(parseForecastInput(input));
    } catch {
      throw new ProposalError("invalid_input");
    }

    const me = await client.me();
    if (me.workspaceId !== workspaceId || me.projectId !== projectId || me.environment !== environment ||
        !Array.isArray(me.scopes) || me.scopes.length !== 1 || me.scopes[0] !== "read")
      throw new ProposalError("target_rejected");

    const job = (await client.jobs.list()).items.find(item => item.name === "forecast");
    const version = job?.versions.find(v => v.id === versionId);
    if (job?.activeVersionId !== versionId || version?.active !== true || version.name !== "forecast" ||
        version.timeoutSeconds !== 120 || version.maxAttempts !== 2) throw new ProposalError("version_rejected");

    const { timeoutSeconds, maxAttempts } = version;
    const { reservedSeconds, costMicroUsd, maxCreditMicroUsd } =
      await client.estimate({ timeoutSeconds, maxAttempts });
    if (reservedSeconds !== forecastHoldSeconds(timeoutSeconds, maxAttempts) ||
        !within(costMicroUsd, budget) || !within(maxCreditMicroUsd, budget))
      throw new ProposalError("quote_rejected");

    // Both amounts must fit under this one cap when the owner approves.
    const maxMicroUsd = Math.max(costMicroUsd, maxCreditMicroUsd);
    return {
      proposal: { payload, versionId, baseUrl, workspaceId, projectId, environment, maxMicroUsd },
      review: { payload, versionId, maxAttempts, timeoutSeconds, costMicroUsd, maxCreditMicroUsd },
    };
  } catch (error) {
    throw error instanceof ProposalError ? error : new ProposalError("unavailable");
  }
}
