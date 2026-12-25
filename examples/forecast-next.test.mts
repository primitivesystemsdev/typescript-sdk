import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approveForecastRoute, forecastStatusRoute, INTENT_HEADER, type Authorize,
} from "./forecast-next.mts";

const origin = "https://shop.example";
const id = "request-1";
const url = `${origin}/api/forecasts/${id}`;
const approval = { origin, [INTENT_HEADER]: "approve" };
const context = (value = id) => ({ params: Promise.resolve({ id: value }) });
const post = (headers: Record<string, string> = approval) =>
  new Request(`${url}/approve`, { method: "POST", headers });

function setup(authorize: Authorize) {
  const calls: string[][] = [];
  const submitted = Response.json({ state: "submitted" }, { status: 202 });
  const running = Response.json({ state: "running" });
  const app = {
    approve: async (...args: string[]) => { calls.push(["approve", ...args]); return submitted; },
    status: async (...args: string[]) => { calls.push(["status", ...args]); return running; },
  };
  const options = { app, origin, authorize };
  return { ...approveForecastRoute(options), ...forecastStatusRoute(options), calls, submitted, running };
}

async function refused(response: Response, status: number, state: string) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { state });
}

test("dispatches each action with the current request", async () => {
  const seen: unknown[][] = [];
  const { POST, GET, calls, submitted, running } = setup((...args) => { seen.push(args); return "shop-a"; });
  const approve = post();
  const read = new Request(url);
  assert.equal(await POST(approve, context()), submitted);
  assert.equal(await GET(read, context()), running);
  assert.deepEqual(calls, [["approve", "shop-a", id], ["status", "shop-a", id]]);
  assert.equal(seen.length, 2);
  assert.equal(seen[0][0], approve);
  assert.equal(seen[1][0], read);
  assert.deepEqual(seen.map(args => args.slice(1)), [[id, "approve"], [id, "status"]]);
});

test("ignores identity and job fields sent by the client", async () => {
  const { POST, GET, calls } = setup(() => "shop-a");
  const query = "?owner=shop-b&id=request-2&runId=other";
  const forged = { "x-owner": "shop-b", "x-forwarded-host": "other.example" };
  const request = new Request(`${url}/approve${query}`, {
    method: "POST",
    headers: { ...approval, ...forged },
    body: JSON.stringify({ owner: "shop-b", id: "request-2", versionId: "other" }),
  });
  await POST(request, context());
  await GET(new Request(url + query, { headers: forged }), context());
  assert.equal(request.bodyUsed, false);
  assert.deepEqual(calls, [["approve", "shop-a", id], ["status", "shop-a", id]]);
});

test("denied and revoked owners never reach the app", async () => {
  let owner: string | null = "shop-a";
  const { POST, GET, calls } = setup(() => owner);
  await POST(post(), context());
  await GET(new Request(url), context());
  assert.equal(calls.length, 2);
  for (owner of [null, ""]) {
    await refused(await POST(post(), context()), 404, "not_found");
    await refused(await GET(new Request(url), context()), 404, "not_found");
  }
  assert.equal(calls.length, 2);
});

test("a request with approval headers still requires POST", async () => {
  const { POST, calls } = setup(() => "shop-a");
  const request = new Request(url + "/approve", { headers: approval });
  await refused(await POST(request, context()), 405, "method_not_allowed");
  assert.deepEqual(calls, []);
});

test("invalid IDs and approval headers stop before authorization", async () => {
  let checks = 0;
  const { POST, GET, calls } = setup(() => { checks++; return "shop-a"; });
  const intent = { [INTENT_HEADER]: "approve" };
  const rejected: Record<string, string>[] = [
    intent,
    { origin },
    { origin, [INTENT_HEADER]: "status" },
    ...["null", "http://shop.example", `${origin}/`, `${origin}:8443`, `${origin}.other.example`]
      .map(value => ({ ...intent, origin: value })),
    { ...intent, origin: "https://other.example", host: "other.example", "x-forwarded-host": "other.example" },
  ];
  for (const headers of rejected) await refused(await POST(post(headers), context()), 403, "forbidden");
  for (const value of ["", "../other", "a".repeat(129)]) {
    await refused(await POST(post(), context(value)), 404, "not_found");
    await refused(await GET(new Request(url), context(value)), 404, "not_found");
  }
  assert.equal(checks, 0);
  assert.deepEqual(calls, []);
});

test("exceptions stay generic and approval is attempted once", async () => {
  const denied = setup(() => { throw new Error("private detail"); });
  await refused(await denied.POST(post(), context()), 503, "unavailable");
  await refused(await denied.GET(new Request(url), context()), 503, "unavailable");
  assert.deepEqual(denied.calls, []);

  let attempts = 0;
  const fail = async (): Promise<Response> => { attempts++; throw new Error("private detail"); };
  const options = { app: { approve: fail, status: fail }, origin, authorize: () => "shop-a" };
  await refused(await approveForecastRoute(options).POST(post(), context()), 503, "submission_unknown");
  assert.equal(attempts, 1);
  await refused(await forecastStatusRoute(options).GET(new Request(url), context()), 503, "unavailable");
  assert.equal(attempts, 2);
});

test("requires an exact HTTPS origin except on loopback", () => {
  const unused = async (): Promise<Response> => { throw new Error("Unexpected call"); };
  const create = (value: string) => {
    const options = { app: { approve: unused, status: unused }, origin: value, authorize: () => null };
    return [() => approveForecastRoute(options), () => forecastStatusRoute(options)];
  };
  for (const value of ["", "http://shop.example", "http://localhost.other.example", `${origin}/`, `${origin}/app`])
    for (const factory of create(value)) assert.throws(factory);
  for (const value of [origin, "http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"])
    for (const factory of create(value)) assert.doesNotThrow(factory);
});
