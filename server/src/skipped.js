// A posting turned down with "Skip" leaves the ledger, but its folder is kept
// under applications/_skipped/ with skip.json (the row as it was): what the
// analysis cost and what the user guessed still count.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync } from "fs";
import path from "path";
import { summarize, readUsage } from "./aiUsage.js";
import { writeFileAtomic } from "./csv.js";
import { coinsFor, readGuess } from "./guess.js";
import { resolveApplicationFolder } from "./paths.js";

export const SKIPPED_DIR = "_skipped"; // never a real application: ids start alphanumeric

const ROW_FIELDS = ["folder", "date", "company", "role", "location", "source", "posting_url", "match_score", "variant", "gap_tags", "notes", "next_action"];

// Moves the folder, then removes the row; if that fails the folder goes back,
// so a posting is never half skipped.
export async function skipApplication(store, applicationsDir, row) {
  const from = resolveApplicationFolder(applicationsDir, row.folder);
  const root = path.join(applicationsDir, SKIPPED_DIR);
  mkdirSync(root, { recursive: true });
  mkdirSync(from, { recursive: true });
  let name = row.folder;
  for (let n = 2; existsSync(path.join(root, name)); n++) name = `${row.folder}-${n}`;
  const to = path.join(root, name);

  writeFileAtomic(
    path.join(from, "skip.json"),
    JSON.stringify({ skipped_at: new Date().toISOString(), ...Object.fromEntries(ROW_FIELDS.map((f) => [f, row[f] ?? ""])) }, null, 2)
  );
  renameSync(from, to);
  try {
    await store.deleteApplication(row.folder);
  } catch (err) {
    renameSync(to, from);
    throw err;
  }
  return name;
}

// Newest first.
export function listSkipped(applicationsDir) {
  const root = path.join(applicationsDir, SKIPPED_DIR);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => {
      const dir = path.join(root, d.name);
      let row;
      try {
        row = JSON.parse(readFileSync(path.join(dir, "skip.json"), "utf-8"));
      } catch {
        return [];
      }
      const g = readGuess(dir);
      return [{
        name: d.name, skipped_at: row.skipped_at, company: row.company, role: row.role,
        posting_url: row.posting_url, match_score: row.match_score, usd: summarize(readUsage(dir)).usd,
        guess: g?.status === "guessed" ? { score: g.score, ai_score: g.ai_score, coins: coinsFor(g.score, g.ai_score) } : null,
      }];
    })
    .sort((a, b) => String(b.skipped_at).localeCompare(String(a.skipped_at)));
}
