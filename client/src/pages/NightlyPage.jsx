import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fetchNightly, fetchNightlyReport } from "../api.js";
import { TRACKS } from "../track.js";
import Markdown from "../components/Markdown.jsx";

// What the nightly search (the 11 AM scheduled task) did, night by night:
// which nights it ran, how many drafts it saved, and that night's details.
// Everything comes from files and rows that already exist: no AI call.

const COLORS = { dev: "#2a78d6", it: "#eda100" };
const STATUS = {
  saved: { label: "Saved drafts", className: "text-bg-success" },
  empty: { label: "Ran, nothing saved", className: "text-bg-secondary" },
  stopped: { label: "Stopped", className: "text-bg-danger" },
  missed: { label: "Did not run", className: "text-bg-light border" },
};
const RANGES = [30, 60, 90];

const longDate = (day) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-CA", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const shortDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }) : null);

function StatCard({ icon, label, value, sub, accent }) {
  return (
    <div className="stat-card text-center h-100" style={{ "--stat-accent": accent }}>
      <div className="stat-icon mb-1">{icon}</div>
      <div className="text-muted small">{label}</div>
      <div className="fs-2 fw-semibold">{value}</div>
      {sub && <div className="small text-muted">{sub}</div>}
    </div>
  );
}

function RunCalendar({ runs, selected, onSelect }) {
  return (
    <div className="d-flex flex-wrap gap-1">
      {runs.map((r) => {
        const total = r.saved.dev + r.saved.it;
        const bg =
          r.status === "saved" ? "var(--bs-success)" : r.status === "stopped" ? "var(--bs-danger)" : r.status === "empty" ? "var(--bs-secondary-bg)" : "transparent";
        return (
          <button
            key={r.date}
            type="button"
            onClick={() => onSelect(r.date)}
            title={`${longDate(r.date)} · ${STATUS[r.status].label}${total ? ` · ${total} saved` : ""}`}
            className="btn p-0 d-flex flex-column align-items-center justify-content-center"
            style={{
              width: 38,
              height: 42,
              fontSize: 11,
              lineHeight: 1.1,
              background: bg,
              color: r.status === "saved" || r.status === "stopped" ? "#fff" : "var(--bs-body-color)",
              border: r.status === "missed" ? "1px dashed var(--bs-border-color)" : "1px solid transparent",
              outline: r.date === selected ? "2px solid var(--bs-primary)" : "none",
              outlineOffset: 1,
            }}
          >
            <span className="opacity-75">{shortDate(r.date).split(" ")[0]}</span>
            <span className="fw-semibold">{Number(r.date.slice(8))}</span>
          </button>
        );
      })}
    </div>
  );
}

function SavedChart({ runs, selected, onSelect }) {
  const max = Math.max(1, ...runs.map((r) => r.saved.dev + r.saved.it));
  const height = 140;
  return (
    <div className="viz-root">
      <div className="d-flex align-items-end gap-1" style={{ height: height + 20 }}>
        {runs.map((r) => {
          const total = r.saved.dev + r.saved.it;
          return (
            <button
              key={r.date}
              type="button"
              onClick={() => onSelect(r.date)}
              title={`${shortDate(r.date)}: ${r.saved.dev} developer, ${r.saved.it} IT`}
              className="btn p-0 border-0 d-flex flex-column justify-content-end align-items-stretch flex-fill"
              style={{ height: height + 20, minWidth: 6, opacity: selected && r.date !== selected ? 0.55 : 1 }}
            >
              <span className="small text-center" style={{ fontSize: 10, color: "var(--text-muted)" }}>{total || ""}</span>
              <span style={{ height: (r.saved.it / max) * height, background: COLORS.it, borderRadius: "3px 3px 0 0" }} />
              <span
                style={{
                  height: (r.saved.dev / max) * height,
                  background: COLORS.dev,
                  borderRadius: r.saved.it ? 0 : "3px 3px 0 0",
                }}
              />
              <span style={{ height: 2, background: r.ran ? "var(--baseline)" : "transparent" }} />
            </button>
          );
        })}
      </div>
      <div className="d-flex justify-content-between small mt-1" style={{ color: "var(--text-muted)" }}>
        <span>{shortDate(runs[0].date)}</span>
        <span>
          <span className="me-3"><span className="d-inline-block me-1" style={{ width: 10, height: 10, background: COLORS.dev }} />Developer</span>
          <span><span className="d-inline-block me-1" style={{ width: 10, height: 10, background: COLORS.it }} />IT Support</span>
        </span>
        <span>{shortDate(runs.at(-1).date)}</span>
      </div>
    </div>
  );
}

