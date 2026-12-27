// Stage 2 of the resume engine: one approved posting in, a finished package
// (plan.json, résumé, cover letter, reports) in its application folder out.
// The steps: Claude writes the package, the guardian (validate.py) checks it
// with one repair turn, build.py renders it, the ledger row is refreshed.
// Knows nothing about HTTP: it returns a result or throws PackageBuildError.
import { randomUUID } from "crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { cachedSystem, logUsage } from "../ai/prompting.js";
import { recordUsage, usageRecord } from "../aiUsage.js";
import { combineCoverLetterAndResume, combineCoverLetterAndResumeDocx } from "../combinePackage.js";
import { backedSkills, loadSkillTerms } from "../domain/postingCheck.js";
import { missingPackageFields, normalizePackageInput } from "../packageInput.js";
import { resolveApplicationFolder } from "../paths.js";
import { findPython, runProcess } from "../process.js";
import { readFacts } from "../truthBank.js";
import { loadFactBank, requiredRolePrefixes, selectableFactIds, selectableSkillIds } from "./factBank.js";
import { toGapTagList } from "./gapTags.js";

const VALIDATE_TIMEOUT_MS = 30_000;
// LibreOffice's docx -> pdf conversion is the slow part of a build.
const BUILD_TIMEOUT_MS = 180_000;

// Asked for by name in the build's first message, so a skill the bank has
// isn't left off the résumé: 10 of December 2026's 33 résumés missed one.
function skillsReminder(skills) {
  if (!skills.length) return "";
  return (
    "\n\nSKILLS THIS POSTING NAMES THAT THE FACT BANK BACKS. Show each one on the résumé under " +
    "this exact name, through one of its facts: a skills line, or a bullet whose claim names it. " +
    "Where the posting offers a choice (\"A or B\"), one of them is enough. Keep to 3-5 bullets per section.\n" +
    skills.map((s) => `- ${s.name}: ${s.facts.join(", ")}`).join("\n")
  );
}

// A build that stopped for a known reason. `status` is the HTTP code
// http/errors.js answers with; `extra` is sent next to the message.
export class PackageBuildError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const outputLines = (run) => (run.stdout || run.stderr || "").split("\n").filter(Boolean);

