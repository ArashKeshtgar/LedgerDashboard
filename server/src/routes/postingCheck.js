// The "Posting check" card (services/postingCheckService.js). No Claude call.
import { PostingCheckError } from "../services/postingCheckService.js";

export function registerPostingCheckRoutes(app, ctx) {
  const { postingCheck, sendError } = ctx;

  const handle = (work) => async (req, res) => {
    try {
      res.json(await work(req));
    } catch (err) {
      if (err instanceof PostingCheckError) return res.status(err.status).json({ error: err.message });
      sendError(res, err);
    }
  };

  // GET /api/posting-checks - every built application with the skills its
  // résumé doesn't show (Gaps page)
  app.get("/api/posting-checks", handle(() => postingCheck.all()));

  // GET /api/applications/:id/posting-check - skills the posting names, and
  // which of them the built résumé PDF shows
  app.get("/api/applications/:id/posting-check", handle((req) => postingCheck.view(req.params.id)));
}
