import { useEffect, useState } from "react";
import { addRecruiter, fetchRecruiters, updateRecruiterStatus } from "../api.js";
import LinkedInCheckCard from "../components/LinkedInCheckCard.jsx";
import PeopleTable from "../components/PeopleTable.jsx";
import WayInPanel from "../components/WayInPanel.jsx";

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
              {!["connect", "answer"].includes(r.next.step) && (r.followup_note || r.connect_note) && (
                <CopyButton text={r.followup_note || r.connect_note} label="Message" />
              )}
              {r.next.field && (
                <button
                  type="button"
                  className="btn btn-sm btn-success"
                  disabled={busyId === r.id}
                  onClick={() => onDone(r, r.next.field)}
                >
                  {r.next.step === "answer" ? "✓ I answered" : "✓ Done"}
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
      window.dispatchEvent(new Event("recruiters-changed")); // the daily line and the weekly check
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
      window.dispatchEvent(new Event("recruiters-changed")); // the daily line and the weekly check
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const acceptRate = funnel.connect_sent
    ? Math.round((funnel.accepted_of_sent / funnel.connect_sent) * 100)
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

      <LinkedInCheckCard onSaved={load} />

      <WayInPanel />

      <TodayCard rows={rows} todayIds={today} queuedConnects={queuedConnects} busyId={busyId} onDone={handleDone} />

      <PeopleTable rows={rows} busyId={busyId} onMark={handleMark} CopyButton={CopyButton} />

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
                {funnel.accepted_of_sent} of {funnel.connect_sent} connects sent were accepted. A realistic
                rate is 20–30%.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
