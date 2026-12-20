// The nightly search (a scheduled Claude task, 11 AM) leaves three things
// behind for each run:
//   daily/YYYY-MM-DD.md         the report (Persian, free-form)
//   daily/YYYY-MM-DD.json       a short English summary (from 2026-12-21 on)
//   daily/YYYY-MM-DD_postings/  the posting texts it read
// and the drafts it saved, which carry "🌙" in their notes. The page is built
// from these files and rows only: no model call, nothing written.
import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPORT_RE = /^(\d{4}-\d{2}-\d{2})\.md$/;
const SUMMARY_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const POSTINGS_RE = /^(\d{4}-\d{2}-\d{2})_postings$/;
const NIGHTLY_MARK = "🌙";

export const isNightlyDate = (s) => typeof s === "string" && DATE_RE.test(s);

const trackOf = (row) => row.track || (row.variant === "itsupport" ? "it" : "dev");
const toScore = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// What exists on disk for each date.
function scanDaily(dailyDir) {
  const files = new Map();
  const entry = (date) => {
    if (!files.has(date)) files.set(date, { report: false, summary: null, postings: 0 });
    return files.get(date);
  };
  if (!existsSync(dailyDir)) return files;
  for (const d of readdirSync(dailyDir, { withFileTypes: true })) {
    let m;
    if (d.isFile() && (m = REPORT_RE.exec(d.name))) entry(m[1]).report = true;
    else if (d.isFile() && (m = SUMMARY_RE.exec(d.name))) entry(m[1]).summary = readJson(path.join(dailyDir, d.name));
    else if (d.isDirectory() && (m = POSTINGS_RE.exec(d.name))) {
      entry(m[1]).postings = readdirSync(path.join(dailyDir, d.name)).filter((f) => f.endsWith(".txt")).length;
    }
  }
  return files;
}

// Only the fields the page shows from the task's summary; anything else in
// the file is ignored so a malformed one can't break the page.
function cleanSummary(s) {
  if (!s || typeof s !== "object") return null;
  const pair = (o) => ({ dev: toScore(o?.dev) ?? 0, it: toScore(o?.it) ?? 0 });
  return {
    status: ["ok", "partial", "stopped"].includes(s.status) ? s.status : "ok",
    startedAt: typeof s.started_at === "string" ? s.started_at : null,
    finishedAt: typeof s.finished_at === "string" ? s.finished_at : null,
    stopReason: typeof s.stop_reason === "string" ? s.stop_reason : "",
    linkedinLoggedIn: typeof s.linkedin_logged_in === "boolean" ? s.linkedin_logged_in : null,
    read: pair(s.read),
    saved: pair(s.saved),
    belowThreshold: pair(s.below_threshold),
    searches: Array.isArray(s.searches)
      ? s.searches
          .filter((x) => x && typeof x.site === "string")
          .map((x) => ({
            site: x.site,
            query: typeof x.query === "string" ? x.query : "",
            results: toScore(x.results),
            fresh: toScore(x.new),
            saved: toScore(x.saved),
          }))
      : [],
    note: typeof s.note === "string" ? s.note : "",
  };
}

// One entry per day of the window, newest first. A day "ran" when it has a
// report, a summary or saved drafts; otherwise it is a gap in the schedule.
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function nightlyRuns(dailyDir, rows, { days = 30, today = localToday() } = {}) {
  const files = scanDaily(dailyDir);
  const saved = new Map();
  for (const r of rows) {
    if (!String(r.notes || "").includes(NIGHTLY_MARK) || !isNightlyDate(r.date)) continue;
    if (!saved.has(r.date)) saved.set(r.date, []);
    saved.get(r.date).push({
      folder: r.folder,
      company: r.company,
      role: r.role,
      location: r.location || "",
      source: r.source || "",
      track: trackOf(r),
      score: toScore(r.match_score),
      stage: r.stage || "",
    });
  }

  const out = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, -i);
    const f = files.get(date) || { report: false, summary: null, postings: 0 };
    const list = (saved.get(date) || []).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    const summary = cleanSummary(f.summary);
    const ran = f.report || Boolean(summary) || list.length > 0;
    out.push({
      date,
      ran,
      status: !ran ? "missed" : summary?.status === "stopped" ? "stopped" : list.length ? "saved" : "empty",
      hasReport: f.report,
      postingsRead: f.postings,
      saved: {
        dev: list.filter((x) => x.track === "dev").length,
        it: list.filter((x) => x.track === "it").length,
      },
      best: list[0] ? { company: list[0].company, score: list[0].score } : null,
      rows: list,
      summary,
    });
  }
  return out;
}

export function nightlyTotals(runs) {
  const ran = runs.filter((r) => r.ran);
  const saved = ran.reduce((s, r) => s + r.saved.dev + r.saved.it, 0);
  const scores = ran.flatMap((r) => r.rows.map((x) => x.score)).filter((s) => s !== null);
  return {
    days: runs.length,
    ran: ran.length,
    missed: runs.length - ran.length,
    saved,
    savedDev: ran.reduce((s, r) => s + r.saved.dev, 0),
    savedIt: ran.reduce((s, r) => s + r.saved.it, 0),
    perRun: ran.length ? Math.round((saved / ran.length) * 10) / 10 : 0,
    bestScore: scores.length ? Math.max(...scores) : null,
    averageScore: scores.length ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length) : null,
  };
}

export function readNightlyReport(dailyDir, date) {
  if (!isNightlyDate(date)) return null;
  const file = path.join(dailyDir, `${date}.md`);
  return existsSync(file) ? readFileSync(file, "utf-8") : null;
}
