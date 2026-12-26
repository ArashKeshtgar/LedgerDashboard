import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchWayInSummary } from "../api.js";

const FIRST = 6;

// Recruiters page: the good postings nobody has been written to about yet,
// and whether writing to someone brings more calls.
export default function WayInPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    fetchWayInSummary().then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="alert alert-warning py-2 px-3">Way in: {error}</div>;
  if (!data) return null;

  const { queue, results, target, score, freshDays } = data;
  const rows = all ? queue : queue.slice(0, FIRST);
  return (
    <div className="card mb-4">
      <div className="card-header d-flex flex-wrap justify-content-between gap-2">
        <span>🚪 Way in: good postings to write to someone about ({queue.length})</span>
        <span className="small text-muted fw-normal">Score {score}+, sent in the last {freshDays} days, no message yet</span>
      </div>
      {queue.length === 0 ? (
        <div className="card-body small text-muted">
          Nothing waiting. A posting shows up here once you send an application that scores {score} or more.
        </div>
      ) : (
        <ul className="list-group list-group-flush">
          {rows.map((q) => (
            <li key={q.folder} className="list-group-item d-flex flex-wrap align-items-center gap-2">
              <span className="fw-semibold" style={{ minWidth: "2.4em" }}>{q.score}%</span>
              <div className="me-auto">
                <Link to={`/applications/${encodeURIComponent(q.folder)}?card=way-in`}>{q.company}: {q.role}</Link>
                <div className="small text-muted">
                  Sent {q.sentDate} ·{" "}
                  {q.invited ? "invited, no message yet"
                    : q.people ? `${q.people} ${q.people === 1 ? "person" : "people"} on your list`
                    : "nobody found yet"}
                </div>
              </div>
            </li>
          ))}
          {queue.length > FIRST && (
            <li className="list-group-item">
              <button type="button" className="btn btn-sm btn-link p-0" onClick={() => setAll(!all)}>
                {all ? "Show fewer" : `Show all ${queue.length}`}
              </button>
            </li>
          )}
        </ul>
      )}
      <div className="card-footer">
        <div className="d-flex flex-wrap column-gap-4 row-gap-1 small">
          <Result label="With a message" group={results.with} replies />
          <Result label="Without" group={results.without} />
          <span className="text-muted">
            {results.with.sent < target
              ? `${results.with.sent} of ${target} written. Too early to compare before that.`
              : "Enough to compare the two."}
          </span>
        </div>
      </div>
    </div>
  );
}

function Result({ label, group, replies }) {
  return (
    <span>
      <strong>{label}:</strong> {group.sent} {group.sent === 1 ? "application" : "applications"}, {group.calls}{" "}
      {group.calls === 1 ? "call" : "calls"} from the company
      {replies && `, ${group.replied} ${group.replied === 1 ? "reply" : "replies"}`}
      {group.waiting > 0 && <span className="text-muted"> ({group.waiting} still open)</span>}
    </span>
  );
}
