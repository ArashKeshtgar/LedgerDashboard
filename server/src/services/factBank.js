// The candidate's fact bank (engine/facts/*.yml) and which facts a résumé
// of each variant may, or must, use.
import { readFileSync, readdirSync } from "fs";
import path from "path";
import { load as loadYaml } from "js-yaml";

// Every fact by id, read fresh (the Truth Bank page edits these files).
export function loadFactBank(factsDir) {
  const facts = {};
  for (const file of readdirSync(factsDir)) {
    if (!file.endsWith(".yml")) continue;
    const entries = loadYaml(readFileSync(path.join(factsDir, file), "utf-8")) || [];
    for (const entry of entries) facts[entry.id] = entry;
  }
  return facts;
}

const BULLET_FACT_TAGS_EXCLUDE = new Set(["project_header", "role_header"]);
const BULLET_FACT_PREFIXES = new Set(["proj", "exp"]);

// Only project/experience bullet facts (not headers, not identity/skills/
// education) are ever selected as a resume bullet — see build.py's
// SECTION_ANCHORS, which is the other half of this contract.
// A fact tagged only.<variant> belongs to a section that exists in that
// variant's template alone (e.g. the Shiraz IT role in resume_itsupport),
// so offering it to another variant would only produce a build.py error.
export function selectableFactIds(facts, variant) {
  return Object.values(facts)
    .filter((f) => BULLET_FACT_PREFIXES.has(f.id.split(".")[0]))
    .filter((f) => !(f.tags || []).some((t) => BULLET_FACT_TAGS_EXCLUDE.has(t)))
    .filter((f) => (f.tags || []).every((t) => !t.startsWith("only.") || t === `only.${variant}`))
    .map((f) => f.id);
}

// Every employment role (a role_header fact under exp.*) that this
// variant's template shows, as its section prefix ("exp.dena", ...).
export function requiredRolePrefixes(facts, variant) {
  return Object.values(facts)
    .filter((f) => f.id.startsWith("exp.") && (f.tags || []).includes("role_header"))
    .filter((f) => (f.tags || []).every((t) => !t.startsWith("only.") || t === `only.${variant}`))
    .map((f) => f.id.split(".").slice(0, 2).join("."));
}

// Bullets every résumé of a variant must carry, whatever the posting.
// exp.ctdi.test_automation is the candidate's only Canadian technical
// experience, yet the model left it out of about half the developer
// résumés built after it was added (22 of 49, 2026-11-25 to 2026-12-14),
// so Arash made it mandatory for developer résumés (2026-12-14).
export function requiredFactIds(facts, variant) {
  const ids = variant === "itsupport" ? [] : ["exp.ctdi.test_automation"];
  return ids.filter((id) => facts[id] || Object.values(facts).some((f) => f.id === id));
}

// Skill facts eligible for this build's TECHNICAL SKILLS section: shared
// lines, lines tagged for the chosen base_variant, and "pool" lines
// (conditional on an exp.tarashe bullet also being selected — validate.py
// warns, doesn't block, if one's picked without its matching bullet).
// "excluded" facts (dropped Perl/C) are never offered — the model can't
// select what isn't in the enum, same structural guarantee as bullets.
export function selectableSkillIds(facts, variant) {
  const variantTag = `variant.${variant}`;
  return Object.values(facts)
    .filter((f) => f.id.split(".")[0] === "skill")
    .filter((f) => !(f.tags || []).includes("excluded"))
    .filter((f) => {
      const tags = f.tags || [];
      return tags.includes("shared") || tags.includes(variantTag) || tags.includes("pool");
    })
    .map((f) => f.id);
}
