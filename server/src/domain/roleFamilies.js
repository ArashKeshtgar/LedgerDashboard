// Role families (see server/role_families.yml): which family a job title
// belongs to, and the list the funnel, the UI and the nightly search share.
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { load as loadYaml } from "js-yaml";

export const DEFAULT_FAMILIES_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), "../../role_families.yml",
);

const TRACKS = new Set(["dev", "it"]);
const ID_RE = /^[a-z][a-z0-9_]*$/;

export class RoleFamilyError extends Error {}

// A whole-word test that also works for words that start or end with a
// symbol (".net", "c#"): the characters around the match must not be a
// letter or digit. "edi" matches "EDI Developer", not "Medical Editor".
function wordPattern(term) {
  const escaped = term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i");
}

export class RoleFamily {
  constructor(spec) {
    const where = `role family ${JSON.stringify(spec?.id)}`;
    if (!spec || typeof spec.id !== "string" || !ID_RE.test(spec.id)) {
      throw new RoleFamilyError(`${where}: id must be lower_snake_case`);
    }
    if (typeof spec.name !== "string" || !spec.name.trim()) throw new RoleFamilyError(`${where}: name is required`);
    if (!TRACKS.has(spec.track)) throw new RoleFamilyError(`${where}: track must be dev or it`);
    for (const key of ["match", "titles"]) {
      const list = spec[key] ?? [];
      if (!Array.isArray(list) || list.some((t) => typeof t !== "string" || !t.trim())) {
        throw new RoleFamilyError(`${where}: ${key} must be a list of words`);
      }
    }
    this.id = spec.id;
    this.name = spec.name.trim();
    this.track = spec.track;
    this.variant = spec.variant || null;
    this.fallback = spec.fallback === true;
    this.search = spec.search !== false;
    this.match = (spec.match ?? []).map((t) => t.trim());
    this.titles = (spec.titles ?? []).map((t) => t.trim());
    this.patterns = this.match.map(wordPattern);
  }

  matches(role, variant) {
    if (this.variant && variant === this.variant) return true;
    const text = String(role || "");
    return this.patterns.some((p) => p.test(text));
  }

  toJSON() {
    const { id, name, track, variant, fallback, search, match, titles } = this;
    return { id, name, track, variant, fallback, search, match, titles };
  }
}

export class RoleFamilies {
  constructor(specs) {
    if (!Array.isArray(specs) || !specs.length) throw new RoleFamilyError("role families: the list is empty");
    this.families = specs.map((s) => new RoleFamily(s));
    const ids = new Set();
    for (const f of this.families) {
      if (ids.has(f.id)) throw new RoleFamilyError(`role families: ${f.id} is listed twice`);
      ids.add(f.id);
    }
    const fallbacks = this.families.filter((f) => f.fallback);
    if (fallbacks.length !== 1) throw new RoleFamilyError("role families: exactly one family needs fallback: true");
    this.fallback = fallbacks[0];
    this.byId = new Map(this.families.map((f) => [f.id, f]));
  }

  static load(file = DEFAULT_FAMILIES_PATH) {
    return new RoleFamilies(loadYaml(readFileSync(file, "utf-8")));
  }

  // The family of one application row (or any { role, variant }).
  classify({ role, variant } = {}) {
    return this.families.find((f) => !f.fallback && f.matches(role, variant)) || this.fallback;
  }

  get(id) {
    return this.byId.get(id) || null;
  }

  toJSON() {
    return this.families.map((f) => f.toJSON());
  }
}
