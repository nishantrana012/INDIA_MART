import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineExtractAgreementClauses } from "../lib/offline_engine.js";

export default defineTool({
  description:
    "Extract and analyse clauses from a rental agreement (lock-in, notice, rent escalation, deposit refund, painting deductions, repairs) with plain-English explanations and negotiation wording. Includes non-lawyer legal disclaimer.",
  inputSchema: z.object({
    agreement_id: z.number().int().optional(),
    raw_text: z.string().optional(),
    title: z.string().optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (token) {
      const res = await callBackend<Record<string, unknown>>("/api/agreements/analyse", {
        method: "POST",
        body: input,
        authToken: token,
      });
      if (res) return res;
    }
    return offlineExtractAgreementClauses(input.raw_text || "");
  },
});
