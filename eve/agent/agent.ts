import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
  reasoning: "medium",
  approval: ({ toolName }) => {
    if (
      toolName === "send_broker_message" ||
      toolName === "request_token_verification" ||
      toolName.startsWith("flathunt-api__create_or_decide_approval")
    ) {
      return "user-approval";
    }
    return undefined;
  },
});
