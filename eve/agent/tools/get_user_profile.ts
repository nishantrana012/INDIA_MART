import { defineTool } from "eve/tools";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";
import { offlineUserProfileGuidance } from "../lib/offline_engine.js";

export default defineTool({
  description:
    "Load the authenticated tenant's relocation profile (origin city, destination city, move-in timeline, monthly budget, preferred BHK, lease duration, and verified office coordinates).",
  inputSchema: z.object({
    auth_token: z.string().optional(),
  }),
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    if (!token) {
      return offlineUserProfileGuidance();
    }
    const res = await callBackend<Record<string, unknown>>("/api/auth/me", {
      method: "GET",
      authToken: token,
    });
    if (res) return res;
    return offlineUserProfileGuidance();
  },
});
