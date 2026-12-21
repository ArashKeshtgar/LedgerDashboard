// The gap-tag dictionary (gap_tags.yml) and the rules every gap slug passes
// through before it is stored, whoever produced it (Claude, the nightly
// search, a hand edit).
import { existsSync, readFileSync } from "fs";
import { load as loadYaml } from "js-yaml";
import { gapStatus, readGapAliases, resolveGapAliases } from "../truthBank.js";

// Accepts an array or a comma-joined string and returns clean kebab-case
// slugs. The build endpoint gets gap_tags from the client in either shape.
export function toGapTagList(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(",");
  const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return [...new Set(items.map(slug).filter(Boolean))];
}

export class GapTags {
  constructor({ gapTagsPath, gapAliasesPath }) {
    this.gapTagsPath = gapTagsPath;
    this.gapAliasesPath = gapAliasesPath;
  }

  // The gap_tags.yml dictionary — short kebab-case slug -> description. This
  // is what ledger.csv's own gap_tags column is supposed to hold (comma-
  // joined slugs), NOT free-text sentences — sentences have commas in them
  // and shred into garbage fragments the moment Stats splits on ",".
  dictionary = () => {
    if (!existsSync(this.gapTagsPath)) return {};
    return loadYaml(readFileSync(this.gapTagsPath, "utf-8")) || {};
  };

  // A merged slug (gap_aliases.yml) replaced by the gap it now counts as.
  resolveAliases = (tags) => resolveGapAliases(tags, readGapAliases(this.gapAliasesPath));

  // A closed gap is closed whoever scored the posting. Both the analyze
  // prompt and the nightly search are told never to use a [CLOSED] slug, and
  // both have done it anyway (TCS, 2026-10-03), so the dictionary is
  // enforced here rather than trusted to the prompt.
  // Merged slugs (gap_aliases.yml) are mapped to the gap they now count as
  // first, so a closed target drops them too.
  withoutClosedGaps = (rawTags) => {
    const tags = this.resolveAliases(rawTags);
    const dict = this.dictionary();
    const isClosed = (t) => dict[t] != null && gapStatus(String(dict[t])) === "closed";
    return { kept: tags.filter((t) => !isClosed(t)), dropped: tags.filter(isClosed) };
  };
}
