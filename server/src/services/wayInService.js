// The "Way in" card on an application's page, and its results on the
// Recruiters page. What was sent is kept as applications/<folder>/way_in.json:
//   { people: [id], sent: [{ id, person, name, channel, date, text, replied, before }] }
// people = added from this page even if the list has them under another
// company; before = the date the Recruiters list had, so undo can restore it.
// Nothing is sent from here: the user sends, then logs it.
import { randomUUID } from "crypto";
import { existsSync, readFileSync, readdirSync } from "fs";
import { load as loadYaml } from "js-yaml";
import path from "path";
import { writeFileAtomic } from "../csv.js";
import {
  CHANNELS, companyKeys, draftMessages, firstMessageDate, FRESH_DAYS, isMessage, isWorthIt, NOTE_LIMIT,
  NOTES_PER_MONTH, peopleSearches, PERSON_KINDS, relevantExamples, sameCompany, suggestedChannel,
  TRIAL_TARGET, WAY_IN_SCORE,
} from "../domain/wayIn.js";
import { outcomeOf, SCREEN_STAGES } from "../funnel.js";
import { isSafeFolderName, resolveApplicationFolder } from "../paths.js";
import { recordLookups } from "../recruiterCandidates.js";
import { planToday } from "../recruiterNext.js";
import { recruiterId } from "../stores/shape.js";
import { todayISO } from "../text.js";

export const WAY_IN_FILE = "way_in.json";
const MAX_TEXT = 4000;

export class WayInError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "WayInError";
    this.status = status;
  }
}

const readText = (file) => (existsSync(file) ? readFileSync(file, "utf-8") : "");
const parse = (text, fallback) => {
  try {
    return JSON.parse(text) || fallback;
  } catch {
    return fallback;
  }
};

export class WayInService {
  constructor({ ledger, store, paths }) {
    this.ledger = ledger;
    this.store = store;
    this.paths = paths;
  }

  #file = (folder) => path.join(resolveApplicationFolder(this.paths.applications, folder), WAY_IN_FILE);

  // A file that is there but unreadable stops a write: saving over it would
  // lose the messages it holds.
  #read(folder, { strict = false } = {}) {
    const text = readText(this.#file(folder));
    const data = parse(text, null);
    if (strict && text.trim() && !data) throw new WayInError(500, `${WAY_IN_FILE} can't be read. Fix or remove it first.`);
    return { people: Array.isArray(data?.people) ? data.people : [], sent: Array.isArray(data?.sent) ? data.sent : [] };
  }

  #write(folder, data) {
    if (!existsSync(path.dirname(this.#file(folder)))) throw new WayInError(404, "This application has no folder");
    writeFileAtomic(this.#file(folder), JSON.stringify(data, null, 2) + "\n");
  }

  // Every application's log, by folder.
  #all() {
    const dir = this.paths.applications;
    if (!existsSync(dir)) return new Map();
    return new Map(
      readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && isSafeFolderName(d.name) && existsSync(path.join(dir, d.name, WAY_IN_FILE)))
        .map((d) => [d.name, this.#read(d.name)])
    );
  }

  #notesUsed(all, today) {
    const month = today.slice(0, 7);
    return [...all.values()].flatMap((d) => d.sent).filter((e) => e.channel === "note" && e.date?.startsWith(month)).length;
  }

  // The name every message is signed with.
  #me() {
    try {
      const facts = loadYaml(readText(path.join(this.paths.facts, "identity.yml"))) || [];
      return String(facts.find((f) => f.id === "identity.name")?.claim || "").trim();
    } catch {
      return "";
    }
  }

  async #row(folder) {
    const row = isSafeFolderName(folder) ? await this.ledger.withPipelineFor(folder) : null;
    if (!row) throw new WayInError(404, "Not found");
    return row;
  }

