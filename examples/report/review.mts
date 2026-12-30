// Server only. Compare one synthetic export before checking a deployed development job.
// No run, approval, upload or hold. Supply trusted configuration outside the request.
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Jobs } from "@primitivesystemsdev/sdk";
import { compare, digest } from "./check.mts";
import job from "./jobs/report.ts";

type Target = {
  workspaceId: string;
  projectId: string;
  versionId: string;
  bundleDigest: string;
  ceilingMicroUsd: number;
  readKey: string;
};

function amount(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

function usd(n: number) {
  const digits = String(n).padStart(7, "0");
  return "$" + digits.slice(0, -6) + "." + digits.slice(-6);
}

export async function reviewReport(
  target: Target, input: unknown, originalCsv: Parameters<typeof digest>[0],
) {
  const { workspaceId, projectId, versionId, bundleDigest, ceilingMicroUsd, readKey } = target;
  if (!/^ws_[0-9a-f]{32}$/.test(workspaceId) || !/^prj_[0-9a-f]{32}$/.test(projectId) ||
      !/^ver_[0-9a-f]{32}$/.test(versionId) || !/^[0-9a-f]{64}$/.test(bundleDigest) ||
      !amount(ceilingMicroUsd) || !readKey || /\s/.test(readKey))
    throw new Error("Check the reviewed development target, ceiling and read key");

  // Snapshot before the first await. Test what the SDK would send, including JSON conversion.
  const payload = JSON.stringify(input);
  if (!payload || Buffer.byteLength('{"input":' + payload + '}') > 262144 ||
      !isDeepStrictEqual(JSON.parse(payload), input))
    throw new Error("Use plain JSON that fits in a 256 KiB request");
  const expected = await digest(originalCsv);
  const { name, timeoutSeconds, maxAttempts } = job;
  if (name !== "report" || expected.bytes > 50 * 1024 * 1024)
    throw new Error("The SDK reader needs job report and at most 50 MiB");
  await compare(JSON.parse(payload), expected, AbortSignal.timeout(timeoutSeconds * 1000));

  const reader = new Jobs({ apiKey: readKey, baseUrl: "https://primitivesystems.dev", retries: 0 });
  const me = await reader.me();
  if (me.workspaceId !== workspaceId || me.projectId !== projectId || me.environment !== "development" ||
      !isDeepStrictEqual(me.scopes, ["read"]) || !(me.expiresAt === null || Date.parse(me.expiresAt) > Date.now()))
    throw new Error("Check the development project and read-only scope");

  const matches = (await reader.jobs.list()).items.filter(item => item.name === name);
  const active = matches[0]?.versions.filter(v => v.active === true) ?? [];
  if (matches.length !== 1 || matches[0].activeVersionId !== versionId || active.length !== 1 ||
      active[0].name !== name || active[0].id !== versionId || active[0].digest !== bundleDigest ||
      active[0].timeoutSeconds !== timeoutSeconds || active[0].maxAttempts !== maxAttempts)
    throw new Error("Check the reviewed active report version and limits");

  const { reservedSeconds, costMicroUsd, maxCreditMicroUsd, incrementalMicroUsd } =
    await reader.estimate({ timeoutSeconds, maxAttempts });
  if (reservedSeconds !== (timeoutSeconds + 60) * maxAttempts || !amount(costMicroUsd) ||
      !amount(maxCreditMicroUsd) || incrementalMicroUsd !== 0)
    throw new Error("Check the prepaid estimate and hold");
  const { availableSeconds, remainingProjectSeconds, currency } = await reader.usage();
  if (currency !== "USD" || !amount(availableSeconds) || !amount(remainingProjectSeconds))
    throw new Error("Check available credit and project budget");

  const blockers: string[] = [];
  if (Math.max(costMicroUsd, maxCreditMicroUsd) > ceilingMicroUsd) blockers.push("app ceiling");
  if (availableSeconds < reservedSeconds) blockers.push("workspace credit");
  if (remainingProjectSeconds < reservedSeconds) blockers.push("project budget");
  return {
    decision: blockers.length ? "stop" : "review", blockers,
    estimate: `Quote ${usd(costMicroUsd)}, maximum credit ${usd(maxCreditMicroUsd)}, ${reservedSeconds}s hold. Nothing reserved.`,
    workspaceId, projectId, versionId, bundleDigest, ceilingMicroUsd, reservedSeconds, costMicroUsd, maxCreditMicroUsd,
    inputSha256: hash("sha256", payload), csvSha256: expected.sha256, bytes: expected.bytes,
  } as const;
}
