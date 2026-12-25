import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const schema = "https://ui.shadcn.com/schema/";
const repo = "primitivesystemsdev/typescript-sdk";
const contracts = new Map([
  ["report-recovery", { count: 3, folder: "report", sdk: "0.2.3" }],
  ["forecast-routes", { count: 6, folder: "forecast", sdk: "0.2.3" }],
  ["forecast-postgres", { count: 3, folder: "forecast", parent: "forecast-routes" }],
  ["forecast-nextjs", { count: 9, folder: "forecast", parent: "forecast-postgres" }],
]);

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

// Do not import examples, follow links or walk the checkout. Read each public
// source once and use those same verified bytes for the whole release.
function read(root, path) {
  const file = join(root, path);
  check(realpathSync(file) === file && lstatSync(file).isFile(), "Expected a regular file: " + path);
  const bytes = readFileSync(file);
  check(isUtf8(bytes) && bytes.length > 0, "Expected UTF-8 text: " + path);
  return bytes.toString("utf8");
}

function sources(root) {
  const files = new Map();
  for (const line of read(root, "scripts/registry-sources.sha256").trimEnd().split("\n")) {
    const match = /^([a-f0-9]{64})  (registry\.json|LICENSE|examples\/(?:forecast\/jobs\/)?[a-z][a-z0-9.-]*\.(?:mjs|mts|ts|tsx|sql|json))$/.exec(line);
    check(match && !files.has(match[2]), "Invalid registry source list");
    const [, digest, path] = match;
    const content = read(root, path);
    check(sha256(content) === digest, "Review changes before releasing: " + path);
    files.set(path, content);
  }
  return files;
}

function validateDependency(item, contract) {
  if (contract.sdk) {
    check(!item.registryDependencies && item.dependencies?.length === 1 &&
      item.dependencies[0] === "@primitivesystemsdev/sdk@" + contract.sdk, "Expected exact SDK version");
  } else {
    const deps = item.registryDependencies;
    const prefix = repo + "/" + contract.parent + "#";
    check(!item.dependencies && deps?.length === 1 && deps[0].startsWith(prefix) &&
      /^[0-9a-f]{40}$/.test(deps[0].slice(prefix.length)), "Expected pinned GitHub dependency");
  }
}

// The index describes paths only. Individual URLs must include file content.
export function buildRegistry(directory, destination) {
  const root = realpathSync(directory);
  check(lstatSync(destination).isDirectory() && !readdirSync(destination).length,
    "Choose an empty output directory");
  const source = sources(root);
  const index = source.get("registry.json");
  const registry = JSON.parse(index);
  check(registry.$schema === schema + "registry.json" && registry.name === "primitive-systems" &&
    registry.homepage === "https://github.com/" + repo && registry.items.length === contracts.size,
    "Unexpected registry index");
  const output = new Map([["registry.json", index]]);
  const targets = new Set();
  const used = new Set(["registry.json"]);
  for (const item of registry.items) {
    const contract = contracts.get(item.name);
    const name = item.name + ".json";
    check(contract && !output.has(name) && item.type === "registry:item" &&
      item.files.length === contract.count && item.title && item.description && item.docs,
      "Unexpected registry item");
    validateDependency(item, contract);
    const files = item.files.map(file => {
      const relative = file.path.replace(/^examples\//, "");
      const target = "~/examples/primitive-" + contract.folder + "/" +
        (relative === "forecast-wire.mts" ? "wire.mts" : relative);
      check(source.has(file.path) && file.path !== "registry.json" && file.type === "registry:file" &&
        !("content" in file) && file.target === target && !targets.has(target),
        "Unexpected registry file or target");
      used.add(file.path);
      targets.add(target);
      return { ...file, content: source.get(file.path) };
    });
    const payload = { ...item, $schema: schema + "registry-item.json", files };
    output.set(name, JSON.stringify(payload, null, 2) + "\n");
  }
  check(used.size === source.size, "Unused registry sources");
  const sums = [...output.keys()].sort().map(name => sha256(output.get(name)) + "  " + name + "\n");
  output.set("SHA256SUMS", sums.join(""));
  for (const [name, content] of output) {
    writeFileSync(join(destination, name), content, { flag: "wx" });
  }
}

if (import.meta.main) {
  check(process.argv.length === 3, "Usage: node scripts/build-registry.mjs EMPTY_DIRECTORY");
  buildRegistry(dirname(import.meta.dirname), process.argv[2]);
}
