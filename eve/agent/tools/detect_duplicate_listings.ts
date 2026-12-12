import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

export default defineTool({
  description:
    "Detect suspected duplicate property listings across portals and WhatsApp forwards using perceptual image hashing (ImageHash) and text similarity (RapidFuzz). Does not invent which listing is authentic.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const res = await callBackend<{ duplicate_groups: unknown[]; total: number }>("/api/listings", {
      method: "GET",
      authToken: token,
    });
    if (res) {
      return {
        duplicate_groups: res.duplicate_groups,
        total_listings_checked: res.total,
        note: "Identical photos do not prove which listing is genuine. Verify original owner documents before paying.",
      };
    }
    return {
      duplicate_groups: [],
      total_listings_checked: input.property_ids?.length ?? 0,
      note: "Backend offline — run FastAPI backend for ImageHash + RapidFuzz duplicate scanning.",
    };
  },
});
