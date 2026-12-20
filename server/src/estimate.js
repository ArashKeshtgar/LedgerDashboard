// How good is the nightly search's estimate? When Analyze replaces one, both
// scores are kept as applications/<folder>/estimate.json:
//   { score, analyzed, at, origin }
// so they can be compared without noting the old number down by hand.
import { existsSync, readFileSync, readdirSync } from "fs";
import path from "path";
import { writeFileAtomic } from "./csv.js";
import { isSafeFolderName } from "./paths.js";
import { SKIPPED_DIR } from "./skipped.js";

export const ESTIMATE_FILE = "estimate.json";

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
};
const toScore = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

// The nightly score still standing for this folder, or null once Claude has
// analyzed it (or it never had one).
export function standingEstimate(folderPath) {
  const analysis = readJson(path.join(folderPath, "analysis.json"));
  return analysis?.source === "nightly-estimate" ? toScore(analysis.match_score) : null;
}

export function saveEstimate(folderPath, { score, analyzed, at, origin = "app" }) {
  writeFileAtomic(
    path.join(folderPath, ESTIMATE_FILE),
    JSON.stringify({ score, analyzed: Number(analyzed), at: at || new Date().toISOString(), origin }, null, 2)
  );
}

// Every posting with both scores. Skipped ones count too: leaving out the
// weak ones would flatter the estimate.
export function listEstimates(applicationsDir) {
  return [applicationsDir, path.join(applicationsDir, SKIPPED_DIR)].flatMap((root) =>
    existsSync(root)
      ? readdirSync(root, { withFileTypes: true })
          .filter((d) => d.isDirectory() && existsSync(path.join(root, d.name, ESTIMATE_FILE)))
          .map((d) => readJson(path.join(root, d.name, ESTIMATE_FILE)))
          .filter((e) => e && Number.isFinite(e.score) && Number.isFinite(e.analyzed))
      : []
  );
}

export function estimateSummary(applicationsDir) {
  const pairs = listEstimates(applicationsDir);
  const diffs = pairs.map((e) => e.analyzed - e.score);
  const average = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null);
  return {
    count: pairs.length,
    averageNightly: average(pairs.map((e) => e.score)),
    averageAnalyze: average(pairs.map((e) => e.analyzed)),
    averageDistance: average(diffs.map(Math.abs)),
    within5: diffs.filter((d) => Math.abs(d) <= 5).length,
    within10: diffs.filter((d) => Math.abs(d) <= 10).length,
    analyzeHigher: diffs.filter((d) => d > 0).length,
    nightlyHigher: diffs.filter((d) => d < 0).length,
  };
}

// Before this, the user copied the nightly score into Next action as a bare
// number before clicking Analyze. Moves those into estimate.json and empties
// the field. One that was never analyzed has nothing to compare: its number is
// only a copy of the standing estimate, so it's just cleared. Safe to run
// again. With apply false it only lists what it would do.
export async function importNextActionEstimates(store, applicationsDir, { apply = false } = {}) {
  const found = [];
  for (const row of await store.listApplications()) {
    const text = String(row.next_action || "").trim();
    if (!/^\d{1,3}$/.test(text) || Number(text) > 100) continue;
    if (toScore(row.match_score) === null || !isSafeFolderName(row.folder)) continue;
    const folderPath = path.join(applicationsDir, row.folder);
    if (!existsSync(folderPath) || existsSync(path.join(folderPath, ESTIMATE_FILE))) continue;
    const standing = standingEstimate(folderPath);
    if (standing !== null && standing !== Number(text)) continue;
    const compared = standing === null;
    found.push({ folder: row.folder, next_action: row.next_action, match_score: row.match_score, compared });
    if (!apply) continue;
    if (compared) {
      saveEstimate(folderPath, { score: Number(text), analyzed: row.match_score, at: row.date, origin: "next_action" });
    }
    await store.updateApplication(row.folder, { next_action: "" });
  }
  return found;
}
