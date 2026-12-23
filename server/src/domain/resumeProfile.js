// The person's own résumé rules (engine/profile.yml): which résumé types
// they have, which facts must always appear, and how their employment
// timeline is shown. Nothing about a particular person belongs in the code;
// the prompts are built from this file plus the fact bank.
import { readFileSync } from "fs";
import { load as loadYaml } from "js-yaml";

const TYPE_ID_RE = /^[a-z][a-z0-9_]*$/;
const MAX_LINE = 300;
const MAX_GUIDANCE = 2000;

export class ResumeProfileError extends Error {}

function fail(message) {
  throw new ResumeProfileError(`profile.yml: ${message}`);
}

function text(value, where, { required = false, max = MAX_LINE } = {}) {
  if (value === undefined || value === null) {
    if (required) fail(`${where} is required`);
    return "";
  }
  if (typeof value !== "string") fail(`${where} must be text`);
  const s = value.trim();
  if (required && !s) fail(`${where} is required`);
  if (s.length > max) fail(`${where} is longer than ${max} characters`);
  if (max === MAX_LINE && /[\r\n]/.test(s)) fail(`${where} must be one line`);
  return s;
}

function textList(value, where, { min = 0 } = {}) {
  const list = value ?? [];
  if (!Array.isArray(list) || list.some((v) => typeof v !== "string" || !v.trim())) {
    fail(`${where} must be a list of words`);
  }
  if (list.length < min) fail(`${where} needs at least ${min}`);
  return list.map((v) => v.trim());
}

function objectList(value, where) {
  const list = value ?? [];
  if (!Array.isArray(list) || list.some((v) => !v || typeof v !== "object" || Array.isArray(v))) {
    fail(`${where} must be a list`);
  }
  return list;
}

// ["a", "b", "c"] -> "a, b and c"
function joinWords(items, last = "and") {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;
}

const rolePrefix = (factId) => factId.split(".").slice(0, 2).join(".");
const hasFact = (facts, id) => Object.hasOwn(facts, id);

export class ResumeProfile {
  constructor(spec) {
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) fail("the file is empty or not a profile");

    this.types = objectList(spec.resume_types, "resume_types").map((t, i) => {
      const where = `resume_types #${i + 1}`;
      const id = text(t.id, `${where} id`, { required: true });
      if (!TYPE_ID_RE.test(id)) fail(`${where}: id must be lower_snake_case`);
      return {
        id,
        name: text(t.name, `${where} name`, { required: true }),
        useFor: text(t.use_for, `${where} use_for`),
        scoreAgainst: text(t.score_against, `${where} score_against`),
        guidance: text(t.guidance, `${where} guidance`, { max: MAX_GUIDANCE }),
        leadWith: textList(t.lead_with, `${where} lead_with`),
      };
    });
    if (!this.types.length) fail("resume_types needs at least 1");
    this.typeIds = this.types.map((t) => t.id);
    if (new Set(this.typeIds).size !== this.typeIds.length) fail("a résumé type is listed twice");

    this.alwaysInclude = objectList(spec.always_include, "always_include").map((r, i) => {
      const where = `always_include #${i + 1}`;
      // Left out = every type. An empty list is refused: it reads as "none".
      const types = r.types === undefined ? [] : textList(r.types, `${where} types`, { min: 1 });
      for (const t of types) if (!this.typeIds.includes(t)) fail(`${where}: unknown résumé type "${t}"`);
      return {
        facts: textList(r.facts, `${where} facts`, { min: 1 }),
        types,
        reason: text(r.reason, `${where} reason`, { required: true }),
        wordToward: text(r.word_toward, `${where} word_toward`),
      };
    });

    this.neverInclude = textList(spec.never_include, "never_include");

    const timeline = spec.timeline ?? {};
    this.bridge = timeline.bridge
      ? {
          fact: text(timeline.bridge.fact, "timeline.bridge fact", { required: true }),
          label: text(timeline.bridge.label, "timeline.bridge label", { required: true }),
        }
      : null;
    this.singleBulletRoles = textList(timeline.single_bullet_roles, "timeline.single_bullet_roles");

