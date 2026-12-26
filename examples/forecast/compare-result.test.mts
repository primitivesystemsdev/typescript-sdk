// Offline tests: node --test compare-result.test.mts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { forecast, parseForecastInput } from "./jobs/demand.ts";

const script = fileURLToPath(new URL("./compare-result.mts", import.meta.url));
const samplePath = fileURLToPath(new URL("./input.json", import.meta.url));
const sampleText = readFileSync(samplePath, "utf8");
const expected = await forecast(parseForecastInput(JSON.parse(sampleText)));
const good = JSON.stringify(expected);
const MAX_BYTES = 64 * 1024;

const dir = mkdtempSync(join(tmpdir(), "compare-result-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const MATCH = { status: 0, stdout: "All six values match the local calculation.\n", stderr: "" };
const DIFFERENT = { status: 3, stdout: "At least one value differs from the local calculation.\n", stderr: "" };
const INVALID = { status: 2, stdout: "", stderr: "Check both files. Use node compare-result.mts INPUT.json OUTPUT.json\n" };

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: {}, timeout: 30000 });
  return { status, stdout, stderr };
}

function save(name: string, content: string | Uint8Array): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

const check = (output: string | Uint8Array) => run(samplePath, save("output.json", output));

test("default sample matches, in any key order", () => {
  assert.deepEqual(check(good), MATCH);
  assert.deepEqual(check(JSON.stringify(Object.fromEntries(Object.entries(expected).reverse()), null, 2)), MATCH);
});

test("a plausible wrong p50 with an unchanged p90 is different", () => {
  const p50 = expected.p50 + 1;
  assert.ok(expected.p10 < p50 && p50 < expected.p90);
  assert.deepEqual(check(JSON.stringify({ ...expected, p50 })), DIFFERENT);
});

test("a change in any single field is different", () => {
  for (const [name, value] of Object.entries(expected)) {
    assert.deepEqual(check(JSON.stringify({ ...expected, [name]: value + 0.01 })), DIFFERENT, name);
  }
});

test("wrong fields and non-finite or non-number values are invalid", () => {
  const { p90, ...missing } = expected;
  const outputs = [
    JSON.stringify({ ...expected, status: "private-marker" }),
    JSON.stringify(missing),
    JSON.stringify({ ...missing, p95: p90 }),
    JSON.stringify({ result: expected }),
    JSON.stringify({ ...expected, p90: String(p90) }),
    JSON.stringify(missing).replace(/}$/, ',"p90":1e999}'),
    "null",
    "[]",
  ];
  for (const output of outputs) assert.deepEqual(check(output), INVALID, output);
});

test("malformed JSON, invalid UTF-8 and a byte order mark are invalid", () => {
  assert.deepEqual(check('{"private-marker": '), INVALID);
  assert.deepEqual(check(good + " private-marker"), INVALID);
  assert.deepEqual(check(Buffer.concat([Buffer.from(good), Buffer.from([0xff])])), INVALID);
  assert.deepEqual(check("\uFEFF" + good), INVALID);
});

test("the size limit applies to both files", () => {
  const output = save("good.json", good);
  assert.deepEqual(check(good.padEnd(MAX_BYTES)), MATCH);
  assert.deepEqual(check(good.padEnd(MAX_BYTES + 1)), INVALID);
  assert.deepEqual(run(save("large.json", sampleText.padEnd(MAX_BYTES + 1)), output), INVALID);
});

test("bad input, paths and arguments are invalid", () => {
  const output = save("good.json", good);
  const unknown = JSON.stringify({ ...JSON.parse(sampleText), "private-marker": 1 });
  assert.deepEqual(run(save("input.json", unknown), output), INVALID);
  assert.deepEqual(run(join(dir, "private-marker.json"), output), INVALID);
  assert.deepEqual(run(dir, output), INVALID);
  assert.deepEqual(run(samplePath), INVALID);
  assert.deepEqual(run(samplePath, output, output), INVALID);
});

test("rejects duplicate keys, including escapes and identical repeats", () => {
  assert.deepEqual(check(good.replace("{", '{"p50":0,')), INVALID);
  assert.deepEqual(check(good.replace(/}$/, ',"p50":0}')), INVALID);
  assert.deepEqual(check(good.replace("{", '{"p\\u0035\\u0030":0,')), INVALID);
  const input = save("repeated.json", sampleText.replace("{", '{"seed":7,'));
  assert.deepEqual(run(input, save("good.json", good)), INVALID);
});
