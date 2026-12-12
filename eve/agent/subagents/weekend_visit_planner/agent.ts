import { defineAgent } from "eve";
import { anthropic } from "eve/models/anthropic";

export default defineAgent({
  description:
    "Weekend Visit Planner specialist: clusters up to 6 eligible shortlisted flats into an efficient Saturday & Sunday itinerary with travel buffers, inspection checklists, and owner questions.",
  model: anthropic(process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514"),
  modelContextWindowTokens: 200_000,
});
