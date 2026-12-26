// Run with: node --test weekly-counts.test.mts
// Only the tests write files, in a temporary directory that they remove.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { forecast } from "./jobs/demand.ts";
import { DEFAULTS, weeklyForecastInput } from "./weekly-counts.mts";
import { readWeeklyRequest } from "./weekly-request.mts";

const SCRIPT = fileURLToPath(new URL("./weekly-counts.mts", import.meta.url));
const SAMPLE = [42, 38, 51, 47, 40, 55, 49, 44, 53, 46, 50, 41];
const directory = mkdtempSync(join(tmpdir(), "weekly-counts-"));
after(() => rmSync(directory, { recursive: true, force: true }));

function csv(units: number[], start = "2026-01-05"): string {
  const first = Date.parse(`${start}T00:00:00Z`);
  const rows = units.map((count, i) => `${new Date(first + i * 604_800_000).toISOString().slice(0, 10)},${count}\n`);
  return `week,units\n${rows.join("")}`;
}

const parse = (text: string, settings: { horizon: number; seed: number; trials: number } = DEFAULTS) => weeklyForecastInput(Buffer.from(text), settings);

function save(name: string, content: string): string {
  const path = join(directory, name);
  writeFileSync(path, content);
  return path;
}

function command(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: {}, timeout: 10_000 });
}

function assertFails(result: ReturnType<typeof command>, message: RegExp) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, message);
}

test("the command reproduces the sample forecast", async () => {
  const result = command(save("sample.csv", csv(SAMPLE)));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  const input = JSON.parse(result.stdout);
  assert.deepEqual(input, { history: SAMPLE, horizon: 4, trials: 5000, seed: 7 });
  assert.deepEqual(await forecast(input), { horizon: 4, trials: 5000, mean: 185.32, p10: 171, p50: 185, p90: 199 });
});

test("the sample file supports four and ten weeks and preserves the default settings", () => {
  const path = fileURLToPath(new URL("./weeks.csv", import.meta.url));
  const result = command(path, "--forecast");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    horizon: 4, trials: 5000, mean: 185.32, p10: 171, p50: 185, p90: 199,
  });
  const ten = command(path, "--horizon", "10", "--forecast");
  assert.equal(ten.status, 0, ten.stderr);
  assert.deepEqual(JSON.parse(ten.stdout), {
    horizon: 10, trials: 5000, mean: 462.94, p10: 442, p50: 463, p90: 484,
  });
  assert.deepEqual(JSON.parse(command(path).stdout), { history: SAMPLE, ...DEFAULTS });
});

test("the command accepts options", () => {
  const result = command(save("options.csv", csv(SAMPLE)), "--horizon", "8", "--seed", "0", "--trials", "100");
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { history: SAMPLE, horizon: 8, trials: 100, seed: 0 });
});

test("accepts a BOM, CRLF and no final line ending", () => {
  const text = csv(SAMPLE);
  assert.deepEqual(parse("\uFEFF" + text.replaceAll("\n", "\r\n")), parse(text));
  assert.deepEqual(parse(text.trimEnd()), parse(text));
});

test("accepts year changes and leap days", () => {
  assert.equal(parse(csv(SAMPLE, "2023-12-25")).history.length, 12);
  assert.equal(parse(csv(SAMPLE, "0001-01-01")).history.length, 12);
  assert.throws(() => parse(csv(SAMPLE, "0000-01-03")), /Line 2 must start with a real Monday/);
});

test("enforces 4 to 520 weeks", () => {
  for (const weeks of [4, 520]) assert.equal(parse(csv(Array(weeks).fill(1_000_000))).history.length, weeks);
  for (const weeks of [0, 3, 521]) assert.throws(() => parse(csv(Array(weeks).fill(1))), /4 to 520/);
});

test("enforces unit and setting bounds", () => {
  assert.deepEqual(parse(csv([0, 1_000_000, 0, 1])).history, [0, 1_000_000, 0, 1]);
  assert.throws(() => parse(csv([1, 1_000_001, 1, 1])), /^RangeError: Line 3 /);

  const text = csv(SAMPLE);
  const bounds = { horizon: [1, 104], trials: [100, 20_000], seed: [0, 4_294_967_295] };
  for (const [name, [min, max]] of Object.entries(bounds)) {
    for (const value of [min, max]) assert.doesNotThrow(() => parse(text, { ...DEFAULTS, [name]: value }));
    for (const value of [min - 1, max + 1]) {
      assert.throws(() => parse(text, { ...DEFAULTS, [name]: value }), new RegExp(`${name} must be`));
    }
  }
});

