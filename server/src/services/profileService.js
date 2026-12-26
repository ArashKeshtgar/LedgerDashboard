// The Settings page's side of engine/profile.yml: what the page needs to
// show, and saving. The rules themselves are domain/resumeProfile.js.
import { createHash } from "crypto";
import { existsSync, readFileSync, readdirSync } from "fs";
import { dump as dumpYaml, load as loadYaml } from "js-yaml";
import { writeFileAtomic } from "../csv.js";
import { loadResumeProfile, ResumeProfile, ResumeProfileError } from "../domain/resumeProfile.js";
import { loadFactBank, requiredRolePrefixes, selectableFactIds } from "./factBank.js";

const HEADER =
  "# Résumé rules, read for every Analyze and Build (LedgerDashboard,\n" +
  "# server/src/domain/resumeProfile.js). Edited on the Settings page, which\n" +
  "# rewrites this file: comments added by hand are lost on the next save.\n\n";

const FILE = "profile.yml"; // its path in the engine's git repo
const PARTS = ["resume_types", "always_include", "never_include", "timeline", "skills"];

const sectionOf = (id) => id.split(".").slice(0, 2).join(".");
const oneLine = (s) => String(s || "").trim().replace(/\s+/g, " ");

export class ProfileSaveError extends Error {
  constructor(status, message, errors = []) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

// What the profile says that the fact bank or the templates can't back up.
// Each would otherwise be a rule that quietly does nothing, or a build that
// can't succeed.
export function profileProblems(profile, facts, templateIds) {
  const problems = [];
  const never = new Set(profile.neverInclude);
  const label = (id) => profile.types.find((t) => t.id === id).name;
  const bullets = new Map(profile.typeIds.map((id) => [id, new Set(selectableFactIds(facts, id))]));

  for (const t of profile.types) {
    if (!templateIds.includes(t.id)) problems.push(`${t.name}: there is no template resume_${t.id}.docx.`);
    for (const id of t.leadWith) {
      if (!bullets.get(t.id).has(id)) problems.push(`${t.name}, "Lead with": ${id} is not a bullet this résumé can use.`);
      else if (never.has(id)) problems.push(`${id} is in both "Lead with" and "Never include".`);
    }
  }
  for (const rule of profile.alwaysInclude) {
    for (const id of rule.facts) {
      if (never.has(id)) problems.push(`${id} is in both "Always include" and "Never include".`);
      for (const type of rule.types.length ? rule.types : profile.typeIds) {
        if (!bullets.get(type).has(id)) problems.push(`"Always include": ${id} is not a bullet the ${label(type)} résumé can use.`);
      }
    }
  }
  for (const id of never) if (!facts[id]) problems.push(`"Never include": ${id} is not in the Truth Bank.`);
  if (profile.bridge) {
    if (!facts[profile.bridge.fact]) problems.push(`Gap-filling job: ${profile.bridge.fact} is not in the Truth Bank.`);
    else if (never.has(profile.bridge.fact)) problems.push(`${profile.bridge.fact} is the gap-filling job and also in "Never include".`);
  }
  // Every job must show at least one bullet, so hiding all of a job's
  // bullets would make every build fail its own check.
  const emptied = new Set();
  for (const type of profile.typeIds) {
    for (const role of requiredRolePrefixes(facts, type)) {
      const all = [...bullets.get(type)].filter((id) => sectionOf(id) === role);
      if (all.length && all.every((id) => never.has(id))) emptied.add(role);
    }
  }
  for (const role of emptied) problems.push(`"Never include" hides every bullet of ${role}; a job needs at least one.`);
  const sections = new Set(Object.keys(facts).map(sectionOf));
  for (const p of profile.singleBulletRoles) if (!sections.has(p)) problems.push(`One-bullet jobs: ${p} is not in the Truth Bank.`);
  for (const c of profile.conditionalSkills) {
    for (const id of c.skills) if (!facts[id]) problems.push(`Conditional skills: ${id} is not in the Truth Bank.`);
    if (!sections.has(c.needs.replace(/\.\*$/, ""))) problems.push(`Conditional skills: nothing in the Truth Bank matches ${c.needs}.`);
  }
  return [...new Set(problems)];
}

export class ProfileService {
  constructor({ paths, git }) {
    this.paths = paths;
    this.git = git;
  }

