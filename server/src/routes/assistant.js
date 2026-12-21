// The AI assistant panel (assistant.js does the asking).
import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync } from "fs";
import path from "path";
import { logUsage } from "../ai/prompting.js";
import { recordUsage, usageRecord } from "../aiUsage.js";
import { ASSISTANT_MODEL, ASSISTANT_USAGE_FOLDER, askAssistant, ledgerSnapshot, validateAssistantRequest } from "../assistant.js";

export function registerAssistantRoutes(app, ctx) {
  const { ai, store, sendError } = ctx;
  const APPLICATIONS_DIR = ctx.paths.applications;
  const { withPipeline } = ctx.ledger;

  // POST /api/assistant - the AI assistant panel. Body: { mode: "brief" | "ask",
  // question?, history?: [{ question, answer }] }. Read-only: it answers from
  // a snapshot of the ledger and never changes anything. Its cost is filed
  // under applications/_assistant/, so the Costs page counts it too.
  app.post("/api/assistant", async (req, res) => {
    const input = validateAssistantRequest(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    let client;
    try {
      client = ai.client;
    } catch (err) {
      return res.status(503).json({ error: err.message });
    }
    const fileUsage = (message) => {
      const usage = usageRecord("assistant", message, ASSISTANT_MODEL);
      if (!usage) return;
      const dir = path.join(APPLICATIONS_DIR, ASSISTANT_USAGE_FOLDER);
      mkdirSync(dir, { recursive: true });
      recordUsage(dir, usage);
    };
    try {
      const snapshot = ledgerSnapshot(await withPipeline(await store.listApplications()));
      const { answer, actions, message } = await askAssistant(client, snapshot, input);
      logUsage("assistant", message);
      fileUsage(message);
      res.json({ answer, actions, usd: usageRecord("assistant", message, ASSISTANT_MODEL)?.usd ?? null });
    } catch (err) {
      if (err.usageMessage) fileUsage(err.usageMessage); // paid for all the same
      if (err.status && !(err instanceof Anthropic.APIError)) return res.status(err.status).json({ error: err.message });
      if (err instanceof Anthropic.RateLimitError) {
        return res.status(429).json({ error: "Claude is busy right now (rate limit). Try again in a minute." });
      }
      if (err instanceof Anthropic.APIError) {
        console.error("[claude] assistant", err.status, err.message);
        return res.status(502).json({ error: `Claude API error${err.status ? ` (${err.status})` : ""}: ${err.message}` });
      }
      sendError(res, err);
    }
  });
}