// fact_id is a real enum of the fact bank's bullet-eligible facts, so the
// model is structurally unable to invent an id the guardian would reject.
function packageTool(facts, profile, variant) {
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
          description: profile.skillsDescription(),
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

export class PackageBuilder {
  // Folders being built right now — a second build of the same folder while
  // the first is still rendering would race on the same output files.
  #inFlight = new Set();

  constructor({ ai, cfg, gapTags, ledger, paths, profile, skillTerms = loadSkillTerms() }) {
    this.ai = ai;
    this.cfg = cfg;
    this.gapTags = gapTags;
    this.ledger = ledger;
    this.paths = paths;
    this.profile = profile;
    this.skillTerms = skillTerms;
  }

  isBuilding(folder) {
    return this.#inFlight.has(folder);
  }

  // job: { folder, company, role, postingText, base_variant, match_score?,
  // gap_tags?, caveats? }. The folder must already exist (created by
  // /analyze). Returns { application, combined: { pdf, docx }, warnings }.
  async build(model, job) {
    const { folder } = job;
    if (this.isBuilding(folder)) {
      throw new PackageBuildError(409, "This application is already being built");
    }
    this.#inFlight.add(folder);
    const planPath = path.join(this.paths.engine, `.tmp-plan-${randomUUID()}.json`);
    try {
      return await this.#run(model, job, planPath);
    } finally {
      rmSync(planPath, { force: true });
      this.#inFlight.delete(folder);
    }
  }

  async #run(model, job, planPath) {
    const { folder } = job;
    const folderPath = resolveApplicationFolder(this.paths.applications, folder);
    if (!existsSync(folderPath)) {
      throw new PackageBuildError(
        404, `Unknown folder: ${folder} — call /api/packages/analyze first, it creates this`
      );
    }
    const python = findPython(this.cfg.python);
    const { generated, validation } = await this.#generate(model, job, { folderPath, planPath, python });
    const warnings = this.#reviewGuardian(folder, folderPath, generated, validation);
    await this.#render(folder, { folderPath, planPath, python, warnings });
    this.#saveOutputs(folderPath, planPath, generated, warnings);
    const combined = await this.#combine(folder, folderPath, python);
    await this.#refreshRow(job);
    return { application: await this.ledger.withPipelineFor(folder), combined, warnings };
  }

  #request(model, { company, role, postingText, base_variant, caveats }, profile, facts, skills) {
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

    return {
      ...this.ai.requestFor(model, "submit_package", 16000),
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
        "has no relevant facts for this posting. " + profile.timelineRule(facts) + "\n\n" +
        profile.typeRules(base_variant, facts) +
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
            `Job posting:\n${postingText}${skillsReminder(skills)}`,
        },
      ],
      tools: [packageTool(facts, profile, base_variant)],
    };
  }

  // The facts this posting may use, and the skills it names that they back.
  // A fact tagged on_request is offered only to a posting that names it.
  #factsFor({ postingText, base_variant }, bank) {
    const usable = new Set([...selectableFactIds(bank, base_variant), ...selectableSkillIds(bank, base_variant)]);
    const skills = backedSkills(postingText || "", Object.values(bank).filter((f) => usable.has(f.id)), this.skillTerms);
    const named = new Set(skills.flatMap((s) => s.facts));
    const facts = Object.fromEntries(
      Object.entries(bank).filter(([id, f]) => !(f.tags || []).includes("on_request") || named.has(id))
    );
    return { facts, skills };
  }

  // Guardian check BEFORE anything is written to disk. A rejected package
  // gets ONE repair turn: the model sees validate.py's exact errors and
  // resubmits. Most rejections are a single blacklisted word ("ensuring",
  // or "locking" used as a SQL term) that a fresh generation would just as
  // likely repeat somewhere else.
  async #generate(model, job, { folderPath, planPath, python }) {
    const profile = this.profile.load();
    const { facts, skills } = this.#factsFor(job, profile.visibleFacts(loadFactBank(this.paths.facts)));
    const request = this.#request(model, job, profile, facts, skills);
    let generated;
    let validation;
    for (let attempt = 0; attempt < 2; attempt++) {
      const message = await this.ai.createMessage(request);
      logUsage("build", message);
      recordUsage(folderPath, usageRecord(attempt ? "build-repair" : "build", message, request.model));
      const toolUse = this.#packageCall(job.folder, folderPath, message, request);
      generated = normalizePackageInput(toolUse.input);

      const plan = {
        base_variant: job.base_variant,
        target_role: job.role,
        summary: generated.summary,
        bullets: generated.bullets,
        skill_ids: generated.skill_ids,
        match_report_markdown: generated.match_report_markdown,
        cover_letter_markdown: generated.cover_letter_markdown,
        interview_questions_markdown: generated.interview_questions_markdown,
      };
      writeFileSync(planPath, JSON.stringify(plan, null, 2), "utf-8");

      const gaps = this.#missingContent(generated, toolUse.input, job.base_variant, profile, facts);
      validation = gaps
        ? { status: 1, stdout: gaps }
        : await runProcess(python, [path.join(this.paths.engine, "validate.py"), planPath], {
            timeoutMs: this.cfg.validateTimeoutMs ?? VALIDATE_TIMEOUT_MS,
          });
      if (validation.timedOut) throw new PackageBuildError(504, "validate.py timed out");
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
    return { generated, validation };
  }

  // The submit_package call in Claude's reply. A reply without a usable one is
  // a PackageBuildError, so the page says what happened: in production a plain
  // Error only shows "Internal server error", for a call that was paid for.
  #packageCall(folder, folderPath, message, request) {
    const toolUse = message.content.find((b) => b.type === "tool_use");
    let problem = null;
    if (message.stop_reason === "refusal") {
      problem = "Claude declined to build this package (refusal). Nothing was built.";
    } else if (message.stop_reason === "max_tokens") {
      problem =
        `The package was cut off at the ${request.max_tokens}-token limit. Nothing was built. ` +
        "Building again will probably stop at the same place; try the other model.";
    } else if (!toolUse) {
      problem = "Claude did not return a package. Nothing was built — click Build again.";
    }
    if (!problem) return toolUse;
    this.#saveBuildError(folder, folderPath, "model-no-package", [problem]);
    throw new PackageBuildError(502, problem);
  }

  // What the package leaves out, worded as a guardian error for the repair
  // turn; null when it is complete enough for validate.py.
  #missingContent(generated, input, variant, profile, facts) {
    const missingFields = missingPackageFields(generated);
    if (missingFields.length) {
      return (
        `ERROR: the submit_package call was missing required field(s): ${missingFields.join(", ")} ` +
        `(top-level keys received: ${Object.keys(input || {}).join(", ") || "none"}). ` +
        "Send the WHOLE package again with every field at the top level of the tool input: " +
        "summary (string), bullets (array of {fact_id, text}, with every employment role), " +
        "skill_ids (array of skill fact ids), match_report_markdown, " +
        "interview_questions_markdown and cover_letter_markdown. Do not wrap them in another " +
        "object and do not send arrays as strings.\n"
      );
    }
    // The prompt asks for every employment role, but the model has still
    // dropped a whole role (a 4-year hole in the timeline) — so it's
    // checked here and fed to the same repair turn as a guardian error.
    const bullets = generated.bullets || [];
    const missingRoles = requiredRolePrefixes(facts, variant).filter(
      (prefix) => !bullets.some((b) => (b.fact_id || "").startsWith(`${prefix}.`))
    );
    if (missingRoles.length) {
      return (
        `ERROR: employment role(s) missing from the résumé: ${missingRoles.join(", ")} — ` +
        "every role needs at least one bullet, or the timeline shows a gap\n"
      );
    }
    const missingRequired = profile.missingRequired(variant, facts, new Set(bullets.map((b) => b.fact_id)));
    if (!missingRequired.length) return null;
    return missingRequired
      .map(
        ({ facts: ids, reason }) =>
          `ERROR: required bullet(s) missing from the résumé: ${ids.join(", ")} — ` +
          `these must always be included under their role (${reason}); ` +
          "add them and send the whole package again\n"
      )
      .join("");
  }

  // Every rejection is kept in the folder and the log: the 422 used to
  // reach only the browser, so a paid build could fail with no trace of why.
  #saveBuildError(folder, folderPath, stage, details) {
    writeFileSync(
      path.join(folderPath, "build_error.json"),
      JSON.stringify({ at: new Date().toISOString(), stage, details }, null, 2),
      "utf-8"
    );
    console.log(`[build] ${folder} ${stage}:\n  ${details.join("\n  ")}`);
  }

  // Still rejected after the repair turn: both calls are already paid for, so
  // the package is built anyway and the guardian's errors become warnings to
  // review (build_error.json + plan.json) before sending. Returns them.
  #reviewGuardian(folder, folderPath, generated, validation) {
    let warnings = [];
    if (validation.status !== 0) {
      warnings = outputLines(validation);
      this.#saveBuildError(folder, folderPath, "guardian-warning", warnings);
    } else {
      rmSync(path.join(folderPath, "build_error.json"), { force: true });
    }

    // Still no bullets/skills after the repair turn: build.py can't render
    // that (it crashed with KeyError: 'skill_ids'), so stop here with a
    // clear message instead of a Python traceback.
    const stillMissing = missingPackageFields(generated);
    if (stillMissing.length) {
      this.#saveBuildError(folder, folderPath, "model-incomplete", [
        `the model left out ${stillMissing.join(", ")} twice (build + repair turn)`,
        ...warnings,
      ]);
      throw new PackageBuildError(
        502,
        `The model returned an incomplete package twice (missing: ${stillMissing.join(", ")}). ` +
          "Nothing was built — click Build again."
      );
    }
    return warnings;
  }

  // Render into the folder /analyze already created.
  async #render(folder, { folderPath, planPath, python, warnings }) {
    const build = await runProcess(python, [path.join(this.paths.engine, "build.py"), planPath, folderPath], {
      timeoutMs: this.cfg.buildTimeoutMs ?? BUILD_TIMEOUT_MS,
    });
    if (build.status === 0) return;
    const details = outputLines(build);
    this.#saveBuildError(folder, folderPath, build.timedOut ? "build-timeout" : "build-failed", [...warnings, ...details]);
    throw new PackageBuildError(
      build.timedOut ? 504 : 500,
      build.timedOut ? "build.py timed out" : "build.py failed",
      { folder, details }
    );
  }

  // plan.json records which fact every bullet and skills line came from, and
  // what each fact said at build time — the Résumé view links bullets back to
  // the truth bank, and Health flags a draft whose facts changed since.
  #saveOutputs(folderPath, planPath, generated, guardianWarnings) {
    const plan = JSON.parse(readFileSync(planPath, "utf-8"));
    const usedIds = [...new Set([...(plan.bullets || []).map((b) => b.fact_id), ...(plan.skill_ids || [])])];
    const current = new Map(readFacts(this.paths.facts).facts.map((f) => [f.id, f.claim]));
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

    writeFileSync(path.join(folderPath, "Match_Report.md"), generated.match_report_markdown, "utf-8");
    writeFileSync(
      path.join(folderPath, "Interview_Questions.md"),
      generated.interview_questions_markdown,
      "utf-8"
    );
    writeFileSync(path.join(folderPath, "CoverLetter.md"), generated.cover_letter_markdown, "utf-8");
  }

  // Cover letter + résumé in one file, PDF and Word, for portals with a
  // single upload. A build without them (or with one that fails) still
  // succeeds.
  async #combine(folder, folderPath, python) {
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
    return combinedFiles;
  }

  // Refresh the row with the heavier call's numbers (analyze's were an early
  // estimate) — folder/status/etc. are untouched. Only fields the caller
  // actually sent are overwritten: a build started from the detail page used
  // to omit gap_tags, and "missing" was written as "empty", wiping the tags
  // /analyze had saved.
  async #refreshRow({ folder, base_variant, match_score, gap_tags }) {
    const refreshedFields = { variant: base_variant };
    if (match_score !== undefined && match_score !== null && match_score !== "") {
      refreshedFields.match_score = match_score;
    }
    // The page sends the tags it loaded, which can predate a fix made
    // elsewhere — so closed slugs are filtered here too.
    if (gap_tags !== undefined && gap_tags !== null) {
      refreshedFields.gap_tags = this.gapTags.withoutClosedGaps(toGapTagList(gap_tags)).kept.join(",");
    }
    await this.ledger.updateApplicationRowByFolder(folder, refreshedFields);
  }
}
