// The Pipeline board: stage definitions and the events that move a card.
import { FOLLOWUP_KEY } from "../pipeline.js";
import { ISO_DATE_RE } from "../text.js";

export function registerPipelineRoutes(app, ctx) {
  const { store, sendError } = ctx;
  const { findLedgerRow, withPipelineFor } = ctx.ledger;

  // GET /api/pipeline-stages - the stage definitions (ordered) + terminal states
  app.get("/api/pipeline-stages", async (req, res) => {
    try {
      res.json(await store.loadStages());
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/pipeline-events - move an application to a new stage (drag & drop
  // on the Pipeline board). Body: { folder, stage, note?, date? }
  app.post("/api/pipeline-events", async (req, res) => {
    try {
      const { folder, stage, note, date } = req.body || {};
      if (!folder || !stage) {
        return res.status(400).json({ error: "folder and stage are required" });
      }
      if (date && !ISO_DATE_RE.test(date)) {
        return res.status(400).json({ error: "date must be YYYY-MM-DD, optionally with THH:mm" });
      }

      const { stages, terminal } = await store.loadStages();
      const validKeys = new Set([...stages, ...terminal].map((s) => s.key));
      if (!validKeys.has(stage)) {
        return res.status(400).json({ error: `Unknown stage: ${stage}` });
      }

      const ledgerRow = await findLedgerRow(folder);
      if (!ledgerRow) return res.status(404).json({ error: `Unknown folder: ${folder}` });

      await store.appendEvent({ folder, stage, note, date });
      res.json(await withPipelineFor(folder));
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/pipeline-events/followup - log that a follow-up was sent, without
  // moving the card to a new stage. Body: { folder, note? }
  app.post("/api/pipeline-events/followup", async (req, res) => {
    try {
      const { folder, note } = req.body || {};
      if (!folder) return res.status(400).json({ error: "folder is required" });

      const ledgerRow = await findLedgerRow(folder);
      if (!ledgerRow) return res.status(404).json({ error: `Unknown folder: ${folder}` });

      await store.appendEvent({ folder, stage: FOLLOWUP_KEY, note: note || "Follow-up sent" });
      res.json(await withPipelineFor(folder));
    } catch (err) {
      sendError(res, err);
    }
  });

  // POST /api/pipeline-events/undo - take back a stage marked by mistake.
  // Body: { folder, all? } — removes the latest event, or with all:true every
  // event after the initial draft (back to where the row started). The
  // contact captured on "Approve & Apply" is left alone.
  app.post("/api/pipeline-events/undo", async (req, res) => {
    try {
      const { folder, all } = req.body || {};
      if (!folder) return res.status(400).json({ error: "folder is required" });

      const ledgerRow = await findLedgerRow(folder);
      if (!ledgerRow) return res.status(404).json({ error: `Unknown folder: ${folder}` });

      const removed = await store.removeEvents(folder, { all: all === true });
      if (removed.length === 0) {
        return res.status(409).json({ error: "Nothing to undo — this application is at its first stage" });
      }
      res.json({ ...(await withPipelineFor(folder)), removed });
    } catch (err) {
      sendError(res, err);
    }
  });
}
