import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchGame, saveGame } from "../api.js";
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
  const [budget, setBudget] = useState("");
  const [cap, setCap] = useState("");
  const [saving, setSaving] = useState(false);

  const show = (g) => {
    setGame(g);
    setLine(String(g.line));
    setBudget(String(g.bank.budget));
    setCap(String(g.bank.cap));
  };
  useEffect(() => {
    fetchGame().then(show).catch((e) => setError(e.message));
  }, []);

  async function change(changes) {
    setError(null);
    setSaving(true);
    try {
      show(await saveGame(changes));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (!game) return error ? <div className="alert alert-danger">{error}</div> : <div className="text-muted">Loading…</div>;
  const { nightly, bank, guesses } = game;
  const reset = new Date(bank.resetsAt).toLocaleDateString("en-CA", { weekday: "long", month: "short", day: "numeric" });

  return (
    <div>
      <h4 className="mb-0">🎲 The Analyze bet</h4>
      <div className="text-muted small mb-3">
        The nightly score is free. Clicking Analyze costs money: you win if the exact score reaches your line, and the
        money is burned if it doesn't.
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}

      <div className="card mb-4">
        <div className="card-header">🏦 This week's bank — starts again {reset}</div>
        <div className="card-body">
          {bank.locked === "bank" && (
            <div className="alert alert-warning py-2">🔒 The bank can't cover another Analyze (about {usd(bank.stake)}). You can still unlock a single bet from the posting's page.</div>
          )}
          {bank.locked === "cap" && (
            <div className="alert alert-danger py-2">🔒 The real-money cap is reached. Analyze is closed until {reset}.</div>
          )}
          <div className="row g-3">
            <Stat label="In the bank" value={usd(Math.max(0, bank.balance))} note={`started at ${usd(bank.budget)}`} />
            <Stat label="Burned this week" value={usd(bank.burned)} note={`${bank.unlocks} unlock${bank.unlocks === 1 ? "" : "s"}`} />
            <Stat label="Prizes paid" value={usd(bank.prizes)} note={bank.waiting ? `🎁 ${usd(bank.waiting)} waiting for you to apply` : null} />
            <Stat label="💳 Real money on Analyze" value={usd(bank.realSpent)} note={`cap ${usd(bank.cap)}; charged win or lose`} />
          </div>
          <form
            className="d-flex flex-wrap align-items-center gap-2 mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              change({ budget: Number(budget), cap: Number(cap) });
            }}
          >
            <label htmlFor="bank-budget">Weekly bank $</label>
            <input
              id="bank-budget" type="number" className="form-control form-control-sm win-line-input"
              min="0.1" max="50" step="0.05" required value={budget} onChange={(e) => setBudget(e.target.value)} disabled={saving}
            />
            <label htmlFor="bank-cap">Real-money cap $</label>
            <input
              id="bank-cap" type="number" className="form-control form-control-sm win-line-input"
              min="0.1" max="50" step="0.05" required value={cap} onChange={(e) => setCap(e.target.value)} disabled={saving}
            />
            <button
              type="submit" className="btn btn-sm btn-primary"
              disabled={saving || (Number(budget) === bank.budget && Number(cap) === bank.cap)}
            >
              Save
            </button>
          </form>
          <div className="text-muted small mt-2">
            A lost bet burns its cost from the bank, a won one costs the bank nothing, and the prize is paid when you send
            the application. The bank is play credit. Real money is counted on its own, and no prize raises its cap.
          </div>
        </div>
      </div>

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
              change({ line: Number(line) });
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
            <span className="text-muted small">From {game.minLine} up. The statistics are judged again by the new line; the bank only uses it for new bets.</span>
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

      <div className="card mb-4">
        <div className="card-header">🎯 You against the AI — guess the Analyze score</div>
        <div className="card-body">
          <div className="text-muted small mb-3">
            Type your guess beside Analyze. The AI's guess is the nightly score. Whoever is closer wins; exact is +10
            points, within 2 is +5, within 5 is +2.
          </div>
          {guesses.guesses === 0 ? (
            <span className="text-muted">No guesses yet.</span>
          ) : (
            <>
              <div className="row g-3">
                <Stat label="You / AI / draw" value={`${guesses.youWon} / ${guesses.aiWon} / ${guesses.draws}`} />
                <Stat label="Points" value={`⭐ ${guesses.points}`} note={`${guesses.exact} exact of ${guesses.guesses}`} />
                <Stat label="Your usual distance" value={guesses.yourDistance} />
                <Stat label="The AI's usual distance" value={guesses.aiDistance} />
              </div>
              <div className="table-responsive mt-3">
                <table className="table table-sm mb-0">
                  <thead>
                    <tr><th>Date</th><th className="text-end">You</th><th className="text-end">AI</th><th className="text-end">Analyze</th><th>Result</th></tr>
                  </thead>
                  <tbody>
                    {guesses.recent.map((g) => (
                      <tr key={g.at}>
                        <td>{String(g.at).slice(0, 10)}</td>
                        <td className="text-end">{g.you}</td>
                        <td className="text-end">{g.ai ?? "—"}</td>
                        <td className="text-end">{g.score}</td>
                        <td>{g.duel === "you" ? "🥇 You" : g.duel === "ai" ? "🤖 AI" : g.duel === "draw" ? "🤝 Draw" : "—"}{g.points > 0 && ` · +${g.points}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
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
