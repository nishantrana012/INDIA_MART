import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Estimate morning peak, evening peak, and off-peak commute times across Drive, Two-Wheeler, Transit, and Walk for a property. Explicitly marks unavailable when Google Routes API is unconfigured.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    office_lat: z.number().optional(),
    office_lng: z.number().optional(),
    office_name: z.string().optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (!token) {
      return { error: "Per-user session authentication token is required." };
    }
    const res = await callBackend<Record<string, unknown>>("/api/commute/analyse", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (res) return res;
    return {
      status: "unavailable",
      google_maps_live: false,
      note: "Backend unavailable or unauthenticated.",
      results: [],
    };
  },
});