// Keyed by date, so picking another night starts with the report closed.
function NightDetail({ run }) {
  const [report, setReport] = useState(undefined); // undefined = not asked yet, null = none
  const [showReport, setShowReport] = useState(false);
  const [error, setError] = useState(null);

  const openReport = () => {
    setShowReport((v) => !v);
    if (report === undefined) fetchNightlyReport(run.date).then((r) => setReport(r?.markdown ?? null)).catch((e) => setError(e.message));
  };

  const s = run.summary;
  return (
    <div className="card mb-4">
      <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
        <span className="fw-semibold">{longDate(run.date)}</span>
        <span className={`badge ${STATUS[run.status].className}`}>{STATUS[run.status].label}</span>
      </div>
      <div className="card-body">
        {!run.ran ? (
          <p className="text-muted mb-0">
            No report, summary or saved draft for this day. The computer may have been off, the app closed, or the
            task waiting for an answer.
          </p>
        ) : (
          <>
            <div className="d-flex flex-wrap gap-2 mb-3 small">
              <span className="badge rounded-pill text-bg-light border">{TRACKS.dev.icon} {run.saved.dev} developer saved</span>
              <span className="badge rounded-pill text-bg-light border">{TRACKS.it.icon} {run.saved.it} IT saved</span>
              {run.postingsRead > 0 && (
                <span className="badge rounded-pill text-bg-light border">📄 {run.postingsRead} posting texts kept</span>
              )}
              {s?.startedAt && (
                <span className="badge rounded-pill text-bg-light border">
                  🕚 {time(s.startedAt)}{s.finishedAt ? ` – ${time(s.finishedAt)}` : ""}
                </span>
              )}
              {s?.linkedinLoggedIn === false && <span className="badge rounded-pill text-bg-warning">LinkedIn was signed out</span>}
            </div>

            {s?.stopReason && <div className="alert alert-danger py-2 small">Stopped: {s.stopReason}</div>}
            {s?.note && <p className="small">{s.note}</p>}

            {s && (
              <div className="row g-2 mb-3 small">
                {[
                  ["Read", s.read],
                  ["Saved", s.saved],
                  ["Below the line", s.belowThreshold],
                ].map(([label, v]) => (
                  <div key={label} className="col-4">
                    <div className="border rounded p-2 text-center">
                      <div className="text-muted">{label}</div>
                      <div className="fw-semibold">{v.dev} dev · {v.it} IT</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {run.rows.length > 0 && (
              <div className="table-responsive mb-3">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>Location</th>
                      <th>Source</th>
                      <th className="text-end text-nowrap">Estimate</th>
                      <th className="text-nowrap">Stage now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.rows.map((r) => (
                      <tr key={r.folder}>
                        <td>
                          <span className="me-1">{TRACKS[r.track]?.icon}</span>
                          <Link to={`/applications/${encodeURIComponent(r.folder)}`}>{r.company}</Link>
                          <div className="small text-muted">{r.role}</div>
                        </td>
                        <td className="small">{r.location}</td>
                        <td className="small">{r.source}</td>
                        <td className="text-end fw-semibold">{r.score ?? "–"}</td>
                        <td className="small text-capitalize">{r.stage.replace(/_/g, " ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {s?.searches?.length > 0 && (
              <details className="mb-3">
                <summary className="small fw-semibold">Searches ({s.searches.length})</summary>
                <div className="table-responsive mt-2">
                  <table className="table table-sm small mb-0">
                    <thead>
                      <tr><th>Site</th><th>Query</th><th className="text-end">Results</th><th className="text-end">New</th><th className="text-end">Saved</th></tr>
                    </thead>
                    <tbody>
                      {s.searches.map((x, i) => (
                        <tr key={i}>
                          <td>{x.site}</td>
                          <td>{x.query}</td>
                          <td className="text-end">{x.results ?? "–"}</td>
                          <td className="text-end">{x.fresh ?? "–"}</td>
                          <td className="text-end">{x.saved ?? "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            {run.hasReport && (
              <>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={openReport}>
                  {showReport ? "Hide the full report" : "Show the full report"}
                </button>
                {showReport && (
                  <div className="border rounded p-3 mt-2 small">
                    {error ? (
                      <div className="text-danger">{error}</div>
                    ) : report === undefined ? (
                      <div className="text-muted">Loading…</div>
                    ) : report === null ? (
                      <div className="text-muted">The report file is gone.</div>
                    ) : (
                      <Markdown text={report} />
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function NightlyPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    setData(null);
    fetchNightly(days)
      .then((d) => {
        setData(d);
        setSelected((cur) => cur || d.runs.find((r) => r.ran)?.date || d.runs[0]?.date || null);
      })
      .catch((e) => setError(e.message));
  }, [days]);

  // The API lists newest first; the calendar and chart read left to right.
  const chrono = useMemo(() => (data ? [...data.runs].reverse() : []), [data]);
  const run = data?.runs.find((r) => r.date === selected);

  if (error) return <div className="alert alert-danger">{error}</div>;

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h2 className="h4 mb-0">🌙 Nightly search</h2>
        <div className="d-flex gap-2">
        <Link to="/nightly/settings" className="btn btn-sm btn-outline-primary">⚙️ Search settings</Link>
        <div className="btn-group btn-group-sm">
          {RANGES.map((n) => (
            <button
              key={n}
              type="button"
              className={`btn ${n === days ? "btn-secondary" : "btn-outline-secondary"}`}
              onClick={() => setDays(n)}
            >
              {n} days
            </button>
          ))}
        </div>
        </div>
      </div>
      <p className="text-muted small mb-4">
        Runs every day at 11 AM. It reads public postings, scores them against the truth bank (no API cost), and saves
        the ones above the line here as drafts with a 🌙 estimate.
      </p>

      {!data ? (
        <div className="text-muted">Loading…</div>
      ) : (
        <>
          <div className="row g-3 mb-4">
            <div className="col-6 col-md-3">
              <StatCard icon="📅" label="Nights it ran" value={`${data.totals.ran}/${data.totals.days}`} sub={`${data.totals.missed} missed`} accent="#2a78d6" />
            </div>
            <div className="col-6 col-md-3">
              <StatCard icon="📥" label="Drafts saved" value={data.totals.saved} sub={`${data.totals.savedDev} dev · ${data.totals.savedIt} IT`} accent="#1baf7a" />
            </div>
            <div className="col-6 col-md-3">
              <StatCard icon="⚖️" label="Per run" value={data.totals.perRun} sub="drafts on nights it ran" accent="#eda100" />
            </div>
            <div className="col-6 col-md-3">
              <StatCard
                icon="🎯"
                label="Best estimate"
                value={data.totals.bestScore ?? "–"}
                sub={data.totals.averageScore !== null ? `average ${data.totals.averageScore}` : null}
                accent="#8e5bd8"
              />
            </div>
          </div>

          <div className="card mb-4">
            <div className="card-header d-flex flex-wrap justify-content-between gap-2">
              <span>Run calendar</span>
              <span className="small d-flex flex-wrap gap-2">
                {Object.entries(STATUS).map(([k, v]) => (
                  <span key={k} className={`badge ${v.className}`}>{v.label}</span>
                ))}
              </span>
            </div>
            <div className="card-body">
              <RunCalendar runs={chrono} selected={selected} onSelect={setSelected} />
            </div>
          </div>

          <div className="card mb-4">
            <div className="card-header">Drafts saved per night</div>
            <div className="card-body">
              <SavedChart runs={chrono} selected={selected} onSelect={setSelected} />
            </div>
          </div>

          {run && <NightDetail key={run.date} run={run} />}
        </>
      )}
    </div>
  );
}
