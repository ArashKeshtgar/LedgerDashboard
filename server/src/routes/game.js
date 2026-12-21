// The Analyze game page: bets, the weekly bank and its settings.
import { saveGameSettings } from "../bets.js";

export function registerGameRoutes(app, ctx) {
  const { sendError } = ctx;
  const APPLICATIONS_DIR = ctx.paths.applications;
  const { gameView, currentBank } = ctx.game;

  // GET /api/game/bank - just the weekly bank, shown beside the Analyze button.
  app.get("/api/game/bank", async (req, res) => {
    try {
      res.json(await currentBank());
    } catch (err) {
      sendError(res, err);
    }
  });
  app.get("/api/game", async (req, res) => {
    try {
      res.json(await gameView());
    } catch (err) {
      sendError(res, err);
    }
  });

  // PUT /api/game - { line?, budget?, cap? }: the score a bet has to reach,
  // the weekly bank and the weekly real-money cap.
  app.put("/api/game", async (req, res) => {
    try {
      const changes = Object.fromEntries(
        ["line", "budget", "cap"].filter((k) => req.body?.[k] !== undefined).map((k) => [k, req.body[k]])
      );
      saveGameSettings(APPLICATIONS_DIR, changes);
      res.json(await gameView());
    } catch (err) {
      sendError(res, err);
    }
  });
}
