// Scoring a posting against the fact bank: the Claude call, the checks on
// what comes back, and analysis.json next to the posting. Shared by
// /api/packages/analyze, /api/packages/reanalyze and (the tool's variant
// list, saveAnalysis) POST /api/applications.
import { writeFileSync } from "fs";
import path from "path";
import { cachedSystem, logUsage } from "../ai/prompting.js";
import { recordUnfiled, recordUsage, usageRecord } from "../aiUsage.js";
import { resolveApplicationFolder } from "../paths.js";
import { bankFingerprint, gapStatus } from "../truthBank.js";
import { loadFactBank } from "./factBank.js";
import { toGapTagList } from "./gapTags.js";

// The model wrote the analysis fields inside `reasoning` and they couldn't be
// taken back out. analyze() retries this one once, since a fresh call
// usually comes back well-formed.
export class MalformedAnalysisError extends Error {}

// strict: the API then guarantees the input matches this schema. Without it
// the model sometimes dropped gap_tags, or put the gap_tags array inside
// the `gaps` string, so the row was saved with no tags. Strict mode doesn't
// allow minimum/maximum, so normalizeAnalysis clamps match_score instead.
export const ANALYZE_TOOL = {
  name: "submit_analysis",
  description: "Submit the match analysis for this job posting against the candidate's fact bank.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      base_variant: {
        type: "string",
        enum: ["dotnet_azure", "powerplatform", "itsupport"],
        description:
          "Which base resume template fits this posting better. Use itsupport for IT support, " +
          "help desk, service desk, desktop support and IT technician roles (score those against " +
          "the exp.dena.it_* and skill.it_* facts, not against developer skills).",
      },
      match_score: { type: "integer", description: "0-100." },
      recommendation: { type: "string", enum: ["apply", "apply_with_caveats", "skip"] },
      reasoning: {
        type: "string",
        description: "2-4 sentences: why this score, the strongest fit points, the biggest gaps.",
      },
      gaps: {
        type: "array",
        items: { type: "string" },
        description: "Human-readable gap explanations, one full sentence each, for display.",
      },
      gap_tags: {
        type: "array",
        items: { type: "string" },
        description:
          "The SAME gaps as short kebab-case slugs (e.g. 'etl-ssis', 'power-bi'), for storage " +
          "and stats aggregation — never a sentence, never containing a comma. Reuse an existing " +
          "slug from the dictionary below if this gap matches one; only coin a new short slug " +
          "when it's genuinely not covered yet.",
      },
    },
    required: ["base_variant", "match_score", "recommendation", "reasoning", "gaps", "gap_tags"],
  },
};

// The résumé templates a posting can be scored for.
export const BASE_VARIANTS = ANALYZE_TOOL.input_schema.properties.base_variant.enum;

// Strict mode checks the shape, not where the text went: the model has
// closed `reasoning` early and written the rest of the call into it as
// markup (`</reasoning><parameter name="gaps">[...]`), leaving gaps and
// gap_tags as valid empty arrays (FIS, 2026-11-25: a 46% score with no
// gaps shown). Take the arrays back out of the text; if that fails, refuse
// to save rather than store a low score with no reasons.
const LEAK_RE = /<\/?(?:parameter|reasoning|invoke)\b/;
function recoverLeakedFields(input) {
  const a = { ...input };
  if (typeof a.reasoning !== "string" || !LEAK_RE.test(a.reasoning)) return a;
  const text = a.reasoning;
  for (const field of ["gaps", "gap_tags"]) {
    if (Array.isArray(a[field]) && a[field].length) continue;
    // The last leaked field often has no closing tag (the string just
    // ends, or an </invoke> follows), so stop at whichever comes first.
    const m = text.match(
      new RegExp(`<parameter name="${field}">([\\s\\S]*?)(?:</parameter>|(?=<parameter\\b)|(?=</?invoke\\b)|$)`)
    );
    if (!m) continue;
    try {
      const value = JSON.parse(m[1].trim());
      if (Array.isArray(value) && value.every((v) => typeof v === "string")) a[field] = value;
    } catch {
      // left empty; the check below refuses the analysis
    }
  }
  a.reasoning = text.slice(0, text.search(LEAK_RE)).trim();
  if (!a.reasoning || !(a.gaps || []).length || !(a.gap_tags || []).length) {
    // Kept in the log: until 2026-12-14 the raw text was thrown away, so a
    // repeated failure left nothing to read.
    console.error(`[claude] analyze leak not recoverable, raw reasoning: ${JSON.stringify(text).slice(0, 3000)}`);
    throw new MalformedAnalysisError("Analysis came back malformed (fields inside the reasoning text) — nothing was saved, try again");
  }
  return a;
}

