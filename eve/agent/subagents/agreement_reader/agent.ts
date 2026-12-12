import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Agreement Reader specialist: extracts clauses from PDF or text rental agreements, flags lock-in/notice contradictions, mid-term rent hikes, painting penalties, and drafts polite landlord negotiation wording.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
