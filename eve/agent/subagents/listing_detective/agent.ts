import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Listing Detective specialist: investigates bulk property listings, detects duplicates via perceptual photo hashing and text similarity, catches stale posts, missing details, broker-claiming-owner claims, and tenant restrictions.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
