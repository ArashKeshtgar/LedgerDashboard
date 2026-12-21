// --- Resume Engine (Claude judgment + build.py/validate.py rendering) ----
// See JobSearch/Resume_Engine_Plan.md. Deliberately two-stage: /analyze is
// a light, cheap call that only scores the posting, so nothing is spent
// generating a full package for one the human then rejects; /build is the
// heavier call, only reached after that approval gate.
import { randomUUID } from "crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import path from "path";
import { cachedSystem, logUsage } from "../ai/prompting.js";
import { recordUsage, usageRecord } from "../aiUsage.js";
import { checkBank, payoutFor, readGuess, settleBet } from "../bank.js";
import { combineCoverLetterAndResume, combineCoverLetterAndResumeDocx } from "../combinePackage.js";
import { saveEstimate, standingEstimate } from "../estimate.js";
import { requestedModel } from "../http/roles.js";
import { missingPackageFields, normalizePackageInput } from "../packageInput.js";
import { isSafeFolderName, resolveApplicationFolder } from "../paths.js";
import { findPython, runProcess } from "../process.js";
import { readFacts } from "../truthBank.js";
import { findCompanyHistory } from "../services/companies.js";
import {
  loadFactBank as readFactBank, requiredFactIds, requiredRolePrefixes, selectableFactIds, selectableSkillIds,
} from "../services/factBank.js";
import { toGapTagList } from "../services/gapTags.js";

const VALIDATE_TIMEOUT_MS = 30_000;
// LibreOffice's docx -> pdf conversion is the slow part of a build.
const BUILD_TIMEOUT_MS = 180_000;

