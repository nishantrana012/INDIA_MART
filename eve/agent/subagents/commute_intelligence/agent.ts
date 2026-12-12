import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Commute Intelligence specialist: evaluates morning/evening peak-hour and off-peak commute to the tenant's workplace in their target city, catches misleading '10 mins away' claims, estimates monthly travel cost, and identifies nearby Metro/transit options.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
