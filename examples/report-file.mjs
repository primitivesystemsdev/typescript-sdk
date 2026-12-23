// A server-side example for the report job, which returns { artifactId: file.id }.
// Authenticate the caller and load the saved request under its owner first.
// The optional expected digest comes from an independent calculation.
export async function readReport(jobs, runId, expectedDigest) {
  const run = await jobs.runs.get(runId);
  if (run.id !== runId || run.job !== "report" || run.status !== "succeeded")
    throw new Error("Expected a successful report run");

  const id = run.output?.artifactId;
  if (typeof id !== "string" || !id) throw new Error("Missing report ID");
  const [file, duplicate] = run.artifacts.filter(a => a.id === id);
  if (!file || duplicate || file.name !== "report.csv" || file.contentType !== "text/csv")
    throw new Error("No unique matching report");
  const expiry = Date.parse(file.expiresAt);
  if (!(expiry > Date.now())) throw new Error("Report unavailable");
  if (expectedDigest !== undefined && file.digest !== expectedDigest)
    throw new Error("Unexpected report contents");

  const bytes = await jobs.artifacts.downloadVerified(file);
  if (Date.now() >= expiry) throw new Error("Report expired during download");
  return bytes;
}

// Persist the approved input and key under the owner before the first attempt.
// Only retry when a first execution is still acceptable in the same project.
export async function submitReport(jobs, request) {
  const { input, idempotencyKey } = request;
  if (input === undefined || typeof idempotencyKey !== "string" || !idempotencyKey)
    throw new Error("Missing saved request input or key");
  const receipt = await jobs.runs.create("report", { input, idempotencyKey });
  if (typeof receipt?.id !== "string" || !/^run_[a-f0-9]{32}$/.test(receipt.id) || receipt.job !== "report")
    throw new Error("Missing or mismatched report receipt. Keep the original request unresolved.");
  return receipt;
}
