// The composition root: builds the services once, then hands them to the
// routers. Layers (see docs/architecture.md):
//   routes/   HTTP only — read the request, call a service, send the answer
//   services/ what the app does (ledger rows, analysis, the game, gap tags)
//   domain/   rules with no I/O (role families)
//   ai/       every Claude call (AiGateway, ModelPolicy, prompt helpers)
//   stores/   the data store (CSV files or SQL Server, same interface)
//   http/     cross-cutting middleware: login, the AI gate, errors, roles
import express from "express";
import { existsSync } from "fs";
import path from "path";
import { createEngineGit } from "./engineGit.js";
import { AiGateway } from "./ai/aiGateway.js";
import { RoleFamilies } from "./domain/roleFamilies.js";
import { installAiGate } from "./http/aiGate.js";
import { installAuth } from "./http/auth.js";
import { createErrorSender } from "./http/errors.js";
import { originGuard } from "./security.js";
import { LinkedInCheckService } from "./services/linkedinCheckService.js";
import { AnalysisService } from "./services/analysisService.js";
import { enginePaths } from "./services/enginePaths.js";
import { GameService } from "./services/gameService.js";
import { GapTags } from "./services/gapTags.js";
import { PackageBuilder } from "./services/packageBuilder.js";
import { PostingCheckService } from "./services/postingCheckService.js";
import { ProfileService } from "./services/profileService.js";
import { LedgerService } from "./services/ledgerService.js";
import { WayInService } from "./services/wayInService.js";
import { registerApplicationRoutes } from "./routes/applications.js";
import { registerAssistantRoutes } from "./routes/assistant.js";
import { registerEvalRoutes } from "./routes/eval.js";
import { registerGameRoutes } from "./routes/game.js";
import { registerInterviewRoutes } from "./routes/interviews.js";
import { registerNightlyRoutes } from "./routes/nightly.js";
import { registerPackageRoutes } from "./routes/packages.js";
import { registerPipelineRoutes } from "./routes/pipeline.js";
import { registerPostingCheckRoutes } from "./routes/postingCheck.js";
import { registerProfileRoutes } from "./routes/profile.js";
import { registerRecruiterRoutes } from "./routes/recruiters.js";
import { registerReferenceRoutes } from "./routes/reference.js";
import { registerReportRoutes } from "./routes/reports.js";
import { registerTruthRoutes } from "./routes/truth.js";
import { registerWayInRoutes } from "./routes/wayIn.js";

// Everything a router may use. Built once per app; tests swap pieces
// through `deps`.
function createContext(cfg, deps) {
  const store = deps.store;
  if (!store) throw new Error("createApp needs deps.store (see stores/index.js)");
  const paths = enginePaths(cfg.jobsearchDir);

  // Every Claude call goes through this (see ai/aiGateway.js).
  const ai = deps.ai || new AiGateway({ apiKey: cfg.anthropicApiKey, client: deps.anthropic || null });

  // Which role family each application belongs to (server/role_families.yml).
  // Read once at start: a broken file stops the server instead of mislabelling.
  const roleFamilies = deps.roleFamilies || RoleFamilies.load(cfg.roleFamiliesPath);

  const ledger = new LedgerService({ store, roleFamilies, applicationsDir: paths.applications });
  const gapTags = new GapTags({ gapTagsPath: paths.gapTags, gapAliasesPath: paths.gapAliases });

  const profile = new ProfileService({ paths, git: deps.engineGit || createEngineGit(paths.engine) });

  return {
    cfg,
    deps,
    store,
    paths,
    ai,
    roleFamilies,
    ledger,
    gapTags,
    profile,
    analysis: new AnalysisService({ ai, gapTags, paths, profile }),
    game: new GameService({ ledger, applicationsDir: paths.applications }),
    packages: new PackageBuilder({ ai, cfg, gapTags, ledger, paths, profile }),
    postingCheck: new PostingCheckService({ cfg, ledger, paths, readPdfs: deps.readPdfs }),
    wayIn: new WayInService({ ledger, store, paths }),
    linkedinCheck: new LinkedInCheckService({ store, dailyDir: paths.daily }),
    sendError: createErrorSender(cfg),
  };
}

// Builds the Express app from an already-validated config (see config.js).
// `deps.store` is the data store (stores/index.js — CSV files or SQL Server,
// same interface); application folders, the fact bank and the engine
// scripts are always files under cfg.jobsearchDir. `deps.anthropic` lets
// tests swap the Claude client for a fake.
export function createApp(cfg, deps = {}) {
  const ctx = createContext(cfg, deps);

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use("/api", originGuard(cfg.allowedOrigins));
  installAuth(app, cfg);

  registerReferenceRoutes(app, ctx);
  registerPipelineRoutes(app, ctx);
  registerApplicationRoutes(app, ctx);
  registerGameRoutes(app, ctx);
  registerReportRoutes(app, ctx);
  registerNightlyRoutes(app, ctx);
  registerProfileRoutes(app, ctx);
  registerWayInRoutes(app, ctx);
  registerPostingCheckRoutes(app, ctx);

  // Routes that call Claude sit behind the spending gate.
  installAiGate(app, cfg);
  registerAssistantRoutes(app, ctx);
  registerPackageRoutes(app, ctx);

  registerRecruiterRoutes(app, ctx);

  const { store, sendError, paths } = ctx;
  const { withPipeline } = ctx.ledger;
  registerTruthRoutes(app, { cfg, store, withPipeline, sendError, engineDir: paths.engine, git: deps.engineGit });
  registerEvalRoutes(app, { store, withPipeline, sendError, engineDir: paths.engine });
  registerInterviewRoutes(app, { store, sendError, engineDir: paths.engine });

  // Serve the built React app (so no dev server / Vite is needed to use this)
  if (existsSync(cfg.clientDist)) {
    app.use(express.static(cfg.clientDist));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(cfg.clientDist, "index.html"));
    });
  }

  return app;
}
