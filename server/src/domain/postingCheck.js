// The posting check: which skills a posting names, and whether the final
// résumé text shows them. Rules only, no files and no Claude call.
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { load as loadYaml } from "js-yaml";

export const DEFAULT_TERMS_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../../skill_terms.yml",
);

export class SkillTermError extends Error {}

// The skills to look for. A broken entry throws, naming it.
export function loadSkillTerms(file = DEFAULT_TERMS_PATH) {
  const entries = loadYaml(readFileSync(file, "utf-8"));
  if (!Array.isArray(entries)) throw new SkillTermError("skill_terms.yml must be a list");
  const seen = new Set();
  return entries.map((entry) => {
    const name = entry?.name;
    if (typeof name !== "string" || !name || typeof entry.match !== "string" || !entry.match) {
      throw new SkillTermError(`skill term ${JSON.stringify(entry)}: name and match are required`);
    }
    if (seen.has(name)) throw new SkillTermError(`skill term "${name}" is listed twice`);
    seen.add(name);
    try {
      return { name, pattern: new RegExp(entry.match, entry.exact_case ? "g" : "gi") };
    } catch (err) {
      throw new SkillTermError(`skill term "${name}": ${err.message}`);
    }
  });
}

const matchesOf = (term, text) =>
  [...text.matchAll(term.pattern)].map((m) => ({ term, start: m.index, end: m.index + m[0].length }));
const found = (term, text) => text.search(term.pattern) !== -1;

const NICE = /\bassets?\b|nice[- ]to[- ]have|\bpreferred\b|\bbonus\b|\ba plus\b|\bdesirable\b|\bideally\b|\badvantage\b/i;
const MUST_HEADING =
  /^\W*(?:requirements?|qualifications?|required|must|what you|you have|who you|skills|minimum|key qual|education|experience|responsibilit)/i;

// The posting's sentences, each marked as nice to have or not. A heading
// ("Nice to have:") covers the lines below it, up to the next heading.
function statements(posting) {
  const out = [];
  let niceSection = false;
  for (const line of posting.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    const heading = text.length < 70 && !/^[-•*·]/.test(text) && !/[.;]$/.test(text);
    if (heading && NICE.test(text)) niceSection = true;
    else if (heading && MUST_HEADING.test(text)) niceSection = false;
    for (const part of text.split(/(?<=[.;])\s+/)) out.push({ text: part, nice: niceSection || NICE.test(part) });
  }
  return out;
}

// Skills the sentence offers as a choice, in order: "AWS or Azure",
// "Java, Python or C#", "React/Angular". A bracket or any other word ends it.
function choices(text, terms) {
  const hits = terms.flatMap((t) => matchesOf(t, text)).sort((a, b) => a.start - b.start || b.end - a.end);
  const groups = [];
  let group = [];
  let hasOr = false;
  const close = () => {
    if (hasOr && group.length > 1) groups.push(group);
    group = [];
    hasOr = false;
  };
  for (const hit of hits) {
    const last = group[group.length - 1];
    if (last && hit.end <= last.end) continue; // "SQL Server" inside a longer hit
    if (last) {
      const between = text.slice(last.end, hit.start);
      if (!/^\s*(?:,|\/|,?\s*(?:and\/)?or\b)\s*$/i.test(between)) close();
      else if (between.trim() !== ",") hasOr = true;
    }
    group.push(hit);
  }
  close();
  return groups.map((g) => g.map((h) => h.term.name));
}

// The shown skill closest to `name` in a choice that offers both.
function shownInstead(text, name, terms, shown) {
  for (const group of choices(text, terms)) {
    const at = group.indexOf(name);
    if (at === -1) continue;
    const near = group.map((n, i) => ({ n, d: Math.abs(i - at) })).filter((x) => shown.has(x.n));
    if (near.length) return near.sort((a, b) => a.d - b.d)[0].n;
  }
  return null;
}

