import { defineWorkflowTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

async function recordDecisionStep(payload: {
  property_id?: number;
  title: string;
  description: string;
  decision: string;
  amount: number;
  auth_token?: string;
}) {
  "use step";
  await callBackend("/api/approvals", {
    method: "POST",
    authToken: payload.auth_token,
    body: {
      action_type: "token_payment_warning",
      property_id: payload.property_id,
      title: payload.title,
      description: payload.description,
      decision: payload.decision,
      payload: { requested_amount: payload.amount },
    },
  });
}

export default defineWorkflowTool({
  description:
    "Durable human-in-the-loop verification gate whenever a broker or landlord asks for a token amount or upfront deposit. Never transfers money; pauses and asks the tenant to verify first.",
  inputSchema: z.object({
    property_id: z.number().int().optional(),
    listing_code: z.string().default("UNSPECIFIED"),
    amount_inr: z.number().positive(),
    reason: z.string(),
    auth_token: z.string().optional(),
  }),
  async execute({ property_id, listing_code, amount_inr, reason, auth_token }, ctx) {
    "use workflow";
    const token = auth_token || extractSessionToken(ctx);
    const answer = await ctx.ask({
      prompt:
        `WARNING: PAYMENT REQUEST REQUIRES VERIFICATION\n` +
        `Listing ${listing_code} requests ₹${amount_inr.toLocaleString("en-IN")} (${reason}).\n` +
        `Recommended checks: verify property existence, owner KYC, exact availability date, physical visit, and written refund terms.`,
      display: "confirmation",
      options: [
        { id: "reject", label: "Block & Send Polite Refusal", style: "primary" },
        { id: "verified", label: "Mark Verified After In-Person Visit" },
      ],
    });

    const decision =
      answer.status === "answered" && answer.optionId === "verified" ? "approved" : "rejected";

    await recordDecisionStep({
      property_id,
      title: `Token Verification Gate — Listing ${listing_code} (₹${amount_inr})`,
      description: reason,
      decision,
      amount: amount_inr,
      auth_token: token,
    });

    return {
      payment_initiated: false,
      decision,
      listing_code,
      amount_inr,
      message:
        decision === "rejected"
          ? "Token request blocked. Draft a polite verification & weekend-visit message instead."
          : "Marked verified by tenant. Proceed only with written receipt and agreement.",
    };
  },
});
