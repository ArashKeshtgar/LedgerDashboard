// The game: the nightly search scores a posting for free (the odds), and
// clicking Analyze is the bet, because that call costs real money. It's won
// when Claude's score reaches the win line, lost (money burned) when it
// doesn't. These statistics come from the score, estimate and cost already in
// each folder, so moving the line re-judges every bet. The weekly bank, which
// must not be refilled that way, keeps its own record (bank.js).
import { existsSync, mkdirSync, readFileSync } from "fs";
import path from "path";
import { readUsage } from "./aiUsage.js";
import { writeFileAtomic } from "./csv.js";
import { listEstimates, standingEstimate } from "./estimate.js";
import { isSafeFolderName } from "./paths.js";
import { listSkipped, SKIPPED_DIR } from "./skipped.js";

// 55 is where a developer posting becomes worth applying to; the user can
// raise the line from there, not lower it.
export const MIN_WIN_LINE = 55;
export const MAX_WIN_LINE = 95;
// At 55 nearly every bet is won, which is no bet at all.
export const DEFAULT_WIN_LINE = 70;
export const DEFAULT_BUDGET = 2; // play credit a week, USD
export const DEFAULT_CAP = 4; // real money a week on Analyze, USD
const SETTINGS = path.join("_game", "settings.json");

// Fewer similar postings than this say nothing about the odds.
export const MIN_SIMILAR = 5;

export class BetError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
};
const validMoney = (n) => Number.isFinite(n) && n >= 0.1 && n <= 50;
const validLine = (n) => Number.isInteger(n) && n >= MIN_WIN_LINE && n <= MAX_WIN_LINE;
const money = (n) => Math.round(n * 10000) / 10000;

export function readGameSettings(applicationsDir) {
  const saved = readJson(path.join(applicationsDir, SETTINGS)) || {};
  return {
    line: validLine(saved.win_line) ? saved.win_line : DEFAULT_WIN_LINE,
    budget: validMoney(saved.budget) ? saved.budget : DEFAULT_BUDGET,
    cap: validMoney(saved.cap) ? saved.cap : DEFAULT_CAP,
  };
}

export const readWinLine = (applicationsDir) => readGameSettings(applicationsDir).line;

// Only the given settings change.
export function saveGameSettings(applicationsDir, changes) {
  const { line, budget, cap } = { ...readGameSettings(applicationsDir), ...changes };
  if (!validLine(line)) {
    throw new BetError(`The win line must be a whole number from ${MIN_WIN_LINE} to ${MAX_WIN_LINE}`);
  }
  if (!validMoney(budget) || !validMoney(cap)) {
    throw new BetError("The weekly bank and the real-money cap must be between $0.10 and $50");
  }
  const file = path.join(applicationsDir, SETTINGS);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, JSON.stringify({ win_line: line, budget, cap }, null, 2));
}

// The bet on one posting, or null while it was never analyzed. Analyzing it
// again is the same bet: the cost adds up and the last score counts.
export function betFor(folderPath, matchScore, line, fallbackDate = "") {
  if (!existsSync(folderPath)) return null;
  const calls = readUsage(folderPath).filter((c) => c.kind === "analyze" || c.kind === "reanalyze");
  const analysis = readJson(path.join(folderPath, "analysis.json"));
  // A failed call is recorded too, with the nightly estimate still standing.
  if (standingEstimate(folderPath) !== null || (!analysis && !calls.length)) return null;
  const own = analysis?.match_score;
  const raw = own === undefined || own === null || own === "" ? matchScore : own;
  if (raw === "" || raw === null || raw === undefined || !Number.isFinite(Number(raw))) return null;
  const score = Number(raw);
  return {
    score,
    line,
    won: score >= line,
    estimate: readJson(path.join(folderPath, "estimate.json"))?.score ?? null,
    // Calls before the cost log existed have no known price.
    usd: calls.length ? money(calls.reduce((s, c) => s + (c.usd || 0), 0)) : null,
    at: calls.at(-1)?.at || analysis?.analyzed_at || fallbackDate,
  };
}

// How often a nightly score like this one ended at or above the line.
export function oddsFor(applicationsDir, estimate, line) {
  const all = listEstimates(applicationsDir);
  for (const range of [3, 5, 10]) {
    const similar = all.filter((e) => Math.abs(e.score - estimate) <= range);
    if (similar.length >= MIN_SIMILAR) {
      return { estimate, line, range, similar: similar.length, wins: similar.filter((e) => e.analyzed >= line).length };
    }
  }
  return { estimate, line, range: null, similar: 0, wins: 0 };
}

// What the detail page shows: the odds before the bet, the result after it.
export function betView(applicationsDir, row) {
  if (!isSafeFolderName(row.folder)) return { bet: null, odds: null };
  const folderPath = path.join(applicationsDir, row.folder);
  const line = readWinLine(applicationsDir);
  const estimate = standingEstimate(folderPath);
  return {
    bet: betFor(folderPath, row.match_score, line, row.date),
    odds: estimate === null ? null : oddsFor(applicationsDir, estimate, line),
  };
}

// rows: every application. Skipped postings are bets too, mostly lost ones.
export function gameSummary(applicationsDir, rows) {
  const line = readWinLine(applicationsDir);
  const bets = [
    ...rows
      .filter((r) => isSafeFolderName(r.folder))
      .map((r) => ({ r, skipped: false, bet: betFor(path.join(applicationsDir, r.folder), r.match_score, line, r.date) })),
    ...listSkipped(applicationsDir).map((r) => ({
      r, skipped: true, bet: betFor(path.join(applicationsDir, SKIPPED_DIR, r.name), r.match_score, line, r.skipped_at),
    })),
  ]
    .filter((x) => x.bet)
    .map(({ r, skipped, bet }) => ({
      folder: skipped ? null : r.folder, company: r.company, role: r.role, skipped, ...bet,
    }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const spent = (list) => money(list.reduce((s, b) => s + (b.usd || 0), 0));
  const lost = bets.filter((b) => !b.won);
  let best = 0;
  let run = 0;
  for (const b of bets) {
    run = b.won ? run + 1 : 0;
    best = Math.max(best, run);
  }
  const firstLoss = bets.findIndex((b) => !b.won);
  const lines = [...new Set([55, 60, 65, 70, 75, 80, line])].sort((a, b) => a - b);
  return {
    line,
    minLine: MIN_WIN_LINE,
    maxLine: MAX_WIN_LINE,
    bets: bets.length,
    wins: bets.length - lost.length,
    losses: lost.length,
    streak: firstLoss === -1 ? bets.length : firstLoss,
    bestStreak: best,
    spent: spent(bets),
    burned: spent(lost),
    unpriced: bets.filter((b) => b.usd === null).length,
    byLine: lines.map((l) => {
      const under = bets.filter((b) => b.score < l);
      return { line: l, wins: bets.length - under.length, losses: under.length, burned: spent(under) };
    }),
    recent: bets.slice(0, 30),
  };
}
