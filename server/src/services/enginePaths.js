// Where everything lives under JobSearch/engine. Built once per app from
// cfg.jobsearchDir, so routes and services never join paths on their own.
import path from "path";

export function enginePaths(jobsearchDir) {
  const engine = path.join(jobsearchDir, "engine");
  return Object.freeze({
    jobsearch: jobsearchDir,
    engine,
    applications: path.join(engine, "applications"),
    daily: path.join(engine, "daily"),
    facts: path.join(engine, "facts"),
    gapTags: path.join(engine, "gap_tags.yml"),
    gapAliases: path.join(engine, "gap_aliases.yml"),
    profile: path.join(engine, "profile.yml"),
    templates: path.join(engine, "templates"),
    companies: path.join(engine, "companies.yml"),
  });
}
