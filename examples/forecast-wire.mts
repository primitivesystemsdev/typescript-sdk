import type { Jobs } from "@primitivesystemsdev/sdk";
import type { Pool } from "pg";
import { readForecast } from "./forecast-status.mts";
import { forecastStore } from "./forecast-store.mts";
import { submitForecast, type Proposal } from "./forecast-submit.mts";

export function forecastApp(
  pool: Pool,
  server: { baseUrl: string; apiKey: string },
  readJobs: Jobs,
) {
  const db = forecastStore((sql, values) => pool.query(sql, values));
  return {
    async propose(owner: string, proposal: Proposal) {
      const id = await db.propose(owner, proposal);
      const saved = await db.store.pending(owner, id);
      if (!saved) throw new Error("Proposal unavailable");
      return { id, proposal: saved };
    },
    approve: (owner: string, id: string) =>
      submitForecast(owner, id, db.store, server),
    status: (owner: string, id: string) =>
      readForecast(owner, id, db.find, readJobs),
  };
}
