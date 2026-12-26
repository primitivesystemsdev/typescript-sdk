// Format a server-prepared review as plain text. Submits and prints nothing.
import type { createForecastReview } from "./forecast-review.mts";
import { forecastHoldSeconds } from "./forecast-submit.mts";
import { parseForecastInput } from "./forecast/jobs/demand.ts";

type SavedReview = Awaited<ReturnType<typeof createForecastReview>>;
// A null ID marks an unsaved estimate, which also hides the input.
type Review = Omit<SavedReview, "id"> & { id: string | null };

// Quote text and escape control, bidi and invisible characters. Other Unicode stays readable.
function quoted(text: string): string {
  return JSON.stringify(text).replace(/(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/gu,
    c => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

// Move the decimal point in the digits. Dividing can round large amounts.
function usd(microUsd: number): string {
  const digits = String(microUsd).padStart(7, "0");
  return `$${digits.slice(0, -6)}.${digits.slice(-6)}`;
}

// The server saves exactly this JSON, which holds only fixed keys and integers.
function isSavedInput(payload: string): boolean {
  try {
    return JSON.stringify(parseForecastInput(JSON.parse(payload))) === payload;
  } catch {
    return false; // Parser errors can repeat untrusted text.
  }
}

export function formatForecastReview(review: Review): string {
  const { id, destination, input, versionId, timeoutSeconds, maxAttempts,
    costMicroUsd, maxCreditMicroUsd, sharedCapMicroUsd } = review;
  const numbers = [costMicroUsd, maxCreditMicroUsd, sharedCapMicroUsd];
  if (timeoutSeconds !== 120 || maxAttempts !== 2 ||
      !numbers.every(n => Number.isSafeInteger(n) && n >= 0) ||
      sharedCapMicroUsd !== Math.max(costMicroUsd, maxCreditMicroUsd) || !isSavedInput(input))
    throw new Error("Review unavailable");

  return [
    ...(id === null ? ["Unsaved forecast estimate"] : ["Forecast review", `Request ID: ${quoted(id)}`]),
    `Workspace: ${quoted(destination.workspace)}`,
    `Project: ${quoted(destination.project)}`,
    `Environment: ${quoted(destination.environment)}`,
    `Version: ${quoted(versionId)}`,
    `Input: ${id === null ? "validated locally" : input}`,
    `Each attempt: up to ${timeoutSeconds} seconds, plus a ${forecastHoldSeconds(timeoutSeconds, 1) - timeoutSeconds} second start allowance`,
    `Total hold: ${forecastHoldSeconds(timeoutSeconds, maxAttempts)} seconds for up to ${maxAttempts} attempts`,
    `Current quote: ${usd(costMicroUsd)}`,
    `Maximum credit: ${usd(maxCreditMicroUsd)}`,
    `Shared ceiling: ${usd(sharedCapMicroUsd)} (quote and credit must each fit)`,
    "For review only. This submits nothing and reserves no credit. Version and price can still change.",
  ].join("\n");
}