// Last check even under strict mode: a truncated or refused response can
// still come back incomplete, and it should fail loudly instead of saving
// a draft row with no gap tags. withoutClosedGaps: GapTags#withoutClosedGaps.
export function normalizeAnalysis(message, withoutClosedGaps) {
  if (message.stop_reason === "max_tokens") {
    throw new Error("Analysis was cut off (max_tokens) — nothing was saved, try again");
  }
  if (message.stop_reason === "refusal") {
    throw new Error("The model declined to score this posting (refusal) — nothing was saved, try again");
  }
  const toolUse = message.content.find((b) => b.type === "tool_use");
  if (!toolUse) throw new Error("Model did not return a structured analysis");
  const a = recoverLeakedFields(toolUse.input);
  const gaps = Array.isArray(a.gaps) ? a.gaps : [];
  const allTags = toGapTagList(a.gap_tags);
  if (gaps.length > 0 && allTags.length === 0) {
    throw new Error("Analysis listed gaps but no gap_tags — nothing was saved, try again");
  }
  const { kept: gap_tags, dropped } = withoutClosedGaps(allTags);
  const score = Math.round(Number(a.match_score));
  return {
    ...a,
    match_score: Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0,
    gaps,
    gap_tags,
    ...(dropped.length ? { dropped_closed_gaps: dropped } : {}),
  };
}

export class AnalysisService {
  constructor({ ai, gapTags, paths }) {
    this.ai = ai;
    this.gapTags = gapTags;
    this.paths = paths;
  }

  // The analysis as it was scored, next to the posting: the full gap
  // sentences (the row only keeps slugs) and a fingerprint of the truth bank
  // it was scored against, so Health can tell exactly when it went stale.
  save(folder, analysis) {
    const { facts: FACTS_DIR, gapTags: GAP_TAGS_PATH, applications: APPLICATIONS_DIR } = this.paths;
    const record = {
      // "engine" = scored here by Claude; "nightly-estimate" = sent by the
      // nightly search, which scored it in its own session.
      source: analysis.source || "engine",
      analyzed_at: new Date().toISOString(),
      bank_fingerprint: bankFingerprint(FACTS_DIR, GAP_TAGS_PATH),
      match_score: analysis.match_score,
      base_variant: analysis.base_variant,
      recommendation: analysis.recommendation,
      reasoning: analysis.reasoning,
      gaps: analysis.gaps,
      gap_tags: analysis.gap_tags,
      ...(analysis.dropped_closed_gaps ? { dropped_closed_gaps: analysis.dropped_closed_gaps } : {}),
    };
    writeFileSync(
      path.join(resolveApplicationFolder(APPLICATIONS_DIR, folder), "analysis.json"),
      JSON.stringify(record, null, 2),
      "utf-8"
    );
  }

