import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Financial Analysis specialist: computes deterministic 11-month rental cost, initial cash upfront, refundable deposit, exit deductions, and effective monthly expense without guessing unknown fees.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