export function registerPackageRoutes(app, ctx) {
  const { cfg, ai, sendError, buildsInFlight } = ctx;
  const { engine: ENGINE_DIR, applications: APPLICATIONS_DIR, facts: FACTS_DIR } = ctx.paths;
  const { findLedgerRow, withPipelineFor, createApplicationRow, updateApplicationRowByFolder } = ctx.ledger;
  const { withoutClosedGaps } = ctx.gapTags;
  const { currentBank, postingBet } = ctx.game;
  const loadFactBank = () => readFactBank(FACTS_DIR);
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

  // fact_id is a real enum of the fact bank's bullet-eligible facts, so the
  // model is structurally unable to invent an id the guardian would reject.
  function buildPlanTool(facts, variant) {
    return {
      name: "submit_package",
      description: "Submit the full application package content.",
      input_schema: {
        type: "object",
        properties: {
          summary: {
            type: "string",
            description: "Rewritten Professional Summary paragraph, using the posting's own vocabulary.",
          },
          bullets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                fact_id: { type: "string", enum: selectableFactIds(facts, variant) },
                text: { type: "string" },
              },
              required: ["fact_id", "text"],
            },
            minItems: 8,
          },
          skill_ids: {
            type: "array",
            items: { type: "string", enum: selectableSkillIds(facts, variant) },
            description:
              "Which TECHNICAL SKILLS lines to include, in display order. Text is pulled " +
              "verbatim from the fact bank, never rewritten, so pick lines rather than word " +
              "them. Default to including every core line (skill.languages plus this " +
              "variant's own Azure/Databases/Web/Practices/Tools lines) — dropping one just " +
              "because a single posting didn't mention it throws away a fully-verified skill " +
              "for no reason. Only add skill.his_extras, skill.db_change_management or " +
              "skill.office_interop_automation when a matching exp.tarashe.* bullet is also " +
              "selected below — they're the Skills-section half of that bullet, not standalone.",
            minItems: 1,
          },
          match_report_markdown: { type: "string" },
          interview_questions_markdown: { type: "string" },
          cover_letter_markdown: {
            type: "string",
            description:
              "BODY PARAGRAPHS ONLY, separated by blank lines (\\n\\n). Do not include " +
              "'Dear Hiring Manager,' or any greeting, and do not include 'Sincerely,' or a " +
              "sign-off — the cover letter template already has the header, greeting and " +
              "sign-off, this field is only what goes between them.",
          },
        },
        required: [
          "summary", "bullets", "skill_ids", "match_report_markdown",
          "interview_questions_markdown", "cover_letter_markdown",
        ],
      },
    };
  }

  // POST /api/packages/build - stage 2 (heavy), only reached after the human
  // approval gate. `folder` must already exist (created by /analyze) — this
  // endpoint fills it in, it never creates a new row. Body: { folder,
  // company, role, postingText, base_variant, match_score?, gaps?, caveats?, model? }
  async function buildPackage(req, res) {
    try {
      const { folder, company, role, postingText, base_variant, match_score, gap_tags, caveats } =
        req.body || {};
      if (!folder || !company || !role || !postingText || !base_variant) {
        return res
          .status(400)
          .json({ error: "folder, company, role, postingText and base_variant are required" });
      }

      const model = requestedModel(ai, req, "build");
      const folderPath = resolveApplicationFolder(APPLICATIONS_DIR, folder);
      if (!existsSync(folderPath)) {
        return res.status(404).json({
          error: `Unknown folder: ${folder} — call /api/packages/analyze first, it creates this`,
        });
      }

      const facts = loadFactBank();
      const factDetail = Object.values(facts)
        .filter((f) => !(f.tags || []).includes("excluded"))
        .map((f) =>
          JSON.stringify({
            id: f.id,
            claim: f.claim.trim().replace(/\s+/g, " "),
            strength: f.strength,
            allowed_numbers: f.allowed_numbers,
            forbidden: f.forbidden,
          })
        )
        .join("\n");

      const request = {
        ...ai.requestFor(model, "submit_package", 16000),
        system: cachedSystem(
          "You are building a tailored job application package using ONLY the fact bank below. " +
          "Reply only by calling the submit_package tool, exactly once. " +
          "Rules: every bullet must cite a real fact_id from the bank; any number you write in a " +
          "bullet must be exactly one of that fact's allowed_numbers (or omit numbers entirely); " +
          "never use any of that fact's forbidden words/phrases; never use any form of the verbs " +
          "lock, prevent, guarantee or ensure anywhere — not in the summary, bullets, cover letter, " +
          "match report or interview questions (so no locks/locking/prevents/preventing/ensures/" +
          "ensuring/guaranteed etc.; say e.g. 'helps', 'reduces', 'checks' instead). Rewrite each bullet's wording (not its " +
          "underlying facts) to use the posting's own vocabulary. Also pick which TECHNICAL " +
          "SKILLS lines to include via skill_ids — that text is used exactly as written in the " +
          "fact bank, never rewritten, so just choose and order the lines. Pick 3-5 bullets per relevant " +
          "project/role section — do not use every fact, and omit a project/role entirely if it " +
          "has no relevant facts for this posting. EXCEPTION: always include exp.ctdi.description " +
          "(the Material Handler bridge role) regardless of relevance — it explains an otherwise " +
          "unexplained employment gap on the timeline, which matters more than topical fit here. " +
          "The same holds for EVERY employment role (exp.nmb, exp.dena, exp.tarashe, exp.eram, " +
          "exp.sepid): never omit a role, because a missing role reads as a hole in the timeline. " +
          "Give each at least one bullet (3-5 for the ones relevant to this posting; exactly one " +
          "each for exp.nmb, exp.eram and exp.sepid). Only project sections may be omitted.\n\n" +
          (base_variant === "itsupport"
            ? "This is an IT SUPPORT resume: lead with the exp.dena.it_* bullets (4-6 of them) and " +
              "the skill.it_* lines, and include the exp.shiraz role (2007-2011 IT support at a " +
              "Sepid System reseller) with 2-3 of its bullets. Total hands-on IT support " +
              "experience is about 5 years (2007-2011 plus 2022-2023): say at most '5+ years' of IT " +
              "support, never more. Frame development work as a plus (scripting, SQL, knowing how " +
              "applications fail), include at most 1-2 short project sections, and never claim a " +
              "certification — the candidate has none.\n\n"
            : "") +
          (requiredFactIds(facts, base_variant).length
            ? "ALSO ALWAYS include these bullets under their role, whatever the posting, because " +
              "they are the candidate's only Canadian technical experience: " +
              requiredFactIds(facts, base_variant).join(", ") +
              ". Word them toward the posting (testing, automation, Python, diagnosing failures, " +
              "verifying results) but keep the facts.\n\n"
            : "") +
          "FACT BANK (JSON lines):\n" + factDetail,
          caveats
            ? "The candidate has real gaps for this posting — address them honestly in the " +
              "cover letter rather than hiding them."
            : ""
        ),
        messages: [
          {
            role: "user",
            content:
              `Build the package for ${role} at ${company} (base template: ${base_variant}).\n\n` +
              `Job posting:\n${postingText}`,
          },
        ],
        tools: [buildPlanTool(facts, base_variant)],
      };

      // Guardian check BEFORE anything is written to disk. A rejected package
      // gets ONE repair turn: the model sees validate.py's exact errors and
      // resubmits. Most rejections are a single blacklisted word ("ensuring",
      // or "locking" used as a SQL term) that a fresh generation would just as
      // likely repeat somewhere else.
      const python = findPython(cfg.python);
      const planPath = path.join(ENGINE_DIR, `.tmp-plan-${randomUUID()}.json`);
      let generated;
      let validation;
      for (let attempt = 0; attempt < 2; attempt++) {
        const message = await ai.createMessage(request);
        logUsage("build", message);
        recordUsage(folderPath, usageRecord(attempt ? "build-repair" : "build", message, request.model));
        if (message.stop_reason === "refusal") {
          throw new Error("The model declined to build this package (refusal) — nothing was written, try again");
        }
        if (message.stop_reason === "max_tokens") {
          throw new Error("The package was cut off (max_tokens) — nothing was written, try again");
        }
        const toolUse = message.content.find((b) => b.type === "tool_use");
        if (!toolUse) throw new Error("Model did not return a structured package");
        generated = normalizePackageInput(toolUse.input);
        const missingFields = missingPackageFields(generated);

        const plan = {
          base_variant,
          target_role: role,
          summary: generated.summary,
          bullets: generated.bullets,
          skill_ids: generated.skill_ids,
          match_report_markdown: generated.match_report_markdown,
          cover_letter_markdown: generated.cover_letter_markdown,
          interview_questions_markdown: generated.interview_questions_markdown,
        };
        writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf-8");
        // The prompt asks for every employment role, but the model has still
        // dropped a whole role (a 4-year hole in the timeline) — so it's
        // checked here and fed to the same repair turn as a guardian error.
        const missingRoles = requiredRolePrefixes(facts, base_variant).filter(
          (prefix) => !(generated.bullets || []).some((b) => (b.fact_id || "").startsWith(`${prefix}.`))
        );
        const missingRequired = requiredFactIds(facts, base_variant).filter(
          (id) => !(generated.bullets || []).some((b) => b.fact_id === id)
        );
        validation = missingFields.length
          ? {
              status: 1,
              stdout:
                `ERROR: the submit_package call was missing required field(s): ${missingFields.join(", ")} ` +
                `(top-level keys received: ${Object.keys(toolUse.input || {}).join(", ") || "none"}). ` +
                "Send the WHOLE package again with every field at the top level of the tool input: " +
                "summary (string), bullets (array of {fact_id, text}, with every employment role), " +
                "skill_ids (array of skill fact ids), match_report_markdown, " +
                "interview_questions_markdown and cover_letter_markdown. Do not wrap them in another " +
                "object and do not send arrays as strings.\n",
            }
          : missingRoles.length
          ? {
              status: 1,
              stdout:
                `ERROR: employment role(s) missing from the résumé: ${missingRoles.join(", ")} — ` +
                "every role needs at least one bullet, or the timeline shows a gap\n",
            }
          : missingRequired.length
          ? {
              status: 1,
              stdout:
                `ERROR: required bullet(s) missing from the résumé: ${missingRequired.join(", ")} — ` +
                "these must always be included under their role (the candidate's only Canadian " +
                "technical experience); add them and send the whole package again\n",
            }
          : await runProcess(python, [path.join(ENGINE_DIR, "validate.py"), planPath], {
              timeoutMs: cfg.validateTimeoutMs ?? VALIDATE_TIMEOUT_MS,
            });

        if (validation.timedOut) {
          unlinkSync(planPath);
          return res.status(504).json({ error: "validate.py timed out" });
        }
        if (validation.status === 0) break;

        request.messages = [
          ...request.messages,
          { role: "assistant", content: message.content },
          {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: toolUse.id,
                is_error: true,
                content:
                  "The guardian rejected this package:\n" +
                  (validation.stdout || validation.stderr || "") +
                  "\nCall submit_package again with the SAME content, changing only what these " +
                  "errors point at (reword a blacklisted verb, e.g. 'row locking' -> 'row-level " +
                  "concurrency', 'ensure' -> 'confirm'; drop a disallowed number or term).",
              },
            ],
          },
        ];
      }

      // Every rejection is kept in the folder and the log: the 422 used to
      // reach only the browser, so a paid build could fail with no trace of why.
      const buildErrorPath = path.join(folderPath, "build_error.json");
      const saveBuildError = (stage, details) => {
        writeFileSync(
          buildErrorPath,
          JSON.stringify({ at: new Date().toISOString(), stage, details }, null, 2),
          "utf-8"
        );
        console.log(`[build] ${folder} ${stage}:\n  ${details.join("\n  ")}`);
      };

      // Still rejected after the repair turn: both calls are already paid
      // for, so the package is built anyway and the guardian's errors become
      // warnings to review (build_error.json + plan.json) before sending.
      let guardianWarnings = [];
      if (validation.status !== 0) {
        guardianWarnings = (validation.stdout || validation.stderr || "").split("\n").filter(Boolean);
        saveBuildError("guardian-warning", guardianWarnings);
      } else if (existsSync(buildErrorPath)) {
        unlinkSync(buildErrorPath);
      }

      // Still no bullets/skills after the repair turn: build.py can't render
      // that (it crashed with KeyError: 'skill_ids'), so stop here with a
      // clear message instead of a Python traceback.
      const stillMissing = missingPackageFields(generated);
      if (stillMissing.length) {
        unlinkSync(planPath);
        saveBuildError("model-incomplete", [
          `the model left out ${stillMissing.join(", ")} twice (build + repair turn)`,
          ...guardianWarnings,
        ]);
        return res.status(502).json({
          error:
            `The model returned an incomplete package twice (missing: ${stillMissing.join(", ")}). ` +
            "Nothing was built — click Build again.",
        });
      }

      // Render into the folder /analyze already created.
      const build = await runProcess(python, [path.join(ENGINE_DIR, "build.py"), planPath, folderPath], {
        timeoutMs: cfg.buildTimeoutMs ?? BUILD_TIMEOUT_MS,
      });

      if (build.status !== 0) {
        unlinkSync(planPath);
        saveBuildError(build.timedOut ? "build-timeout" : "build-failed", [
          ...guardianWarnings,
          ...(build.stdout || build.stderr || "").split("\n").filter(Boolean),
        ]);
        return res.status(build.timedOut ? 504 : 500).json({
          error: build.timedOut ? "build.py timed out" : "build.py failed",
          folder,
          details: (build.stdout || build.stderr || "").split("\n").filter(Boolean),
        });
      }

      // Which fact every bullet and skills line came from, and what each
      // fact said at build time — the Résumé view links bullets back to the
      // truth bank, and Health flags a draft whose facts changed since.
      const plan = JSON.parse(readFileSync(planPath, "utf-8"));
      const usedIds = [...new Set([...(plan.bullets || []).map((b) => b.fact_id), ...(plan.skill_ids || [])])];
      const current = new Map(readFacts(FACTS_DIR).facts.map((f) => [f.id, f.claim]));
      writeFileSync(
        path.join(folderPath, "plan.json"),
        JSON.stringify(
          {
            built_at: new Date().toISOString(),
            ...plan,
            ...(guardianWarnings.length ? { guardian_warnings: guardianWarnings } : {}),
            facts_used: Object.fromEntries(usedIds.map((id) => [id, current.get(id) ?? null])),
          },
          null,
          2
        ),
        "utf-8"
      );
      unlinkSync(planPath);

      writeFileSync(path.join(folderPath, "Match_Report.md"), generated.match_report_markdown, "utf-8");
      writeFileSync(
        path.join(folderPath, "Interview_Questions.md"),
        generated.interview_questions_markdown,
        "utf-8"
      );
      writeFileSync(path.join(folderPath, "CoverLetter.md"), generated.cover_letter_markdown, "utf-8");

      // Cover letter + résumé in one file, PDF and Word, for portals with a
      // single upload. A build without them (or with one that fails) still
      // succeeds.
      const combinedFiles = {};
      for (const [kind, combine] of [
        ["pdf", () => combineCoverLetterAndResume(folderPath)],
        ["docx", () => combineCoverLetterAndResumeDocx(folderPath, python)],
      ]) {
        try {
          const combined = await combine();
          combinedFiles[kind] = combined.file || null;
          if (combined.skipped) console.warn(`[build] ${folder}: combined ${kind} skipped, ${combined.skipped}`);
        } catch (err) {
          combinedFiles[kind] = null;
          console.warn(`[build] ${folder}: combined ${kind} failed, ${err.message}`);
        }
      }

      // Refresh the row with the heavier call's numbers (analyze's were an
      // early estimate) — folder/status/etc. are untouched. Only fields the
      // caller actually sent are overwritten: a build started from the
      // detail page used to omit gap_tags, and "missing" was written as
      // "empty", wiping the tags /analyze had saved.
      const refreshedFields = { variant: base_variant };
      if (match_score !== undefined && match_score !== null && match_score !== "") {
        refreshedFields.match_score = match_score;
      }
      // The page sends the tags it loaded, which can predate a fix made
      // elsewhere — so closed slugs are filtered here too.
      if (gap_tags !== undefined && gap_tags !== null) {
        refreshedFields.gap_tags = withoutClosedGaps(toGapTagList(gap_tags)).kept.join(",");
      }
      await updateApplicationRowByFolder(folder, refreshedFields);

      const updated = await withPipelineFor(folder);
      res.status(201).json({
        ...updated,
        combined_pdf: combinedFiles.pdf,
        combined_docx: combinedFiles.docx,
        ...(guardianWarnings.length ? { guardian_warnings: guardianWarnings } : {}),
      });
    } catch (err) {
      sendError(res, err);
    }
  }

  // POST /api/packages/build - route wrapper around buildPackage(): the
  // folder must be a safe name, belong to a real ledger row, and not already
  // be building. The in-flight set is released however the build ends.
  app.post("/api/packages/build", async (req, res) => {
    const { folder } = req.body || {};
    if (!isSafeFolderName(folder) || !(await findLedgerRow(folder))) {
      return res.status(404).json({
        error: `Unknown folder: ${folder} — call /api/packages/analyze first, it creates this`,
      });
    }
    if (buildsInFlight.has(folder)) {
      return res.status(409).json({ error: "This application is already being built" });
    }
    buildsInFlight.add(folder);
    try {
      await buildPackage(req, res);
    } finally {
      buildsInFlight.delete(folder);
    }
  });
}
