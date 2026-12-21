// The Analyze game as the routes see it (rules in bets.js, bank.js,
// estimate.js): the weekly bank, the game page, and one posting's bet.
import { bankView, guessFor, guessSummary, payoutFor, prizeFor } from "../bank.js";
import { betView, gameSummary } from "../bets.js";
import { estimateSummary } from "../estimate.js";

export class GameService {
  constructor({ ledger, applicationsDir }) {
    this.ledger = ledger;
    this.applicationsDir = applicationsDir;
  }

  // GET /api/game - the Analyze bets (bets.js) and how good the odds are.
  gameView = async () => {
    const dir = this.applicationsDir;
    const rows = await this.ledger.listRows();
    return {
      ...gameSummary(dir, rows),
      bank: bankView(dir, rows),
      guesses: guessSummary(dir),
      nightly: estimateSummary(dir),
    };
  };

  currentBank = async () => bankView(this.applicationsDir, await this.ledger.listRows());

  // One posting's bet, with its prize, and the odds before it's placed.
  postingBet = (row) => {
    const dir = this.applicationsDir;
    const { bet, odds } = betView(dir, row);
    return {
      bet: bet && { ...bet, prize: prizeFor(dir, row), guess: guessFor(dir, row.folder) },
      odds: odds && { ...odds, payout: payoutFor(dir, odds.estimate) },
    };
  };
}
