import { readSubmittedForecast } from "./read.ts";

type Saved =
  | Parameters<typeof readSubmittedForecast>[0]
  | {
    state: "pending_approval" | "submission_unknown" | "rejected" | "mismatch";
  };

type Lookup = (owner: string, id: string) => Promise<Saved | undefined>;

// The fields this route uses from Fresh's Context<State>.
type Context = {
  req: Request;
  params: Record<string, string>;
  state: { ownerId?: string | null };
};

const headers = { "Cache-Control": "private, no-store" };

// Mount after middleware that verifies the current session and sets ownerId.
export function freshForecast(
  find: Lookup,
  io?: Parameters<typeof readSubmittedForecast>[1],
) {
  return async ({ req, params, state }: Context): Promise<Response> => {
    // Fresh also dispatches HEAD to GET when there's no explicit HEAD route.
    if (req.method !== "GET") {
      return new Response(null, {
        status: 405,
        headers: { ...headers, Allow: "GET" },
      });
    }
    const owner = state.ownerId;
    if (typeof owner !== "string" || !owner.trim()) {
      return new Response(null, { status: 401, headers });
    }
    const id = params.requestId;
    const missing = () => new Response(null, { status: 404, headers });
    if (typeof id !== "string" || !/^[\w-]{1,128}$/.test(id)) return missing();

    try {
      const saved = await find(owner, id);
      if (!saved) return missing();
      switch (saved.state) {
        case "submitted":
          return await readSubmittedForecast(saved, io);
        case "pending_approval":
        case "submission_unknown":
        case "rejected":
        case "mismatch":
          return Response.json({ state: saved.state }, { headers });
      }
    } catch {
      // Keep store errors and saved inputs private.
    }
    return Response.json({ state: "unavailable" }, { status: 503, headers });
  };
}
