import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { callBackend, extractSessionToken } from "../lib/backend.js";

function buildLocalDraft(
  scenario: "token_pushback" | "clarify_details" | "negotiate_agreement" | "verify_owner",
  name: string,
  language: string,
  customContext?: string
): string {
  if (scenario === "token_pushback") {
    if (language === "Hindi") {
      return `नमस्ते ${name}, प्रॉपर्टी विवरण के लिए धन्यवाद। बिना प्रॉपर्टी खुद देखे और मालिक के दस्तावेज़ सत्यापित किए मैं कोई टोकन राशि ट्रांसफर नहीं कर सकता। कृपया इस वीकेंड विज़िट तय करें।`;
    }
    if (language === "Kannada") {
      return `ನಮಸ್ಕಾರ ${name}, ಮನೆಯ ವಿವರಗಳಿಗೆ ಧನ್ಯವಾದಗಳು. ಮನೆ ಖುದ್ದಾಗಿ ನೋಡುವ ಮೊದಲು ಮತ್ತು ಮಾಲೀಕರ ದಾಖಲೆಗಳನ್ನು ಪರಿಶೀಲಿಸುವ ಮೊದಲು ಯಾವುದೇ ಟೋಕನ್ ಹಣ ಕಳುಹಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ. ದಯವಿಟ್ಟು ಈ ವಾರಾಂತ್ಯದಲ್ಲಿ ಭೇಟಿಗೆ ಸಮಯ ನಿಗದಿಪಡಿಸಿ.`;
    }
    return `Hi ${name}, thank you for sharing the flat details. Since I haven't inspected the property in person yet, I cannot pay any token amount before visiting, verifying ownership documents, and confirming the exact move-in date and refund terms in writing.`;
  }
  if (scenario === "negotiate_agreement") {
    if (language === "Hindi") {
      return `नमस्ते ${name}, एग्रीमेंट ड्राफ्ट के लिए धन्यवाद। साइन करने से पहले कृपया इन बदलावों पर विचार करें: (1) 6 माह का लॉक-इन और उसके बाद 1 माह का म्यूचुअल नोटिस, (2) 11 माह के दौरान किराया स्थिर रहे, (3) पेंटिंग कटौती वास्तविक बिल (अधिकतम 1 माह) तक सीमित हो।`;
    }
    if (language === "Kannada") {
      return `ನಮಸ್ಕಾರ ${name}, ಬಾಡಿಗೆ ಒಪ್ಪಂದದ ಕರಡಿಗೆ ಧನ್ಯವಾದಗಳು. ಸಹಿ ಮಾಡುವ ಮೊದಲು ದಯವಿಟ್ಟು 6 ತಿಂಗಳ ಲಾಕ್-ಇನ್, 11 ತಿಂಗಳ ಅವಧಿಯಲ್ಲಿ ಬಾಡಿಗೆ ಸ್ಥಿರತೆ, ಮತ್ತು ನಿಜವಾದ ಬಿಲ್ ಆಧಾರದ ಪೇಂಟಿಂಗ್ ಕಡಿತಕ್ಕೆ ಒಪ್ಪಿಕೊಳ್ಳಿ.`;
    }
    return `Hi ${name}, thank you for sending the agreement draft. Before signing, could we align on: (1) 6-month mutual lock-in with 1-month mutual notice thereafter, (2) fixed rent for the 11-month term, (3) painting capped at actual invoice up to 1 month's rent, and (4) exact monthly maintenance stated explicitly?`;
  }
  if (scenario === "verify_owner") {
    return `Hi ${name}, before scheduling a visit, could you confirm: (1) Are you the direct owner or broker? (2) Exact monthly maintenance? (3) Any tenant/flatmate restrictions, and can we verify original utility bill & ownership ID during the visit?`;
  }
  return `Hi ${name}, I'm interested in scheduling a weekend visit. Could you confirm exact monthly maintenance, lock-in/notice terms, and move-in date in writing? ${customContext || ""}`.trim();
}

export default defineTool({
  description:
    "Prepare and log a broker/owner message for explicit tenant approval. Always pauses for human approval before recording or dispatching.",
  inputSchema: z.object({
    property_id: z.number().int().optional(),
    scenario: z
      .enum(["token_pushback", "clarify_details", "negotiate_agreement", "verify_owner"])
      .default("clarify_details"),
    recipient_name: z.string().optional(),
    recipient_phone: z.string().optional(),
    recipient_email: z.string().optional(),
    channel: z.enum(["whatsapp", "email"]).default("whatsapp"),
    custom_context: z.string().optional(),
    language: z
      .enum(["English", "Hindi", "Kannada", "Tamil", "Telugu", "Marathi", "Malayalam"])
      .default("English"),
    auth_token: z.string().optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      `Approve drafting/preparing a ${input.scenario} ${input.channel} message to ${input.recipient_name ?? "owner/broker"} in ${input.language}?`,
  },
  async execute(input, ctx) {
    const token = input.auth_token || extractSessionToken(ctx);
    const res = await callBackend<Record<string, unknown>>("/api/messages/draft", {
      method: "POST",
      body: input,
      authToken: token,
    });
    if (res) return res;
    const name = input.recipient_name ?? "Sir/Ma'am";
    return {
      status: "approved_draft_only",
      recipient_name: name,
      channel: input.channel,
      language: input.language,
      draft_text: buildLocalDraft(input.scenario, name, input.language, input.custom_context),
      note: "Message drafted locally after human approval. Copy and send manually or connect backend WhatsApp/Email.",
    };
  },
});
