import { useEffect, useState } from "react";
import { fetchCommit, fetchProfileHistory } from "../api.js";
import { DiffView } from "./TruthBits.jsx";

// Earlier versions of the résumé rules. Each save is a commit in the
// engine's git; loading one only fills the form, the person still saves.
export default function ProfileHistory({ labels, isCurrent, onLoad, when }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null); // the commit whose diff is shown
  const [error, setError] = useState(null);

  useEffect(() => {
    fetchProfileHistory().then(setData).catch((e) => setError(e.message));
  }, []);

  const toggle = async (hash) => {
    if (open?.hash === hash) return setOpen(null);
    try {
      setOpen(await fetchCommit(hash));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  };

  const summary = (v) => {
    if (!v.profile) return "Can't be read by this version of the dashboard";
    if (v.first) return "First version";
    if (!v.changed) return "Changed";
    return v.changed.length ? `Changed: ${v.changed.map((k) => labels.get(k)).join(", ")}` : "No rule changed (comments or layout only)";
  };

  return (
    <>
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {!data && !error && <div className="small text-muted">Loading…</div>}
      {data && !data.versions.length && (
        <div className="small text-muted">
          {data.enabled ? "Nothing saved yet." : "The engine folder isn't a git repository, so there is no history."}
        </div>
      )}
      {data?.versions.map((v, i) => (
        <div key={v.hash} className="border rounded px-3 py-2 mb-2">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <div className="flex-grow-1">
              <div className="small fw-semibold">
                {when(v.date)}
                {i === 0 && v.profile && isCurrent(v.profile) && <span className="badge text-bg-success ms-2">In use</span>}
              </div>
              <div className="small text-muted">{summary(v)}</div>
            </div>
            <button type="button" className="btn btn-sm btn-link" aria-expanded={open?.hash === v.hash} onClick={() => toggle(v.hash)}>
              {open?.hash === v.hash ? "Hide changes" : "See changes"}
            </button>
            {v.profile && !isCurrent(v.profile) && (
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onLoad(v)}>Load into the form</button>
            )}
          </div>
          {open?.hash === v.hash && <div className="mt-2"><DiffView diff={open.diff} /></div>}
        </div>
      ))}
    </>
  );
}