  // GET /api/applications/:id/way-in
  async view(folder) {
    const row = await this.#row(folder);
    const today = todayISO();
    const { people: pinned, sent } = this.#read(folder);
    const outcome = outcomeOf(row);
    const open = !!outcome && !row.isTerminal && row.stage !== "draft";
    // Kept visible once something was sent, whatever happened since.
    if (!(open && isWorthIt(row)) && sent.length === 0) return { show: false };

    const dir = resolveApplicationFolder(this.paths.applications, folder);
    const plan = parse(readText(path.join(dir, "plan.json")), {});
    const examples = relevantExamples(plan.bullets, readText(path.join(dir, "posting.txt")));
    const me = this.#me();
    const notesUsed = this.#notesUsed(this.#all(), today);
    const notesLeft = Math.max(0, NOTES_PER_MONTH - notesUsed);

    const contacted = new Set(sent.map((e) => e.person));
    const people = planToday(await this.store.listRecruiters(), today, 0).rows
      .filter((r) => sameCompany(r.company, row.company) || pinned.includes(r.id) || contacted.has(r.id))
      .map((r) => ({
        id: r.id, name: r.name, title: r.title, company: r.company, linkedin_url: r.linkedin_url,
        kind: r.source, kindLabel: PERSON_KINDS[r.source] || "Recruiter",
        connect_sent: r.connect_sent, connect_accepted: r.connect_accepted, followup_sent: r.followup_sent,
        replied: r.replied,
        next: { step: r.next.step, label: r.next.label, due: r.next.due, overdueDays: r.next.overdueDays },
        suggested: suggestedChannel(r, notesLeft, today),
        // One draft per example: [0] is the closest to this posting.
        drafts: (examples.length ? examples : [null]).map((ex) =>
          draftMessages({ row, person: r, example: ex?.text, me, sentDate: outcome?.sentDate || row.date, today })),
      }));

    return {
      show: true,
      open,
      company: row.company,
      score: Number(row.match_score) || null,
      named: row.contact_name || row.poster_name || "",
      people,
      examples: examples.map(({ fact_id, text, shared }) => ({ fact_id, text, shared })),
      searches: peopleSearches(row),
      kinds: Object.entries(PERSON_KINDS).map(([key, label]) => ({ key, label })),
      channels: Object.entries(CHANNELS).map(([key, c]) => ({ key, label: c.label })),
      noteLimit: NOTE_LIMIT,
      notes: { used: notesUsed, perMonth: NOTES_PER_MONTH },
      sent: sent.map(({ before: _before, ...e }) => ({ ...e, channelLabel: CHANNELS[e.channel]?.label || e.channel })),
    };
  }

  // POST .../way-in/people - a person found for this application. Someone
  // already on the Recruiters list is linked, not added twice.
  async addPerson(folder, input) {
    const row = await this.#row(folder);
    const name = String(input?.name || "").trim().slice(0, 200);
    if (!name) throw new WayInError(400, "A name is required");
    const kind = PERSON_KINDS[input?.kind] ? input.kind : "inhouse";
    const linkedin_url = cleanLinkedIn(input?.linkedin_url);

    const data = this.#read(folder, { strict: true });
    const person = {
      name, title: String(input?.title || "").trim().slice(0, 200), company: row.company.slice(0, 200),
      linkedin_url, source: kind, date_added: todayISO(), connect_note: "", connect_sent: "", connect_accepted: "",
      followup_note: "", followup_sent: "", replied: "", notes: `For ${row.role}`.slice(0, 1000),
    };
    // Compared without the trailing slash or ?query a stored URL may have.
    const same = (r) => (linkedin_url
      ? bareUrl(r.linkedin_url) === bareUrl(linkedin_url)
      : r.name.toLowerCase() === name.toLowerCase() && sameCompany(r.company, row.company));
    const known = (await this.store.listRecruiters()).find(same);
    if (!known) await this.store.addRecruiters([person]);
    const id = known ? known.id : recruiterId(person);

    if (!data.people.includes(id)) this.#write(folder, { ...data, people: [...data.people, id] });
    // The nightly run needn't look for someone at this company any more.
    recordLookups(this.paths.daily, [{ folder, result: "added" }]);
    return { id, known: !!known };
  }

