import { usd } from "../costs.js";

// Before Analyze: what the nightly score says about the chance of winning.
export function BetOdds({ odds }) {
  if (!odds) return null;
  const pct = odds.similar ? Math.round((odds.wins / odds.similar) * 100) : null;
  return (
    <div className="bet-odds mb-2">
      <span>🎲 <strong>The bet:</strong> nightly score {odds.estimate}, you win at {odds.line}+</span>
      <span>
        {pct === null
          ? "Not enough similar postings yet to tell the odds"
          : `Odds ${pct}%: ${odds.wins} of ${odds.similar} postings scored within ${odds.range} points of this one won`}
      </span>
      {odds.payout > 0 && <span>Prize if you win and apply: +{Math.round(odds.payout * 100)}% of the cost</span>}
    </div>
  );
}

const points = (n) => `${n} point${n === 1 ? "" : "s"}`;

// Right after Analyze.
export function BetResult({ bet }) {
  if (!bet) return null;
  const cost = bet.usd === null ? "" : ` · ${usd(bet.usd)} ${bet.won ? "well spent" : "burned"}`;
  return (
    <div className={`bet-result ${bet.won ? "bet-won" : "bet-lost"}`} role="status">
      <strong>{bet.won ? "🏆 You won!" : "💸 You lost"}</strong>{" "}
      {bet.estimate !== null && `Nightly ${bet.estimate} → `}Analyze {bet.score},{" "}
      {bet.score === bet.line ? "right on" : `${points(Math.abs(bet.score - bet.line))} ${bet.won ? "over" : "under"}`} your
      line of {bet.line}{cost}
      <GuessLine guess={bet.guess} />
      {bet.prize && (
        <div>🎁 {bet.prize.paid ? `Prize paid: ${usd(bet.prize.usd)}` : `${usd(bet.prize.usd)} prize is waiting: send this application to collect it`}</div>
      )}
    </div>
  );
}

// Before Analyze: your guess of the exact score, against the AI's (the
// nightly estimate).
export function GuessInput({ value, onChange, ai, disabled }) {
  return (
    <label className="d-flex align-items-center gap-2 small mb-0">
      🎯 Your guess
      <input
        type="number" min="0" max="100" step="1" className="form-control form-control-sm win-line-input"
        value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder="—"
      />
      {ai !== null && ai !== undefined && <span className="text-muted">AI guesses {ai}</span>}
    </label>
  );
}

const DUEL = { you: "🥇 You beat the AI", ai: "🤖 The AI guessed closer", draw: "🤝 Draw with the AI" };

function GuessLine({ guess }) {
  if (!guess) return null;
  const off = guess.off === 0 ? "exactly right" : `${points(guess.off)} off`;
  const ai = guess.ai === null ? "" : ` · AI guessed ${guess.ai} (${guess.aiOff === 0 ? "exact" : `${guess.aiOff} off`})`;
  return (
    <div>
      🎯 You guessed {guess.you}, {off}{ai}{guess.duel && ` — ${DUEL[guess.duel]}`}
      {guess.points > 0 && <strong> · +{guess.points} points</strong>}
    </div>
  );
}

export function BetChip({ bet }) {
  if (!bet) return null;
  const prize = bet.prize ? ` · 🎁 ${bet.prize.paid ? "+" : "waiting "}${usd(bet.prize.usd)}` : "";
  return (
    <span className={`chip ${bet.won ? "chip-success" : "chip-danger"}`} title={`Win line ${bet.line}`}>
      {bet.won ? "🏆 Won" : "💸 Lost"}{prize}
    </span>
  );
}
