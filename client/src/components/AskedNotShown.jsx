import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fetchPostingChecks } from "../api.js";

const PERIODS = [
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
  { days: null, label: "All" },
];
const SHOWN = 15;

function since(days) {
  if (days === null) return "";
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
}

// Skills postings name that the résumés built for them don't show. The gaps
// below are Claude's judgement; this only compares names, so a skill here
// may simply never have been written down. Read when opened: the first time
// after a restart the server goes through every résumé PDF.
export default function AskedNotShown() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [days, setDays] = useState(30);
  const [expanded, setExpanded] = useState(null);
  const [all, setAll] = useState(false);

  function toggle() {
    setOpen(!open);
    if (open || data) return;
    setError(null);
    fetchPostingChecks().then(setData).catch((e) => setError(e.message));
  }

  const { rows, checked } = useMemo(() => {
    const from = since(days);
    const apps = (data?.applications || []).filter((a) => a.date >= from);
    const byName = new Map();
    for (const app of apps) {
      for (const m of app.missing) {
        const row = byName.get(m.name) || { name: m.name, postings: [], required: 0, inBank: 0 };
        row.postings.push({ ...app, ...m });
        if (!m.nice) row.required++;
        if (m.status !== "absent") row.inBank++;
        byName.set(m.name, row);
      }
    }
    return {
      checked: apps.length,
      rows: [...byName.values()].sort((a, b) => b.postings.length - a.postings.length || a.name.localeCompare(b.name)),
    };
  }, [data, days]);

  return (
    <div className="card mb-3">
      <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
        <button type="button" className="btn btn-link p-0 text-start text-decoration-none text-reset" aria-expanded={open} onClick={toggle}>
          {open ? "▾" : "▸"} Postings ask for it, the résumé doesn't show it
        </button>
        {open && data && (
          <div className="btn-group btn-group-sm" role="group" aria-label="Period">
            {PERIODS.map((p) => (
              <button key={p.label} type="button" aria-pressed={days === p.days} className={`btn ${days === p.days ? "btn-dark" : "btn-outline-secondary"}`} onClick={() => setDays(p.days)}>
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div className="card-body">
          {error && <div className="alert alert-danger mb-0">{error}</div>}
          {!error && !data && <div className="text-muted">Reading every résumé PDF… about 20 seconds the first time.</div>}
          {data && (
            <>
              <p className="small text-muted">
                {checked} built résumés compared with their postings, by skill name only.
                If you have done it, add a fact in the <Link to="/truth">Truth Bank</Link>. If not, leave it out.
                {data.unread > 0 && ` ${data.unread} PDF(s) could not be read.`}
              </p>
              {rows.length === 0 && <div className="text-muted">Nothing missing in this period.</div>}
              {rows.length > 0 && (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead>
                      <tr><th>Skill</th><th className="text-end">Postings</th><th className="text-end">Required</th><th>In your Truth Bank</th></tr>
                    </thead>
                    <tbody>
                      {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
                        <tr key={r.name}>
                          <td>
                            <button type="button" className="btn btn-link btn-sm p-0 text-start" aria-expanded={expanded === r.name} onClick={() => setExpanded(expanded === r.name ? null : r.name)}>
                              {r.name}
                            </button>
                            {expanded === r.name && (
                              <ul className="small mb-0 mt-1">
                                {r.postings.map((p) => (
                                  <li key={p.folder}>
                                    <Link to={`/applications/${encodeURIComponent(p.folder)}`}>{p.company} — {p.role}</Link>{" "}
                                    <span className="text-muted">({p.stage}{p.nice ? ", nice to have" : ""})</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="text-end">{r.postings.length}</td>
                          <td className="text-end">{r.required}</td>
                          <td>
                            {r.inBank > 0
                              ? <span className="badge text-bg-warning">Yes</span>
                              : <span className="badge text-bg-light border">No</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {rows.length > SHOWN && (
                <button type="button" className="btn btn-link btn-sm px-0" onClick={() => setAll(!all)}>
                  {all ? `Show the top ${SHOWN}` : `Show all ${rows.length}`}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
