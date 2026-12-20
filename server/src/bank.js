// The weekly bank behind the Analyze bet (bets.js). Two kinds of money, never
// mixed:
//   - real money: what Analyze cost this week, capped by `cap`. Anthropic
//     charges win or lose, so no prize ever raises this limit.
//   - the bank: play credit that decides whether the next bet is allowed. It
//     starts every Monday at `budget`; a lost bet burns its cost, a won one
//     gives it back, and a won one that was really sent adds a prize.
// Each bet is written to _game/bets.jsonl as it was settled, so moving the win
// line later changes the statistics but can't refill the bank.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import path from "path";
import { usageCalls } from "./aiUsage.js";
import { BetError, oddsFor, readGameSettings, readWinLine } from "./bets.js";
import { listEstimates } from "./estimate.js";
import { parseLocalDate } from "./pipeline.js";

const BETS = path.join("_game", "bets.jsonl");
const MAX_PAYOUT = 3; // a prize is at most this many times the stake
const DEFAULT_STAKE = 0.05; // until there are real ones to average
const money = (n) => Math.round(n * 10000) / 10000;

// Monday 00:00, server local time (Toronto on the live site).
export function weekStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
}

export function readBets(applicationsDir) {
  const file = path.join(applicationsDir, BETS);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf-8").split("\n").filter((l) => l.trim()).flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return []; // a torn line costs one bet, not the page
    }
  });
}

// Prize per dollar staked: fair odds, so a likely win pays little and a long
// shot pays a lot. The +1/+2 keeps a perfect record from paying nothing.
export function payoutFor(applicationsDir, estimate) {
  const line = readWinLine(applicationsDir);
  let { wins, similar } = estimate === null ? { wins: 0, similar: 0 } : oddsFor(applicationsDir, estimate, line);
  if (!similar) {
    const all = listEstimates(applicationsDir);
    similar = all.length;
    wins = all.filter((e) => e.analyzed >= line).length;
  }
  const p = (wins + 1) / (similar + 2);
  return Math.round(Math.min(MAX_PAYOUT, (1 - p) / p) * 100) / 100;
}

// Called once Claude's score is in. payout is 0 for re-analyzing a posting
// that already had its bet: the cost counts, but there is no second prize.
// The guess duel: before Analyze you guess its score, against the AI's own
// guess, the nightly estimate (free, it's already there). Closer wins; an
// exact guess or a near one also earns points.
export const GUESS_POINTS = [
  { within: 0, points: 10 },
  { within: 2, points: 5 },
  { within: 5, points: 2 },
];

// undefined/"" means no guess; anything else must be a whole 0-100.
export function readGuess(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100) throw new BetError("Your guess must be a whole number from 0 to 100");
  return n;
}

export function judgeGuess(you, ai, score) {
  if (you === null) return null;
  const off = Math.abs(you - score);
  const aiOff = ai === null ? null : Math.abs(ai - score);
  return {
    you, ai, off, aiOff,
    points: GUESS_POINTS.find((p) => off <= p.within)?.points || 0,
    duel: aiOff === null ? null : off < aiOff ? "you" : off > aiOff ? "ai" : "draw",
  };
}

export function guessSummary(applicationsDir) {
  const guesses = readBets(applicationsDir).filter((b) => b.guess).map((b) => ({ ...b.guess, at: b.at, folder: b.folder, score: b.score }));
  const duels = guesses.filter((g) => g.duel);
  const avg = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null);
  return {
    guesses: guesses.length,
    points: guesses.reduce((s, g) => s + g.points, 0),
    exact: guesses.filter((g) => g.off === 0).length,
    youWon: duels.filter((g) => g.duel === "you").length,
    aiWon: duels.filter((g) => g.duel === "ai").length,
    draws: duels.filter((g) => g.duel === "draw").length,
    yourDistance: avg(duels.map((g) => g.off)),
    aiDistance: avg(duels.map((g) => g.aiOff)),
    recent: guesses.slice(-10).reverse(),
  };
}

