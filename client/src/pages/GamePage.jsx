import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchGame } from "../api.js";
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

const pct = (n) => (n === null ? "—" : `${Math.round(n * 100)}%`);

function verdict({ me, ai, calls, callsNeeded }) {
  if (me.accuracy === null || ai.accuracy === null) {
    return `Too early to say who judges better: ${calls} of at least ${callsNeeded} calls so far.`;
  }
  if (me.accuracy === ai.accuracy) return "Level so far: you and the AI rank the postings equally well.";
  return me.accuracy > ai.accuracy
    ? "You are ahead: the postings that called you back ranked higher in your guesses than in the AI's."
    : "The AI is ahead: the postings that called you back ranked higher in its scores than in your guesses.";
}

export default function GamePage() {
  const [game, setGame] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetchGame().then(setGame).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="alert alert-danger">{error}</div>;
  if (!game) return <div className="text-muted">Loading…</div>;
  const { truth, skipped, nightly } = game;

  return (
    <div>
      <h4 className="mb-0">🎯 Me vs AI</h4>
      <div className="text-muted small mb-3">
        Guess a posting's match score before you see the AI's. Within 3 points earns 10 coins, within 6 earns 5, within
        10 earns 2.
      </div>

      <div className="card mb-4">
        <div className="card-body">
          <div className="row g-3">
            <Stat label="Coins" value={`🪙 ${game.coins}`} note={skipped.coins ? `${skipped.coins} from skipped postings` : null} />
            <Stat label="Guesses" value={game.guesses} note={game.waiting ? `${game.waiting} waiting for you` : null} />
            <Stat label="Your average / AI's" value={`${game.averageMe ?? "—"} / ${game.averageAi ?? "—"}`} />
            <Stat
              label="Usual distance"
              value={game.averageDistance}
              note={game.guesses ? `AI higher ${game.aiHigher}×, you higher ${game.meHigher}×` : null}
            />
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header">Who is right? — against what really happened</div>
        <div className="card-body">
          <p>{verdict(truth)}</p>
          <div className="table-responsive">
            <table className="table table-sm mb-2">
              <thead>
                <tr>
                  <th />
                  <th className="text-end">Average score, got a call ({truth.calls})</th>
                  <th className="text-end">Average score, no call ({truth.noCalls})</th>
                  <th className="text-end">Ranks a call above a no</th>
                </tr>
              </thead>
              <tbody>
                {[["You", truth.me], ["AI", truth.ai]].map(([name, s]) => (
                  <tr key={name}>
                    <td>{name}</td>
                    <td className="text-end">{s.call ?? "—"}</td>
                    <td className="text-end">{s.noCall ?? "—"}</td>
                    <td className="text-end">{pct(s.accuracy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-muted small">
            Only applications you guessed that have an answer: a call, a rejection, or 21 days of silence. 50% would be
            a coin flip.
          </div>
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header">🌙 How good is the nightly estimate? — against Analyze</div>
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
                value={pct(nightly.within10 / nightly.count)}
                note={`within 5: ${pct(nightly.within5 / nightly.count)}`}
              />
            </div>
          )}
        </div>
      </div>

      <div className="card mb-4">
        <div className="card-header">Latest guesses</div>
        {game.recent.length === 0 ? (
          <div className="card-body text-muted">No guesses yet. Open a draft and type your score before analyzing it.</div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0 align-middle">
              <thead>
                <tr>
                  <th>Posting</th>
                  <th className="text-end">You</th>
                  <th className="text-end">AI</th>
                  <th className="text-end">Coins</th>
                </tr>
              </thead>
              <tbody>
                {game.recent.map((g) => (
                  <tr key={g.folder}>
                    <td>
                      <Link to={`/applications/${encodeURIComponent(g.folder)}`}>{g.company}</Link>
                      <div className="small text-muted">{g.role} · {g.date}</div>
                    </td>
                    <td className="text-end">{g.score}</td>
                    <td className="text-end">{g.ai_score}</td>
                    <td className="text-end">{g.coins ? `+${g.coins}` : "0"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header d-flex justify-content-between">
          <span>⛔ Skipped postings ({skipped.count})</span>
          <span className="fw-semibold">{usd(skipped.usd)} of Claude calls</span>
        </div>
        {skipped.count === 0 ? (
          <div className="card-body text-muted">
            Nothing skipped yet. A posting you Skip leaves the list, but its cost and your guess are kept here.
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0 align-middle">
              <thead>
                <tr>
                  <th>Posting</th>
                  <th className="text-end">You</th>
                  <th className="text-end">AI</th>
                  <th className="text-end">Cost</th>
                </tr>
              </thead>
              <tbody>
                {skipped.list.map((s) => (
                  <tr key={s.name}>
                    <td>
                      {/^https?:\/\//.test(s.posting_url) ? (
                        <a href={s.posting_url} target="_blank" rel="noreferrer">{s.company}</a>
                      ) : s.company}
                      <div className="small text-muted">{s.role} · skipped {new Date(s.skipped_at).toLocaleDateString()}</div>
                    </td>
                    <td className="text-end">{s.guess?.score ?? "—"}</td>
                    <td className="text-end">{s.match_score || "—"}</td>
                    <td className="text-end">{usd(s.usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
