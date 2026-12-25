// Check forecastStore against an isolated, empty demo database with its schema in place.
// Pass two independent autocommit query functions. This leaves three demo rows behind.
import assert from "node:assert/strict";
import { forecastStore, type Query } from "./forecast-store.mts";
import type { Decision, Proposal } from "./forecast-submit.mts";

const owner = "demo-owner", other = "demo-other";
const input = { history: [42, 38, 51, 47], horizon: 4, trials: 5000, seed: 7 };
const payload = JSON.stringify(input);
const { history, horizon, trials, seed } = input;
const proposal: Proposal = {
  payload: JSON.stringify({ seed, trials, horizon, history }, null, 2), // Saved in canonical form.
  versionId: "ver_" + "a".repeat(32), baseUrl: "https://forecast.invalid",
  workspaceId: "workspace-1", projectId: "project-1", environment: "demo", maxMicroUsd: 1200,
};
const changes: Partial<Proposal>[] = [
  { payload: JSON.stringify({ ...input, seed: 8 }) }, { versionId: "ver_" + "b".repeat(32) },
  { baseUrl: "https://changed.invalid" }, { workspaceId: "workspace-2" }, { projectId: "project-2" },
  { environment: "changed" }, { maxMicroUsd: 1201 },
];
const runId = (digit: string) => "run_" + digit.repeat(32);

export async function checkForecastStore(left: Query, right: Query): Promise<void> {
  const a = forecastStore(left), b = forecastStore(right);
  async function propose() {
    const id = await a.propose(owner, proposal);
    assert.match(id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    const approved = await b.store.pending(owner, id);
    assert.ok(approved);
    assert.deepEqual(approved, { ...proposal, payload });
    return { id, approved: Object.freeze(approved) };
  }

  // Another owner or a changed approval cannot claim the request.
  const { id, approved } = await propose();
  assert.equal(await b.store.pending(other, id), undefined);
  assert.equal(await b.find(other, id), undefined);
  assert.equal(await b.store.claim(other, id, approved), false);
  for (const change of changes)
    assert.equal(await b.store.claim(owner, id, { ...approved, ...change }), false, Object.keys(change)[0]);
  assert.deepEqual(await a.find(owner, id), { state: "pending_approval" });

  // Simultaneous claims have one winner, and both connections see the unknown outcome.
  const claims = await Promise.all([a.store.claim(owner, id, approved), b.store.claim(owner, id, approved)]);
  assert.deepEqual([...claims].sort(), [false, true]);
  for (const { find } of [a, b]) assert.deepEqual(await find(owner, id), { state: "submission_unknown" });

  // A new store cannot reclaim it.
  const reopened = forecastStore(right);
  assert.equal(await reopened.store.pending(owner, id), undefined);
  assert.equal(await reopened.store.claim(owner, id, approved), false);
  assert.deepEqual(await reopened.find(owner, id), { state: "submission_unknown" });

  // The owner records one receipt. Later writes cannot replace it.
  const winner = claims[0] ? a : b;
  await assert.rejects(winner.store.record(other, id, { state: "submitted", runId: runId("e") }));
  await winner.store.record(owner, id, { state: "submitted", runId: runId("c") });
  assert.equal(await reopened.find(other, id), undefined);
  await assert.rejects(winner.store.record(owner, id, { state: "submitted", runId: runId("d") }));
  assert.deepEqual(await reopened.find(owner, id),
    { state: "submitted", runId: runId("c"), versionId: proposal.versionId, payload });

  // Rejection and mismatch are final too.
  const decisions: Decision[] = [{ state: "rejected" }, { state: "mismatch", runId: runId("f") }];
  for (const decision of decisions) {
    const next = await propose();
    assert.equal(await a.store.claim(owner, next.id, next.approved), true);
    await a.store.record(owner, next.id, decision);
    await assert.rejects(a.store.record(owner, next.id, { state: "submitted", runId: runId("d") }));
    assert.equal(await b.store.pending(owner, next.id), undefined);
    assert.equal(await b.find(other, next.id), undefined);
    assert.deepEqual(await b.find(owner, next.id), { state: decision.state });
  }
}
