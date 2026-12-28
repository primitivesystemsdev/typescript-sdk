// A separate, opt-in price check for the reviewed development version.
import { readFile } from "node:fs/promises";
import { Jobs } from "@primitivesystemsdev/sdk";
import { forecastHoldSeconds } from "./forecast-submit.mts";
import { formatForecastReview } from "./forecast-print.mts";
import { prepareForecast, ProposalError } from "./forecast-proposal.mts";

const baseUrl = "https://primitivesystems.dev";

export async function developmentPrice(args: string[], env: NodeJS.ProcessEnv) {
  const {
    JOBS_READ_KEY: key, JOBS_PROJECT_ID: projectId, JOBS_WORKSPACE_ID: workspaceId,
    JOBS_FORECAST_VERSION: versionId, JOBS_MAX_MICRO_USD: ceiling,
  } = env;
  if (args.length !== 1 || args[0] !== "--development" ||
      !key || /\s/.test(key) || !projectId?.trim() || !workspaceId?.trim() || !versionId ||
      !ceiling || !/^(0|[1-9]\d{0,15})$/.test(ceiling) || !Number.isSafeInteger(Number(ceiling)) ||
      (env.JOBS_API_URL !== undefined && env.JOBS_API_URL !== baseUrl) ||
      (env.JOBS_ORIGIN !== undefined && env.JOBS_ORIGIN !== baseUrl) ||
      (env.JOBS_ENVIRONMENT !== undefined && env.JOBS_ENVIRONMENT !== "development")) {
    throw new ProposalError("target_rejected");
  }
  const reader = new Jobs({ apiKey: key, baseUrl, retries: 0 });
  const input: unknown = JSON.parse(
    await readFile(new URL("./forecast/input.json", import.meta.url), "utf8"),
  );
  const { proposal, review } = await prepareForecast(reader, {
    baseUrl, workspaceId, projectId, versionId, environment: "development", maxMicroUsd: Number(ceiling),
  }, input);

  // A quote can fit the app's ceiling while the project or workspace is short.
  const hold = forecastHoldSeconds(review.timeoutSeconds, review.maxAttempts);
  const usage = await reader.usage().catch(() => null);
  if (!usage || ![usage.availableSeconds, usage.remainingProjectSeconds].every(
    seconds => Number.isSafeInteger(seconds) && seconds >= 0,
  )) throw new ProposalError("unavailable");

  const shortfalls: string[] = [];
  if (usage.availableSeconds < hold) shortfalls.push("workspace credit");
  if (usage.remainingProjectSeconds < hold) shortfalls.push("project budget");
  const quote = formatForecastReview({
    ...review, id: null, input: proposal.payload, sharedCapMicroUsd: proposal.maxMicroUsd,
    destination: { workspace: workspaceId, project: projectId, environment: proposal.environment },
  });
  return { quote, shortfalls };
}

if (import.meta.main) {
  try {
    const { quote, shortfalls } = await developmentPrice(process.argv.slice(2), process.env);
    console.log(quote);
    if (shortfalls.length) {
      console.error("Stop. Insufficient " + shortfalls.join(" and ") + " for this hold.");
      process.exitCode = 1;
    } else {
      console.log("Workspace credit and project budget cover this hold now. Recheck before approval.");
    }
  } catch (error) {
    const code = error instanceof ProposalError ? error.code : "unavailable";
    console.error("No forecast quote (" + code + "). See examples/forecast/review.md. No job submitted.");
    process.exitCode = 1;
  }
}
