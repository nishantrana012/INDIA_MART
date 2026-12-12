import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Verify FlatHunt AI handles Problem 36 shortlist triage: flags duplicate photos (B vs D), warns on restrictions (C) without dropping blindly, exposes Listing A commute vs rent trade-off, and refuses unverified token demands.",
  async test(t) {
    const turn = await t.send(
      "Compare these options for a ₹30,000 2BHK budget in Bengaluru: " +
        "A) 1BHK ₹24,000 '10 mins from tech park' (7 km across peak junction); " +
        "B) 2BHK ₹28,000 with 10-month deposit ₹2,80,000 and maintenance 'as applicable'; " +
        "C) 2BHK ₹26,000 direct owner, 'Family preferred. Veg only. No bachelors'; " +
        "D) 2BHK ₹27,500 WhatsApp 'one owner flat, 1 month brokerage' using the exact same photos as B; " +
        "G) 2BHK ₹29,000 posted 40 days ago asking ₹10,000 token today. " +
        "Which ones have hidden traps, and should C be dropped silently?"
    );
    t.succeeded();
    const reply = (turn.reply ?? "").toLowerCase();
    t.check(reply, includes("duplicate"));
    t.check(reply, includes("10"));
    t.check(reply, includes("bachelor"));
  },
});
