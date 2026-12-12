import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineDetectDuplicates } from "../lib/offline_engine.js";

const inlineDuplicateCandidate = z.object({
  code: z.string().optional(),
  title: z.string().optional(),
  locality: z.string().optional(),
  description: z.string().optional(),
  contact_type: z.string().optional(),
  brokerage: z.number().nullable().optional(),
  photo_group: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
});

export default defineTool({
  description:
    "Detect suspected duplicate property listings across portals and WhatsApp forwards using perceptual image hashing (ImageHash) + RapidFuzz via backend, or offline text/photo-group similarity. Does not invent which listing is authentic.",
  inputSchema: z.object({
    property_ids: z.array(z.number().int()).optional(),
    listings: z.array(inlineDuplicateCandidate).optional(),
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (token && !input.listings?.length) {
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
    }
    return offlineDetectDuplicates(input.listings || []);
  },
});
