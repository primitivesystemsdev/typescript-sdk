import type { Jobs } from "@primitivesystemsdev/sdk";
import { prepareForecast, ProposalError, type ForecastTarget } from "./forecast-proposal.mts";
import { forecastHoldSeconds, forecastShortfalls, type Proposal } from "./forecast-submit.mts";

type App = { propose(owner: string, proposal: Proposal): Promise<{ id: string; proposal: Proposal }> };
type Labels = { workspace: string; project: string; environment: string };
const fields = ["payload", "versionId", "baseUrl", "workspaceId", "projectId", "environment", "maxMicroUsd"] as const;

export async function createForecastReview(
  app: App, readJobs: Jobs, target: ForecastTarget, labels: Labels, owner: string, input: unknown,
) {
  const { proposal, review } = await prepareForecast(readJobs, target, input);
  const { costMicroUsd, maxCreditMicroUsd, timeoutSeconds, maxAttempts } = review;
  const shortfalls = await forecastShortfalls(readJobs, forecastHoldSeconds(timeoutSeconds, maxAttempts));
  if (!shortfalls) throw new ProposalError("unavailable");
  if (shortfalls.length) throw new ProposalError("quote_rejected");
  const { id, proposal: saved } = await app.propose(owner, proposal);
  if (fields.some(field => saved[field] !== proposal[field]) ||
      review.payload !== saved.payload || review.versionId !== saved.versionId ||
      Math.max(costMicroUsd, maxCreditMicroUsd) !== saved.maxMicroUsd)
    throw new Error("Review unavailable");
  return {
    id,
    destination: { workspace: labels.workspace, project: labels.project, environment: labels.environment },
    input: saved.payload, versionId: saved.versionId, timeoutSeconds, maxAttempts,
    costMicroUsd, maxCreditMicroUsd, sharedCapMicroUsd: saved.maxMicroUsd,
  };
}