export function settleBet(applicationsDir, { folder, score, usages, payout, unlocked, guess = null, aiGuess = null }) {
  const usd = money(usages.filter(Boolean).reduce((s, u) => s + (u.usd || 0), 0));
  const line = readWinLine(applicationsDir);
  const won = Number(score) >= line;
  const bet = {
    at: new Date().toISOString(), folder, usd, score: Number(score), line, won,
    prize: won ? money(usd * payout) : 0,
    ...(guess === null ? {} : { guess: judgeGuess(guess, aiGuess, Number(score)) }),
    ...(unlocked ? { unlocked: true } : {}),
  };
  const file = path.join(applicationsDir, BETS);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, JSON.stringify(bet) + "\n", "utf-8");
  return bet;
}

// When a won posting was sent, or null. Never before the bet itself, so a
// back-dated "applied" still pays into the week the bet was made.
function sentAt(row, bet) {
  const event = (row?.stageHistory || []).find((h) => h.stage === "applied");
  const date = event && parseLocalDate(event.date);
  if (!date) return null;
  const placed = new Date(bet.at);
  return date > placed ? date : placed;
}

// rows: applications with their pipeline (attachPipeline).
export function bankView(applicationsDir, rows, now = new Date()) {
  const { budget, cap } = readGameSettings(applicationsDir);
  const start = weekStart(now);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const inWeek = (d) => d >= start && d < end;
  const byFolder = new Map(rows.map((r) => [r.folder, r]));
  const bets = readBets(applicationsDir);

  let burned = 0;
  let prizes = 0;
  let waiting = 0;
  for (const b of bets) {
    if (!b.won && inWeek(new Date(b.at))) burned += b.usd;
    if (!b.prize || !byFolder.has(b.folder)) continue; // a skipped win has no prize
    const sent = sentAt(byFolder.get(b.folder), b);
    if (!sent) waiting += b.prize;
    else if (inWeek(sent)) prizes += b.prize;
  }
  const calls = usageCalls(applicationsDir, start.toISOString())
    .filter((c) => c.kind === "analyze" || c.kind === "reanalyze");
  const realSpent = calls.reduce((s, c) => s + c.usd, 0);
  const priced = bets.filter((b) => b.usd > 0).slice(-10);
  const stake = priced.length ? priced.reduce((s, b) => s + b.usd, 0) / priced.length : DEFAULT_STAKE;
  const balance = budget - burned + prizes;
  return {
    weekStart: start.toISOString(),
    resetsAt: end.toISOString(),
    budget, cap,
    balance: money(balance),
    burned: money(burned),
    prizes: money(prizes),
    waiting: money(waiting),
    stake: money(stake), // what the next Analyze will probably cost
    realSpent: money(realSpent),
    unlocks: bets.filter((b) => b.unlocked && inWeek(new Date(b.at))).length,
    locked: money(realSpent + stake) > cap ? "cap" : money(balance) < money(stake) ? "bank" : null,
  };
}

// Before any Analyze call. An empty bank can be opened for one bet (it's
// counted); the real-money cap can't, only raised in the settings.
// Returns whether this bet needed unlocking.
export function checkBank(bank, unlock) {
  const refuse = (message, code) => {
    throw Object.assign(new BetError(message, 409), { code });
  };
  if (bank.locked === "cap") {
    refuse(
      `Weekly real-money cap: $${bank.realSpent.toFixed(2)} of $${bank.cap.toFixed(2)} is spent on Analyze. ` +
      "It opens again on Monday, or raise the cap on the Game page.", "real_cap"
    );
  }
  if (bank.locked === "bank" && unlock !== true) {
    refuse("Your bank is empty until Monday. Open the posting's own page to unlock a single bet.", "bank_empty");
  }
  return bank.locked === "bank";
}

// The posting's own prize, for the result message and the detail page.
export function prizeFor(applicationsDir, row) {
  const bet = readBets(applicationsDir).findLast((b) => b.folder === row.folder && b.prize > 0);
  return bet ? { usd: bet.prize, paid: sentAt(row, bet) !== null } : null;
}

// The guess made on this posting's latest Analyze, if any.
export function guessFor(applicationsDir, folder) {
  return readBets(applicationsDir).findLast((b) => b.folder === folder)?.guess || null;
}
