// Run beside the generated forecast.d.ts with forecast-next.mts one level up.
import assert from "node:assert/strict";
import test from "node:test";
import { savedForecast } from "./next-client.mts";
import { approveForecastRoute, forecastStatusRoute } from "../forecast-next.mts";

const origin = "https://shop.invalid";
const id = "7d9f2c4e-5b1a-4c3d-8e6f-0a1b2c3d4e5f";
const context = { params: Promise.resolve({ id }) };

test("a lost approval reply leads to reads of the same ID, even after reopening", async () => {
  let approved = 0, ready = false, dropped = false;
  const options = {
    origin, authorize: () => "fixture-owner",
    app: {
      async approve() {
        approved++;
        return Response.json({ state: "submitted" }, { status: 202 });
      },
      async status() {
        return Response.json(ready ? { state: "succeeded", p90: 484 } : { state: "running" });
      },
    },
  };
  const calls: string[] = [];
  const browser = {
    location: { origin },
    async fetch(request: Request) {
      calls.push(request.method + " " + request.url);
      assert.equal(request.redirect, "error");
      assert.equal(request.mode, "same-origin");
      assert.equal(request.credentials, "same-origin");
      assert.equal(request.cache, "no-store");
      if (request.method === "POST") {
        assert.equal(request.body, null);
        assert.equal(request.headers.get("x-forecast-intent"), "approve");
        assert.equal(request.headers.has("origin"), false);
        request.headers.set("origin", origin); // Simulate the browser on the wire.
        const reply = await approveForecastRoute(options).POST(request, context);
        assert.equal(reply.status, 202);
        dropped = true;
        throw new TypeError("Lost reply");
      }
      assert.equal(request.headers.has("x-forecast-intent"), false);
      return forecastStatusRoute(options).GET(request, context);
    },
  };
  const session = new AbortController();
  const client = savedForecast(id, session.signal, browser);
  const attempt = client.approveOnce();
  await assert.rejects(client.approveOnce(), /already attempted/);
  const { approval, status } = await attempt;
  assert.equal(approval, undefined);
  assert.equal(approved, 1);
  assert.ok(dropped);
  assert.equal(status?.data?.state, "running");
  ready = true;
  const reopened = savedForecast(id, session.signal, browser);
  const { data } = await reopened.read();
  if (data?.state !== "succeeded") assert.fail("Expected a finished forecast");
  assert.equal(data.p90, 484);
  session.abort();
  await assert.rejects(reopened.read(), { name: "AbortError" });
  const path = origin + "/api/forecasts/" + id;
  assert.deepEqual(calls, ["POST " + path + "/approve", "GET " + path, "GET " + path]);
});

test("a rejected approval stays visible even when a later read succeeds", async () => {
  const calls: string[] = [];
  const client = savedForecast(id, new AbortController().signal, {
    location: { origin },
    async fetch(request) {
      calls.push(request.method);
      return request.method === "POST"
        ? Response.json({ state: "review_required" }, { status: 409 })
        : Response.json({ state: "pending_approval" });
    },
  });
  const { approval, status } = await client.approveOnce();
  assert.equal(approval?.response.status, 409);
  assert.equal(approval?.error?.state, "review_required");
  assert.equal(status?.data?.state, "pending_approval");
  await assert.rejects(client.approveOnce(), /already attempted/);
  assert.deepEqual(calls, ["POST", "GET"]);
});

test("a lost first read preserves the approval reply and only the read is repeated", async () => {
  for (const [code, state] of [[202, "submitted"], [409, "mismatch"]] as const) {
    const calls: string[] = [];
    const client = savedForecast(id, new AbortController().signal, {
      location: { origin },
      async fetch(request) {
        calls.push(request.method);
        if (request.method === "POST") return Response.json({ state }, { status: code });
        assert.equal(request.url, origin + "/api/forecasts/" + id);
        if (calls.length === 2) throw new TypeError("Lost status reply");
        return Response.json({ state: code === 202 ? "running" : "mismatch" });
      },
    });
    const { approval, status } = await client.approveOnce();
    assert.equal(approval?.response.status, code);
    assert.equal((approval?.data ?? approval?.error)?.state, state);
    assert.equal(status, undefined);
    await assert.rejects(client.approveOnce(), /already attempted/);
    assert.equal((await client.read()).data?.state, code === 202 ? "running" : "mismatch");
    assert.deepEqual(calls, ["POST", "GET", "GET"]);
  }
});

test("switching accounts during approval prevents a follow-up read", async () => {
  const session = new AbortController();
  const calls: string[] = [];
  const client = savedForecast(id, session.signal, {
    location: { origin },
    async fetch(request) {
      calls.push(request.method);
      session.abort();
      return Response.json({ state: "submitted" }, { status: 202 });
    },
  });
  await assert.rejects(client.approveOnce(), { name: "AbortError" });
  assert.deepEqual(calls, ["POST"]);
});

test("a late result from a previous session is discarded", async () => {
  const session = new AbortController();
  const client = savedForecast(id, session.signal, {
    location: { origin },
    async fetch() {
      session.abort();
      return Response.json({ state: "succeeded", p90: 484 });
    },
  });
  await assert.rejects(client.read(), { name: "AbortError" });
});
