// Moves the match-score guesses kept as bare numbers in Next action into the
// guessing game (src/guess.js). Lists them by default; --apply does it, after
// writing a backup of those rows next to the ledger.
//   node scripts/import-guesses.js [--apply]
import "dotenv/config";
import { writeFileSync } from "fs";
import path from "path";
import { loadConfig } from "../src/config.js";
import { importNextActionGuesses } from "../src/guess.js";
import { openStore } from "../src/stores/index.js";

const apply = process.argv.includes("--apply");
const cfg = loadConfig();
const engine = path.join(cfg.jobsearchDir, "engine");
const applications = path.join(engine, "applications");
const store = await openStore(cfg);
try {
  const found = await importNextActionGuesses(store, applications);
  console.log(`${found.length} guess(es) in Next action`);
  if (apply && found.length) {
    const backup = path.join(engine, `next_action_guesses_backup_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify(found, null, 2), "utf-8");
    console.log(`backup: ${backup}`);
    const moved = await importNextActionGuesses(store, applications, { apply: true });
    console.log(`moved ${moved.length}`);
  }
} finally {
  await store.close();
}
