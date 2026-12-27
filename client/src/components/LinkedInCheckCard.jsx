import { useEffect, useState } from "react";
import { fetchLinkedInCheck, saveLinkedInCheck } from "../api.js";

const CONNECTIONS_URL = "https://www.linkedin.com/mynetwork/invite-connect/connections/";
const MESSAGES_URL = "https://www.linkedin.com/messaging/";
const NOTHING = { accepted: [], wrote: [] };

// Once a week: who accepted your invites, and who wrote to you? LinkedIn
// doesn't tell this app. Between checks it folds into one line. onSaved runs
// when something changed.
export default function LinkedInCheckCard({ onSaved }) {
  const [check, setCheck] = useState(null);
  const [open, setOpen] = useState(false);
  const [ticks, setTicks] = useState(NOTHING);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    const load = () => fetchLinkedInCheck().then(setCheck).catch((e) => setError(e.message));
    load();
    window.addEventListener("recruiters-changed", load);
    return () => window.removeEventListener("recruiters-changed", load);
  }, []);

  if (!check) return error ? <div className="alert alert-warning py-2 px-3">LinkedIn check: {error}</div> : null;
  const { invited, connected, due, lastChecked, nextCheck } = check;
  if (invited.length + connected.length === 0 && !saved) return null;

  const toggle = (list, id) =>
    setTicks((t) => ({ ...t, [list]: t[list].includes(id) ? t[list].filter((x) => x !== id) : [...t[list], id] }));
  const count = ticks.accepted.length + ticks.wrote.length;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const next = await saveLinkedInCheck(ticks);
      setCheck(next);
      setSaved({ accepted: next.accepted, wrote: next.wrote });
      setTicks(NOTHING);
      setOpen(false);
      window.dispatchEvent(new Event("recruiters-changed")); // the daily line
      if (next.accepted + next.wrote > 0) onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (!due && !open) {
    return (
      <div className="d-flex flex-wrap align-items-center gap-2 small text-muted mb-3">
        {saved && saved.accepted + saved.wrote > 0 && (
          <span className="text-success">✅ Saved: {saved.accepted} accepted, {saved.wrote} wrote to you.</span>
        )}
        <span>
          🔄 LinkedIn {lastChecked ? `checked ${lastChecked}` : "not checked yet"}
          {nextCheck && `, next check ${nextCheck}`}.
        </span>
        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setOpen(true)}>Check now</button>
      </div>
    );
  }

  return (
    <div className="card mb-4 border-warning">
      <div className="card-header">🔄 Weekly LinkedIn check: who accepted, who wrote?</div>
      <div className="card-body">
        <p className="small text-muted mb-3">
          LinkedIn doesn't tell this app. Open the two pages and tick the names you see there.
        </p>
        <TickList title="Who accepted your invite?" people={invited} ticked={ticks.accepted} disabled={saving}
          onToggle={(id) => toggle("accepted", id)} link={CONNECTIONS_URL} linkLabel="Open my Connections"
          detail={(r) => `invited ${r.connect_sent}`} empty="No open invites." />
        <TickList title="Who wrote to you?" people={connected} ticked={ticks.wrote} disabled={saving}
          onToggle={(id) => toggle("wrote", id)} link={MESSAGES_URL} linkLabel="Open my messages"
          detail={(r) => (r.followup_sent ? `you wrote ${r.followup_sent}` : "you haven't written yet")}
          empty="Nobody accepted yet." />
        {error && <div className="alert alert-danger py-2 px-3" role="alert">{error}</div>}
        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm btn-success" disabled={saving} onClick={save}>
            {count > 0 ? `Save ${count} ${count === 1 ? "change" : "changes"}` : "Checked: nothing new"}
          </button>
          {!due && (
            <button type="button" className="btn btn-sm btn-link" onClick={() => { setOpen(false); setTicks(NOTHING); }}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function TickList({ title, people, ticked, disabled, onToggle, link, linkLabel, detail, empty }) {
  return (
    <fieldset className="mb-3">
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <legend className="fs-6 fw-semibold mb-0 w-auto float-none">{title} ({people.length})</legend>
        <a className="btn btn-sm btn-outline-primary" href={link} target="_blank" rel="noreferrer">{linkLabel}</a>
      </div>
      {people.length === 0 && <div className="small text-muted">{empty}</div>}
      <div className="row g-1">
        {people.map((r) => (
          <div className="col-md-6" key={r.id}>
            <label className="form-check small mb-1">
              <input type="checkbox" className="form-check-input" checked={ticked.includes(r.id)}
                disabled={disabled} onChange={() => onToggle(r.id)} />
              <span className="form-check-label">
                <strong>{r.name}</strong>{r.company && ` · ${r.company}`}{" "}
                <span className="text-muted">({detail(r)})</span>
              </span>
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
