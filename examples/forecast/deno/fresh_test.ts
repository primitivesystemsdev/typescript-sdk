import input from "../input.json" with { type: "json" };
import { forecast } from "../jobs/demand.ts";
import { freshForecast } from "./fresh.ts";

const saved = {
  state: "submitted" as const,
  runId: "run_" + "1".repeat(32),
  versionId: "ver_" + "2".repeat(32),
  payload: JSON.stringify(input),
};

const path = new URLPattern({ pathname: "/api/forecasts/:requestId" });

function context(ownerId?: string, method = "GET", id = "shop-4") {
  const url = "https://app.example/api/forecasts/" + id +
    "?ownerId=alice&runId=other";
  const requestId = path.exec(url)?.pathname.groups.requestId;
  if (!requestId) throw new Error("Expected forecast URL");
  return {
    req: new Request(url, { method, headers: { "X-Owner-Id": "alice" } }),
    params: { requestId: decodeURI(requestId) },
    state: { ownerId },
  };
}

async function expect(response: Response, status: number, body = "") {
  if (
    response.status !== status ||
    response.headers.get("cache-control") !== "private, no-store" ||
    await response.text() !== body
  ) throw new Error("Unexpected forecast status or body");
}

Deno.test("check ownership on each visit before reading the saved run", async () => {
  const output = await forecast(input);
  let allowed = true;
  let calls = 0;
  const route = freshForecast(
    (owner, id) =>
      Promise.resolve(
        allowed && owner === "alice" && id === "shop-4" ? saved : undefined,
      ),
    {
      readKey: () => crypto.randomUUID(),
      fetch: (url, init) => {
        calls++;
        if (
          init.method !== "GET" ||
          url !== "https://primitivesystems.dev/v1/runs/" + saved.runId
        ) throw new Error("Wrong run");
        return Promise.resolve(Response.json({
          id: saved.runId,
          versionId: saved.versionId,
          job: "forecast",
          status: "succeeded",
          finishedAt: new Date().toISOString(),
          output,
        }));
      },
    },
  );
  await expect(await route(context("bob")), 404);
  await expect(
    await route(context("alice")),
    200,
    '{"state":"succeeded","p90":199}',
  );
  allowed = false;
  await expect(await route(context("alice")), 404);
  if (calls !== 1) throw new Error("Unexpected provider request");
});

Deno.test("reject invalid visits and keep local states local", async () => {
  let lookups = 0;
  let keys = 0;
  const route = freshForecast((_, id) => {
    lookups++;
    if (id === "broken") throw new Error("private");
    return Promise.resolve({ state: "submission_unknown" as const });
  }, {
    readKey: () => {
      keys++;
      return undefined;
    },
    fetch: () => {
      throw new Error("Unexpected fetch");
    },
  });
  await expect(await route(context()), 401);
  await expect(await route(context("alice", "HEAD")), 405);
  await expect(await route(context("alice", "GET", "a%2Fb")), 404);
  await expect(
    await route(context("alice")),
    200,
    '{"state":"submission_unknown"}',
  );
  await expect(
    await route(context("alice", "GET", "broken")),
    503,
    '{"state":"unavailable"}',
  );
  if (lookups !== 2 || keys !== 0) throw new Error("Unexpected lookup or key");
});
