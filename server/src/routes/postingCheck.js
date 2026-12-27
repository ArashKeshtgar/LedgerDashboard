// The "Posting check" card (services/postingCheckService.js). No Claude call.
import { PostingCheckError } from "../services/postingCheckService.js";

export function registerPostingCheckRoutes(app, ctx) {
  const { postingCheck, sendError } = ctx;

  // GET /api/applications/:id/posting-check - skills the posting names, and
  // which of them the built résumé PDF shows
  app.get("/api/applications/:id/posting-check", async (req, res) => {
    try {
      res.json(await postingCheck.view(req.params.id));
    } catch (err) {
      if (err instanceof PostingCheckError) return res.status(err.status).json({ error: err.message });
      sendError(res, err);
    }
  });
}
