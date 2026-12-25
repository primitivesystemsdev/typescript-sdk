// Next.js App Router handlers for the approved forecast. Mount on the server:
// app/api/forecasts/[id]/approve/route.ts  export const { POST } = approveForecastRoute(options);
// app/api/forecasts/[id]/route.ts          export const { GET } = forecastStatusRoute(options);

// The approval fetch must send this header with the value "approve".
// Another origin can't add it without a CORS preflight, which this app never grants.
export const INTENT_HEADER = "x-forecast-intent";

// Runs on every request. Check the session and current permission for this ID
// and action, then return the session's owner, or null to deny. Never take the
// owner from the URL, body or a client-set header.
export type Authorize = (
  request: Request,
  id: string,
  action: "approve" | "status",
) => string | null | Promise<string | null>;

type Handler = (owner: string, id: string) => Promise<Response>;
type Context = { params: Promise<{ id: string }> };
// Take origin from server configuration, never from request headers.
type Options<App> = { app: App; origin: string; authorize: Authorize };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

const reply = (status: number, state: string) =>
  Response.json({ state }, { status, headers: { "Cache-Control": "private, no-store" } });

function checkOrigin(origin: string): string {
  if (!URL.canParse(origin)) throw new Error("Invalid app origin");
  const url = new URL(origin);
  const secure = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!secure || url.origin !== origin)
    throw new Error("Use an exact HTTPS app origin, or HTTP on loopback");
  return origin;
}

async function admit(request: Request, context: Context, authorize: Authorize, action: "approve" | "status") {
  const { id } = await context.params;
  if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) return;
  const owner = await authorize(request, id, action);
  return typeof owner === "string" && owner ? { owner, id } : undefined;
}

export function approveForecastRoute({ app, origin, authorize }: Options<{ approve: Handler }>) {
  const allowed = checkOrigin(origin);
  return {
    async POST(request: Request, context: Context): Promise<Response> {
      if (request.method !== "POST") return reply(405, "method_not_allowed");
      if (request.headers.get("origin") !== allowed || request.headers.get(INTENT_HEADER) !== "approve")
        return reply(403, "forbidden");
      let access: { owner: string; id: string } | undefined;
      try {
        access = await admit(request, context, authorize, "approve");
      } catch {
        return reply(503, "unavailable");
      }
      if (!access) return reply(404, "not_found");
      try {
        return await app.approve(access.owner, access.id);
      } catch {
        // The job may have been submitted. Read the status next, don't resend.
        return reply(503, "submission_unknown");
      }
    },
  };
}

export function forecastStatusRoute({ app, origin, authorize }: Options<{ status: Handler }>) {
  // Browsers omit Origin on same-origin GETs, so only check the configuration.
  checkOrigin(origin);
  return {
    async GET(request: Request, context: Context): Promise<Response> {
      try {
        const access = await admit(request, context, authorize, "status");
        return access ? await app.status(access.owner, access.id) : reply(404, "not_found");
      } catch {
        return reply(503, "unavailable");
      }
    },
  };
}
