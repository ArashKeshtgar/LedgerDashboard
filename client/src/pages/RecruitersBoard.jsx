import { useEffect, useState } from "react";
import { addRecruiter, fetchRecruiters, updateRecruiterStatus } from "../api.js";
import WayInPanel from "../components/WayInPanel.jsx";

const STAGES = [
  { key: "added", label: "Added", icon: "📇", color: "#898781" },
  { key: "connect_sent", label: "Connect sent", icon: "📨", color: "#2a78d6" },
  { key: "connect_accepted", label: "Accepted", icon: "🤝", color: "#5598e7" },
  { key: "followup_sent", label: "Follow-up sent", icon: "💬", color: "#fab219" },
  { key: "replied", label: "Replied", icon: "✅", color: "#0ca30c" },
];

function Gauge({ label, sent, cap, hardCap }) {
  const pct = Math.min(100, Math.round((sent / cap) * 100));
  const over = sent > cap;
  const barColor = over ? "#d03b3b" : pct >= 80 ? "#fab219" : "#0ca30c";
  return (
    <div className="mb-2">
      <div className="d-flex justify-content-between small text-muted mb-1">
        <span>{label}</span>
        <span>
          {sent} / {cap}
          {hardCap ? <span className="ms-1">(hard cap {hardCap})</span> : null}
        </span>
      </div>
      <div className="progress" style={{ height: 8 }}>
        <div
          className="progress-bar"
          role="progressbar"
          style={{ width: `${pct}%`, backgroundColor: barColor }}
          aria-valuenow={sent}
          aria-valuemin={0}
          aria-valuemax={cap}
        />
      </div>
      {over && (
        <div className="text-danger small mt-1">
          ⚠️ You're over your own limit: don't send more connects today / this week.
        </div>
      )}
    </div>
  );
}

function CopyButton({ text, label }) {
  const [copied, setCopied] = useState(false);
  if (!text) return <span className="text-muted small">—</span>;
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline-secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard may be unavailable — the text is still shown below */
        }
      }}
      title={text}
    >
      {copied ? "✅ Copied" : `📋 ${label}`}
    </button>
  );
}

function StageBadge({ stage }) {
  const s = STAGES.find((x) => x.key === stage) || STAGES[0];
  return (
    <span
      className="badge rounded-pill"
      style={{ background: s.color, color: "#fff" }}
    >
      {s.icon} {s.label}
    </span>
  );
}

const KINDS = [
  { key: "agency", label: "Agency recruiter" },
  { key: "inhouse", label: "In-house recruiter" },
  { key: "manager", label: "Team lead / manager" },
  { key: "referral", label: "Referral contact" },
];

const EMPTY_FORM = { name: "", company: "", title: "", linkedin_url: "", source: "agency", notes: "" };

function AddRecruiterForm({ onAdded }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const { added } = await addRecruiter(form);
      if (added === 0) setMsg("This LinkedIn profile is already on the list.");
      else {
        setForm(EMPTY_FORM);
        setOpen(false);
      }
      onAdded();
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setOpen(true)}>
        ➕ New recruiter
      </button>
    );
  }

  return (
    <form className="card card-body w-100" onSubmit={submit}>
      <div className="row g-2">
        <div className="col-md-3">
          <input className="form-control form-control-sm" placeholder="Name *" required value={form.name} onChange={set("name")} />
        </div>
        <div className="col-md-3">
          <input className="form-control form-control-sm" placeholder="Agency / company" value={form.company} onChange={set("company")} />
        </div>
        <div className="col-md-3">
          <input className="form-control form-control-sm" placeholder="Title (e.g. Technical Recruiter)" value={form.title} onChange={set("title")} />
        </div>
        <div className="col-md-3">
          <select className="form-select form-select-sm" value={form.source} onChange={set("source")}>
            {KINDS.map((k) => (
              <option key={k.key} value={k.key}>{k.label}</option>
            ))}
          </select>
        </div>
        <div className="col-md-6">
          <input className="form-control form-control-sm" placeholder="LinkedIn URL" value={form.linkedin_url} onChange={set("linkedin_url")} />
        </div>
        <div className="col-md-6">
          <input className="form-control form-control-sm" placeholder="Notes (posting no., where you found them, RTR…)" value={form.notes} onChange={set("notes")} />
        </div>
      </div>
      <div className="d-flex gap-2 mt-2 align-items-center">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save</button>
        <button type="button" className="btn btn-sm btn-link" onClick={() => setOpen(false)}>Cancel</button>
        {msg && <span className="small text-danger">{msg}</span>}
      </div>
    </form>
  );
}