  // One scoring call against the fact bank and gap dictionary as they are
  // right now. Shared by /analyze (a new posting) and /reanalyze (a posting
  // scored before newer evidence landed — a row's gap_tags are a snapshot).
  // folder: the draft being re-analyzed, so its cost is filed with it right
  // away; a new posting has no folder yet, so the caller files `usage` once
  // it exists.
  async analyze(model, company, role, postingText, folder = null) {
    const { ai } = this;
    const APPLICATIONS_DIR = this.paths.applications;
    const facts = loadFactBank(this.paths.facts);
    const factSummary = Object.values(facts)
      .filter((f) => !(f.tags || []).includes("excluded"))
      .map((f) => `- ${f.id} [${f.strength}]: ${f.claim.trim().replace(/\s+/g, " ")}`)
      .join("\n");
    const gapTagsDict = this.gapTags.dictionary();
    // Each slug carries its status (read from the label, as everywhere else):
    // without it the model reused a closed slug (frontend-modern) for a
    // narrower gap that's still real (legacy AngularJS, team-production React).
    const gapTagsSummary = Object.entries(gapTagsDict)
      .map(([slug, desc]) => `- ${slug} [${gapStatus(String(desc ?? "")).toUpperCase()}]: ${desc}`)
      .join("\n");

    // A dictionary description can go stale when a gap is closed (mongodb-nosql
    // said "all relational" after ReBiomed added MongoDB facts, and the model
    // trusted the description over the facts) — so the facts are ranked first.
    const request = {
      ...ai.requestFor(model, "submit_analysis", 4096),
      system: cachedSystem(
        "You are scoring how well a job posting matches a candidate, using ONLY the facts " +
        "listed below — never invent experience, numbers or skills not in this list. " +
        "Reply only by calling the submit_analysis tool, exactly once. The fact bank is the source of truth: if a " +
        "dictionary description below says the candidate lacks something a fact shows, the " +
        "fact wins.\n\n" +
        // 2026-12-07 (Blakes "Financial Systems Specialist"): four of six gap
        // tags were "asset" items, and degree-requirement [PARTIAL] was used for
        // "Bachelor's in computer science or related field", which the
        // software-engineering bachelor's covers — its label says it is only
        // still open for WES/Canadian/Master's requirements.
        "GAP RULES:\n" +
        "1. gaps and gap_tags list only what the posting REQUIRES (required, must have, " +
        "minimum, 'you have', plain qualification lines). Anything marked asset, nice to " +
        "have, preferred, a plus, bonus or familiarity-is-an-asset is NOT a gap: never put it " +
        "in gaps or gap_tags. It may lower match_score a little and may be mentioned in " +
        "reasoning.\n" +
        "2. A [PARTIAL] slug may be used only when this posting asks for exactly the part its " +
        "description says is still open. If the posting asks only for the part that is closed " +
        "(e.g. 'Bachelor's degree in computer science or a related field' with no Canadian " +
        "assessment, Canadian degree or Master's), it is covered: no gap.\n" +
        "3. Every fact counts as evidence, whatever its strength.\n\n" +
        "CANDIDATE FACT BANK:\n" + factSummary +
        "\n\nEXISTING GAP-TAG DICTIONARY (reuse these slugs when a gap matches one; only " +
        "coin a new short kebab-case slug when it doesn't). Never put a [CLOSED] slug in " +
        "gap_tags: the candidate has that evidence. If a narrower part of it is still missing " +
        "for this posting (e.g. legacy AngularJS when modern Angular is closed), coin a more " +
        "specific slug for exactly that part instead:\n" + gapTagsSummary
      ),
      messages: [
        { role: "user", content: `Job posting for ${role} at ${company}:\n\n${postingText}` },
      ],
      tools: [ANALYZE_TOOL],
    };
    // A leaked-fields reply failed three clicks in a row on 2026-12-14 and
    // then came back fine, so one automatic retry saves the human the
    // re-click. The second call reads the cached system prompt (~10% price).
    const usages = [];
    for (let attempt = 0; ; attempt++) {
      const message = await ai.createMessage(request);
      logUsage(attempt ? "analyze-retry" : "analyze", message);
      const usage = usageRecord(folder ? "reanalyze" : "analyze", message, request.model);
      usages.push(usage);
      // Filed before normalizeAnalysis, which can still throw: a failed call
      // was paid for all the same.
      if (folder) recordUsage(resolveApplicationFolder(APPLICATIONS_DIR, folder), usage);
      try {
        return { ...normalizeAnalysis(message, this.gapTags.withoutClosedGaps), usage, usages };
      } catch (err) {
        if (!(err instanceof MalformedAnalysisError) || attempt >= 1) {
          if (!folder) recordUnfiled(APPLICATIONS_DIR, usages);
          throw err;
        }
      }
    }
  }
}
