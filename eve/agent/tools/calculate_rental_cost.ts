import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, deterministicRentalCost, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Deterministically calculate true lease cost, initial upfront cash, refundable deposit, commute-adjusted outflow, and staggered flatmate split (e.g., when a roommate joins in Month 2). Never guess unknown maintenance or brokerage.",
  inputSchema: z.object({
    property_id: z.number().int().optional(),
    monthly_rent: z.number().positive(),
    deposit: z.number().nonnegative().optional(),
    deposit_months: z.number().nonnegative().optional(),
    maintenance: z.number().nonnegative().optional(),
    maintenance_specified: z.boolean().default(true),
    brokerage: z.number().nonnegative().optional(),
    painting_deduction_months: z.number().nonnegative().optional(),
    lock_in_months: z.number().int().optional(),
    lease_months: z.number().int().min(1).max(60).default(11),
    monthly_utilities: z.number().nonnegative().optional(),
    moving_cost: z.number().nonnegative().optional(),
    monthly_commute_cost: z.number().nonnegative().optional(),
    flatmate_count: z.number().int().min(1).max(6).default(1),
    flatmate_joins_month: z.number().int().min(1).max(60).default(1),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const remote = await callBackend<Record<string, unknown>>("/api/finance/calculate", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (remote) return remote;
    return deterministicRentalCost(input);
  },
});
