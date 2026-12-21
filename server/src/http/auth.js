// Login: the password gate, the session cookie and script bearer tokens.
import cookieSession from "cookie-session";
import { createLoginLimiter, passwordMatches } from "../security.js";

export function installAuth(app, cfg) {
  // Password gate — only active when DASHBOARD_PASSWORD is set (i.e. in a
  // deployed environment). Local use with no password has no login at all,
  // which is why config.js only lets it bind to 127.0.0.1.
  if (cfg.password) {
    app.set("trust proxy", 1); // Render/Railway sit behind a proxy — needed for secure cookies
    // Signed cookie session: nothing kept in server memory, so sessions
    // survive restarts and redeploys; rotating SESSION_SECRET logs every
    // device out.
    app.use(
      cookieSession({
        name: "ld_session",
        keys: [cfg.sessionSecret],
        maxAge: 30 * 24 * 60 * 60 * 1000,
        sameSite: "lax",
        httpOnly: true,
        secure: cfg.secureCookies ?? cfg.production,
      })
    );

    const limiter = createLoginLimiter();

    app.post("/api/login", (req, res) => {
      const ip = req.ip;
      const wait = limiter.retryAfterSeconds(ip);
      if (wait > 0) {
        res.set("Retry-After", String(wait));
        return res
          .status(429)
          .json({ error: `Too many wrong passwords — try again in ${Math.ceil(wait / 60)} min.` });
      }
      const { password } = req.body || {};
      if (!passwordMatches(password, cfg.password)) {
        limiter.recordFailure(ip);
        return res.status(401).json({ error: "Wrong password" });
      }
      limiter.recordSuccess(ip);
      req.session.authed = true;
      res.json({ authed: true });
    });

    app.post("/api/logout", (req, res) => {
      req.session = null;
      res.json({ authed: false });
    });

    // A script's bearer token counts as a logged-in session. Browsers never
    // send this header on their own, so it adds no cross-site exposure.
    const hasApiToken = (req) => {
      if (!cfg.apiToken) return false;
      const m = /^Bearer (.+)$/.exec(req.get("authorization") || "");
      return !!m && passwordMatches(m[1], cfg.apiToken);
    };

    app.get("/api/session", (req, res) => {
      res.json({ authed: !!req.session?.authed || hasApiToken(req), passwordRequired: true });
    });

    app.use("/api", (req, res, next) => {
      if (req.path === "/login" || req.path === "/session") return next();
      if (req.session?.authed || hasApiToken(req)) return next();
      res.status(401).json({ error: "Login required" });
    });
  } else {
    app.get("/api/session", (req, res) => res.json({ authed: true, passwordRequired: false }));
  }
}