// "5+ years", "3-5 years": the largest lower bound asked for.
function yearsAsked(sentences) {
  const years = sentences
    .filter((s) => !s.nice && /experience|\bexp\b/i.test(s.text))
    .flatMap((s) => [...s.text.matchAll(/\b(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:years|yrs)\b/gi)])
    .map((m) => Number(m[1]))
    .filter((n) => n > 0 && n <= 20);
  return years.length ? Math.max(...years) : null;
}

// facts: [{ id, claim, usable }], where usable means this résumé type may use it.
// Every skill the posting names gets one status:
//   shown   in the résumé
//   choice  not in it, but the posting offers it next to one that is
//   have    not in it, though the fact bank has it: a build can add it
//   other   the same, but only for another résumé type
//   absent  in neither
export function checkPosting({ posting, resume, facts, terms }) {
  const sentences = statements(posting);
  const text = resume.replace(/\s+/g, " ");
  const asked = terms
    .map((term) => ({ term, lines: sentences.filter((s) => found(term, s.text)) }))
    .filter((a) => a.lines.length);
  const shown = new Set(asked.filter((a) => found(a.term, text)).map((a) => a.term.name));

  const skills = asked.map(({ term, lines }) => {
    const base = { name: term.name, nice: lines.every((l) => l.nice), quote: lines[0].text.slice(0, 220) };
    if (shown.has(term.name)) return { ...base, status: "shown" };
    // A choice everywhere it is named, each time next to a skill that is shown.
    const other = lines.map((l) => shownInstead(l.text, term.name, terms, shown));
    if (other.every(Boolean)) return { ...base, status: "choice", instead: other[0] };
    const backing = facts.filter((f) => found(term, f.claim));
    if (!backing.length) return { ...base, status: "absent" };
    const usable = backing.filter((f) => f.usable);
    return {
      ...base,
      status: usable.length ? "have" : "other",
      facts: (usable.length ? usable : backing).slice(0, 3).map((f) => f.id),
    };
  });

  const must = skills.filter((s) => !s.nice);
  return {
    skills,
    must: { asked: must.length, covered: must.filter((s) => s.status === "shown" || s.status === "choice").length },
    years: yearsAsked(sentences),
    // "P R O F E S S I O N A L": a reader that does this can miss the sections.
    spacedHeadings: /^\s*(?:[A-Z] ){4,}/m.test(resume),
  };
}

// Below this share of the asked-for skills, no application got a call by
// 2026-12-27 (0 of 54, against 3 of 102 above it).
const ENOUGH_COVERED = 0.75;

// The "ready to send" light: what to look at before a built package goes out.
export function readyToSend({ skills, must, spacedHeadings }, buildWarnings) {
  const left = skills.filter((s) => s.status === "have").map((s) => s.name);
  const enough = must.asked === 0 || must.covered / must.asked >= ENOUGH_COVERED;
  const checks = [
    { key: "headings", ok: !spacedHeadings, text: spacedHeadings ? "Headings are read letter by letter" : "Headings read correctly" },
    { key: "left-out", ok: !left.length, text: left.length ? `You have it, not shown: ${left.join(", ")}` : "No skill of yours left out" },
    { key: "coverage", ok: enough, text: `${must.covered} of ${must.asked} asked-for skills covered` },
    {
      key: "warnings",
      ok: !buildWarnings.length,
      text: buildWarnings.length ? `${buildWarnings.length} build warning(s) to review` : "No build warnings",
    },
  ];
  return { ok: checks.every((c) => c.ok), checks, warnings: buildWarnings };
}

// The skills a posting names that these facts back, for the build prompt.
// Skills lines come first: a whole line costs less room than a bullet.
export function backedSkills(posting, facts, terms) {
  return terms
    .filter((term) => found(term, posting))
    .map((term) => ({
      name: term.name,
      facts: facts
        .filter((f) => found(term, String(f.claim).replace(/\s+/g, " ")))
        .map((f) => f.id)
        .sort((a, b) => b.startsWith("skill.") - a.startsWith("skill."))
        .slice(0, 4),
    }))
    .filter((s) => s.facts.length);
}
