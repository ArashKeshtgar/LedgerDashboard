// "Way in": reaching a person at the company, for the postings worth the
// effort. Rules only, no I/O — see services/wayInService.js.
import { companyKey } from "../recruiterCandidates.js";
import { tokenize } from "../similar.js";

export const WAY_IN_SCORE = 80;    // only postings that score this or more
export const FRESH_DAYS = 21;      // older than this, a first message is late
export const TRIAL_TARGET = 20;    // messages before the result says anything
export const NOTE_LIMIT = 200;     // LinkedIn, free account
export const NOTES_PER_MONTH = 5;  // LinkedIn, free account (its help pages say 3 or 5)
const EXAMPLE_LIMIT = 280;         // a longer bullet reads like a résumé, not a message
const EXAMPLES = 5;

// How you wrote to them. `stamps` is the date it sets on the Recruiters list.
// A plain invite says nothing about the job, so it isn't counted as a message.
export const CHANNELS = {
  invite: { label: "Invite without a note", stamps: "connect_sent", message: false },
  note: { label: "Invite with a note", stamps: "connect_sent", message: true },
  message: { label: "LinkedIn message", stamps: "followup_sent", message: true },
  email: { label: "Email", stamps: "followup_sent", message: true },
  followup: { label: "Follow-up", stamps: "followup_sent", message: true },
};

// Who they are, stored as `source` on the Recruiters list.
export const PERSON_KINDS = {
  manager: "Team lead / manager",
  inhouse: "Company recruiter",
  referral: "Someone on the team",
  agency: "Agency recruiter",
};

const withoutParens = (s) => String(s || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();

// The name people use for it: "Umbra Inc." is Umbra on a profile, so
// a quoted search for the legal name would miss everyone.
const everydayName = (company) => {
  const name = withoutParens(company);
  return name.replace(/[,\s]+(inc|incorporated|ltd|limited|corp|corporation|llc|llp|lp)\.?$/i, "") || name;
};

// "Acme Bank of Canada (Acme Mortgage Corporation)" is also "Acme Bank of Canada"
// and "Acme Mortgage Corporation".
export function companyKeys(name) {
  const inside = [...String(name || "").matchAll(/\(([^)]*)\)/g)].flatMap((m) => m[1].split("/"));
  return new Set([name, withoutParens(name), ...inside].map(companyKey).filter(Boolean));
}

export function sameCompany(a, b) {
  const keys = companyKeys(a);
  return [...companyKeys(b)].some((k) => keys.has(k));
}

export function isWorthIt(row) {
  return row.match_score !== "" && row.match_score != null && Number(row.match_score) >= WAY_IN_SCORE;
}

// LinkedIn people searches for the three kinds of person, best first.
export function peopleSearches(row) {
  const company = everydayName(row.company);
  const it = row.track === "it";
  const agency = /agency|staffing/i.test(row.poster_type || "");
  const search = (kind, words, label) => ({
    kind,
    label,
    url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`"${company}" ${words}`)}`,
  });
  if (agency) return [search("agency", "recruiter", "Their recruiter")];
  return [
    search("manager", it ? "IT manager" : "software development manager", it ? "The IT manager" : "The development manager"),
    search("inhouse", "talent acquisition", "Their recruiter"),
    search("referral", it ? "IT support" : "software developer", "Someone doing the same job"),
  ];
}

// The résumé bullets already checked for this posting, the ones closest to it
// first — so the message can quote real work without another Claude call.
export function relevantExamples(bullets, postingText) {
  const wanted = new Set(tokenize(postingText || ""));
  const ranked = (Array.isArray(bullets) ? bullets : [])
    .filter((b) => typeof b?.text === "string" && b.text.trim() && b.text.length <= EXAMPLE_LIMIT)
    .map((b) => ({
      fact_id: b.fact_id,
      text: b.text.trim(),
      shared: [...new Set(tokenize(b.text))].filter((t) => wanted.has(t)),
    }))
    .sort((a, b) => b.shared.length - a.shared.length || a.text.length - b.text.length);
  const matching = ranked.filter((b) => b.shared.length);
  return (matching.length ? matching : ranked).slice(0, EXAMPLES);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];

function appliedPhrase(sentDate, today) {
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${sentDate}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(days)) return { did: "applied", when: "" };
  if (days <= 3) return { did: "just applied", when: "" };
  const [, month, day] = sentDate.split("-").map(Number);
  return { did: "applied", when: ` on ${MONTHS[month - 1]} ${day}` };
}

// Drafts to edit and send by hand. `example` may be null (no built résumé).
export function draftMessages({ row, person, example, me, sentDate, today }) {
  const first = String(person.name || "").trim().split(/\s+/)[0] || "there";
  const role = withoutParens(row.role);
  const company = everydayName(row.company);
  const { did, when } = appliedPhrase(sentDate, today);
  const kind = person.source;
  const agency = kind === "agency";
  const theRole = agency ? `the ${role} role you posted` : `the ${role} role at ${company}`;
  const sign = me ? `\n${me}` : "";
  const proof = example ? `\n\nOne example from my work that fits it: ${example}` : "";

  // The longest version that still fits LinkedIn's limit.
  const thanks = me ? ` Thanks, ${me.split(/\s+/)[0]}` : " Thanks!";
  const note = [
    `Hi ${first}, I ${did} for ${theRole}. I'd be glad to tell you more about my work. If it isn't your area, could you point me to the right person?${thanks}`,
    `Hi ${first}, I ${did} for ${theRole} and I'd be glad to tell you more about my work.${thanks}`,
    `Hi ${first}, I ${did} for ${theRole}. I'd be glad to connect.${thanks}`,
    `Hi ${first}, I ${did} for a role at ${company} and I'd be glad to connect.${thanks}`,
  ].find((t) => t.length <= NOTE_LIMIT) || `Hi ${first}, I'd be glad to connect.${thanks}`;

  const message = {
    referral:
      `Hi ${first},\n\nI saw that you work at ${company}. I ${did} for the ${role} role there${when}.${proof}\n\n` +
      "Would you have 15 minutes for a quick call? I'd like to hear what the work is like and what the team looks for.\n\n" +
      `Thanks either way,${sign}`,
    manager:
      `Hi ${first},\n\nI ${did} for ${theRole}${when}, and it looks close to your team.${proof}\n\n` +
      "If you're involved in this role, I'd be glad to tell you more in a short call. If not, could you point me to the right person?\n\n" +
      `Thank you,${sign}`,
  }[kind] ||
    `Hi ${first},\n\nI ${did} for ${theRole}${when} and wanted to make sure my application reached you.${proof}\n\n` +
    `If it helps, I'm happy to do a quick call.\n\nThank you,${sign}`;

  const followup =
    `Hi ${first},\n\nI'm following up on my message about ${theRole}. I'm still very interested. ` +
    `If someone else looks after it, could you tell me who?\n\nThank you,${sign}`;

  return { note, message, followup };
}

// The step to offer now, from the person's place on the Recruiters list, or
// null while there is nothing to do but wait.
export function suggestedChannel(person, notesLeft, today) {
  switch (person.next?.step) {
    case "connect": return notesLeft > 0 ? "note" : "invite";
    case "first_message": return "message";
    case "followup": return person.next.due <= today ? "followup" : null;
    default: return null; // waiting for them to accept, they never did, or they replied
  }
}

export const isMessage = (entry) => !!CHANNELS[entry.channel]?.message;

// First message that counts, by date.
export function firstMessageDate(entries) {
  return entries.filter(isMessage).map((e) => e.date).sort()[0] || null;
}