  load() {
    return loadResumeProfile(this.paths.profile);
  }

  #version() {
    return createHash("sha256").update(readFileSync(this.paths.profile)).digest("hex").slice(0, 16);
  }

  #templateIds() {
    if (!existsSync(this.paths.templates)) return [];
    return readdirSync(this.paths.templates)
      .map((f) => /^resume_([a-z][a-z0-9_]*)\.docx$/.exec(f)?.[1])
      .filter(Boolean)
      .sort();
  }

  // Everything the Settings page shows: the rules, the choices its pickers
  // offer, and rules that no longer match the Truth Bank.
  describe() {
    const profile = this.load();
    const facts = loadFactBank(this.paths.facts);
    const templates = this.#templateIds();
    const list = Object.values(facts).filter((f) => !(f.tags || []).includes("excluded"));
    const item = (f) => ({ id: f.id, section: sectionOf(f.id), claim: oneLine(f.claim) });
    const isHeader = (f) => (f.tags || []).some((t) => t === "role_header" || t === "project_header");
    return {
      profile: profile.toJSON(),
      version: this.#version(),
      templates,
      problems: profileProblems(profile, facts, templates),
      sections: list.filter(isHeader).map(item),
      bullets: list
        .filter((f) => /^(exp|proj)\./.test(f.id) && !isHeader(f))
        .map((f) => ({
          ...item(f),
          only: (f.tags || []).filter((t) => t.startsWith("only.")).map((t) => t.slice(5)),
        })),
      skills: list.filter((f) => f.id.startsWith("skill.")).map(item),
    };
  }

  // The saved versions, newest first: when, which parts changed from the
  // version before, and the rules themselves so the page can load them back.
  // `profile` is null for a version this code can't read.
  async history(limit = 20) {
    // One extra, so the oldest one shown has something to be compared with.
    const commits = await this.git.log({ paths: [FILE], limit: limit + 1 });
    const profiles = await Promise.all(commits.map((c) => this.#profileAt(c.hash)));
    const versions = commits.map((c, i) => {
      const [now, before] = [profiles[i], profiles[i + 1]];
      return {
        ...c,
        first: i === commits.length - 1,
        changed: now && before ? PARTS.filter((k) => JSON.stringify(now[k]) !== JSON.stringify(before[k])) : null,
        profile: now,
      };
    });
    return { enabled: this.git.enabled(), versions: versions.slice(0, limit) };
  }

  async #profileAt(hash) {
    const text = await this.git.fileAt(hash, FILE);
    if (text === null) return null;
    try {
      return new ResumeProfile(loadYaml(text)).toJSON();
    } catch {
      return null;
    }
  }

  async save(input, baseVersion) {
    if (baseVersion !== this.#version()) {
      throw new ProfileSaveError(409, "The settings were changed somewhere else. Reload the page and try again.");
    }
    let profile;
    try {
      profile = new ResumeProfile(input);
    } catch (err) {
      if (err instanceof ResumeProfileError) throw new ProfileSaveError(400, err.message.replace(/^profile\.yml: /, ""));
      throw err;
    }
    const problems = profileProblems(profile, loadFactBank(this.paths.facts), this.#templateIds());
    if (problems.length) throw new ProfileSaveError(400, problems[0], problems);
    writeFileAtomic(this.paths.profile, HEADER + dumpYaml(profile.toJSON(), { lineWidth: 100, noRefs: true }));
    await this.git.commit([FILE], "Edit résumé rules (Settings page)");
    return this.describe();
  }
}
