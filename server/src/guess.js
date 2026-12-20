// The guessing game: the user's own match score, entered before the AI's is
// shown. Kept as applications/<folder>/guess.json, next to analysis.json:
//   { status: "waiting" }                       a score exists but is hidden until they guess
//   { status: "guessed", score, ai_score, ... } their number against the AI's
//   { status: "passed" }                        they chose to see it without guessing
// No file = nothing to guess yet (unscored), or scored before the game existed.
import { existsSync, mkdirSync, readFileSync } from "fs";
import path from "path";
import { writeFileAtomic } from "./csv.js";
import { outcomeOf } from "./funnel.js";
import { isSafeFolderName } from "./paths.js";

export const GUESS_FILE = "guess.json";

// Fewer calls than this and "who ranks them better" is just noise.
export const MIN_CALLS_FOR_VERDICT = 5;

export class GuessError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Coins by distance from the AI's score. Computed, never stored, so the
// scale can change without rewriting history.
export function coinsFor(score, aiScore) {
  const diff = Math.abs(score - aiScore);
  return diff <= 3 ? 10 : diff <= 6 ? 5 : diff <= 10 ? 2 : 0;
}

// A guess from a request body: null when none was sent, else a whole 0-100.
export function parseGuess(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (typeof value === "boolean" || !Number.isInteger(n) || n < 0 || n > 100) {
    throw new GuessError("Your guess must be a whole number from 0 to 100");
  }
  return n;
}

export function readGuess(folderPath) {
  const file = path.join(folderPath, GUESS_FILE);
  if (!existsSync(file)) return null;
  try {
    const g = JSON.parse(readFileSync(file, "utf-8"));
    return g && typeof g.status === "string" ? g : null;
  } catch {
    return null;
  }
}

function writeGuess(folderPath, guess) {
  mkdirSync(folderPath, { recursive: true });
  writeFileAtomic(path.join(folderPath, GUESS_FILE), JSON.stringify(guess, null, 2));
}

export const hideScore = (folderPath) => writeGuess(folderPath, { status: "waiting" });
export const passGuess = (folderPath) => writeGuess(folderPath, { status: "passed", at: new Date().toISOString() });
export function saveGuess(folderPath, { score, aiScore, aiSource, at, origin = "app" }) {
  writeGuess(folderPath, {
    status: "guessed", score, ai_score: Number(aiScore), ai_source: aiSource, at: at || new Date().toISOString(), origin,
  });
}

const hasScore = (row) => row.match_score !== "" && row.match_score !== null && row.match_score !== undefined;

// Adds to a row (one that went through attachPipeline) what the pages need.
// scoreHidden is for the screens: match_score itself stays in the API, which
// the nightly search reads too.
export function attachGuess(row, applicationsDir) {
  const g = isSafeFolderName(row.folder) ? readGuess(path.join(applicationsDir, row.folder)) : null;
  const scoreHidden = g?.status === "waiting" && row.stage === "draft";
  return {
    ...row,
    guess: g?.status === "guessed"
      ? { score: g.score, ai_score: g.ai_score, coins: coinsFor(g.score, g.ai_score) }
      : null,
    scoreHidden,
    // Only a score they haven't seen can be guessed.
    canGuess: row.stage === "draft" && (scoreHidden || (!g && !hasScore(row))),
  };
}

const average = (list) => (list.length ? Math.round((list.reduce((s, v) => s + v, 0) / list.length) * 10) / 10 : null);

// How often a posting that led to a call was scored above one that didn't
// (ties count half): 0.5 is a coin flip, 1 is always right.
export function rankingAccuracy(calls, noCalls) {
  if (!calls.length || !noCalls.length) return null;
  let wins = 0;
  for (const c of calls) for (const n of noCalls) wins += c > n ? 1 : c === n ? 0.5 : 0;
  return Math.round((wins / (calls.length * noCalls.length)) * 100) / 100;
}

// rows: every application, with pipeline and guess attached.
export function gameSummary(rows, now = new Date()) {
  const guessed = rows.filter((r) => r.guess);
  const diffs = guessed.map((r) => r.guess.ai_score - r.guess.score);

  // A settled application is one we know the answer for: a call, a
  // rejection, or long enough silence (the funnel's own rule).
  const settled = guessed
    .map((r) => ({ guess: r.guess, outcome: outcomeOf(r, now) }))
    .filter((x) => x.outcome?.settled);
  const calls = settled.filter((x) => x.outcome.screen).map((x) => x.guess);
  const noCalls = settled.filter((x) => !x.outcome.screen).map((x) => x.guess);
  const side = (key) => ({
    call: average(calls.map((g) => g[key])),
    noCall: average(noCalls.map((g) => g[key])),
    accuracy: calls.length >= MIN_CALLS_FOR_VERDICT
      ? rankingAccuracy(calls.map((g) => g[key]), noCalls.map((g) => g[key]))
      : null,
  });

  return {
    coins: guessed.reduce((s, r) => s + r.guess.coins, 0),
    guesses: guessed.length,
    waiting: rows.filter((r) => r.scoreHidden).length,
    averageMe: average(guessed.map((r) => r.guess.score)),
    averageAi: average(guessed.map((r) => r.guess.ai_score)),
    averageDistance: average(diffs.map(Math.abs)),
    aiHigher: diffs.filter((d) => d > 0).length,
    meHigher: diffs.filter((d) => d < 0).length,
    truth: { calls: calls.length, noCalls: noCalls.length, callsNeeded: MIN_CALLS_FOR_VERDICT, me: side("score"), ai: side("ai_score") },
    recent: guessed
      .slice()
      .reverse()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 20)
      .map((r) => ({ folder: r.folder, company: r.company, role: r.role, date: r.date, stage: r.stage, ...r.guess })),
  };
}

// Before the game, the user kept their guess as a bare number in Next action
// (always typed before seeing the AI's score). Moves those into guess.json
// and empties the field. Safe to run again: a row already moved has no number
// left. With apply false it only lists what it would do.
export async function importNextActionGuesses(store, applicationsDir, { apply = false } = {}) {
  const found = [];
  for (const row of await store.listApplications()) {
    const text = String(row.next_action || "").trim();
    if (!/^\d{1,3}$/.test(text) || Number(text) > 100) continue;
    if (!hasScore(row) || !isSafeFolderName(row.folder)) continue;
    const folderPath = path.join(applicationsDir, row.folder);
    if (readGuess(folderPath)?.status === "guessed") continue;
    found.push({ folder: row.folder, next_action: row.next_action, match_score: row.match_score });
    if (!apply) continue;
    saveGuess(folderPath, {
      score: Number(text), aiScore: row.match_score, aiSource: "ledger", at: row.date, origin: "next_action",
    });
    await store.updateApplication(row.folder, { next_action: "" });
  }
  return found;
}
