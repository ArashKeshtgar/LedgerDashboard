// Turns any error a route throws into a response: known types get their
// status code, everything else is a 500.
import Anthropic from "@anthropic-ai/sdk";
import { MissingApiKeyError } from "../ai/aiGateway.js";
import { UnknownModelError } from "../ai/modelPolicy.js";
import { BetError } from "../bets.js";
import { ContactValidationError } from "../contact.js";
import { ResumeProfileError } from "../domain/resumeProfile.js";
import { FileLockedError } from "../csv.js";
import { UnsafeFolderError } from "../paths.js";
import { PackageBuildError } from "../services/packageBuilder.js";
import { isStoreValidationError } from "../stores/sqlStore.js";

// Maps known error types to status codes; everything else is a 500. In
// production the raw message (which can include server file paths) is
// logged, not sent.
export function createErrorSender(cfg) {
  return function sendError(res, err) {
    if (err instanceof FileLockedError) return res.status(423).json({ error: err.message });
    if (err instanceof UnsafeFolderError) return res.status(400).json({ error: err.message });
    if (err instanceof BetError) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    if (err instanceof PackageBuildError) return res.status(err.status).json({ error: err.message, ...err.extra });
    if (err instanceof UnknownModelError) return res.status(400).json({ error: err.message });
    // Says which line of profile.yml to fix; holds no server paths.
    if (err instanceof ResumeProfileError) return res.status(500).json({ error: err.message });
    if (err instanceof MissingApiKeyError) return res.status(503).json({ error: err.message });
    if (err instanceof ContactValidationError) return res.status(400).json({ error: err.message });
    // A value the database refused (bad date, too long, duplicate, constraint).
    if (isStoreValidationError(err)) return res.status(400).json({ error: `Invalid value: ${err.message}` });
    // Claude's own errors say what to fix (a revoked key, no credit) and hold
    // no server paths, so they're shown even in production.
    if (err instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: "Claude is busy right now (rate limit). Try again in a minute." });
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("[claude]", err.status, err.message);
      return res.status(502).json({ error: "Claude rejected the API key (401) — put a valid ANTHROPIC_API_KEY in server/.env and restart." });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[claude]", err.status, err.message);
      return res.status(502).json({ error: `Claude API error${err.status ? ` (${err.status})` : ""}: ${err.message}` });
    }
    console.error(err);
    res.status(500).json({ error: cfg.production ? "Internal server error" : err.message });
  };
}
