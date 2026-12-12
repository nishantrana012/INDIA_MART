import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineAnalyseListings } from "../lib/offline_engine.js";

const inlineListingSchema = z.object({
  code: z.string().optional(),
  title: z.string().optional(),
  bhk: z.string().optional(),
  monthly_rent: z.number().optional(),
  deposit: z.number().nullable().optional(),
  deposit_months: z.number().nullable().optional(),
  maintenance: z.number().nullable().optional(),
  maintenance_specified: z.boolean().optional(),
  brokerage: z.number().nullable().optional(),
  locality: z.string().optional(),
  distance_to_office_km: z.number().nullable().optional(),
  claimed_commute_text: z.string().nullable().optional(),
  contact_type: z.string().optional(),
  description: z.string().optional(),
  posted_days_ago: z.number().nullable().optional(),
  restrictions: z.array(z.string()).optional(),
  token_demanded: z.number().nullable().optional(),
});

export default defineTool({
  description:
    "Analyse property listings for risk level (LOW/MEDIUM/HIGH/UNKNOWN), suitability score, missing details, stale posting age, token pressure, restrictions, and commute mismatch. Works against the FlatHunt backend OR standalone on pasted text / structured listings.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    listings: z.array(inlineListingSchema).optional(),
    raw_text: z.string().optional(),
    budget: z.number().positive().optional(),
    run_duplicate_detection: z.boolean().default(true),
    run_financials: z.boolean().default(true),
    run_commute: z.boolean().default(true),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (token && !input.listings?.length && !input.raw_text) {
      const res = await callBackend<Record<string, unknown>>("/api/listings/analyse", {
        method: "POST",
        body: input,
        authToken: token,
      });
      if (res) return res;
    }
    return offlineAnalyseListings({
      listings: input.listings,
      raw_text: input.raw_text,
      budget: input.budget,
    });
  },
});
