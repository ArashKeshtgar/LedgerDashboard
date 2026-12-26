// Small read-only lookups the pages load once: the day's motivation line,
// the AI models on offer, the role families and the gap-tag dictionary.
import { existsSync, readFileSync } from "fs";
import { load as loadYaml } from "js-yaml";
import { roleOf } from "../http/roles.js";

export function registerReferenceRoutes(app, ctx) {
  const { cfg, ai, roleFamilies, sendError } = ctx;
  const GAP_TAGS_PATH = ctx.paths.gapTags;

  // GET /api/motivation - one line, picked by the date so it holds for the
  // whole day and changes at midnight (not random on every refresh).
  // ?shift=n steps n quotes away from today's (the card's ‹ › buttons).
  app.get("/api/motivation", (req, res) => {
    try {
      if (!existsSync(cfg.motivationPath)) return res.json(null);
      const doc = loadYaml(readFileSync(cfg.motivationPath, "utf-8")) || {};
      const quotes = doc.quotes || [];
      if (quotes.length === 0) return res.json(null);
      const now = new Date();
      // Anchored to the day the list was written, so quotes[0] shows on day one.
      const EPOCH = Date.UTC(2026, 8, 13);
      const dayNumber = Math.floor(
        (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EPOCH) / 86400000
      );
      const shift = Number.parseInt(req.query.shift, 10) || 0;
      const index = (((dayNumber + shift) % quotes.length) + quotes.length) % quotes.length;
      res.json({ ...quotes[index], index, total: quotes.length, shift });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/version - the running version, or null if unknown (read once at
  // start, services/appVersion.js).
  app.get("/api/version", (req, res) => {
    res.json(ctx.deps.appVersion ?? null);
  });

  // GET /api/ai/models - the models the Analyze/Build pickers offer this
  // user, with average costs and defaults. A guest gets canPick: false.
  app.get("/api/ai/models", (req, res) => {
    res.json(ai.policy.describe(roleOf(req)));
  });

  // GET /api/role-families - the role families in match order, with the
  // titles the nightly search looks for (server/role_families.yml).
  app.get("/api/role-families", (req, res) => {
    res.json({ families: roleFamilies.toJSON() });
  });

  // GET /api/gap-tags - the standard gap-tag dictionary (key -> description)
  app.get("/api/gap-tags", (req, res) => {
    try {
      if (!existsSync(GAP_TAGS_PATH)) return res.json({});
      const doc = loadYaml(readFileSync(GAP_TAGS_PATH, "utf-8"));
      res.json(doc || {});
    } catch (err) {
      sendError(res, err);
    }
  });
}
