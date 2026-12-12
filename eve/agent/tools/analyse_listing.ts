import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Analyse property listings for risk level (LOW/MEDIUM/HIGH/UNKNOWN), suitability score, missing details, stale posting age, token pressure, restrictions, and commute mismatch.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    run_duplicate_detection: z.boolean().default(true),
    run_financials: z.boolean().default(true),
    run_commute: z.boolean().default(true),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const res = await callBackend<Record<string, unknown>>("/api/listings/analyse", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (res) return res;
    return {
      error: "FastAPI backend unavailable at FLATHUNT_API_URL. Start backend to persist and score listings.",
    };
  },
});
