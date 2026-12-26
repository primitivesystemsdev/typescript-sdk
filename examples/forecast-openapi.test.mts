// Checks next.openapi.json against the real route wrappers, offline.
// The app behind them is a stub. Its replies are copied from forecast-submit.mts and
// forecast-status.mts, which aren't imported because they need the SDK and job source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { approveForecastRoute, forecastStatusRoute, INTENT_HEADER } from "./forecast-next.mts";

type Body = { state: string; p90?: number };
type Reply = [status: number, body: Body];

const text = readFileSync(new URL("./forecast/next.openapi.json", import.meta.url), "utf8");
const doc = JSON.parse(text);
const approvePath = "/api/forecasts/{id}/approve", statusPath = "/api/forecasts/{id}";
const approve = doc.paths[approvePath].post, status = doc.paths[statusPath].get;
const origin = "https://shop.invalid";
const idParameter = doc.components.parameters.ForecastId;
const savedId: string = idParameter.example;
const approval: Record<string, string> = { origin, [INTENT_HEADER]: "approve" };

const appApprovals: Reply[] = [
  [202, { state: "submitted" }],
  [200, { state: "submission_unknown" }],
  [404, { state: "not_found" }],
  [409, { state: "review_required" }],
  [409, { state: "rejected" }],
  [409, { state: "mismatch" }],
  [503, { state: "unavailable" }],
];
const appReads: Reply[] = [
  ...[
    "pending_approval", "submission_unknown", "rejected", "mismatch", "queued", "starting", "running",
    "retry_wait", "failed", "cancel_requested", "cancelled", "timed_out", "finishing",
  ].map((state): Reply => [200, { state }]),
  [200, { state: "succeeded", p90: 199 }],
  [404, { state: "not_found" }],
  [409, { state: "mismatch" }],
  [502, { state: "unavailable" }],
  [503, { state: "unavailable" }],
];

const running = () => Response.json({ state: "running" });
const fail = (): never => { throw new Error("private detail"); };

function routes(reply: () => Response, authorize: () => string | null = () => "shop") {
  const calls: string[] = [];
  const app = {
    approve: async (_owner: string, id: string) => { calls.push("approve " + id); return reply(); },
    status: async (_owner: string, id: string) => { calls.push("status " + id); return reply(); },
  };
  const options = { app, origin, authorize };
  const url = (path: string, id: string) => origin + path.replace("{id}", encodeURIComponent(id));
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  return {
    calls,
    post: (headers = approval, id = savedId) => approveForecastRoute(options)
      .POST(new Request(url(approvePath, id), { method: "POST", headers }), context(id)),
    get: (id = savedId) => forecastStatusRoute(options).GET(new Request(url(statusPath, id)), context(id)),
  };
}

// Supports only the keywords the response schemas use. Anything else throws.
function matches(schema: any, value: any): boolean {
  return Object.entries<any>(schema).every(([keyword, rule]) => {
    switch (keyword) {
      case "description": return true;
      case "minimum": return value >= rule;
      case "maximum": return value <= rule;
      case "enum": return rule.includes(value);
      case "oneOf": return rule.filter((option: any) => matches(option, value)).length === 1;
      case "required": return rule.every((name: string) => Object.hasOwn(value, name));
      case "properties": return Object.entries<any>(rule).every(([name, child]) =>
        !Object.hasOwn(value, name) || matches(child, value[name]));
      case "additionalProperties":
        assert.equal(rule, false);
        return Object.keys(value).every(name => Object.hasOwn(schema.properties, name));
      case "type":
        if (rule === "string") return typeof value === "string";
        if (rule === "integer") return Number.isInteger(value);
        assert.equal(rule, "object");
        return typeof value === "object" && value !== null && !Array.isArray(value);
      default: throw new Error("Unsupported schema keyword: " + keyword);
    }
  });
}

const schemaFor = (operation: any, code: number | string) =>
  operation.responses[code]?.content["application/json"].schema;

// Every "status state" pair the document allows.
const documented = (operation: any): string[] => Object.keys(operation.responses).flatMap(code => {
  const schema = schemaFor(operation, code);
  return (schema.oneOf ?? [schema]).flatMap((option: any) =>
    option.properties.state.enum.map((state: string) => `${code} ${state}`));
}).sort();

async function check(operation: any, response: Response, [code, expected]: Reply, seen?: Set<string>) {
  assert.equal(response.status, code);
  assert.equal(response.headers.get("content-type"), "application/json");
  const body = await response.json();
  assert.deepEqual(body, expected);
  const schema = schemaFor(operation, code);
  assert.ok(schema, `Undocumented status ${code}`);
  assert.ok(matches(schema, body), `Undocumented reply ${code} ${JSON.stringify(body)}`);
  seen?.add(`${code} ${expected.state}`);
}

