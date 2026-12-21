// companies.yml: every company applied to before, with its aliases.
import { existsSync, readFileSync } from "fs";
import { load as loadYaml } from "js-yaml";

// Duplicate-company check (Resume_Engine_Plan.md step 2) — three-layer
// match (exact key, then aliases, then display name) run BEFORE any API
// call, so a repeat posting doesn't cost tokens to discover.
export function findCompanyHistory(companiesPath, companyName) {
  if (!existsSync(companiesPath)) return null;
  const companies = loadYaml(readFileSync(companiesPath, "utf-8")) || [];
  const lower = companyName.trim().toLowerCase();
  return (
    companies.find((c) => {
      if ((c.display || "").toLowerCase() === lower) return true;
      if ((c.key || "") === lower.replace(/\s+/g, "-")) return true;
      return (c.aliases || []).some((a) => a.toLowerCase() === lower);
    }) || null
  );
}