    const skills = spec.skills ?? {};
    this.coreSkills = text(skills.core, "skills.core");
    this.conditionalSkills = objectList(skills.conditional, "skills.conditional").map((c, i) => ({
      skills: textList(c.skills, `skills.conditional #${i + 1} skills`, { min: 1 }),
      needs: text(c.needs, `skills.conditional #${i + 1} needs`, { required: true }),
    }));
  }

  // The same shape the file has; new ResumeProfile(p.toJSON()) equals p.
  toJSON() {
    const filled = (o) =>
      Object.fromEntries(Object.entries(o).filter(([, v]) => v && (!Array.isArray(v) || v.length)));
    return {
      resume_types: this.types.map((t) =>
        filled({
          id: t.id, name: t.name, use_for: t.useFor, score_against: t.scoreAgainst,
          lead_with: t.leadWith, guidance: t.guidance,
        })
      ),
      always_include: this.alwaysInclude.map((r) =>
        filled({ facts: r.facts, types: r.types, reason: r.reason, word_toward: r.wordToward })
      ),
      never_include: this.neverInclude,
      timeline: { ...(this.bridge ? { bridge: { ...this.bridge } } : {}), single_bullet_roles: this.singleBulletRoles },
      skills: { core: this.coreSkills, conditional: this.conditionalSkills },
    };
  }

  // The fact bank without what the person never wants on a résumé. Analyze
  // and Build only ever see this, so a hidden fact can't leak into a summary.
  visibleFacts(facts) {
    const never = new Set(this.neverInclude);
    return Object.fromEntries(Object.entries(facts).filter(([id]) => !never.has(id)));
  }

  // --- Analyze -------------------------------------------------------------

  // The submit_analysis tool's description of base_variant.
  typeChoiceDescription() {
    return [
      "Which base resume template fits this posting better.",
      ...this.types
        .filter((t) => t.useFor)
        .map((t) => `Use ${t.id} for ${t.useFor}${t.scoreAgainst ? ` (score those against ${t.scoreAgainst})` : ""}.`),
    ].join(" ");
  }

  // --- Build ---------------------------------------------------------------

  // The always_include rules that apply to a résumé type, without facts that
  // are not (or no longer) in the fact bank.
  #rulesFor(type, facts) {
    return this.alwaysInclude
      .filter((r) => !r.types.length || r.types.includes(type))
      .map((r) => ({ ...r, facts: r.facts.filter((id) => hasFact(facts, id)) }))
      .filter((r) => r.facts.length);
  }

  // The rules a finished package breaks: [{ facts: [missing ids], reason }].
  missingRequired(type, facts, usedIds) {
    return this.#rulesFor(type, facts)
      .map((r) => ({ facts: r.facts.filter((id) => !usedIds.has(id)), reason: r.reason }))
      .filter((r) => r.facts.length);
  }

  // Follows "omit a project/role entirely if it has no relevant facts".
  timelineRule(facts) {
    const bridge = this.bridge && hasFact(facts, this.bridge.fact) ? this.bridge : null;
    const headers = Object.values(facts).filter(
      (f) => f.id.startsWith("exp.") && (f.tags || []).includes("role_header")
    );
    // A role shown in one résumé type only (tag only.<type>) is brought in
    // by that type's own guidance, not listed for all of them.
    const roles = headers
      .filter((f) => !(f.tags || []).some((t) => t.startsWith("only.")))
      .map((f) => rolePrefix(f.id))
      .filter((p) => !bridge || p !== rolePrefix(bridge.fact));
    const every = `EVERY employment role${roles.length ? ` (${roles.join(", ")})` : ""}: never omit a role, ` +
      "because a missing role reads as a hole in the timeline. ";
    const single = this.singleBulletRoles.filter((p) => roles.includes(p));
    return (
      "EXCEPTION: " +
      (bridge
        ? `always include ${bridge.fact} (${bridge.label}) regardless of relevance — it explains an otherwise ` +
          "unexplained employment gap on the timeline, which matters more than topical fit here. " +
          "The same holds for "
        : "the résumé must show ") +
      every +
      "Give each at least one bullet (3-5 for the ones relevant to this posting" +
      (single.length ? `; exactly one each for ${joinWords(single)}` : "") +
      "). Only project sections may be omitted."
    );
  }

  // The rules for this résumé type, each as its own paragraph.
  typeRules(type, facts) {
    const { guidance, leadWith = [] } = this.types.find((t) => t.id === type) || {};
    const lead = leadWith.filter((id) => hasFact(facts, id));
    return [
      ...(guidance ? [guidance] : []),
      ...(lead.length
        ? [`Always include these bullets and put them first under their role or project, in this order: ${lead.join(", ")}.`]
        : []),
      ...this.#rulesFor(type, facts).map(
        (r) =>
          "ALSO ALWAYS include these bullets under their role, whatever the posting, because " +
          `they are ${r.reason}: ${r.facts.join(", ")}. Word them toward the posting` +
          `${r.wordToward ? ` (${r.wordToward})` : ""} but keep the facts.`
      ),
    ]
      .map((p) => `${p}\n\n`)
      .join("");
  }

  // The submit_package tool's description of skill_ids.
  skillsDescription() {
    return (
      "Which TECHNICAL SKILLS lines to include, in display order. Text is pulled " +
      "verbatim from the fact bank, never rewritten, so pick lines rather than word " +
      `them. Default to including every core line${this.coreSkills ? ` (${this.coreSkills})` : ""} — dropping one just ` +
      "because a single posting didn't mention it throws away a fully-verified skill " +
      "for no reason." +
      this.conditionalSkills
        .map(
          (c) =>
            ` Only add ${joinWords(c.skills, "or")} when a matching ${c.needs} bullet is also ` +
            "selected below — they're the Skills-section half of that bullet, not standalone."
        )
        .join("")
    );
  }
}

// Read fresh for every request, like the fact bank, so an edit takes effect
// without a restart. A missing file is an error, not an empty profile: a
// résumé built without the person's rules looks fine and is wrong.
export function loadResumeProfile(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf-8");
  } catch (err) {
    if (err.code === "ENOENT") fail("not found in the engine folder (server/profile.example.yml is a starting point)");
    throw err;
  }
  let spec;
  try {
    spec = loadYaml(raw);
  } catch (err) {
    fail(`not valid YAML (${err.reason || err.message})`);
  }
  return new ResumeProfile(spec);
}
