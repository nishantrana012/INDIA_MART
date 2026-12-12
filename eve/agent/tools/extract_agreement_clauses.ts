import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Extract and analyse clauses from a rental agreement (lock-in, notice, rent escalation, deposit refund, painting deductions, repairs) with plain-English explanations and negotiation wording.",
  inputSchema: z.object({
    agreement_id: z.number().int().optional(),
    raw_text: z.string().optional(),
    title: z.string().optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const res = await callBackend<Record<string, unknown>>("/api/agreements/analyse", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (res) return res;
    return {
      overall_risk: "UNKNOWN",
      legal_disclaimer:
        "FlatHunt AI is not a lawyer. Start the FastAPI backend for full PyMuPDF/clause extraction.",
      clauses: [],
    };
  },
});
