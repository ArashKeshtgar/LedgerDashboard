// The spending brake in front of every route that calls Claude.

// Every Claude call spends API credit, so it has to start from a click in
// the dashboard: the client marks those three requests with X-AI-Request:
// app. A script (the nightly search, a curl) doesn't, and is refused unless
// AI_SCRIPT_CALLS opens it up. This is a spending brake, not security —
// anyone already past the login could send the header.
export const AI_ROUTES = {
  "/api/packages/analyze": "analyze",
  "/api/packages/reanalyze": "analyze",
  "/api/packages/build": "build",
  "/api/assistant": "assistant",
};

export function installAiGate(app, cfg) {
  app.post(Object.keys(AI_ROUTES), (req, res, next) => {
    if (req.get("x-ai-request") === "app") return next();
    const allowed = cfg.aiScriptCalls === "all" || (cfg.aiScriptCalls === "analyze" && AI_ROUTES[req.path] === "analyze");
    if (allowed) return next();
    res.status(403).json({
      error:
        "Claude calls only start from a button in the dashboard (they spend API credit). " +
        "Save the posting as a draft with POST /api/applications { postingText } and analyze it from its page.",
      code: "ai_manual_only",
    });
  });
}
