import assert from "node:assert/strict";
import { hash } from "node:crypto";
import test from "node:test";
import { compare, digest } from "./check.mts";
import sample from "./input.json" with { type: "json" };
import job from "./jobs/report.ts";
import { availability } from "./jobs/slots.ts";

test("the job stages the original November export and rejects changed bytes", async () => {
  const saved = Buffer.from([...availability(sample.month)].join(""));
  const signal = new AbortController().signal;
  const expected = () => ({ bytes: saved.length, sha256: hash("sha256", saved) });
  assert.equal(await compare(sample, expected(), signal), 424052);
  saved[0] ^= 1;
  await assert.rejects(compare(sample, expected(), signal), /CSV differs/);
});

test("only the reviewed input shape reaches the calculation", async t => {
  for (const value of [null, { ...sample, extra: true }, { ...sample, accountId: "else" },
    { ...sample, month: "2026-13" }]) assert.throws(() => job.input.parse(value));

  // A changed parser can still produce November's exact bytes from a renamed field.
  const parsed = job.input.parse(sample);
  const parser = t.mock.method(job.input, "parse", () => parsed);
  const expected = await digest([...availability(sample.month)].join(""));
  const signal = new AbortController().signal;
  await assert.rejects(compare({ accountId: sample.accountId, period: sample.month }, expected, signal),
    /jobs\/report\.json requires input field "month"/);
  await assert.rejects(compare({ ...sample, period: sample.month }, expected, signal),
    /field not allowed by jobs\/report\.json/);
  assert.equal(parser.mock.callCount(), 0);
});

test("cancellation while writing stops the stream", async () => {
  const controller = new AbortController();
  let chunks = 0;
  const unexpected = () => { throw new Error("Unexpected context call"); };
  await assert.rejects(job.run(job.input.parse(sample), {
    runId: "local", attemptId: "local-1", attempt: 1, signal: controller.signal,
    log: unexpected, progress: unexpected,
    artifacts: {
      commit: unexpected,
      async put(_name, data) {
        assert(typeof data !== "string" && !(data instanceof Uint8Array));
        for await (const part of data) {
          assert.equal(++chunks, 1);
          assert.equal(part, "date,start_utc,room\n");
          controller.abort();
        }
        return unexpected();
      },
    },
  }), { name: "AbortError" });
  assert.equal(chunks, 1);
});
