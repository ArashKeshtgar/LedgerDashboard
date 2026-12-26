// The Settings page: the person's résumé rules (engine/profile.yml).
import { ProfileSaveError } from "../services/profileService.js";

export function registerProfileRoutes(app, ctx) {
  const { profile, sendError } = ctx;

  app.get("/api/profile", (req, res) => {
    try {
      res.json(profile.describe());
    } catch (err) {
      sendError(res, err);
    }
  });

  // Earlier saves, from the engine's git history.
  app.get("/api/profile/history", async (req, res) => {
    try {
      res.json(await profile.history());
    } catch (err) {
      sendError(res, err);
    }
  });

  // Body: { profile, base_version } — the whole profile, and the version the
  // page loaded, so two open tabs can't silently overwrite each other.
  app.put("/api/profile", async (req, res) => {
    try {
      const { profile: input, base_version } = req.body || {};
      res.json(await profile.save(input, base_version));
    } catch (err) {
      if (err instanceof ProfileSaveError) return res.status(err.status).json({ error: err.message, errors: err.errors });
      sendError(res, err);
    }
  });
}
