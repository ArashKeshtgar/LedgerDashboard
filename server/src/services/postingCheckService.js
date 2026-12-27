// The "Posting check" card: the saved posting against the text of the résumé
// PDF as it was built, plus the fact bank. Worked out on every read, so it
// follows a rebuild or an edited fact without anything to refresh.
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { checkPosting, loadSkillTerms } from "../domain/postingCheck.js";
import { resolveApplicationFolder } from "../paths.js";
import { findPython, runProcess } from "../process.js";
import { loadFactBank, selectableFactIds, selectableSkillIds } from "./factBank.js";

const PDF_TEXT_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/pdf_text.py");
const PDF_TIMEOUT_MS = 20_000;

export class PostingCheckError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function pdfText(python, file) {
  const run = await runProcess(python, [PDF_TEXT_SCRIPT, file], { timeoutMs: PDF_TIMEOUT_MS });
  if (run.status !== 0) {
    console.warn(`[posting-check] ${path.basename(file)}: ${run.timedOut ? "timed out" : run.stderr.trim()}`);
    throw new PostingCheckError(502, "The résumé PDF could not be read");
  }
  return run.stdout;
}

export class PostingCheckService {
  #texts = new Map(); // PDF path -> { modified, text }

  constructor({ cfg, ledger, paths, readPdf, terms = loadSkillTerms() }) {
    this.ledger = ledger;
    this.paths = paths;
    this.terms = terms;
    this.readPdf = readPdf || ((file) => pdfText(findPython(cfg.python), file));
  }

  // { ready: false, reason } until there is a posting and a built résumé.
  async view(folder) {
    const row = await this.ledger.findLedgerRow(folder);
    if (!row) throw new PostingCheckError(404, "Not found");
    const dir = resolveApplicationFolder(this.paths.applications, row.folder);
    const postingPath = path.join(dir, "posting.txt");
    const posting = existsSync(postingPath) ? readFileSync(postingPath, "utf-8") : "";
    if (!posting.trim()) return { ready: false, reason: "no-posting" };
    // Not the combined "Cover Letter and Resume" file: the letter isn't checked.
    const pdf = readdirSync(dir).find((f) => /Resume\.pdf$/i.test(f) && !/cover/i.test(f));
    if (!pdf) return { ready: false, reason: "no-resume" };

    const resume = await this.#text(path.join(dir, pdf));
    if (!resume.trim()) throw new PostingCheckError(502, "The résumé PDF has no readable text");
    const result = checkPosting({ posting, resume, facts: this.#facts(row.variant), terms: this.terms });
    return { ready: true, file: pdf, ...result };
  }

  async #text(file) {
    const modified = statSync(file).mtimeMs;
    const kept = this.#texts.get(file);
    if (kept?.modified === modified) return kept.text;
    const text = await this.readPdf(file);
    this.#texts.set(file, { modified, text });
    return text;
  }

  #facts(variant) {
    const bank = loadFactBank(this.paths.facts);
    const usable = new Set([...selectableFactIds(bank, variant), ...selectableSkillIds(bank, variant)]);
    return Object.values(bank)
      .filter((f) => !(f.tags || []).includes("excluded"))
      .map((f) => ({ id: f.id, claim: String(f.claim || "").replace(/\s+/g, " "), usable: usable.has(f.id) }));
  }
}
