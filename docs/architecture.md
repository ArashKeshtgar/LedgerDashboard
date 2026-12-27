# Server architecture

The Express server is split into layers. Each layer may use the ones below it, never the ones above.

```
routes/     HTTP only: read the request, call a service, send the answer
http/       cross-cutting middleware: login, the AI spending gate, errors, roles
services/   what the app does: ledger rows, analysis, the game, gap tags, fact bank
domain/     rules with no I/O (role families, the résumé profile, way in)
ai/         every Claude call: AiGateway, ModelPolicy, prompt helpers
stores/     the data store: CSV files or SQL Server, same interface
```

`src/app.js` is the composition root. It builds every service once, in `createContext`, and passes that one `ctx` object to each router's `register…Routes(app, ctx)`. Tests swap pieces through `deps`: `store`, `anthropic`, `ai`, `roleFamilies`, `engineGit`.

## Where things live

| Need | File |
|---|---|
| Rows with stage + role family; creating a row | `services/ledgerService.js` |
| Scoring a posting (Claude call, checks, `analysis.json`) | `services/analysisService.js` |
| Building a package (Claude call, guardian + repair turn, render, `plan.json`) | `services/packageBuilder.js` |
| Gap dictionary, aliases, closed-gap filter | `services/gapTags.js` |
| Fact bank and which facts a variant may use | `services/factBank.js` |
| Bets, bank, a posting's bet | `services/gameService.js` |
| "Way in" card: who to write to, drafts, what was sent (`applications/<folder>/way_in.json`) | `services/wayInService.js` (rules in `domain/wayIn.js`) |
| Weekly LinkedIn check, who accepted and who wrote (`daily/linkedin_check.json`) | `services/linkedinCheckService.js` (rule in `recruiterNext.js`) |
| "Posting check": skills the posting names against the built résumé PDF and the fact bank; the "ready to send" light and the Gaps page list | `services/postingCheckService.js` (rules in `domain/postingCheck.js`, skills in `server/skill_terms.yml`) |
| Engine folder paths | `services/enginePaths.js` |
| Which model a user gets | `ai/modelPolicy.js` |
| One person's résumé rules (`engine/profile.yml`; example in `server/profile.example.yml`) | `domain/resumeProfile.js` |
| Showing, checking and saving those rules, and their earlier versions from git (Settings page) | `services/profileService.js` |
| Which version is running (`server/version.json` from the Docker build, else git) | `services/appVersion.js` |
| Role families (`role_families.yml`) | `domain/roleFamilies.js` |

## Routers

| File | Routes |
|---|---|
| `reference.js` | motivation, version, ai/models, role-families, gap-tags |
| `pipeline.js` | pipeline-stages, pipeline-events (+ followup, undo) |
| `applications.js` | applications CRUD, skip, similar, files |
| `game.js` | game, game/bank |
| `reports.js` | usage, usage/calls, funnel |
| `nightly.js` | nightly runs, settings, reports, rejections |
| `profile.js` | profile, profile/history (Settings page) |
| `assistant.js` | assistant (behind the AI gate) |
| `packages.js` | analyze, reanalyze, build (behind the AI gate) |
| `recruiters.js` | recruiters, candidates, lookups |
| `wayIn.js` | way-in summary; applications/:id/way-in (+ people, sent, reply) |
| `postingCheck.js` | applications/:id/posting-check, posting-checks |
| `truth.js`, `eval.js`, `interviews.js` | Truth Bank, Evaluation, Interviews pages |

## Order that matters

- `installAuth` runs before every router.
- `installAiGate` runs before `assistant.js` and `packages.js`.
- In `recruiters.js`, `/recruiters/lookups` and `/recruiters/linkedin-check` are registered before `/recruiters/:id`.
- In `nightly.js`, `/nightly/settings` is registered before `/nightly/:date/report`.

## Next

- `roleOf` in `http/roles.js` always says "owner" until multi-user lands.
