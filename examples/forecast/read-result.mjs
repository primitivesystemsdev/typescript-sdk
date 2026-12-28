// Use this checkout's SDK. The deployed job pins an older SDK without runs.snapshot.
import { Jobs } from "../../index.mjs";
import { localForecast, matchesForecast } from "./compare-result.mts";

const baseUrl = "https://primitivesystems.dev";
const unfinished = ["queued", "starting", "running", "retry_wait", "cancel_requested"];

export async function readResult(args, env) {
  const {
    JOBS_READ_KEY: apiKey, JOBS_WORKSPACE_ID: workspaceId, JOBS_PROJECT_ID: projectId,
    JOBS_FORECAST_RUN: id, JOBS_FORECAST_VERSION: versionId,
  } = env;
  if (args.length !== 2 || args[0] !== "--development" || !apiKey || /\s/.test(apiKey) ||
      !workspaceId?.trim() || !projectId?.trim() || !/^run_[a-f0-9]{32}$/.test(id) ||
      !/^ver_[a-f0-9]{32}$/.test(versionId) ||
      (env.JOBS_API_URL ?? baseUrl) !== baseUrl || (env.JOBS_ORIGIN ?? baseUrl) !== baseUrl ||
      (env.JOBS_ENVIRONMENT ?? "development") !== "development") throw new Error("Check the target");

  const expected = await localForecast(args[1]);
  const jobs = new Jobs({ baseUrl, apiKey, retries: 0 });
  const me = await jobs.me();
  if (me.workspaceId !== workspaceId || me.projectId !== projectId || me.environment !== "development" ||
      !Array.isArray(me.scopes) || me.scopes.length !== 1 || me.scopes[0] !== "read")
    throw new Error("Check the read key");

  const { run, verify } = await jobs.runs.snapshot(id);
  if (run.id !== id || run.job !== "forecast" || run.versionId !== versionId)
    throw new Error("Different receipt");
  if (unfinished.includes(run.status)) return { pending: run.status };
  if (run.status !== "succeeded" || typeof run.finishedAt !== "string" ||
      !Number.isFinite(Date.parse(run.finishedAt)) ||
      !Array.isArray(run.artifacts) || run.artifacts.length !== 0 || !matchesForecast(expected, run.output))
    throw new Error("Check the saved run");
  await verify();
  if (run.contentExpiresAt !== undefined &&
      (typeof run.contentExpiresAt !== "string" || !(Date.parse(run.contentExpiresAt) > Date.now())))
    throw new Error("Check the saved copy");
  return { output: run.output };
}

if (import.meta.main) {
  try {
    const result = await readResult(process.argv.slice(2), process.env);
    if (result.pending) {
      console.error(`Forecast is ${result.pending}. Check the same run later.`);
      process.exitCode = 1;
    } else {
      console.log(JSON.stringify(result.output));
    }
  } catch {
    console.error("No verified result. Check the original input, project and saved run in Jobs.");
    process.exitCode = 2;
  }
}
