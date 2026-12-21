// The nightly search: its runs, its settings, its reports, and the
// postings it turned down (rejections).
import { mkdirSync } from "fs";
import path from "path";
import { writeFileAtomic } from "../csv.js";
import { isNightlyDate, nightlyRuns, nightlyTotals, readNightlyReport } from "../nightly.js";
import { DEFAULT_SETTINGS, SettingsValidationError, readSettings, readSettingsHistory, saveSettings } from "../nightlySettings.js";
import {
  groupRejections, isReviewed, postingKey, readRejections, readReviewed, REVIEWED_FILE, weeklyTrend,
} from "../rejections.js";

export function registerNightlyRoutes(app, ctx) {
  const { store, sendError } = ctx;
  const { withPipeline } = ctx.ledger;

  // GET /api/rejections - postings the nightly run turned down (last 90
  // reports), one entry per posting however many nights it was seen, each
  // marked reviewed or not and whether it was added to the ledger anyway;
  // plus the weekly trend of reasons. ?summary=1 returns only the count of
  // unreviewed postings (for the navbar badge).
  const DAILY_DIR = ctx.paths.daily;
  const rejectionGroups = () => groupRejections(readRejections(DAILY_DIR, { days: 90 }));

  // GET /api/nightly?days=30 - one entry per day: did the nightly search run,
  // what it saved (rows whose notes carry 🌙), its summary file if any.
  app.get("/api/nightly", async (req, res) => {
    try {
      const days = Math.min(120, Math.max(7, Number(req.query.days) || 30));
      const runs = nightlyRuns(DAILY_DIR, await withPipeline(await store.listApplications()), { days });
      res.json({ runs, totals: nightlyTotals(runs) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/nightly/settings - what the nightly search should do (the task
  // reads this at the start of each run); the defaults are its old rules.
  // Registered before /api/nightly/:date/... so "settings" is never a date.
  app.get("/api/nightly/settings", (req, res) => {
    try {
      res.json({ ...readSettings(DAILY_DIR), defaults: DEFAULT_SETTINGS, history: readSettingsHistory(DAILY_DIR, 10) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // PUT /api/nightly/settings { settings, base_updated_at } - the whole object;
  // 409 if it changed since the page loaded it.
  app.put("/api/nightly/settings", (req, res) => {
    try {
      mkdirSync(DAILY_DIR, { recursive: true });
      const { settings, base_updated_at } = req.body || {};
      res.json(saveSettings(DAILY_DIR, settings, base_updated_at));
    } catch (err) {
      if (err instanceof SettingsValidationError) return res.status(400).json({ error: err.message, errors: err.errors });
      if (err.status === 409) return res.status(409).json({ error: err.message });
      sendError(res, err);
    }
  });

  // GET /api/nightly/:date/report - that night's report as written (Markdown).
  app.get("/api/nightly/:date/report", (req, res) => {
    try {
      if (!isNightlyDate(req.params.date)) return res.status(400).json({ error: "Bad date" });
      const markdown = readNightlyReport(DAILY_DIR, req.params.date);
      if (markdown === null) return res.status(404).json({ error: "No report for that day" });
      res.json({ date: req.params.date, markdown });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get("/api/rejections", async (req, res) => {
    try {
      const reviewed = readReviewed(DAILY_DIR);
      const groups = rejectionGroups().map((g) => ({ ...g, reviewed: isReviewed(g, reviewed) }));
      const unreviewed = groups.filter((g) => !g.reviewed).length;
      if (req.query.summary) return res.json({ unreviewed });
      const tracked = new Map((await store.listApplications()).map((r) => [postingKey(r.company, r.role), r.folder]));
      res.json({
        unreviewed,
        groups: groups.map((g) => ({ ...g, trackedFolder: tracked.get(g.key) || null })),
        trend: weeklyTrend(groups),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/rejections/review { keys: [...], reviewed: true|false }
  app.post("/api/rejections/review", (req, res) => {
    try {
      const { keys, reviewed = true } = req.body || {};
      if (!Array.isArray(keys) || !keys.length || keys.some((k) => typeof k !== "string")) {
        return res.status(400).json({ error: "keys must be a non-empty list of posting keys" });
      }
      const lastSeen = new Map(rejectionGroups().map((g) => [g.key, g.lastSeen]));
      const marks = readReviewed(DAILY_DIR);
      for (const key of keys) {
        if (!reviewed) delete marks[key];
        else if (lastSeen.has(key)) marks[key] = lastSeen.get(key);
      }
      mkdirSync(DAILY_DIR, { recursive: true });
      writeFileAtomic(path.join(DAILY_DIR, REVIEWED_FILE), JSON.stringify(marks, null, 2) + "\n");
      res.json({ ok: true, unreviewed: rejectionGroups().filter((g) => !isReviewed(g, marks)).length });
    } catch (err) {
      sendError(res, err);
    }
  });
}
