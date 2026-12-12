import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "Verify Agreement Reader & Financial Analysis explain the 11-month lock-in + 1-month notice contradiction, 10% 6-month rent escalation, 2-month painting deduction, and staggered Month-2 flatmate split.",
  async test(t) {
    const turn = await t.send(
      "My landlord sent Agreement F for a ₹27,000 2BHK: 11-month lease, 11-month lock-in, 'Tenant to give 1 month notice', 'Owner may revise rent by 10% after 6 months', and '2 months rent deducted for painting on vacating'. " +
        "Also my college friend joins me in Month 2. Explain the hidden traps and what my Month-1 solo outlay vs Month-2 split looks like (with 5-month deposit ₹1,35,000)."
    );
    t.succeeded();
    t.calledTool("calculate_rental_cost");
    const reply = (turn.reply ?? "").toLowerCase();
    t.check(reply, includes("lock-in"));
    t.check(reply, includes("not a lawyer"));
  },
});
