// The ledger as the routes see it: rows from the store with their pipeline
// stage and role family attached, and the one way a new row is created.
// Methods are arrow fields so a router can destructure them.
import { existsSync, mkdirSync } from "fs";
import path from "path";
import { attachPipeline } from "../pipeline.js";
import { isSafeFolderName, resolveApplicationFolder } from "../paths.js";
import { slugify, todayISO } from "../text.js";

export class LedgerService {
  constructor({ store, roleFamilies, applicationsDir }) {
    this.store = store;
    this.roleFamilies = roleFamilies;
    this.applicationsDir = applicationsDir;
  }

  // The row for a folder, or null (an unsafe folder name is just "not found").
  findLedgerRow = async (folder) => {
    if (!isSafeFolderName(folder)) return null;
    return this.store.getApplication(folder);
  };

  // Rows with stage/terminal state from the pipeline events, and their family.
  withPipeline = async (rows) => {
    const [events, stages] = await Promise.all([this.store.listEvents(), this.store.loadStages()]);
    return attachPipeline(rows, events, stages).map((r) => {
      const family = this.roleFamilies.classify(r);
      return { ...r, family: family.id, familyName: family.name };
    });
  };

  withPipelineFor = async (folder) => {
    const row = await this.store.getApplication(folder);
    return row ? (await this.withPipeline([row]))[0] : null;
  };

  // Every ledger row, enriched — what most read routes start from.
  listRows = async () => this.withPipeline(await this.store.listApplications());

  // Shared by POST /api/applications (manual entry) and POST /api/packages/analyze
  // (engine-built entry) — both start life in "draft" and create the same
  // folder/ledger-row/pipeline-event shape.
  createApplicationRow = async ({
    company, role, location, branch, source, posting_url, match_score, notes, variant, gap_tags,
  }) => {
    const rows = await this.store.listApplications();
    const date = todayISO();
    const base = `${date}__${slugify(company) || "Company"}__${slugify(role) || "Role"}`;
    const existingFolders = new Set(rows.map((r) => r.folder));
    let folder = base;
    let n = 2;
    while (existingFolders.has(folder) || existsSync(path.join(this.applicationsDir, folder))) {
      folder = `${base}-${n++}`;
    }
    const folderPath = resolveApplicationFolder(this.applicationsDir, folder);

    const newRow = {
      date, company, role, branch: branch || "", source: source || "",
      source_detail: "", poster_type: "", poster_name: "", end_client: "",
      applied_via: "", posting_url: posting_url || "", date_posted: "",
      date_seen: date, location: location || "", match_score: match_score ?? "",
      variant: variant || "", folder, status: "draft", last_contact: "", next_action: "",
      outcome: "", notes: notes || "", gap_tags: gap_tags || "",
    };

    await this.store.createApplication(newRow);
    mkdirSync(folderPath, { recursive: true });

    return folder;
  };

  // Updates ledger fields on an already-existing row, found by folder.
  updateApplicationRowByFolder = async (folder, fields) => {
    if (!(await this.store.updateApplication(folder, fields))) throw new Error(`Unknown folder: ${folder}`);
  };
}
