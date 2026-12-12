import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Commute Intelligence specialist: evaluates morning/evening peak-hour commute to East Bengaluru tech park, catches misleading '10 mins away' claims, and identifies Namma Metro / BMTC alternatives.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
