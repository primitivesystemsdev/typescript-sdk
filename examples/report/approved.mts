// A trusted server with one private, persistent SQLite file. Schema in approved.test.mts.
// Authenticate the owner and check access on every call. Never take a review or key from a form.
import { hash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { Jobs } from "@primitivesystemsdev/sdk";
import { readReport } from "../report-file.mjs";
import type { reviewReport } from "./review.mts";

type Review = Awaited<ReturnType<typeof reviewReport>>;
const headers = { "Cache-Control": "private, no-store" };
const reply = (state: string, status = 200) => Response.json({ state }, { status, headers });
const sha = (text: string) => hash("sha256", text);

// Once per new proposal. Save the returned ID and show this exact review and input to the owner.
export function saveReportReview(db: DatabaseSync, owner: string, input: unknown, review: Review) {
  const id = randomUUID();
  const payload = JSON.stringify(input);
  if (typeof owner !== "string" || !owner || db.isTransaction || review.decision !== "review" || review.blockers.length ||
      !payload || sha(payload) !== review.inputSha256 || !/^[a-f0-9]{64}$/.test(review.csvSha256))
    throw new Error("Use the original input and a successful report review");
  const proposal = JSON.stringify({ owner, id, payload, review });
  db.prepare("INSERT INTO reports(owner,id,proposal,state) VALUES (?,?,?,'waiting')")
    .run(owner, id, proposal);
  return { id, reviewSha256: sha(proposal) };
}

async function connect(key: string, review: Review, scopes: string[]) {
  const jobs = new Jobs({ baseUrl: "https://primitivesystems.dev", apiKey: key, retries: 0 });
  const me = await jobs.me();
  if (me.workspaceId !== review.workspaceId || me.projectId !== review.projectId ||
      me.environment !== "development" || !isDeepStrictEqual(me.scopes.toSorted(), scopes) ||
      !(me.expiresAt === null || Date.parse(me.expiresAt) > Date.now()))
    throw new Error("Check the development project and key scope");
  return jobs;
}

// Specific to report.ts. Submission by name cannot pin a version or enforce a price cap.
async function current(jobs: Jobs, review: Review) {
  const limits = { timeoutSeconds: 120, maxAttempts: 1 };
  const q = await jobs.estimate(limits);
  if (q.reservedSeconds !== 180 || q.reservedSeconds !== review.reservedSeconds ||
      q.costMicroUsd !== review.costMicroUsd || q.maxCreditMicroUsd !== review.maxCreditMicroUsd ||
      q.incrementalMicroUsd !== 0) return false;
  const u = await jobs.usage();
  if (u.currency !== "USD" || ![u.availableSeconds, u.remainingProjectSeconds]
      .every(n => Number.isSafeInteger(n) && n >= q.reservedSeconds)) return false;
  const matches = (await jobs.jobs.list()).items.filter(job => job.name === "report");
  const active = matches[0]?.versions.filter(v => v.active === true) ?? [];
  return matches.length === 1 && matches[0].activeVersionId === review.versionId && active.length === 1 &&
    active[0].id === review.versionId && active[0].digest === review.bundleDigest &&
    active[0].name === "report" && active[0].timeoutSeconds === 120 && active[0].maxAttempts === 1;
}

// Only on an explicit, authorized approval POST. Match the digest in the saved owner grant.
export async function approveReport(db: DatabaseSync, owner: string, id: string, approved: string, runKey: string) {
  const row = db.prepare("SELECT state,proposal FROM reports WHERE owner=? AND id=?").get(owner, id);
  if (!row) return reply("not_found", 404);
  if (row.state !== "waiting") return reply("check_status");
  const proposal = String(row.proposal);
  const saved = JSON.parse(proposal);
  if (db.isTransaction || sha(proposal) !== approved || saved.owner !== owner || saved.id !== id)
    return reply("review_required", 409);

  let jobs: Jobs;
  try {
    jobs = await connect(runKey, saved.review, ["read", "run"]);
    if (!await current(jobs, saved.review)) return reply("review_required", 409);
  } catch {
    return reply("check_project", 503);
  }
  // Commit before sending. Never hold a transaction across a network request.
  if (db.isTransaction || db.prepare(`UPDATE reports SET state='submission_unknown'
    WHERE owner=? AND id=? AND proposal=? AND state='waiting'`).run(owner, id, proposal).changes !== 1)
    return reply("check_status");

  try {
    const receipt = await jobs.runs.create("report", { input: JSON.parse(saved.payload), idempotencyKey: id });
    if (db.isTransaction || typeof receipt.id !== "string" || !/^run_[a-f0-9]{32}$/.test(receipt.id))
      return reply("submission_unknown");
    const matches = receipt.job === "report" && receipt.versionId === saved.review.versionId;
    const state = matches ? "submitted" : "mismatch";
    if (db.prepare(`UPDATE reports SET state=?,run_id=?
      WHERE owner=? AND id=? AND proposal=? AND state='submission_unknown'`)
      .run(state, receipt.id, owner, id, proposal).changes !== 1) return reply("check_status");
    return reply(state, matches ? 202 : 409);
  } catch {
    return reply("submission_unknown");
  }
}

// GET only. Reopening the app never triggers approval or a submission.
export async function reportStatus(db: DatabaseSync, owner: string, id: string, readKey: string) {
  const row = db.prepare("SELECT * FROM reports WHERE owner=? AND id=?").get(owner, id);
  if (!row) return reply("not_found", 404);
  const saved = JSON.parse(String(row.proposal));
  if (saved.owner !== owner || saved.id !== id) return reply("not_found", 404);
  if (row.state !== "submitted") return reply(String(row.state), row.state === "mismatch" ? 409 : 200);
  if (typeof row.run_id !== "string" || !/^run_[a-f0-9]{32}$/.test(row.run_id) ||
      !/^[a-f0-9]{64}$/.test(saved.review.csvSha256)) return reply("mismatch", 409);
  try {
    const jobs = await connect(readKey, saved.review, ["read"]);
    const run = await jobs.runs.get(row.run_id);
    if (run.id !== row.run_id || run.job !== "report" || run.versionId !== saved.review.versionId)
      return reply("mismatch", 409);
    if (run.status !== "succeeded") return reply(run.status);

    // Let the file reader inspect the same run we just checked.
    const reader = { runs: { get: async () => run }, artifacts: jobs.artifacts };
    const bytes = await readReport(reader, row.run_id, saved.review.csvSha256);
    return new Response(bytes, { headers: {
      ...headers, "Content-Type": "text/csv", "Content-Disposition": 'attachment; filename="report.csv"',
    } });
  } catch {
    return reply("report_unavailable", 503);
  }
}