  // POST .../way-in/sent - the user sent it themselves and is logging it.
  async logSent(folder, { person: id, channel, text = "" } = {}) {
    await this.#row(folder);
    if (!Object.hasOwn(CHANNELS, channel || "")) throw new WayInError(400, `channel must be one of ${Object.keys(CHANNELS).join(", ")}`);
    const data = this.#read(folder, { strict: true });
    const person = (await this.store.listRecruiters()).find((r) => r.id === id);
    if (!person) throw new WayInError(404, "That person is not on the Recruiters list");

    const field = CHANNELS[channel].stamps;
    const today = todayISO();
    this.#write(folder, {
      ...data,
      sent: [...data.sent, {
        id: randomUUID(), person: id, name: person.name, channel, date: today,
        text: channel === "invite" ? "" : String(text).slice(0, MAX_TEXT), replied: "", before: person[field] || "",
      }],
    });
    await this.store.setRecruiterDate(id, field, today);
  }

  // DELETE .../way-in/sent/:entry - logged by mistake.
  async undoSent(folder, entryId) {
    await this.#row(folder);
    const data = this.#read(folder, { strict: true });
    const entry = data.sent.find((e) => e.id === entryId);
    if (!entry) throw new WayInError(404, "No such message");
    const field = CHANNELS[entry.channel]?.stamps;
    const person = (await this.store.listRecruiters()).find((r) => r.id === entry.person);
    this.#write(folder, { ...data, sent: data.sent.filter((e) => e !== entry) });
    // Only if the list still shows this entry's date, not a later one.
    if (field && person?.[field] === entry.date) await this.store.setRecruiterDate(entry.person, field, entry.before || null);
  }

  // POST .../way-in/sent/:entry/reply { replied } - they answered (or not after all).
  async setReplied(folder, entryId, replied) {
    await this.#row(folder);
    const data = this.#read(folder, { strict: true });
    const entry = data.sent.find((e) => e.id === entryId);
    if (!entry) throw new WayInError(404, "No such message");
    entry.replied = replied ? todayISO() : "";
    this.#write(folder, data);
    const last = data.sent.filter((e) => e.person === entry.person && e.replied).map((e) => e.replied).sort().at(-1);
    await this.store.setRecruiterDate(entry.person, "replied", last || null);
  }

  // GET /api/way-in - what to do next, and whether it works: applications
  // scoring 80+ with a message against those without one.
  async summary() {
    const all = this.#all();
    const recruiterKeys = (await this.store.listRecruiters()).map((r) => companyKeys(r.company));
    const known = (company) => {
      const keys = companyKeys(company);
      return recruiterKeys.filter((ks) => [...ks].some((k) => keys.has(k))).length;
    };

    const group = () => ({ sent: 0, waiting: 0, replied: 0, calls: 0 });
    const results = { with: group(), without: group() };
    const queue = [];
    for (const row of await this.ledger.listRows()) {
      const outcome = outcomeOf(row);
      const entries = all.get(row.folder)?.sent || [];
      if (!outcome || !(isWorthIt(row) || entries.length)) continue;

      const first = firstMessageDate(entries);
      // A message sent after they had already called didn't bring the call.
      const called = screenDate(row);
      const counts = first && !(called && first > called) ? results.with : results.without;
      counts.sent += 1;
      if (outcome.screen) counts.calls += 1;
      if (!outcome.settled) counts.waiting += 1;
      if (entries.some((e) => isMessage(e) && e.replied)) counts.replied += 1;

      if (row.stage === "applied" && !first && outcome.age !== null && outcome.age <= FRESH_DAYS) {
        queue.push({
          folder: row.folder, company: row.company, role: row.role, score: Number(row.match_score),
          sentDate: outcome.sentDate, people: known(row.company), invited: entries.length > 0,
        });
      }
    }
    queue.sort((a, b) => b.sentDate.localeCompare(a.sentDate) || b.score - a.score || a.folder.localeCompare(b.folder));
    return { score: WAY_IN_SCORE, freshDays: FRESH_DAYS, target: TRIAL_TARGET, results, queue };
  }
}

function screenDate(row) {
  const reached = (row.stageHistory || []).filter((h) => SCREEN_STAGES.includes(h.stage));
  return reached.map((h) => String(h.date || "").slice(0, 10)).filter(Boolean).sort()[0] || null;
}

const bareUrl = (url) => String(url || "").toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "")
  .replace(/^https?:\/\/([a-z]+\.)?linkedin\.com/, "linkedin.com");

// A profile link without its tracking part. Anything that isn't a LinkedIn
// address is refused: the card opens it as a link.
function cleanLinkedIn(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new WayInError(400, "That is not a LinkedIn link");
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) throw new WayInError(400, "That is not a LinkedIn link");
  const clean = `https://www.linkedin.com${url.pathname}`;
  if (clean.length > 400) throw new WayInError(400, "That LinkedIn link is too long");
  return clean;
}
