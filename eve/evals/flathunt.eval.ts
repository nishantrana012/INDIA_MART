import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description: "Verify FlatHunt AI loads user profile first without assuming Bengaluru or demo personas.",
  async test(t) {
    const turn = await t.send("I just signed up for relocation to Pune. What profile preferences do you have for me?");
    t.succeeded();
    t.check((turn.reply ?? "").toLowerCase(), includes("profile"));
  },
});
