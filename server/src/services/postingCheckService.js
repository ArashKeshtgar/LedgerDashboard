// The "Posting check" card, its "ready to send" light and the list on the Gaps
// page: saved postings against the text of the résumé PDFs as they were
// built, plus the fact bank. Worked out on every read, so it follows a rebuild
// or an edited fact without anything to refresh.
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { checkPosting, loadSkillTerms, readyToSend } from "../domain/postingCheck.js";
import { isSafeFolderName, resolveApplicationFolder } from "../paths.js";
import { findPython, runProcess } from "../process.js";
import { loadFactBank, selectableFactIds, selectableSkillIds } from "./factBank.js";

const PDF_TEXT_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/pdf_text.py");
const PDF_TIMEOUT_MS = 60_000;
// Files per Python run: Windows caps a command line at 32,767 characters.
const PDF_BATCH = 50;

export class PostingCheckError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The text of each file, null for one that couldn't be read.
async function pdfTexts(python, files) {
  const run = await runProcess(python, [PDF_TEXT_SCRIPT, ...files], { timeoutMs: PDF_TIMEOUT_MS });
  if (run.stderr.trim() || run.timedOut) {
    console.warn(`[posting-check] ${run.timedOut ? "timed out" : run.stderr.trim().slice(0, 2000)}`);
  }
  if (run.status !== 0) return files.map(() => null);
  return JSON.parse(run.stdout);
}

export class PostingCheckService {
  #texts = new Map(); // PDF path -> { modified, text }

  constructor({ cfg, ledger, paths, readPdfs, terms = loadSkillTerms() }) {
    this.ledger = ledger;
    this.paths = paths;
    this.terms = terms;
    this.readPdfs = readPdfs || ((files) => pdfTexts(findPython(cfg.python), files));
  }

  // { ready: false, reason } until there is a posting and a built résumé.
  async view(folder) {
    const row = await this.ledger.findLedgerRow(folder);
    if (!row) throw new PostingCheckError(404, "Not found");
    const files = this.#files(row);
    if (!files.posting) return { ready: false, reason: "no-posting" };
    if (!files.pdf) return { ready: false, reason: "no-resume" };

    await this.#load([files.pdf]);
    const resume = this.#texts.get(files.pdf)?.text;
    if (!resume?.trim()) throw new PostingCheckError(502, "The résumé PDF could not be read");
    const result = checkPosting({
      posting: files.posting, resume, facts: this.#facts(loadFactBank(this.paths.facts), row.variant), terms: this.terms,
    });
    return {
      ready: true,
      file: path.basename(files.pdf),
      ...result,
      send: readyToSend(result, this.#buildWarnings(files.dir)),
    };
  }

  // Every built application with the skills its résumé doesn't show, for the
  // Gaps page. The first call after a start reads every PDF (about 20 s for
  // 200); after that only the new ones.
  async all() {
    const bank = loadFactBank(this.paths.facts);
    const built = (await this.ledger.listRows())
      .filter((row) => isSafeFolderName(row.folder))
      .map((row) => ({ row, ...this.#files(row) }))
      .filter((b) => b.posting && b.pdf);
    await this.#load(built.map((b) => b.pdf));

    const factsFor = new Map();
    const applications = [];
    let unread = 0;
    for (const { row, posting, pdf } of built) {
      const resume = this.#texts.get(pdf)?.text;
      if (!resume?.trim()) {
        unread++;
        continue;
      }
      if (!factsFor.has(row.variant)) factsFor.set(row.variant, this.#facts(bank, row.variant));
      const { skills } = checkPosting({ posting, resume, facts: factsFor.get(row.variant), terms: this.terms });
      applications.push({
        folder: row.folder, company: row.company, role: row.role, date: row.date, stage: row.stage,
        missing: skills
          .filter((s) => ["have", "other", "absent"].includes(s.status))
          .map(({ name, status, nice }) => ({ name, status, nice })),
      });
    }
    return { applications, unread };
  }

  #files(row) {
    const dir = resolveApplicationFolder(this.paths.applications, row.folder);
    const names = existsSync(dir) ? readdirSync(dir) : [];
    const posting = names.includes("posting.txt") ? readFileSync(path.join(dir, "posting.txt"), "utf-8").trim() : "";
    // Not the combined "Cover Letter and Resume" file: the letter isn't checked.
    const pdf = names.find((f) => /Resume\.pdf$/i.test(f) && !/cover/i.test(f));
    return { dir, posting, pdf: pdf ? path.join(dir, pdf) : null };
  }

  // Reads the PDFs that are new or changed since they were last read.
  async #load(files) {
    const modified = new Map(files.map((f) => [f, statSync(f).mtimeMs]));
    const stale = files.filter((f) => this.#texts.get(f)?.modified !== modified.get(f));
    for (let i = 0; i < stale.length; i += PDF_BATCH) {
      const batch = stale.slice(i, i + PDF_BATCH);
      const texts = await this.readPdfs(batch);
      batch.forEach((file, n) => {
        // One that failed isn't kept, so the next read tries it again.
        if (texts[n] == null) this.#texts.delete(file);
        else this.#texts.set(file, { modified: modified.get(file), text: texts[n] });
      });
    }
  }

  // What the guardian still objected to when this package was built.
  #buildWarnings(dir) {
    try {
      return JSON.parse(readFileSync(path.join(dir, "plan.json"), "utf-8")).guardian_warnings || [];
    } catch {
      return []; // packages built before plan.json was kept
    }
  }

  #facts(bank, variant) {
    const usable = new Set([...selectableFactIds(bank, variant), ...selectableSkillIds(bank, variant)]);
    return Object.values(bank)
      .filter((f) => !(f.tags || []).includes("excluded"))
      .map((f) => ({ id: f.id, claim: String(f.claim || "").replace(/\s+/g, " "), usable: usable.has(f.id) }));
  }
}
