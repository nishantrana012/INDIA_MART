import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  timeoutMs: 30000,
  maxConcurrency: 1,
});