function TodayCard({ rows, todayIds, queuedConnects, busyId, onDone }) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const items = todayIds.map((id) => byId.get(id)).filter(Boolean);
  return (
    <div className="card mb-4">
      <div className="card-header d-flex justify-content-between">
        <span>📅 Who to contact today ({items.length})</span>
        {queuedConnects > 0 && (
          <span className="text-muted small">{queuedConnects} more connects queued for the next days</span>
        )}
      </div>
      {items.length === 0 ? (
        <div className="card-body text-muted small">
          Nothing left for today. Add a new recruiter, or apply to an agency posting.
        </div>
      ) : (
        <ul className="list-group list-group-flush">
          {items.map((r) => (
            <li className="list-group-item d-flex flex-wrap gap-2 align-items-center" key={r.id}>
              <div className="me-auto">
                <strong>
                  {r.linkedin_url ? (
                    <a href={r.linkedin_url} target="_blank" rel="noreferrer">{r.name}</a>
                  ) : (
                    r.name
                  )}
                </strong>
                <span className="text-muted small ms-2">{r.company}</span>
                <div className="small">
                  {r.next.label}
                  {r.next.tag && <code className="ms-2">{r.next.tag}</code>}
                  {r.next.overdueDays > 0 && (
                    <span className="badge bg-warning text-dark ms-2">{r.next.overdueDays} {r.next.overdueDays === 1 ? "day" : "days"} overdue</span>
                  )}
                </div>
              </div>
              {r.next.step === "connect" && (
                <span className="small text-muted">Connect → «Send without a note»</span>
              )}
              {r.next.step !== "connect" && (r.followup_note || r.connect_note) && (
                <CopyButton text={r.followup_note || r.connect_note} label="Message" />
              )}
              {r.next.field && (
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  disabled={busyId === r.id}
                  onClick={() => onDone(r, r.next.field)}
                >
                  ✓ Done
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function RecruitersBoard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [warning, setWarning] = useState(null);
  const [query, setQuery] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  function load() {
    fetchRecruiters()
      .then(setData)
      .catch((e) => setError(e.message));
  }

  useEffect(load, []);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!data) return <div className="text-center py-5 text-muted">Loading…</div>;

  const { rows, funnel, daily, weekly, today = [], queuedConnects = 0 } = data;

  // Stamp a stage date with today (never clears) — used by "✓ Done",
  // so a repeat follow-up or check-in just moves the date forward.
  async function handleDone(row, field) {
    setBusyId(row.id);
    setWarning(null);
    try {
      const updated = await updateRecruiterStatus(row.id, field, true);
      if (updated.warning) setWarning(updated.warning);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleMark(row, field) {
    setBusyId(row.id);
    setWarning(null);
    const nextValue = row[field] ? "" : true; // toggle: set today, or clear
    try {
      const updated = await updateRecruiterStatus(row.id, field, nextValue);
      if (updated.warning) setWarning(updated.warning);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const q = query.trim().toLowerCase();
  const visible = rows.filter(
    (r) => !q || `${r.name} ${r.company} ${r.title}`.toLowerCase().includes(q)
  );

  const acceptRate = funnel.connect_sent
    ? Math.round((funnel.connect_accepted / funnel.connect_sent) * 100)
    : 0;

  return (
    <div>
      <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center mb-3">
        <h4 className="mb-0 page-title">Recruiters</h4>
        <AddRecruiterForm onAdded={load} />
      </div>

      {warning && (
        <div className="alert alert-warning py-2 px-3 mb-3" role="alert">
          ⚠️ {warning}
        </div>
      )}

      <WayInPanel />

      <TodayCard rows={rows} todayIds={today} queuedConnects={queuedConnects} busyId={busyId} onDone={handleDone} />

      <div className="row g-3 mb-4">
        {STAGES.map((s) => (
          <div className="col-6 col-md" key={s.key}>
            <div className="stat-card text-center" style={{ "--stat-accent": s.color }}>
              <div className="stat-icon mb-1">{s.icon}</div>
              <div className="text-muted small">{s.label}</div>
              <div className="fs-4 fw-semibold">{funnel[s.key] ?? 0}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="row g-4 mb-4">
        <div className="col-lg-6">
          <div className="card h-100">
            <div className="card-header">Pace (staying under LinkedIn's limits)</div>
            <div className="card-body">
              <Gauge label="Today" sent={daily.sent} cap={daily.cap} />
              <Gauge
                label="This week"
                sent={weekly.sent}
                cap={weekly.cap}
                hardCap={weekly.hardCap}
              />
            </div>
          </div>
        </div>
        <div className="col-lg-6">
          <div className="card h-100">
            <div className="card-header">Accept rate</div>
            <div className="card-body text-center">
              <div className="fs-1 fw-semibold">{acceptRate}%</div>
              <div className="text-muted small">
                {funnel.connect_accepted} of {funnel.connect_sent} connects sent were accepted. A realistic
                rate is 20–30%.
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="text-muted mb-0">Target list ({visible.length})</h6>
        <input
          className="form-control"
          style={{ maxWidth: 260 }}
          placeholder="Search…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <div className="text-muted small">
          The list is empty. Add people in bulk with <code>recruiter_batch.py</code>, or one at a time with
          “➕ New recruiter” at the top of the page.
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table align-middle">
            <thead className="table-light">
              <tr>
                <th>Name</th>
                <th>Company / title</th>
                <th>Status</th>
                <th>Notes</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <>
                  <tr key={r.id}>
                    <td>
                      {r.linkedin_url ? (
                        <a href={r.linkedin_url} target="_blank" rel="noreferrer">
                          {r.name}
                        </a>
                      ) : (
                        r.name
                      )}
                    </td>
                    <td>
                      <div>{r.company}</div>
                      <div className="text-muted small">{r.title}</div>
                    </td>
                    <td>
                      <StageBadge stage={r.stage} />
                      {r.next?.due && (
                        <div className="text-muted small mt-1">
                          {r.next.label} — {r.next.due}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="d-flex gap-2 flex-wrap">
                        <CopyButton text={r.connect_note} label="Connect" />
                        <CopyButton text={r.followup_note} label="Follow-up" />
                        <button
                          type="button"
                          className="btn btn-sm btn-link p-0"
                          onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                        >
                          {expandedId === r.id ? "Hide text" : "Show text"}
                        </button>
                      </div>
                    </td>
                    <td>
                      <div className="d-flex gap-1 flex-wrap">
                        <button
                          type="button"
                          className={`btn btn-sm ${r.connect_sent ? "btn-primary" : "btn-outline-primary"}`}
                          disabled={busyId === r.id}
                          onClick={() => handleMark(r, "connect_sent")}
                        >
                          {r.connect_sent ? `✓ Sent ${r.connect_sent}` : "Mark sent"}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${r.connect_accepted ? "btn-primary" : "btn-outline-secondary"}`}
                          disabled={busyId === r.id || !r.connect_sent}
                          onClick={() => handleMark(r, "connect_accepted")}
                        >
                          {r.connect_accepted ? `✓ Accepted` : "Mark accepted"}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${r.followup_sent ? "btn-primary" : "btn-outline-secondary"}`}
                          disabled={busyId === r.id || !r.connect_accepted}
                          onClick={() => handleMark(r, "followup_sent")}
                        >
                          {r.followup_sent ? `✓ Followed up` : "Mark followed up"}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${r.replied ? "btn-success" : "btn-outline-success"}`}
                          disabled={busyId === r.id || !r.followup_sent}
                          onClick={() => handleMark(r, "replied")}
                        >
                          {r.replied ? `✓ Replied` : "Mark replied"}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {expandedId === r.id && (
                    <tr>
                      <td colSpan={5} className="bg-light">
                        <div className="small mb-2">
                          <strong>Connect note</strong> ({(r.connect_note || "").length} characters):
                          <div className="border rounded p-2 bg-white mt-1">{r.connect_note}</div>
                        </div>
                        <div className="small">
                          <strong>Follow-up</strong>:
                          <div className="border rounded p-2 bg-white mt-1">{r.followup_note}</div>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
