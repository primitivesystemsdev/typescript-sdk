// Offline preview of an owner's forecast review. Everything except the sample input is simulated.
import { readFile } from "node:fs/promises";
import { formatForecastReview } from "./forecast-print.mts";
import { prepareForecast, type ForecastReader, type ForecastTarget } from "./forecast-proposal.mts";
import type { createForecastReview } from "./forecast-review.mts";
import { forecastHoldSeconds } from "./forecast-submit.mts";

const account = {
  workspaceId: "fictional-workspace", projectId: "fictional-project", environment: "simulated",
};
const target: ForecastTarget = {
  baseUrl: "https://preview.invalid", ...account, versionId: "ver_" + "0".repeat(32), maxMicroUsd: 30_000,
};
const reader: ForecastReader = {
  baseUrl: target.baseUrl,
  me: async () => ({ ...account, scopes: ["read"], expiresAt: null, backend: "simulated" }),
  jobs: {
    list: async () => ({
      items: [{
        name: "forecast",
        activeVersionId: target.versionId,
        versions: [{
          id: target.versionId, name: "forecast", active: true, digest: "simulated",
          createdAt: "2000-01-01T00:00:00.000Z", inputSchema: {}, timeoutSeconds: 120, maxAttempts: 2,
        }],
      }],
    }),
  },
  estimate: async ({ timeoutSeconds, maxAttempts }) => ({
    reservedSeconds: forecastHoldSeconds(timeoutSeconds, maxAttempts),
    costMicroUsd: 11_111, maxCreditMicroUsd: 22_222, incrementalMicroUsd: 0, // Invented amounts.
  }),
};

export async function sampleReview() {
  const input: unknown = JSON.parse(
    await readFile(new URL("./forecast/input.json", import.meta.url), "utf8"),
  );
  const { proposal, review } = await prepareForecast(reader, target, input);
  const preview: Awaited<ReturnType<typeof createForecastReview>> = {
    id: "SIMULATED-NOT-SAVED",
    destination: {
      workspace: "Fictional workspace", project: "Fictional project", environment: "Simulated",
    },
    input: proposal.payload,
    versionId: proposal.versionId,
    timeoutSeconds: review.timeoutSeconds,
    maxAttempts: review.maxAttempts,
    costMicroUsd: review.costMicroUsd,
    maxCreditMicroUsd: review.maxCreditMicroUsd,
    sharedCapMicroUsd: proposal.maxMicroUsd,
  };
  return preview;
}

if (import.meta.main) {
  try {
    const review = await sampleReview();
    console.log([
      "Simulated forecast. The ID, destination, version and prices are fictional.",
      formatForecastReview(review),
      "No request was sent. Nothing was saved or reserved.",
    ].join("\n\n"));
  } catch {
    console.error("Preview unavailable. No request was sent.");
    process.exitCode = 1;
  }
}