test("rejects any other header", () => {
  for (const header of ["", "Week,units", "week, units", '"week","units"', "week;units", "week,units,"]) {
    assert.throws(() => parse(csv(SAMPLE).replace("week,units", header)), /Line 1 must be exactly/);
  }
  assert.throws(() => parse(""), /Line 1 must be exactly/);
});

test("rejects malformed rows", () => {
  const rows = [
    "", "2026-01-12", "2026-01-12,", "2026-01-12,38,", '2026-01-12,"38"', "2026-01-12, 38", "2026-01-12,38 ",
    "2026-01-12,-1", "2026-01-12,+38", "2026-01-12,038", "2026-01-12,38.0", "2026-01-12,1e3", "2026-01-12;38",
    "2026-1-12,38", "12/01/2026,38", "2026-01-12,38\r2026-01-19,1",
  ];
  for (const row of rows) {
    assert.throws(() => parse(csv(SAMPLE).replace("2026-01-12,38", row)), /Line 3 must be YYYY-MM-DD,UNITS/, JSON.stringify(row));
  }
  assert.throws(() => parse(csv(SAMPLE) + "\n"), /Line 14 must be YYYY-MM-DD,UNITS/);
});

test("rejects dates that are not real Mondays", () => {
  for (const date of ["2026-01-13", "2026-01-11", "2026-02-30", "2026-13-01", "2026-00-05"]) {
    assert.throws(() => parse(csv(SAMPLE).replace("2026-01-12", date)), /Line 3 must start with a real Monday/, date);
  }
});

test("rejects gaps, duplicates and reversed weeks", () => {
  for (const date of ["2026-01-19", "2026-01-05", "2025-12-29"]) {
    assert.throws(() => parse(csv(SAMPLE).replace("2026-01-12", date)), /Line 3 must be exactly one week/, date);
  }
});

test("rejects invalid UTF-8", () => {
  const bytes = Buffer.concat([Buffer.from(csv(SAMPLE)), Buffer.from([0xff])]);
  assert.throws(() => weeklyForecastInput(bytes), /valid UTF-8/);
});

test("the command rejects directories and oversized files", () => {
  assertFails(command(directory), /regular file/);
  assertFails(command(save("limit.csv", "x".repeat(16_384))), /Line 1/);
  assertFails(command(save("large.csv", "x".repeat(16_385))), /at most 16384 bytes/);
});

test("the command rejects a named pipe without waiting", { skip: process.platform === "win32" }, () => {
  const path = join(directory, "pipe");
  assert.equal(spawnSync("mkfifo", [path]).status, 0);
  assertFails(command(path), /regular file/);
});

test("command errors do not repeat input", () => {
  const good = save("good.csv", csv(SAMPLE));
  const attempts = [
    [save("private.csv", csv(SAMPLE).replace("2026-01-12,38", "2026-01-12,SECRET"))],
    [join(directory, "SECRET.csv")],
    [good, "--seed", "SECRET"],
    [good, "--SECRET"],
    [good, "SECRET"],
  ];
  for (const args of attempts) {
    const result = command(...args);
    assertFails(result, /\S/);
    assert.doesNotMatch(result.stderr, /SECRET/);
  }
});

test("the command requires a file and whole-number options", () => {
  assertFails(command(), /Use node weekly-counts\.mts FILE/);
  const path = save("numbers.csv", csv(SAMPLE));
  for (const value of ["", "1.5", "0x10", "1e2"]) {
    assertFails(command(path, `--horizon=${value}`), /whole numbers/);
  }
  assertFails(command(path, "--horizon", "105"), /horizon must be an integer from 1 to 104/);
});

const posix = { skip: process.platform === "win32" };

test("--prepare saves the exact private input and prints only the forecast", posix, () => {
  const args = [save("prepare.csv", csv(SAMPLE)), "--horizon", "10"];
  const path = join(directory, "prepared.json");
  const result = command(...args, "--prepare", path);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, command(...args, "--forecast").stdout);
  assert.equal(JSON.parse(result.stdout).p90, 484);
  assert.equal(readFileSync(path, "utf8"), `${JSON.stringify({ history: SAMPLE, horizon: 10, trials: 5000, seed: 7 })}\n`);
  assert.equal(lstatSync(path).mode & 0o777, 0o600);
});

test("--prepare never touches an existing file, symlink or pipe", posix, () => {
  const input = save("existing.csv", csv(SAMPLE));
  const file = save("existing.json", "keep");
  const link = join(directory, "link.json"), dangling = join(directory, "dangling.json");
  const target = join(directory, "absent.json"), pipe = join(directory, "pipe.json");
  symlinkSync(file, link);
  symlinkSync(target, dangling);
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  for (const path of [file, link, dangling, pipe]) assertFails(command(input, "--prepare", path), /Could not create/);
  assert.equal(readFileSync(file, "utf8"), "keep");
  assert.equal(existsSync(target), false);
  for (const path of [link, dangling]) assert.ok(lstatSync(path).isSymbolicLink());
  assert.ok(lstatSync(pipe).isFIFO());
});

