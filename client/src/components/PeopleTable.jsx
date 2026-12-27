import { useState } from "react";

// Where each person stands, from the server's next step (recruiterNext.js),
// in the order they need you.
const STATUSES = [
  { key: "answer", steps: ["answer"], icon: "✉️", label: "Wrote to you", hint: "Your turn: answer them", color: "#d03b3b" },
  { key: "write", steps: ["first_message"], icon: "🤝", label: "Accepted", hint: "You haven't written yet", color: "#0ca30c" },
  { key: "waiting", steps: ["followup"], icon: "💬", label: "You wrote", hint: "No answer yet", color: "#d98a00" },
  { key: "talking", steps: ["checkin"], icon: "✅", label: "In touch", hint: "You both wrote", color: "#2a78d6" },
  { key: "invited", steps: ["wait_accept", "stale"], icon: "⏳", label: "Invited", hint: "Not accepted yet", color: "#5f5d58" },
  { key: "new", steps: ["connect"], icon: "📇", label: "Not invited", hint: "On your list only", color: "#7d7b75" },
];
const statusIndex = (r) => STATUSES.findIndex((s) => s.steps.includes(r.next?.step));

// What happened, one switch each. Pressing sets today's date, or clears it.
const MARKS = [
  { field: "connect_sent", on: "You invited", off: "You invited?" },
  { field: "connect_accepted", on: "They accepted", off: "They accepted?" },
  { field: "followup_sent", on: "You wrote", off: "You wrote?" },
  { field: "replied", on: "They wrote", off: "They wrote?" },
];

export default function PeopleTable({ rows, busyId, onMark, CopyButton }) {
  const [filter, setFilter] = useState(null);
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  const q = query.trim().toLowerCase();
  const visible = rows
    .filter((r) => !filter || STATUSES[statusIndex(r)]?.key === filter)
    .filter((r) => !q || `${r.name} ${r.company} ${r.title}`.toLowerCase().includes(q))
    .sort((a, b) => statusIndex(a) - statusIndex(b) || a.name.localeCompare(b.name));

  return (
    <>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <h6 className="text-muted mb-0">Where each person stands</h6>
        <input className="form-control" style={{ maxWidth: 260 }} placeholder="Search…" aria-label="Search people"
          value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      <div className="row g-2 mb-3">
        {STATUSES.map((s) => {
          const n = rows.filter((r) => s.steps.includes(r.next?.step)).length;
          const active = filter === s.key;
          return (
            <div className="col-6 col-md-4 col-xl-2" key={s.key}>
              <button type="button" aria-pressed={active} onClick={() => setFilter(active ? null : s.key)}
                className={`stat-card w-100 h-100 text-start ${active ? "border-primary" : ""}`}
                style={{ "--stat-accent": s.color, padding: "14px" }}>
                <div className="d-flex justify-content-between align-items-baseline">
                  <span className="small fw-semibold">{s.icon} {s.label}</span>
                  <span className="fs-5 fw-semibold">{n}</span>
                </div>
                <div className="small text-muted">{s.hint}</div>
              </button>
            </div>
          );
        })}
      </div>

      <div className="small text-muted mb-2">
        {visible.length} {visible.length === 1 ? "person" : "people"}
        {filter && (
          <button type="button" className="btn btn-sm btn-link py-0" onClick={() => setFilter(null)}>Show everyone</button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="text-muted small mb-4">Nobody here.</div>
      ) : (
        <ul className="list-group mb-4">
          {visible.map((r) => {
            const s = STATUSES[statusIndex(r)] || STATUSES.at(-1);
            const texts = [["Invite note", r.connect_note], ["Message", r.followup_note]].filter(([, t]) => t);
            return (
              <li className="list-group-item" key={r.id}>
                <div className="d-flex flex-wrap align-items-center gap-2">
                  <div className="me-auto">
                    <strong>
                      {r.linkedin_url ? <a href={r.linkedin_url} target="_blank" rel="noreferrer">{r.name}</a> : r.name}
                    </strong>
                    <div className="small text-muted">{[r.title, r.company].filter(Boolean).join(" · ")}</div>
                  </div>
                  <span className="badge rounded-pill" style={{ background: s.color, color: "#fff" }}>
                    {s.icon} {s.label}{s.key === "answer" ? ": answer them" : ""}
                  </span>
                </div>
                <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                  {MARKS.map((m) => (
                    <button key={m.field} type="button" aria-pressed={!!r[m.field]} disabled={busyId === r.id}
                      className={`btn btn-sm ${r[m.field] ? "btn-success" : "btn-outline-secondary"}`}
                      onClick={() => onMark(r, m.field)}>
                      {r[m.field] ? `✓ ${m.on} ${r[m.field]}` : m.off}
                    </button>
                  ))}
                  {texts.length > 0 && (
                    <button type="button" className="btn btn-sm btn-link" onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}>
                      {expandedId === r.id ? "Hide text" : "Show text"}
                    </button>
                  )}
                </div>
                {expandedId === r.id && texts.map(([label, text]) => (
                  <div className="border rounded p-2 mt-2 small" key={label}>
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <strong>{label}</strong>
                      <CopyButton text={text} label="Copy" />
                    </div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{text}</div>
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
