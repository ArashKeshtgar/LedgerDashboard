import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchLinkedInCheck, fetchApplications, fetchMotivation } from "../api.js";

// One line a day, chosen by date on the server so it doesn't reshuffle
// on every page load. ‹ › browse the other lines without changing
// tomorrow's; a small strip under it turns the day's to-dos into numbers.
// Shown in English: each line's `en`, or its original `text` (Persian, so
// right-to-left) when a line has no English yet.

const DATE = new Intl.DateTimeFormat("en-CA", { weekday: "long", day: "numeric", month: "long" });

// Collapsing hides the card for the rest of today only.
const HIDDEN_KEY = "dailyLineHiddenOn";
const todayKey = () => new Date().toDateString();
function readHidden() {
  try { return localStorage.getItem(HIDDEN_KEY) === todayKey(); } catch { return false; }
}
function writeHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(HIDDEN_KEY, todayKey());
    else localStorage.removeItem(HIDDEN_KEY);
  } catch { /* storage blocked — just don't remember */ }
}

function todayCounts(rows) {
  const open = rows.filter((r) => !r.isTerminal);
  return {
    // next_action is written in Persian by the engine, so these match Persian words.
    awaiting: open.filter((r) => r.stage === "draft" && /منتظر تأیید/.test(r.next_action || "")).length,
    ready: open.filter((r) => r.stage === "draft" && /آماده/.test(r.next_action || "")).length,
    followups: open.filter((r) => r.needsFollowup).length,
  };
}

export default function DailyLine() {
  const [quote, setQuote] = useState(null);
  const [shift, setShift] = useState(0);
  const [counts, setCounts] = useState(null);
  const [linkedin, setLinkedin] = useState(null);
  const [hidden, setHidden] = useState(readHidden);

  useEffect(() => {
    fetchMotivation(shift).then(setQuote).catch(() => {});
  }, [shift]);

  useEffect(() => {
    fetchApplications()
      .then((rows) => setCounts(todayCounts(Array.isArray(rows) ? rows : rows.rows || [])))
      .catch(() => {});
  }, []);

  // Asked again when something changes on the Recruiters page, so the
  // reminder goes away without a reload.
  useEffect(() => {
    const load = () => fetchLinkedInCheck().then(setLinkedin).catch(() => {});
    load();
    window.addEventListener("recruiters-changed", load);
    return () => window.removeEventListener("recruiters-changed", load);
  }, []);

  if (!quote || !quote.text) return null;

  const toggle = () => {
    writeHidden(!hidden);
    setHidden(!hidden);
  };

  if (hidden) {
    return (
      <div className="daily-line-collapsed">
        <button type="button" onClick={toggle}>✨ Line of the day</button>
      </div>
    );
  }

  const chips = counts
    ? [
        counts.awaiting > 0 && `⏳ ${counts.awaiting} ${counts.awaiting === 1 ? "package waits" : "packages wait"} for your approval`,
        counts.ready > 0 && `📤 ${counts.ready} ${counts.ready === 1 ? "package" : "packages"} ready to send`,
        counts.followups > 0 && `🔁 ${counts.followups} ${counts.followups === 1 ? "follow-up" : "follow-ups"} due`,
      ].filter(Boolean)
    : [];

  return (
    <section className="daily-line" aria-label="Line of the day">
      <header className="daily-line-head">
        <span className="daily-line-title">✨ Line of the day</span>
        <span className="daily-line-date">{DATE.format(new Date())}</span>
        <span className="daily-line-tools">
          <button type="button" title="Previous line" onClick={() => setShift((s) => s - 1)}>‹</button>
          <span className="daily-line-count">
            {quote.index + 1} / {quote.total}
          </span>
          <button type="button" title="Next line" onClick={() => setShift((s) => s + 1)}>›</button>
          {shift !== 0 && (
            <button type="button" className="daily-line-today" onClick={() => setShift(0)}>Today</button>
          )}
          <button type="button" title="Hide until tomorrow" onClick={toggle}>✕</button>
        </span>
      </header>

      {quote.en ? (
        <blockquote className="daily-line-text" lang="en">{quote.en}</blockquote>
      ) : (
        <blockquote className="daily-line-text daily-line-text-fa" dir="rtl" lang="fa">{quote.text}</blockquote>
      )}
      {quote.mine && <div className="daily-line-by">— your own words</div>}

      {counts && (
        <footer className="daily-line-chips">
          {chips.map((c) => <span key={c} className="daily-line-chip">{c}</span>)}
          {linkedin?.toAnswer > 0 && (
            <Link to="/recruiters" className="daily-line-chip">
              ✉️ {linkedin.toAnswer} {linkedin.toAnswer === 1 ? "person" : "people"} waiting for your answer
            </Link>
          )}
          {linkedin?.due && (
            <Link to="/recruiters" className="daily-line-chip">🔄 Check LinkedIn: who accepted, who wrote?</Link>
          )}
          {chips.length === 0 && !linkedin?.due && !linkedin?.toAnswer && (
            <span className="daily-line-chip daily-line-chip-calm">✅ Nothing overdue today</span>
          )}
        </footer>
      )}
    </section>
  );
}