test("--prepare rejects bad options and input before writing", posix, () => {
  const good = save("accepted.csv", csv(SAMPLE));
  const bad = save("malformed.csv", csv(SAMPLE).replace("2026-01-12,38", "2026-01-12,SECRET"));
  const shared = join(directory, "shared");
  mkdirSync(shared);
  chmodSync(shared, 0o755);
  const path = join(directory, "SECRET.json");
  const attempts: [string[], RegExp][] = [
    [[good, "--prepare", path, "--forecast"], /without --forecast/],
    [[good, "--prepare", path, "--prepare", path], /only once/],
    [[good, "--prepare", path, `--prepare=${path}`], /only once/],
    [[good, "--prepare", path, "--horizon", "4", "--horizon", "10"], /only once/],
    [[good, "--prepare", path, "--horizon", "105"], /horizon must be/],
    [[good, "--prepare"], /Check the file path and options/],
    [[good, "--prepare="], /new \.json file/],
    [[good, "--prepare", join(directory, "SECRET.txt")], /new \.json file/],
    [[good, "--prepare", join(directory, ".json")], /new \.json file/],
    [[good, "--prepare", join(directory, "SECRET", "new.json")], /Check the file path and options/],
    [[good, "--prepare", join(shared, "SECRET.json")], /directory that you own/],
    [[bad, "--prepare", path], /Line 3 must be/],
  ];
  const before = readdirSync(directory, { recursive: true });
  for (const [args, message] of attempts) {
    const result = command(...args);
    assertFails(result, message);
    assert.doesNotMatch(result.stderr, /SECRET/);
  }
  assert.deepEqual(readdirSync(directory, { recursive: true }), before);
});

const url = "https://shop.invalid/review";
const headers = { "Content-Type": "text/csv; charset=UTF-8" };

function upload(body: ReadableStream<Uint8Array>, extra = {}) {
  const init = { method: "POST", headers: { ...headers, ...extra }, body, duplex: "half" as const };
  return new Request(url, init);
}

test("a split BOM and weekly rows give exactly the file input for the selected lead time", async () => {
  const bytes = new TextEncoder().encode("\uFEFF" + csv(SAMPLE));
  const request = upload(new ReadableStream({
    start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); },
  }));
  const input = await readWeeklyRequest(request, 10);
  assert.deepEqual(input, { history: SAMPLE, ...DEFAULTS, horizon: 10 });
  assert.equal((await forecast(input)).p90, 484);
  await assert.rejects(readWeeklyRequest(request, 10), /fresh CSV/);
});

test("oversized chunked uploads stop reading, even with no length or a misleading length", async () => {
  for (const extra of [{}, { "Content-Length": "1" }]) {
    let canceled = false;
    const request = upload(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(16384)); c.enqueue(Uint8Array.of(1)); },
      cancel() { canceled = true; },
    }), extra);
    await assert.rejects(readWeeklyRequest(request, 4), /16384 bytes/);
    assert.equal(canceled, true);
    assert.equal(request.body?.locked, false);
  }
});

test("an aborted upload stops a pending read and never accepts a partial request", { timeout: 2000 }, async () => {
  for (const alreadyStopped of [false, true]) {
    const controller = new AbortController();
    let canceled = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(source) { source.enqueue(Buffer.from(csv(SAMPLE))); }, // Still waiting for EOF.
      cancel() { canceled++; },
    });
    const init = { method: "POST", headers, body: stream, duplex: "half" as const, signal: controller.signal };
    const request = new Request(url, init);
    if (alreadyStopped) controller.abort();
    const pending = readWeeklyRequest(request, 4);
    await Promise.resolve();
    controller.abort();
    await assert.rejects(pending, /complete CSV/);
    assert.equal(canceled, 1);
    assert.equal(stream.locked, false);
  }
});

test("rejects a partial file, broken stream, wrong media type and invalid horizon", async () => {
  const body = csv(SAMPLE), method = "POST";
  const partial = new Request(url, { method, headers: { ...headers, "Content-Length": String(body.length + 1) }, body });
  await assert.rejects(readWeeklyRequest(partial, 4), /complete CSV/);
  const broken = upload(new ReadableStream({ start(c) { c.error(new Error("PRIVATE")); } }));
  await assert.rejects(readWeeklyRequest(broken, 4), /^RangeError: Use a complete CSV body of at most 16384 bytes\.$/);
  await assert.rejects(readWeeklyRequest(new Request(url, { method, body }), 4), /text\/csv/);
  await assert.rejects(readWeeklyRequest(new Request(url, { method, headers, body }), 0), /horizon/);
});
