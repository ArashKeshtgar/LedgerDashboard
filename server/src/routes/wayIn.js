// The "Way in" card: people at the company, message drafts, and a log of what
// was sent (services/wayInService.js). No Claude call anywhere here.
import { WayInError } from "../services/wayInService.js";

export function registerWayInRoutes(app, ctx) {
  const { wayIn, sendError } = ctx;
  const handle = (work) => async (req, res) => {
    try {
      await work(req, res);
    } catch (err) {
      if (err instanceof WayInError) return res.status(err.status).json({ error: err.message });
      sendError(res, err);
    }
  };

  // GET /api/way-in - postings to message someone about, and the results so far
  app.get("/api/way-in", handle(async (req, res) => res.json(await wayIn.summary())));

  const base = "/api/applications/:id/way-in";
  app.get(base, handle(async (req, res) => res.json(await wayIn.view(req.params.id))));

  // Body: { name, linkedin_url?, title?, kind? } -> the card, plus `added` { id, known }
  app.post(`${base}/people`, handle(async (req, res) => {
    const added = await wayIn.addPerson(req.params.id, req.body);
    res.status(added.known ? 200 : 201).json({ ...(await wayIn.view(req.params.id)), added });
  }));

  // Body: { person, channel, text? }
  app.post(`${base}/sent`, handle(async (req, res) => {
    await wayIn.logSent(req.params.id, req.body || {});
    res.status(201).json(await wayIn.view(req.params.id));
  }));

  app.delete(`${base}/sent/:entry`, handle(async (req, res) => {
    await wayIn.undoSent(req.params.id, req.params.entry);
    res.json(await wayIn.view(req.params.id));
  }));

  // Body: { replied: boolean }
  app.post(`${base}/sent/:entry/reply`, handle(async (req, res) => {
    await wayIn.setReplied(req.params.id, req.params.entry, req.body?.replied !== false);
    res.json(await wayIn.view(req.params.id));
  }));
}
