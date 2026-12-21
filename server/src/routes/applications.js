// The ledger rows themselves: add, edit, skip, delete, read one or all,
// similar postings and the files in an application's folder.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { readUsage, recordUnfiled, summarize } from "../aiUsage.js";
import { CONTACT_FIELDS, resolveContact } from "../contact.js";
import { resolveApplicationFolder } from "../paths.js";
import { readPostings, similarTo } from "../similar.js";
import { skipApplication } from "../skipped.js";
import { readGapAliases, resolveGapAliases } from "../truthBank.js";
import { BASE_VARIANTS } from "../services/analysisService.js";
import { toGapTagList } from "../services/gapTags.js";

export function registerApplicationRoutes(app, ctx) {
  const { store, sendError, buildsInFlight } = ctx;
  const { applications: APPLICATIONS_DIR, gapAliases: GAP_ALIASES_PATH } = ctx.paths;
  const { findLedgerRow, withPipeline, withPipelineFor, createApplicationRow } = ctx.ledger;
  const { withoutClosedGaps } = ctx.gapTags;
  const { postingBet } = ctx.game;
  const saveAnalysis = (folder, analysis) => ctx.analysis.save(folder, analysis);

  // POST /api/applications - add a new application (starts life in "draft",
  // same as one built by hand) so a new posting can be tracked without
  // touching ledger.csv directly. Body: { company, role, location?, branch?,
  // source?, posting_url?, match_score?, notes?, postingText? }
  // postingText is saved as posting.txt, so the draft can be analyzed later
  // from its page — how the nightly search saves postings without spending
  // API credit on them. The nightly search scores postings itself (its own
  // session, not API credit) and sends that estimate along: variant, gap_tags,
  // and optionally gaps + reasoning, kept in analysis.json marked as an
  // estimate. A click on Analyze in the app replaces it with the engine's score.
  app.post("/api/applications", async (req, res) => {
    try {
      const {
        company, role, location, branch, source, posting_url, match_score, notes, postingText,
        variant, gap_tags, gaps, reasoning,
      } = req.body || {};
      if (!company || !role) {
        return res.status(400).json({ error: "company and role are required" });
      }
      const variants = BASE_VARIANTS;
      if (variant && !variants.includes(variant)) {
        return res.status(400).json({ error: `variant must be one of ${variants.join(", ")}` });
      }
      const { kept: tags, dropped: droppedClosedGaps } = withoutClosedGaps(toGapTagList(gap_tags));

      const folder = await createApplicationRow({
        company, role, location, branch, source, posting_url, match_score, notes,
        variant, gap_tags: tags.join(","),
      });
      if (postingText) {
        writeFileSync(path.join(APPLICATIONS_DIR, folder, "posting.txt"), postingText, "utf-8");
      }
      if (variant && postingText) {
        const score = Math.round(Number(match_score));
        saveAnalysis(folder, {
          source: "nightly-estimate",
          match_score: Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : null,
          base_variant: variant,
          recommendation: null,
          reasoning: reasoning || "",
          gaps: Array.isArray(gaps) ? gaps.map(String) : [],
          gap_tags: tags,
          ...(droppedClosedGaps.length ? { dropped_closed_gaps: droppedClosedGaps } : {}),
        });
      }
      res.status(201).json({ ...(await withPipelineFor(folder)), droppedClosedGaps });
    } catch (err) {
      sendError(res, err);
    }
  });

  // PATCH /api/applications/:id - edit the free-text tracking fields (not
  // pipeline stage — that's POST /api/pipeline-events — and not the posting
  // facts, which come from how the package was built). :id is the folder.
  const EDITABLE_LEDGER_FIELDS = new Set([
    "notes", "next_action", "last_contact", "outcome", "gap_tags", ...CONTACT_FIELDS,
  ]);
  app.patch("/api/applications/:id", async (req, res) => {
    try {
      const folder = req.params.id;
      const current = await findLedgerRow(folder);
      if (!current) return res.status(404).json({ error: "Not found" });

      const updates = {};
      for (const [k, v] of Object.entries(req.body || {})) {
        if (EDITABLE_LEDGER_FIELDS.has(k)) updates[k] = v;
      }
      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: "No editable fields in request body" });
      }
      // The contact is checked as a whole (see contact.js): an email needs a
      // source, and a self-found one must be marked verified.
      if (CONTACT_FIELDS.some((f) => f in updates)) {
        Object.assign(updates, resolveContact(current, updates));
      }
      // A merged slug typed by hand still counts as the gap it merged into.
      // Only the alias is swapped — anything else is left for the store to
      // validate, so a sentence sent as tags is still refused.
      if (typeof updates.gap_tags === "string" && updates.gap_tags) {
        const tags = updates.gap_tags.split(",").map((t) => t.trim());
        updates.gap_tags = resolveGapAliases(tags, readGapAliases(GAP_ALIASES_PATH)).join(",");
      }

      await store.updateApplication(folder, updates);
      res.json(await withPipelineFor(folder));
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/applications/:id/skip - "Skip" on the analyze→build gate: out
  // of the ledger, kept under applications/_skipped/ (see skipped.js).
  app.post("/api/applications/:id/skip", async (req, res) => {
    try {
      const folder = req.params.id;
      const row = (await findLedgerRow(folder)) && (await withPipelineFor(folder));
      if (!row) return res.status(404).json({ error: "Not found" });
      if (row.stage !== "draft") return res.status(409).json({ error: "Only drafts can be skipped — this one was already sent" });
      if (buildsInFlight.has(folder)) {
        return res.status(409).json({ error: "A build is running for this application" });
      }
      await skipApplication(store, APPLICATIONS_DIR, row);
      res.json({ skipped: true, folder });
    } catch (err) {
      sendError(res, err);
    }
  });

  // DELETE /api/applications/:id - remove a row and its folder entirely.
  // Meant for undoing a draft the user never wanted — "Skip" keeps the folder
  // instead (above). The folder path is
  // resolved strictly inside applications/ (an empty or odd folder value is
  // refused, never turned into "delete applications/ itself"). What happens
  // to its pipeline events is up to the store: CSV leaves them in the
  // append-only file (harmless, nothing looks them up), SQL deletes them
  // with the row.
  app.delete("/api/applications/:id", async (req, res) => {
    try {
      const folder = req.params.id;
      const row = await findLedgerRow(folder);
      if (!row) return res.status(404).json({ error: "Not found" });
      if (buildsInFlight.has(folder)) {
        return res.status(409).json({ error: "A build is running for this application" });
      }

      const folderPath = resolveApplicationFolder(APPLICATIONS_DIR, row.folder);
      const paid = readUsage(folderPath);
      await store.deleteApplication(folder);
      recordUnfiled(APPLICATIONS_DIR, paid);
      if (existsSync(folderPath)) rmSync(folderPath, { recursive: true, force: true });

      res.json({ deleted: true, folder });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/applications - full ledger table
  app.get("/api/applications", async (req, res) => {
    try {
      res.json(await withPipeline(await store.listApplications()));
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/applications/:id - one row + any files found in its folder
  app.get("/api/applications/:id", async (req, res) => {
    try {
      const folder = req.params.id;
      const row = (await findLedgerRow(folder)) && (await withPipelineFor(folder));
      if (!row) return res.status(404).json({ error: "Not found" });

      let files = [];
      let matchReport = null;
      let interviewQuestions = null;
      let postingText = null;
      let analysis = null;
      const folderPath = resolveApplicationFolder(APPLICATIONS_DIR, row.folder);
      if (existsSync(folderPath)) {
        files = readdirSync(folderPath);
        const read = (name) => {
          const p = path.join(folderPath, name);
          return existsSync(p) ? readFileSync(p, "utf-8") : null;
        };
        matchReport = read("Match_Report.md");
        interviewQuestions = read("Interview_Questions.md");
        postingText = read("posting.txt");
        try {
          analysis = JSON.parse(read("analysis.json") || "null");
        } catch {
          analysis = null; // a hand-edited, broken file just means no analysis shown
        }
      }

      const calls = existsSync(folderPath) ? readUsage(folderPath) : [];
      const usage = { ...summarize(calls), list: calls };
      res.json({ ...row, ...postingBet(row), files, matchReport, interviewQuestions, postingText, analysis, usage });
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/applications/:id/similar - the other saved postings most like this one
  // (by stack, role and industry) and how each went. Local, no model call.
  app.get("/api/applications/:id/similar", async (req, res) => {
    try {
      const folder = req.params.id;
      if (!(await findLedgerRow(folder))) return res.status(404).json({ error: "Not found" });
      const matches = similarTo(folder, readPostings(APPLICATIONS_DIR), { limit: 5, min: 0.4 });
      const rows = new Map((await withPipeline(await store.listApplications())).map((r) => [r.folder, r]));
      res.json(
        matches
          .filter((m) => rows.has(m.folder)) // a folder whose row was deleted
          .map((m) => {
            const r = rows.get(m.folder);
            return {
              ...m, company: r.company, role: r.role, date: r.date, stage: r.stage,
              isTerminal: r.isTerminal, match_score: r.match_score,
            };
          })
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  // GET /api/applications/:id/files/:name - one file from the folder, as a
  // download. Builds run on the server, so this is how a package reaches the
  // PC. Only names actually listed in the folder are served (no paths).
  app.get("/api/applications/:id/files/:name", async (req, res) => {
    try {
      const { id: folder, name } = req.params;
      if (!(await findLedgerRow(folder))) return res.status(404).json({ error: "Not found" });
      const folderPath = resolveApplicationFolder(APPLICATIONS_DIR, folder);
      const listed = existsSync(folderPath) ? readdirSync(folderPath) : [];
      if (!listed.includes(name)) return res.status(404).json({ error: "No such file" });
      res.download(path.join(folderPath, name), name);
    } catch (err) {
      sendError(res, err);
    }
  });
}
