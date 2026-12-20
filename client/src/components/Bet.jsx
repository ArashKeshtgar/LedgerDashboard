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
      {bet.prize && (
        <div>🎁 {bet.prize.paid ? `Prize paid: ${usd(bet.prize.usd)}` : `${usd(bet.prize.usd)} prize is waiting: send this application to collect it`}</div>
      )}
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
