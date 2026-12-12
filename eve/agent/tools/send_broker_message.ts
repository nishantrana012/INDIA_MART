import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Prepare and log a broker/owner message for explicit tenant approval. Always pauses for human approval before recording or dispatching.",
  inputSchema: z.object({
    property_id: z.number().int().optional(),
    scenario: z
      .enum(["token_pushback", "clarify_details", "negotiate_agreement", "verify_owner"])
      .default("clarify_details"),
    recipient_name: z.string().optional(),
    custom_context: z.string().optional(),
    language: z
      .enum(["English", "Hindi", "Kannada", "Tamil", "Telugu", "Marathi", "Malayalam"])
      .default("English"),
    auth_token: z.string().optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      `Approve drafting/preparing a ${input.scenario} message to ${input.recipient_name ?? "owner/broker"} in ${input.language}?`,
  },
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const res = await callBackend<Record<string, unknown>>("/api/messages/draft", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (res) return res;
    return {
      status: "approved_draft_only",
      recipient_name: input.recipient_name ?? "Owner / Broker",
      note: "Message prepared locally. Copy and send manually.",
    };
  },
});
