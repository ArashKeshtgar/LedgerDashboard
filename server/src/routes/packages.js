// --- Resume Engine (Claude judgment + build.py/validate.py rendering) ----
// See JobSearch/Resume_Engine_Plan.md. Deliberately two-stage: /analyze is
// a light, cheap call that only scores the posting, so nothing is spent
// generating a full package for one the human then rejects; /build is the
// heavier call, only reached after that approval gate.
import { existsSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { recordUsage } from "../aiUsage.js";
import { checkBank, payoutFor, readGuess, settleBet } from "../bank.js";
import { saveEstimate, standingEstimate } from "../estimate.js";
import { requestedModel } from "../http/roles.js";
import { isSafeFolderName, resolveApplicationFolder } from "../paths.js";
import { findCompanyHistory } from "../services/companies.js";

export function registerPackageRoutes(app, ctx) {
  const { ai, sendError } = ctx;
  const { applications: APPLICATIONS_DIR } = ctx.paths;
  const { findLedgerRow, withPipelineFor, createApplicationRow, updateApplicationRowByFolder } = ctx.ledger;
  const { currentBank, postingBet } = ctx.game;
  const findCompanyHistoryFor = (company) => findCompanyHistory(ctx.paths.companies, company);
  const analyzePosting = (...args) => ctx.analysis.analyze(...args);
  const saveAnalysis = (folder, analysis) => ctx.analysis.save(folder, analysis);

  // POST /api/packages/analyze - stage 1 (light). This is the ONLY place a
  // draft row/folder gets created for the AI-package flow — build fills that
  // same folder in rather than making a new one, so analyzing a posting twice
  // (or analyzing one already added by hand) can't silently fork into two
  // folders for the same job. Body: { company, role, postingText, location?,
  // source?, posting_url?, model?, unlock?, guess? }
  app.post("/api/packages/analyze", async (req, res) => {
    try {
      const { company, role, postingText, location, source, posting_url } = req.body || {};
      if (!company || !role || !postingText) {
        return res.status(400).json({ error: "company, role and postingText are required" });
      }

      const model = requestedModel(ai, req, "analyze");
      const guess = readGuess(req.body.guess);
      const unlocked = checkBank(await currentBank(), req.body.unlock);
      const duplicate = findCompanyHistoryFor(company);
      const payout = payoutFor(APPLICATIONS_DIR, null);
      const analysis = await analyzePosting(model, company, role, postingText);

      const folder = await createApplicationRow({
        company, role, location, source, posting_url,
        match_score: analysis.match_score,
        variant: analysis.base_variant,
        gap_tags: analysis.gap_tags.join(","),
      });
      writeFileSync(path.join(APPLICATIONS_DIR, folder, "posting.txt"), postingText, "utf-8");
      for (const u of analysis.usages) recordUsage(resolveApplicationFolder(APPLICATIONS_DIR, folder), u);
      saveAnalysis(folder, analysis);
      settleBet(APPLICATIONS_DIR, { folder, score: analysis.match_score, usages: analysis.usages, payout, unlocked, guess });
      const createdRow = await withPipelineFor(folder);

      res.json({
        ...analysis,
        id: createdRow.id,
        folder,
        bet: postingBet(createdRow).bet,
        duplicate: duplicate
          ? { display: duplicate.display, applications: duplicate.applications || [] }
          : null,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/packages/reanalyze - re-score an existing draft's saved
  // posting.txt against today's fact bank, and overwrite its match_score and
  // gap_tags. Drafts only: once a package is sent, its gap_tags record what
  // was missing when it went out, which is what Stats correlates with
  // rejections. A variant already set is left alone (the build may rely on
  // it); a draft saved unscored gets its first one here.
  // Body: { folder, model?, unlock?, guess? }; the AI's guess in the duel is
  // the nightly estimate, when there is one.
  app.post("/api/packages/reanalyze", async (req, res) => {
    try {
      const { folder } = req.body || {};
      const model = requestedModel(ai, req, "analyze");
      if (!(await findLedgerRow(folder))) {
        return res.status(404).json({ error: `Unknown folder: ${folder}` });
      }
      // The stage comes from pipeline events; the ledger's status column
      // stays "draft" after a package is sent.
      const row = await withPipelineFor(folder);
      if (row.stage !== "draft") {
        return res.status(409).json({ error: "Only drafts can be re-analyzed — this one was already sent" });
      }
      const folderPath = resolveApplicationFolder(APPLICATIONS_DIR, folder);
      const postingPath = path.join(folderPath, "posting.txt");
      if (!existsSync(postingPath)) {
        return res.status(422).json({ error: "This application has no saved posting.txt to re-analyze" });
      }

      const guess = readGuess(req.body.guess);
      const unlocked = checkBank(await currentBank(), req.body.unlock);
      const estimate = standingEstimate(folderPath);
      const firstBet = estimate !== null || !existsSync(path.join(folderPath, "analysis.json"));
      const payout = firstBet ? payoutFor(APPLICATIONS_DIR, estimate) : 0;
      const analysis = await analyzePosting(model, row.company, row.role, readFileSync(postingPath, "utf-8"), folder);
      await updateApplicationRowByFolder(folder, {
        match_score: analysis.match_score,
        gap_tags: analysis.gap_tags.join(","),
        // A draft saved without analysis has no variant yet; build needs one.
        ...(row.variant ? {} : { variant: analysis.base_variant }),
      });
      saveAnalysis(folder, analysis);
      if (estimate !== null) saveEstimate(folderPath, { score: estimate, analyzed: analysis.match_score });
      settleBet(APPLICATIONS_DIR, { folder, score: analysis.match_score, usages: analysis.usages, payout, unlocked, guess, aiGuess: estimate });
      const updated = await withPipelineFor(folder);
      res.json({
        ...analysis,
        previous: { match_score: row.match_score, gap_tags: row.gap_tags },
        application: { ...updated, ...postingBet(updated) },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/packages/build - stage 2 (heavy), only reached after the human
  // approval gate. `folder` must already exist (created by /analyze) — this
  // endpoint fills it in, it never creates a new row. The work is
  // services/packageBuilder.js. Body: { folder, company, role, postingText,
  // base_variant, match_score?, gap_tags?, caveats?, model? }
  app.post("/api/packages/build", async (req, res) => {
    try {
      const { folder, company, role, postingText, base_variant, match_score, gap_tags, caveats } =
        req.body || {};
      if (!isSafeFolderName(folder) || !(await findLedgerRow(folder))) {
        return res.status(404).json({
          error: `Unknown folder: ${folder} — call /api/packages/analyze first, it creates this`,
        });
      }
      if (!company || !role || !postingText || !base_variant) {
        return res
          .status(400)
          .json({ error: "folder, company, role, postingText and base_variant are required" });
      }
      const model = requestedModel(ai, req, "build");
      const { application, combined, warnings } = await ctx.packages.build(model, {
        folder, company, role, postingText, base_variant, match_score, gap_tags, caveats,
      });
      res.status(201).json({
        ...application,
        combined_pdf: combined.pdf,
        combined_docx: combined.docx,
        ...(warnings.length ? { guardian_warnings: warnings } : {}),
      });
    } catch (err) {
      sendError(res, err);
    }
  });
}
