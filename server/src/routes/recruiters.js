// --- Recruiter Search Engine ---------------------------------------------
import {
  CANDIDATES_PER_NIGHT, LOOKUP_RESULTS, readLookups, recordLookups, recruiterCandidates,
} from "../recruiterCandidates.js";
import { planToday, CONNECT_DAILY_CAP, CONNECT_WEEKLY_CAP } from "../recruiterNext.js";
import { RECRUITER_DATE_FIELDS } from "../stores/shape.js";
import { todayISO, weekStartISO } from "../text.js";

export function registerRecruiterRoutes(app, ctx) {
  const { store, sendError } = ctx;
  const DAILY_DIR = ctx.paths.daily;
  const { withPipeline } = ctx.ledger;

  function recruiterStage(r) {
    if (r.replied) return "replied";
    if (r.followup_sent) return "followup_sent";
    if (r.connect_accepted) return "connect_accepted";
    if (r.connect_sent) return "connect_sent";
    return "added";
  }

  function withRecruiterMeta(rows) {
    return rows.map((r) => ({ ...r, stage: recruiterStage(r) }));
  }

  function sendCounts(rows) {
    const today = todayISO();
    const weekStart = weekStartISO(new Date());
    const sentDates = rows.map((r) => r.connect_sent).filter(Boolean);
    return {
      today,
      weekStart,
      sentToday: sentDates.filter((d) => d === today).length,
      sentThisWeek: sentDates.filter((d) => d >= weekStart).length,
    };
  }

  // GET /api/recruiters - target list + funnel counts + daily/weekly send rate
  app.get("/api/recruiters", async (req, res) => {
    try {
      const listed = withRecruiterMeta(await store.listRecruiters());
      const { today, sentToday, sentThisWeek, weekStart } = sendCounts(listed);
      // each row gets `next` ({ step, due, tag, ... }); `today` = ids to act on now
      const plan = planToday(listed, today, sentToday, sentThisWeek);
      const rows = plan.rows;

      const funnel = {
        added: rows.length,
        connect_sent: rows.filter((r) => r.connect_sent).length,
        connect_accepted: rows.filter((r) => r.connect_accepted).length,
        // Some connections never came from an invite logged here, so the
        // accept rate counts only the ones that did.
        accepted_of_sent: rows.filter((r) => r.connect_sent && r.connect_accepted).length,
        followup_sent: rows.filter((r) => r.followup_sent).length,
        replied: rows.filter((r) => r.replied).length,
      };

      res.json({
        rows,
        funnel,
        today: plan.today,
        queuedConnects: plan.queuedConnects,
        daily: { sent: sentToday, cap: CONNECT_DAILY_CAP },
        weekly: { sent: sentThisWeek, cap: CONNECT_WEEKLY_CAP, hardCap: 100, weekStart },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/recruiters/linkedin-check - who may have accepted or written, and
  // whether the weekly look at LinkedIn is due (services/linkedinCheckService.js)
  app.get("/api/recruiters/linkedin-check", async (req, res) => {
    try {
      res.json(await ctx.linkedinCheck.view());
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/recruiters/linkedin-check { accepted: [id], wrote: [id] }
  // Both empty = looked, nothing new.
  app.post("/api/recruiters/linkedin-check", async (req, res) => {
    try {
      const { accepted = [], wrote = [] } = req.body || {};
      if (![accepted, wrote].every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string"))) {
        return res.status(400).json({ error: "accepted and wrote must be lists of ids" });
      }
      res.json(await ctx.linkedinCheck.save({ accepted, wrote }));
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/recruiters/candidates?limit=5 - applications still at "applied"
  // with a follow-up due, at companies with no recruiter on the list yet and
  // not looked up before, oldest first. The nightly run finds one recruiter
  // for each and adds them with POST /api/recruiters (for_folder).
  app.get("/api/recruiters/candidates", async (req, res) => {
    try {
      const limit = Math.min(20, Math.max(1, Number.parseInt(req.query.limit, 10) || CANDIDATES_PER_NIGHT));
      const apps = await withPipeline(await store.listApplications());
      res.json(recruiterCandidates(apps, await store.listRecruiters(), readLookups(DAILY_DIR), limit));
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/recruiters/lookups { folder, result: "added"|"not_found", note? }
  // - log a lookup that added nobody, so that application isn't offered again.
  app.post("/api/recruiters/lookups", async (req, res) => {
    try {
      const { folder, result, note } = req.body || {};
      if (!LOOKUP_RESULTS.has(result)) return res.status(400).json({ error: "result must be added or not_found" });
      const folders = new Set((await store.listApplications()).map((r) => r.folder));
      if (!folders.has(folder)) return res.status(404).json({ error: "No application with that folder" });
      recordLookups(DAILY_DIR, [{ folder, result, note }]);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/recruiters - add a batch of recruiters (used by
  // JobSearch/engine/recruiter_batch.py). Rows whose LinkedIn URL is already
  // on the list are skipped, not duplicated. Body: { rows: [{ name, title,
  // company, linkedin_url, source?, connect_note?, followup_note?, notes?,
  // for_folder? }] } - for_folder = the application this recruiter was found
  // for; it is logged as looked up (see /api/recruiters/candidates).
  app.post("/api/recruiters", async (req, res) => {
    try {
      const input = Array.isArray(req.body?.rows) ? req.body.rows : null;
      if (!input || input.length === 0) return res.status(400).json({ error: "rows[] is required" });
      if (input.some((r) => !r || !String(r.name || "").trim())) {
        return res.status(400).json({ error: "every row needs a name" });
      }

      const today = todayISO();
      const rows = input.map((r) => ({
        name: String(r.name).trim(),
        title: String(r.title || "").trim(),
        company: String(r.company || "").trim(),
        linkedin_url: String(r.linkedin_url || "").trim(),
        source: String(r.source || "batch").trim(),
        date_added: today,
        connect_note: String(r.connect_note || ""),
        connect_sent: "",
        connect_accepted: "",
        followup_note: String(r.followup_note || ""),
        followup_sent: "",
        replied: "",
        notes: String(r.notes || ""),
      }));

      const { added, skipped } = await store.addRecruiters(rows);
      const forFolders = input.map((r) => r.for_folder).filter(Boolean);
      if (forFolders.length) {
        const folders = new Set((await store.listApplications()).map((r) => r.folder));
        const lookedUp = [...new Set(forFolders.filter((f) => folders.has(f)))];
        if (lookedUp.length) recordLookups(DAILY_DIR, lookedUp.map((folder) => ({ folder, result: "added" })));
      }
      res.status(201).json({ added: added.length, skipped: skipped.map((r) => r.linkedin_url || r.name) });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/recruiters/:id - mark a stage field with today's date, or clear it
  // Body: { field: "connect_sent"|"connect_accepted"|"followup_sent"|"replied", value?: boolean }
  app.post("/api/recruiters/:id", async (req, res) => {
    try {
      const { field, value = true } = req.body || {};
      if (!RECRUITER_DATE_FIELDS.has(field)) {
        return res.status(400).json({ error: `Unknown field: ${field}` });
      }

      // A day-5 guardrail: warn (not block) if this send would blow past the
      // self-imposed daily/weekly rhythm.
      let warning = null;
      if (field === "connect_sent" && value) {
        const { sentToday, sentThisWeek } = sendCounts(await store.listRecruiters());
        if (sentToday >= CONNECT_DAILY_CAP) warning = `Already ${sentToday} sent today — daily target is ${CONNECT_DAILY_CAP}.`;
        else if (sentThisWeek >= CONNECT_WEEKLY_CAP) warning = `Already ${sentThisWeek} sent this week — weekly target is ${CONNECT_WEEKLY_CAP}.`;
      }

      const updated = await store.setRecruiterDate(req.params.id, field, value ? todayISO() : null);
      if (!updated) return res.status(404).json({ error: "Not found" });

      res.json({ ...withRecruiterMeta([updated])[0], warning });
    } catch (err) {
      sendError(res, err);
    }
  });
}