test("describes two same-origin routes without credentials or a prefilled approval", () => {
  assert.match(doc.openapi, /^3\.1\.\d+$/);
  assert.deepEqual(Object.keys(doc.paths).sort(), [statusPath, approvePath]);
  assert.deepEqual(Object.keys(doc.paths[approvePath]), ["post"]);
  assert.deepEqual(Object.keys(doc.paths[statusPath]), ["get"]);
  assert.equal(doc.servers.length, 1);
  assert.equal(doc.servers[0].url, "/");
  assert.match(approve.description, /browser supplies it automatically/i);
  for (const part of [doc, approve, status]) assert.equal(part.security, undefined);
  assert.equal(doc.components.securitySchemes, undefined);
  assert.equal(approve.requestBody, undefined);

  const headers = approve.parameters.filter((parameter: any) => parameter.in === "header");
  assert.deepEqual(headers.map((header: any) => [header.name.toLowerCase(), header.required]),
    [[INTENT_HEADER, true]]);
  const [intent] = headers;
  assert.deepEqual(intent.schema, { type: "string", enum: ["approve"] });
  for (const key of ["example", "examples"]) assert.equal(intent[key], undefined);
});

test("every approval reply links to a GET for the same ID", () => {
  for (const response of Object.values<any>(approve.responses))
    assert.deepEqual(response.links, { checkStatus: { $ref: "#/components/links/CheckStatus" } });
  const link = doc.components.links.CheckStatus;
  assert.equal(link.operationId, status.operationId);
  assert.deepEqual(link.parameters, { id: "$request.path.id" });
  for (const operation of [approve, status])
    assert.deepEqual(operation.parameters[0], { $ref: "#/components/parameters/ForecastId" });
});

test("approval replies match the document in both directions", async () => {
  const seen = new Set<string>();
  for (const reply of appApprovals) {
    const { post, calls } = routes(() => Response.json(reply[1], { status: reply[0] }));
    await check(approve, await post(), reply, seen);
    assert.deepEqual(calls, ["approve " + savedId]);
  }

  // These replies come from the wrapper itself.
  await check(approve, await routes(running, () => null).post(), [404, { state: "not_found" }], seen);
  await check(approve, await routes(running, fail).post(), [503, { state: "unavailable" }], seen);
  const broken = routes(fail);
  await check(approve, await broken.post(), [503, { state: "submission_unknown" }], seen);
  assert.deepEqual(broken.calls, ["approve " + savedId]);

  const refused = routes(running);
  const intent = { [INTENT_HEADER]: "approve" };
  const rejected: Record<string, string>[] = [
    {}, { origin }, intent, { origin, [INTENT_HEADER]: "status" },
    { ...intent, origin: origin + "/" }, { ...intent, origin: "http://127.0.0.1:3000" },
  ];
  for (const headers of rejected)
    await check(approve, await refused.post(headers), [403, { state: "forbidden" }], seen);
  assert.deepEqual(refused.calls, []);

  assert.deepEqual([...seen].sort(), documented(approve));
});

test("status replies match the document and never approve", async () => {
  const seen = new Set<string>();
  for (const reply of appReads) {
    const { get, calls } = routes(() => Response.json(reply[1], { status: reply[0] }));
    await check(status, await get(), reply, seen);
    await check(status, await get(), reply, seen);
    assert.deepEqual(calls, ["status " + savedId, "status " + savedId]);
  }
  await check(status, await routes(running, () => null).get(), [404, { state: "not_found" }], seen);
  await check(status, await routes(running, fail).get(), [503, { state: "unavailable" }], seen);
  await check(status, await routes(fail).get(), [503, { state: "unavailable" }], seen);
  assert.deepEqual([...seen].sort(), documented(status));
});

test("only succeeded carries p90, and the examples are valid", () => {
  const schema = schemaFor(status, 200);
  for (const { value } of Object.values<any>(status.responses[200].content["application/json"].examples))
    assert.ok(matches(schema, value));
  for (const value of [
    { state: "succeeded", p90: -1 }, { state: "succeeded", p90: 104000001 },
    null, {}, { state: "succeeded" }, { state: "succeeded", p90: 1.5 }, { state: "succeeded", p90: "199" },
    { state: "running", p90: 199 }, { state: "running", runId: "run-1" }, { state: "submitted" },
    { state: "denied" }, { state: "reply_unknown" },
  ]) assert.equal(matches(schema, value), false, JSON.stringify(value));
});

test("the ID pattern agrees with both handlers", async () => {
  assert.match(savedId, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const pattern = new RegExp(idParameter.schema.pattern);
  const ids: [string, boolean][] = [
    [savedId, true], ["request_1", true], ["a".repeat(128), true],
    ["", false], ["a b", false], ["../other", false], ["é", false], ["a".repeat(129), false],
  ];
  for (const [id, valid] of ids) {
    const { post, get } = routes(running);
    assert.equal(pattern.test(id), valid);
    assert.equal((await post(approval, id)).status, valid ? 200 : 404);
    assert.equal((await get(id)).status, valid ? 200 : 404);
  }
});
