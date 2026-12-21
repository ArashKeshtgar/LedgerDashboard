// Read-only reports over the whole ledger: Claude costs and the funnel.
import { monthUsage, usageCalls } from "../aiUsage.js";
import { buildFunnel } from "../funnel.js";
import { listSkipped, SKIPPED_DIR } from "../skipped.js";

export function registerReportRoutes(app, ctx) {
  const { cfg, store, sendError } = ctx;
  const APPLICATIONS_DIR = ctx.paths.applications;
  const { withPipeline } = ctx.ledger;

  // GET /api/usage?month=YYYY-MM - what Claude calls cost this month (UTC),
  // in total and per package, against the monthly budget.
  app.get("/api/usage", async (req, res) => {
    try {
      const month = /^\d{4}-\d{2}$/.test(req.query.month || "")
        ? req.query.month
        : new Date().toISOString().slice(0, 7);
      const usage = monthUsage(APPLICATIONS_DIR, month);
      const rows = await store.listApplications();
      const byFolder = new Map(rows.map((r) => [r.folder, r]));
      for (const s of listSkipped(APPLICATIONS_DIR)) byFolder.set(`${SKIPPED_DIR}/${s.name}`, s);
      usage.packages = usage.packages.map((p) => ({
        ...p, company: byFolder.get(p.folder)?.company || "", role: byFolder.get(p.folder)?.role || "",
      }));
      res.json({ ...usage, budget: cfg.aiMonthlyBudget });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/usage/calls?since=YYYY-MM-DD - every Claude call since then
  // (default: 120 days back), for the per-day cost on the day cards.
  app.get("/api/usage/calls", (req, res) => {
    try {
      const since = /^\d{4}-\d{2}-\d{2}$/.test(req.query.since || "")
        ? req.query.since
        : new Date(Date.now() - 120 * 864e5).toISOString().slice(0, 10);
      res.json({ since, calls: usageCalls(APPLICATIONS_DIR, since) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/funnel - applied -> reply -> interview -> offer from live data,
  // plus the 6-month offer forecast. Local, no model call.
  app.get("/api/funnel", async (req, res) => {
    try {
      res.json(buildFunnel(await withPipeline(await store.listApplications())));
    } catch (err) {
      sendError(res, err);
    }
  });
}
