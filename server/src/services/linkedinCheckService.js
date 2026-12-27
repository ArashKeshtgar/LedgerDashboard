// The weekly look at LinkedIn. LinkedIn doesn't tell this app who accepted an
// invite or who wrote to you, so once a week it asks: open your Connections and
// your messages, tick the ones you see. The last look is kept as
// daily/linkedin_check.json: { date, accepted, wrote }.
import { mkdirSync, readFileSync } from "fs";
import path from "path";
import { writeFileAtomic } from "../csv.js";
import { linkedinCheck } from "../recruiterNext.js";
import { todayISO } from "../text.js";

export const CHECK_FILE = "linkedin_check.json";

const person = ({ id, name, title, company, linkedin_url, connect_sent, connect_accepted, followup_sent }) =>
  ({ id, name, title, company, linkedin_url, connect_sent, connect_accepted, followup_sent });

export class LinkedInCheckService {
  constructor({ store, dailyDir }) {
    this.store = store;
    this.dailyDir = dailyDir;
  }

  #lastChecked() {
    try {
      const { date } = JSON.parse(readFileSync(path.join(this.dailyDir, CHECK_FILE), "utf-8"));
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
    } catch {
      return ""; // never checked, or a broken file: just ask again
    }
  }

  // GET /api/recruiters/linkedin-check
  async view() {
    const { invited, connected, ...rest } =
      linkedinCheck(await this.store.listRecruiters(), todayISO(), this.#lastChecked());
    return { ...rest, invited: invited.map(person), connected: connected.map(person) };
  }

  // POST - who accepted and who wrote; everyone else stays as they are, and so
  // does someone no longer on the list (ticked in another tab).
  async save({ accepted = [], wrote = [] }) {
    const today = todayISO();
    const { invited, connected } = await this.view();
    const newlyAccepted = invited.filter((r) => accepted.includes(r.id));
    const newlyWrote = connected.filter((r) => wrote.includes(r.id));
    for (const r of newlyAccepted) await this.store.setRecruiterDate(r.id, "connect_accepted", today);
    for (const r of newlyWrote) await this.store.setRecruiterDate(r.id, "replied", today);
    const counts = { accepted: newlyAccepted.length, wrote: newlyWrote.length };
    mkdirSync(this.dailyDir, { recursive: true });
    writeFileAtomic(path.join(this.dailyDir, CHECK_FILE), JSON.stringify({ date: today, ...counts }, null, 2) + "\n");
    return { ...(await this.view()), ...counts };
  }
}
