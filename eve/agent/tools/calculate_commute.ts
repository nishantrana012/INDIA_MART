import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineCalculateCommute } from "../lib/offline_engine.js";

export default defineTool({
  description:
    "Estimate morning peak, evening peak, and off-peak commute times across Drive, Two-Wheeler, Transit, and Walk for a property. Explicitly flags when live Google Routes traffic is unavailable instead of fabricating live data.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    office_lat: z.number().optional(),
    office_lng: z.number().optional(),
    office_name: z.string().optional(),
    locality: z.string().optional(),
    distance_km: z.number().positive().optional(),
    claimed_minutes: z.number().positive().optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (token) {
      const res = await callBackend<Record<string, unknown>>("/api/commute/analyse", {
        method: "POST",
        body: input,
        authToken: token,
      });
      if (res) return res;
    }
    return offlineCalculateCommute({
      distance_km: input.distance_km,
      claimed_minutes: input.claimed_minutes,
      locality: input.locality,
      office_name: input.office_name,
    });
  },
});
