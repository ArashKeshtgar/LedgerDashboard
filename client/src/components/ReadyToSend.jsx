// The light next to "mark as sent": green when nothing is left to look at in
// the built résumé. It warns, it never stops you from sending.
// onShowCheck: opens the Posting check card if it was folded.
export default function ReadyToSend({ check, onShowCheck }) {
  if (!check?.ready) return null;
  const { ok, checks, warnings } = check.send;
  const showCard = () => {
    onShowCheck();
    document.getElementById("posting-check")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  return (
    <div className={`alert ${ok ? "alert-success" : "alert-light border-warning"} py-2 px-3 mt-3 mb-0`} role="status">
      <div className="d-flex flex-wrap justify-content-between gap-2">
        <strong>{ok ? "🟢 Ready to send" : "🟡 Check before sending"}</strong>
        <button type="button" className="btn btn-link btn-sm p-0" onClick={showCard}>Posting check</button>
      </div>
      <ul className="list-unstyled small mb-0 mt-1">
        {checks.map((c) => <li key={c.key}>{c.ok ? "✓" : "⚠️"} {c.text}</li>)}
      </ul>
      {warnings.length > 0 && (
        <details className="small mt-1">
          <summary>Build warnings</summary>
          <ul className="mb-0">{warnings.map((w) => <li key={w} className="text-break">{w}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
