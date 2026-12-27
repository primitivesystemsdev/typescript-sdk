import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync,
  unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { buildRegistry } from "./build-registry.mjs";

const root = dirname(import.meta.dirname);
const text = path => readFileSync(path, "utf8");
const digest = data => createHash("sha256").update(data).digest("hex");
const items = ["report-recovery", "forecast-routes", "forecast-postgres", "forecast-nextjs"];

function temporary(t) {
  const folder = mkdtempSync(join(tmpdir(), "sdk-registry-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test("all four raw item URLs embed the reviewed files without changing dependencies", t => {
  const first = temporary(t);
  const second = temporary(t);
  buildRegistry(root, first);
  buildRegistry(root, second);
  const names = ["registry.json", ...items.map(name => name + ".json")].sort();
  assert.deepEqual(readdirSync(first).sort(), ["SHA256SUMS", ...names]);
  const sums = names.map(name => {
    const data = readFileSync(join(first, name));
    assert.deepEqual(data, readFileSync(join(second, name)));
    return digest(data) + "  " + name + "\n";
  }).join("");
  for (const directory of [first, second]) assert.equal(text(join(directory, "SHA256SUMS")), sums);

  const raw = text(join(first, "registry.json"));
  assert.equal(raw, text(join(root, "registry.json")));
  const index = JSON.parse(raw);
  assert.deepEqual(index.items.map(i => i.name), items);
  assert.deepEqual(index.items.map(i => i.files.length), [3, 6, 3, 9]);
  for (const source of index.items) {
    const installed = JSON.parse(text(join(first, source.name + ".json")));
    assert.equal(installed.$schema, "https://ui.shadcn.com/schema/registry-item.json");
    delete installed.$schema;
    for (const file of installed.files) {
      assert.equal(file.content, text(join(root, file.path)));
      delete file.content;
    }
    assert.deepEqual(installed, source);
  }
});

// Stage only the listed public inputs. No app directory, Git checkout or npm installation.
function fixture(t) {
  const copy = temporary(t);
  const manifest = "scripts/registry-sources.sha256";
  const names = text(join(root, manifest)).trimEnd().split("\n").map(line => line.slice(66));
  for (const name of [manifest, ...names]) {
    const path = join(copy, name);
    assert.ok(path.startsWith(copy + "/"));
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(root, name), path);
  }
  return copy;
}

test("ignore unrelated files and refuse modified or linked inputs before writing", t => {
  const copy = fixture(t);
  writeFileSync(join(copy, ".env"), "unrelated");
  const out = temporary(t);
  buildRegistry(copy, out);
  const baseline = temporary(t);
  buildRegistry(root, baseline);
  assert.equal(text(join(out, "SHA256SUMS")), text(join(baseline, "SHA256SUMS")));
  const path = join(copy, "examples/forecast-submit.mts");
  writeFileSync(path, "changed");
  const empty = temporary(t);
  assert.throws(() => buildRegistry(copy, empty), /Review changes/);
  unlinkSync(path);
  symlinkSync(join(root, "examples/forecast-submit.mts"), path);
  assert.throws(() => buildRegistry(copy, empty), /regular file/);
  assert.deepEqual(readdirSync(empty), []);
});

test("reject changed paths, targets and floating references even after refreshing the index hash", t => {
  const copy = fixture(t);
  const out = temporary(t);
  const file = join(copy, "registry.json");
  const manifest = join(copy, "scripts/registry-sources.sha256");
  const original = text(file);
  for (const edit of [
    xs => { xs[0].dependencies[0] = "@primitivesystemsdev/sdk@latest"; },
    xs => { xs[1].dependencies[0] = "@primitivesystemsdev/sdk@0.2.3"; },
    xs => { xs[0].files[0].path = "../local.mjs"; },
    xs => { xs[1].files[0].target = "~/app/page.tsx"; },
    xs => { xs[2].registryDependencies[0] = "primitivesystemsdev/typescript-sdk/forecast-routes#main"; },
    xs => { xs[3].files.pop(); },
  ]) {
    const index = JSON.parse(original);
    edit(index.items);
    const raw = JSON.stringify(index);
    writeFileSync(file, raw);
    writeFileSync(manifest, text(manifest).replace(/^[0-9a-f]{64}/, digest(raw)));
    assert.throws(() => buildRegistry(copy, out), /Unexpected registry|pinned GitHub|exact SDK/);
    assert.deepEqual(readdirSync(out), []);
  }
});

test("do not merge into an occupied directory or follow an output link", t => {
  const folder = temporary(t);
  writeFileSync(join(folder, "existing"), "keep");
  const link = join(folder, "output");
  symlinkSync(temporary(t), link);
  for (const path of [folder, link]) assert.throws(() => buildRegistry(root, path), /empty output/);
  assert.equal(text(join(folder, "existing")), "keep");
  assert.deepEqual(readdirSync(link), []);
});
