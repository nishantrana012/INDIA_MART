import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineGenerateVisitSchedule } from "../lib/offline_engine.js";

const inlineVisitStop = z.object({
  code: z.string().optional(),
  title: z.string().optional(),
  locality: z.string().optional(),
});

export default defineTool({
  description:
    "Arrange up to 6 shortlisted properties into a geographically clustered Saturday & Sunday visit schedule with travel buffers, inspection checklists, and owner questions.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    listings: z.array(inlineVisitStop).optional(),
    max_properties: z.number().int().min(1).max(12).default(6),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (token && !input.listings?.length) {
      const res = await callBackend<Record<string, unknown>>("/api/visits/generate", {
        method: "POST",
        body: input,
        authToken: token,
      });
      if (res) return res;
    }
    return offlineGenerateVisitSchedule(input.listings || [], input.max_properties);
  },
});
