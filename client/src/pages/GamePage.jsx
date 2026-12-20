import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchGame, saveWinLine } from "../api.js";
import { BetChip } from "../components/Bet.jsx";
import { usd } from "../costs.js";

function Stat({ label, value, note }) {
  return (
    <div className="col-6 col-md-3">
      <div className="text-muted small">{label}</div>
      <div className="fs-4 fw-semibold">{value ?? "—"}</div>
      {note && <div className="text-muted small">{note}</div>}
    </div>
  );
}

const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : "—");

export default function GamePage() {
  const [game, setGame] = useState(null);
  const [error, setError] = useState(null);
  const [line, setLine] = useState("");
  const [saving, setSaving] = useState(false);

  const show = (g) => {
    setGame(g);
    setLine(String(g.line));
  };
  useEffect(() => {
    fetchGame().then(show).catch((e) => setError(e.message));
  }, []);

  async function changeLine(value) {
    setError(null);
    setSaving(true);
    try {
      show(await saveWinLine(Number(value)));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (!game) return error ? <div className="alert alert-danger">{error}</div> : <div className="text-muted">Loading…</div>;
  const { nightly } = game;

  return (
    <div>
      <h4 className="mb-0">🎲 The Analyze bet</h4>
      <div className="text-muted small mb-3">
        The nightly score is free. Clicking Analyze costs money: you win if the exact score reaches your line, and the
        money is burned if it doesn't.
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}

      <div className="card mb-4">
        <div className="card-body">
          <div className="row g-3">
            <Stat label="Won / lost" value={`${game.wins} / ${game.losses}`} note={`${pct(game.wins, game.bets)} of ${game.bets} bets won`} />
            <Stat label="Winning streak" value={`🔥 ${game.streak}`} note={`best: ${game.bestStreak}`} />
            <Stat label="Spent on Analyze" value={usd(game.spent)} note={game.unpriced ? `${game.unpriced} older bets have no recorded cost` : null} />
            <Stat label="Burned on lost bets" value={usd(game.burned)} note={`${pct(game.burned, game.spent)} of the money`} />
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header">Your win line</div>
        <div className="card-body">
          <form
            className="d-flex flex-wrap align-items-center gap-2 mb-3"
            onSubmit={(e) => {
              e.preventDefault();
              changeLine(line);
            }}
          >
            <label htmlFor="win-line">I win at</label>
            <input
              id="win-line" type="number" className="form-control form-control-sm win-line-input"
              min={game.minLine} max={game.maxLine} step="1" required
              value={line} onChange={(e) => setLine(e.target.value)} disabled={saving}
            />
            <span>or higher</span>
            <button type="submit" className="btn btn-sm btn-primary" disabled={saving || Number(line) === game.line}>Save</button>
            <span className="text-muted small">From {game.minLine} up. Every past bet is judged again by the new line.</span>
          </form>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>If the line were</th>
                  <th className="text-end">Won</th>
                  <th className="text-end">Lost</th>
                  <th className="text-end">Win rate</th>
                  <th className="text-end">Burned</th>
                </tr>
              </thead>
              <tbody>
                {game.byLine.map((l) => (
                  <tr key={l.line} className={l.line === game.line ? "table-primary" : ""}>
                    <td>{l.line}+{l.line === game.line && " (yours)"}</td>
                    <td className="text-end">{l.wins}</td>
                    <td className="text-end">{l.losses}</td>
                    <td className="text-end">{pct(l.wins, game.bets)}</td>
                    <td className="text-end">{usd(l.burned)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-muted small mt-2">
            Postings skipped before 20 December 2026 were deleted with their cost, so older losses are missing here.
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header">Latest bets</div>
        {game.recent.length === 0 ? (
          <div className="card-body text-muted">No bets yet. Open a draft and click Analyze.</div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0 align-middle">
              <thead>
                <tr>
                  <th>Posting</th>
                  <th className="text-end">Nightly</th>
                  <th className="text-end">Analyze</th>
                  <th className="text-end">Cost</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {game.recent.map((b, i) => (
                  <tr key={b.folder || `skipped-${i}`}>
                    <td>
                      {b.folder ? <Link to={`/applications/${encodeURIComponent(b.folder)}`}>{b.company}</Link> : b.company}
                      <div className="small text-muted">
                        {b.role} · {String(b.at).slice(0, 10)}{b.skipped && " · ⛔ skipped"}
                      </div>
                    </td>
                    <td className="text-end">{b.estimate ?? "—"}</td>
                    <td className="text-end">{b.score}</td>
                    <td className="text-end">{b.usd === null ? "—" : usd(b.usd)}</td>
                    <td><BetChip bet={b} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">🌙 How good is the nightly score? — against Analyze</div>
        <div className="card-body">
          {nightly.count === 0 ? (
            <span className="text-muted">Analyze a nightly draft, and its estimate is compared with the exact score here.</span>
          ) : (
            <div className="row g-3">
              <Stat label="Compared" value={nightly.count} note="postings with both scores" />
              <Stat label="Nightly / Analyze average" value={`${nightly.averageNightly} / ${nightly.averageAnalyze}`} />
              <Stat
                label="Usual distance"
                value={nightly.averageDistance}
                note={`Analyze higher ${nightly.analyzeHigher}×, nightly higher ${nightly.nightlyHigher}×`}
              />
              <Stat
                label="Within 10 points"
                value={pct(nightly.within10, nightly.count)}
                note={`within 5: ${pct(nightly.within5, nightly.count)}`}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
