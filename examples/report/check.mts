// Run reviewed code only. The local sink hashes bytes and never uploads a file.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import type { JobContext } from "@primitivesystemsdev/sdk";
import job from "./jobs/report.ts";
import manifest from "./jobs/report.json" with { type: "json" };

type Content = Parameters<JobContext["artifacts"]["put"]>[1];
type Fingerprint = { bytes: number; sha256: string };

export async function digest(data: Content): Promise<Fingerprint> {
  const hash = createHash("sha256");
  let bytes = 0;
  const parts = typeof data === "string" || data instanceof Uint8Array ? [data] : data;
  for await (const part of parts) {
    hash.update(part);
    bytes += Buffer.byteLength(part);
  }
  return { bytes, sha256: hash.digest("hex") };
}

// The manifest sees the submitted fields, before the parser can rename or drop them.
// Only check the top-level keys here. The parser still owns the value checks.
function checkFields(value: unknown, schema: {
  type: string; required?: string[]; properties?: object; additionalProperties?: boolean;
}) {
  if (schema.type !== "object" || !value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an input object matching jobs/report.json");
  for (const field of schema.required ?? []) {
    if (!Object.hasOwn(value, field))
      throw new Error(`jobs/report.json requires input field ${JSON.stringify(field)}`);
  }
  if (schema.additionalProperties === false &&
      Object.keys(value).some(field => !Object.hasOwn(schema.properties ?? {}, field)))
    throw new Error("Input has a field not allowed by jobs/report.json");
}

export async function compare(value: unknown, expected: Fingerprint, signal: AbortSignal) {
  checkFields(value, manifest.inputSchema);
  const input = job.input.parse(value);
  const { name, timeoutSeconds, maxAttempts } = job;
  assert.deepEqual({ name, timeoutSeconds, maxAttempts }, {
    name: manifest.name, timeoutSeconds: manifest.timeoutSeconds, maxAttempts: manifest.maxAttempts,
  });
  const unexpected = () => { throw new Error("Unexpected context call"); };
  const artifactId = randomUUID();
  const files: Fingerprint[] = [];
  const result = await job.run(input, {
    runId: "local", attemptId: "local-1", attempt: 1, signal,
    log: unexpected, progress: unexpected,
    artifacts: {
      commit: unexpected,
      async put(filename, data, type) {
        assert.equal(files.length, 0);
        assert.equal(filename, "report.csv");
        assert.equal(type, "text/csv");
        files.push(await digest(data));
        return { id: artifactId };
      },
    },
  });
  assert.deepEqual(result, { artifactId });
  assert.equal(files.length, 1);
  if (files[0].bytes !== expected.bytes || files[0].sha256 !== expected.sha256)
    throw new Error("CSV differs from the saved export");
  return files[0].bytes;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 0 && args.length !== 2) throw new Error("Usage: node check.mts [input.json saved.csv]");
  const input = readFileSync(args[0] ?? new URL("./input.json", import.meta.url));
  if (input.length > 262144) throw new Error("Use at most 256 KiB of synthetic JSON");
  let value: unknown;
  try {
    value = JSON.parse(input.toString());
  } catch {
    throw new Error("Expected a JSON input file");
  }
  const expected = args.length ? await digest(createReadStream(args[1])) : {
    bytes: 424052, sha256: "5cca0ac568a1563b9ae871b2caef2fd4d99e470e5a6a7f02acf63af0ed7f86b6",
  };
  const bytes = await compare(value, expected, AbortSignal.timeout(job.timeoutSeconds * 1000));
  console.log(`Local match: report.csv, ${bytes} bytes. Nothing uploaded.`);
}
