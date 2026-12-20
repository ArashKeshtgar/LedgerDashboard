// Moves the nightly estimates kept as bare numbers in Next action into
// estimate.json (src/estimate.js). Lists them by default; --apply does it, after
// writing a backup of those rows next to the ledger.
//   node scripts/import-estimates.js [--apply]
import "dotenv/config";
import { writeFileSync } from "fs";
import path from "path";
import { loadConfig } from "../src/config.js";
import { importNextActionEstimates } from "../src/estimate.js";
import { openStore } from "../src/stores/index.js";

const apply = process.argv.includes("--apply");
const cfg = loadConfig();
const engine = path.join(cfg.jobsearchDir, "engine");
const applications = path.join(engine, "applications");
const store = await openStore(cfg);
try {
  const found = await importNextActionEstimates(store, applications);
  console.log(`${found.length} nightly estimate(s) in Next action, ${found.filter((f) => f.compared).length} with an Analyze score to compare`);
  if (apply && found.length) {
    const backup = path.join(engine, `next_action_estimates_backup_${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(backup, JSON.stringify(found, null, 2), "utf-8");
    console.log(`backup: ${backup}`);
    const moved = await importNextActionEstimates(store, applications, { apply: true });
    console.log(`moved ${moved.length}`);
  }
} finally {
  await store.close();
}
