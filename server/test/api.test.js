import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import path from "path";
import Anthropic from "@anthropic-ai/sdk";
import { todayISO } from "../src/text.js";
import { FOLDER_A, FOLDER_B, fakeAnthropic, fakeMessages, makeDataDir, startApp, testConfig } from "./fixture.js";
import { bankView } from "../src/bank.js";
import { importNextActionEstimates } from "../src/estimate.js";
import { createCsvStore } from "../src/stores/csvStore.js";
import { createSqlStore } from "../src/stores/sqlStore.js";
import { migrateCsvToSql } from "../src/stores/migrate.js";
import { createTestDatabase, sqlAvailable } from "./sqlTestDb.js";

// The whole API suite runs once per store: the CSV files, and (when a SQL
// Server is configured) a throwaway SQL database seeded from the same
// fixture through the real migration. Same requests, same expectations.
const KINDS = sqlAvailable ? ["csv", "sql"] : ["csv"];

let testDb;
beforeAll(async () => {
  if (sqlAvailable) testDb = await createTestDatabase();
}, 60_000);
afterAll(async () => {
  await testDb?.drop();
});

describe.each(KINDS)("%s store", (kind) => {
let data;
let server;
let store;

beforeEach(async () => {
  data = makeDataDir();
  const csvStore = createCsvStore(data.engine);
  if (kind === "sql") {
    await migrateCsvToSql({ csvStore, pool: testDb.pool, replace: true });
    store = createSqlStore(testDb.pool);
  } else {
    store = csvStore;
  }
});

afterEach(async () => {
  await server?.close();
  server = null;
  data.cleanup();
});

const start = (cfg, deps = {}) => startApp(cfg, { ...deps, store });
const ledgerFolders = async () => (await store.listApplications()).map((r) => r.folder);

describe("the Analyze bet", () => {
  const appDir = (f) => path.join(data.engine, "applications", f);
  const analysis = (score) => ({
    base_variant: "dotnet_azure", match_score: score, recommendation: "apply",
    reasoning: "Ok.", gaps: [], gap_tags: [],
  });
  const nightly = { company: "Initech", role: "Dev", postingText: "C#", variant: "dotnet_azure", match_score: 70 };
  // Claude with a price: 1000 tokens in and out on Sonnet cost $0.012.
  const pricedClaude = (scores) => {
    const left = [...scores];
    return {
      messages: fakeMessages(() => ({
        model: "claude-sonnet-5", usage: { input_tokens: 1000, output_tokens: 1000 },
        content: [{ type: "tool_use", input: analysis(left.shift()) }],
      })),
    };
  };
  const draft = async (score) =>
    (await (await server.call("POST", "/api/applications", { body: { ...nightly, match_score: score } })).json()).folder;
  const analyze = async (folder) =>
    (await (await server.call("POST", "/api/packages/reanalyze", { body: { folder } })).json()).application;
  const detail = async (folder) => (await server.call("GET", `/api/applications/${folder}`)).json();
  const game = async () => (await server.call("GET", "/api/game")).json();
  const settings = (body) => server.call("PUT", "/api/game", { body });

  it("shows the odds before Analyze and settles the bet after it", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([70, 72, 50, 60, 54, 58]) });
    expect((await game()).line).toBe(70);
    await settings({ line: 55 });
    const folders = [];
    for (let i = 0; i < 6; i++) folders.push(await draft(62));
    expect(await detail(folders[0])).toMatchObject({ match_score: "62", bet: null, odds: { estimate: 62, line: 55, similar: 0 } });

    const before = await game();
    const results = [];
    for (const f of folders.slice(0, 5)) results.push((await analyze(f)).bet);
    expect(results.map((b) => b.won)).toEqual([true, true, false, true, false]);
    expect(results[0]).toMatchObject({ score: 70, estimate: 62, line: 55, usd: 0.012 });
    expect((await detail(folders[5])).odds).toEqual({ estimate: 62, line: 55, range: 3, similar: 5, wins: 3, payout: 0.75 });
    await analyze(folders[5]);

    const g = await game();
    expect(g).toMatchObject({ bets: before.bets + 6, losses: before.losses + 2, streak: 1, spent: 0.072, burned: 0.024 });
    expect(g.recent[0]).toMatchObject({ folder: folders[5], won: true });
  });

  it("judges every bet by the win line, which only goes up from 55", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([60]) });
    await settings({ line: 55 });
    const folder = await draft(62);
    expect((await analyze(folder)).bet.won).toBe(true);
    for (const line of [54, 96, 60.5, "60", null]) {
      expect((await server.call("PUT", "/api/game", { body: { line } })).status).toBe(400);
    }
    const g = await (await server.call("PUT", "/api/game", { body: { line: 61 } })).json();
    expect(g).toMatchObject({ line: 61, burned: 0.012 });
    expect(g.byLine.find((l) => l.line === 55).burned).toBe(0);
    expect((await detail(folder)).bet).toMatchObject({ won: false, line: 61 });
  });

  it("keeps a skipped posting's folder and cost as a bet, out of the ledger", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([40]) });
    const created = await (await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dev", postingText: "C#" },
    })).json();
    const { folder } = created;
    expect(created.bet).toMatchObject({ won: false, score: 40, estimate: null });
    expect((await server.call("POST", `/api/applications/${folder}/skip`)).status).toBe(200);
    expect(await ledgerFolders()).not.toContain(folder);
    expect(existsSync(appDir(folder))).toBe(false);

    expect((await game()).recent[0]).toMatchObject({ company: "Initech", skipped: true, won: false, usd: 0.012 });
    const usage = await (await server.call("GET", "/api/usage")).json();
    expect(usage.usd).toBeCloseTo(0.012, 6);
    expect(usage.packages[0]).toMatchObject({ folder: `_skipped/${folder}`, company: "Initech" });

    await server.call("POST", "/api/pipeline-events", { body: { folder: FOLDER_A, stage: "applied" } });
    expect((await server.call("POST", `/api/applications/${FOLDER_A}/skip`)).status).toBe(409);
    expect((await server.call("POST", "/api/applications/nope/skip")).status).toBe(404);
  });

  const bank = async () => (await server.call("GET", "/api/game/bank")).json();
  const send = (folder) => server.call("POST", "/api/pipeline-events", { body: { folder, stage: "applied" } });

  it("burns a lost stake, returns a won one, and pays the prize only once sent", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([80, 60, 85]) });
    expect(await bank()).toMatchObject({ budget: 2, cap: 4, balance: 2, realSpent: 0, locked: null });
    const won = await draft(72);
    // Nothing to judge the odds by yet: even money.
    expect((await analyze(won)).bet).toMatchObject({ won: true, prize: { usd: 0.012, paid: false } });
    expect(await bank()).toMatchObject({ balance: 2, waiting: 0.012, realSpent: 0.012 });
    await analyze(await draft(65));
    expect(await bank()).toMatchObject({ balance: 1.988, burned: 0.012, realSpent: 0.024 });

    await send(won);
    expect(await bank()).toMatchObject({ balance: 2, prizes: 0.012, waiting: 0, realSpent: 0.024 });
    expect((await detail(won)).bet.prize).toEqual({ usd: 0.012, paid: true });
    await server.call("POST", "/api/pipeline-events/undo", { body: { folder: won } });
    expect((await bank()).balance).toBe(1.988);
    // A lower line re-judges the statistics, never the bank.
    await settings({ line: 55 });
    expect((await game()).losses).toBe(0);
    expect((await bank()).balance).toBe(1.988);
  });

  it("settles the guess duel against the nightly estimate", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([70, 70, 70, 60]) });
    const duel = async (nightlyScore, guess) => {
      const folder = await draft(nightlyScore);
      const res = await server.call("POST", "/api/packages/reanalyze", { body: { folder, guess } });
      return { status: res.status, guess: (await res.json()).application?.bet?.guess };
    };
    expect((await duel(66, 70)).guess).toMatchObject({ you: 70, ai: 66, off: 0, points: 10, duel: "you" });
    expect((await duel(71, 74)).guess).toMatchObject({ off: 4, aiOff: 1, points: 2, duel: "ai" });
    expect((await duel(68, 72)).guess).toMatchObject({ points: 5, duel: "draw" });
    expect((await duel(62, "")).guess).toBeNull();
    for (const bad of [101, -1, 7.5, "x"]) expect((await duel(62, bad)).status).toBe(400);
    expect((await game()).guesses).toMatchObject({
      guesses: 3, points: 17, exact: 1, youWon: 1, aiWon: 1, draws: 1, yourDistance: 2, aiDistance: 2.3,
    });
  });

  it("pays no second prize for analyzing the same posting again", async () => {
    server = await start(testConfig(data.root), { anthropic: pricedClaude([80, 85]) });
    const folder = await draft(72);
    await analyze(folder);
    await analyze(folder);
    expect(await bank()).toMatchObject({ waiting: 0.012, realSpent: 0.024 });
  });

  it("locks an empty bank until unlocked, and the real-money cap for good", async () => {
    let calls = 0;
    const claude = pricedClaude([40, 40, 40, 80]);
    const counted = { messages: { stream: (r) => { calls++; return claude.messages.stream(r); } } };
    server = await start(testConfig(data.root), { anthropic: counted });
    expect((await settings({ budget: 0.05 })).status).toBe(400);
    const tiny = path.join(data.engine, "applications", "_game", "settings.json");
    await settings({ budget: 0.1, cap: 0.1 });
    expect(JSON.parse(readFileSync(tiny, "utf-8"))).toEqual({ win_line: 70, budget: 0.1, cap: 0.1 });

    // Eight lost bets this week leave less than one stake in the bank.
    const bets = path.join(data.engine, "applications", "_game", "bets.jsonl");
    const lost = { at: new Date().toISOString(), folder: "gone", usd: 0.012, score: 40, line: 70, won: false, prize: 0 };
    writeFileSync(bets, `${JSON.stringify(lost)}\n`.repeat(8));
    expect((await bank()).locked).toBe("bank");
    const folder = await draft(72);
    const again = (body = {}) => server.call("POST", "/api/packages/reanalyze", { body: { folder, ...body } });
    const refused = await again();
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("bank_empty");
    expect((await server.call("POST", "/api/packages/analyze", { body: { company: "X", role: "Dev", postingText: "C#" } })).status).toBe(409);
    expect(calls).toBe(0);
    expect((await again({ unlock: true })).status).toBe(200);
    expect(await bank()).toMatchObject({ unlocks: 1, realSpent: 0.012 });

    // Deleting a draft doesn't give the real money back.
    await server.call("DELETE", `/api/applications/${folder}`);
    expect((await bank()).realSpent).toBe(0.012);
    writeFileSync(path.join(data.engine, "applications", "_unfiled", "ai_usage.jsonl"),
      JSON.stringify({ at: new Date().toISOString(), kind: "analyze", usd: 0.095 }) + "\n");
    const other = await draft(72);
    const capped = await server.call("POST", "/api/packages/reanalyze", { body: { folder: other, unlock: true } });
    expect((await capped.json()).code).toBe("real_cap");
    expect(calls).toBe(1);
  });

  it("starts a new bank every Monday; a prize counts in the week it was sent", () => {
    const dir = path.join(data.engine, "applications");
    mkdirSync(path.join(dir, "_game"), { recursive: true });
    writeFileSync(path.join(dir, "_game", "bets.jsonl"), [
      { at: new Date(2026, 11, 20, 23).toISOString(), folder: "a", usd: 0.1, won: true, prize: 0.2 },
      { at: new Date(2026, 11, 20, 22).toISOString(), folder: "b", usd: 0.1, won: false, prize: 0 },
    ].map((b) => JSON.stringify(b)).join("\n"));
    const rows = [{ folder: "a", stageHistory: [{ stage: "applied", date: "2026-12-21" }] }];
    expect(bankView(dir, rows, new Date(2026, 11, 20, 23, 30))).toMatchObject({ burned: 0.1, prizes: 0, balance: 1.9 });
    expect(bankView(dir, rows, new Date(2026, 11, 21, 9))).toMatchObject({ burned: 0, prizes: 0.2, balance: 2.2 });
  });

  it("keeps the nightly estimate beside the Analyze score that replaced it", async () => {
    server = await start(testConfig(data.root), { anthropic: fakeAnthropic(() => analysis(78)) });
    const { folder } = await (await server.call("POST", "/api/applications", { body: nightly })).json();
    const nightlyStats = async () => (await (await server.call("GET", "/api/game")).json()).nightly;
    expect((await nightlyStats()).count).toBe(0);
    const again = () => server.call("POST", "/api/packages/reanalyze", { body: { folder } });
    await again();
    await again(); // Analyze against Analyze says nothing about the nightly score
    expect(await nightlyStats()).toEqual({
      count: 1, averageNightly: 70, averageAnalyze: 78, averageDistance: 8, within5: 0, within10: 1, analyzeHigher: 1, nightlyHigher: 0,
    });
    await server.call("POST", `/api/applications/${folder}/skip`);
    expect((await nightlyStats()).count).toBe(1);
  });

  it("moves the nightly scores kept in Next action, once as estimates", async () => {
    server = await start(testConfig(data.root));
    const dir = path.join(data.engine, "applications");
    mkdirSync(appDir(FOLDER_A), { recursive: true });
    const { folder: unanalyzed } = await (await server.call("POST", "/api/applications", { body: nightly })).json();
    await store.updateApplication(FOLDER_A, { next_action: "66" });
    await store.updateApplication(FOLDER_B, { next_action: "call 66" });
    await store.updateApplication(unanalyzed, { next_action: "70" });
    const found = await importNextActionEstimates(store, dir);
    expect(found.map((f) => [f.folder, f.compared]).sort()).toEqual([[FOLDER_A, true], [unanalyzed, false]].sort());
    expect((await store.getApplication(FOLDER_A)).next_action).toBe("66"); // a dry run changes nothing
    expect(await importNextActionEstimates(store, dir, { apply: true })).toHaveLength(2);
    expect(await importNextActionEstimates(store, dir, { apply: true })).toHaveLength(0);
    expect((await store.getApplication(FOLDER_A)).next_action).toBe("");
    expect((await store.getApplication(unanalyzed)).next_action).toBe("");
    expect((await store.getApplication(FOLDER_B)).next_action).toBe("call 66");
    expect(await (await server.call("GET", "/api/game")).json()).toMatchObject({
      nightly: { count: 1, averageNightly: 66, averageAnalyze: 70 },
    });
  });
});

describe("evaluation", () => {
  const appDir = (f) => path.join(data.engine, "applications", f);
  beforeEach(async () => {
    writeFileSync(path.join(appDir(FOLDER_A), "posting.txt"), "C# developer wanted", "utf-8");
    writeFileSync(
      path.join(appDir(FOLDER_A), "analysis.json"),
      JSON.stringify({ source: "engine", match_score: 82, recommendation: "apply" }),
      "utf-8"
    );
    server = await start(testConfig(data.root));
  });

  it("serves the labeling queue without the model's score", async () => {
    const items = await (await server.call("GET", "/api/eval/items")).json();
    expect(items.map((i) => i.folder)).toEqual([FOLDER_A]); // FOLDER_B has no posting
    expect(items[0]).toMatchObject({ posting: "C# developer wanted", label: null });
    expect(JSON.stringify(items)).not.toMatch(/82|match_score|recommendation/);
  });

  it("saves, reports and clears a label", async () => {
    const put = (body) => server.call("PUT", `/api/eval/labels/${FOLDER_A}`, { body });
    expect((await put({ label: "maybe" })).status).toBe(400);
    expect((await server.call("PUT", `/api/eval/labels/${FOLDER_B}`, { body: { label: "skip" } })).status).toBe(404);

    expect((await put({ label: "skip", note: "too senior" })).status).toBe(200);
    expect(JSON.parse(readFileSync(path.join(appDir(FOLDER_A), "eval_label.json"), "utf-8")))
      .toMatchObject({ label: "skip", note: "too senior" });

    const report = await (await server.call("GET", "/api/eval/report?threshold=70")).json();
    expect(report).toMatchObject({ labeled: 1, skip: 1 });
    expect(report.overall).toMatchObject({ fp: 1, accuracy: 0 });
    expect(report.mistakes[0]).toMatchObject({ folder: FOLDER_A, kind: "false_alarm", score: 82 });

    expect((await put({ label: null })).status).toBe(200);
    expect(existsSync(path.join(appDir(FOLDER_A), "eval_label.json"))).toBe(false);
  });
});

describe("interviews", () => {
  const dir = () => path.join(data.engine, "interviews");
  const writeBank = (bank) => {
    mkdirSync(dir(), { recursive: true });
    writeFileSync(path.join(dir(), "question_bank.json"), typeof bank === "string" ? bank : JSON.stringify(bank), "utf-8");
  };
  const interview = (id, folder) => ({ id, date: "2026-09-10", company: "Acme", application_folder: folder, record: `${id}.md` });

  beforeEach(async () => {
    server = await start(testConfig(data.root));
  });

  it("is an empty bank before the file exists", async () => {
    const body = await (await server.call("GET", "/api/interviews")).json();
    expect(body).toEqual({ updated: null, interviews: [], questions: [] });
  });

  it("serves interviews with their record and whether the application is tracked", async () => {
    writeBank({
      updated: "2026-09-11",
      interviews: [interview("i1", FOLDER_A), interview("i2", "2026-09-05__Gone__Role")],
      questions: [{ id: "q1", question: "How do you deploy an API?", source: "asked", asked_in: ["i1"] }],
    });
    writeFileSync(path.join(dir(), "i1.md"), "# Acme notes", "utf-8");
    const body = await (await server.call("GET", "/api/interviews")).json();
    expect(body.interviews.map((i) => [i.id, i.tracked, i.recordText])).toEqual([
      ["i1", true, "# Acme notes"],
      ["i2", false, null],
    ]);
    expect(body.questions[0]).toMatchObject({ id: "q1", asked_in: ["i1"] });
  });

  it("never reads a record outside the interviews folder", async () => {
    writeFileSync(path.join(data.engine, "secret.md"), "nope", "utf-8");
    writeBank({ interviews: [{ ...interview("i1", FOLDER_A), record: "../secret.md" }], questions: [] });
    const body = await (await server.call("GET", "/api/interviews")).json();
    expect(body.interviews[0].recordText).toBeNull();
  });

  it("names the mistake in a hand-edited bank", async () => {
    writeBank("{ not json");
    let res = await server.call("GET", "/api/interviews");
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/not valid JSON/);

    writeBank({ interviews: [], questions: [{ id: "q1", question: "?", asked_in: ["missing"] }] });
    res = await server.call("GET", "/api/interviews");
    expect((await res.json()).error).toMatch(/unknown interview "missing"/);
  });
});

describe("cross-origin guard", () => {
  beforeEach(async () => {
    server = await start(testConfig(data.root));
  });

  it("refuses a read from a foreign website", async () => {
    const res = await server.call("GET", "/api/applications", {
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("refuses a delete preflight from a foreign website", async () => {
    const res = await server.call("OPTIONS", `/api/applications/${FOLDER_A}`, {
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "DELETE" },
    });
    expect(res.status).toBe(403);
  });

  it("allows same-origin and non-browser requests", async () => {
    expect((await server.call("GET", "/api/applications")).status).toBe(200);
    const sameOrigin = await server.call("GET", "/api/applications", {
      headers: { Origin: server.base },
    });
    expect(sameOrigin.status).toBe(200);
  });

  it("allows the Vite dev origin and echoes it (never *)", async () => {
    const res = await server.call("GET", "/api/applications", {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
  });
});

describe("applications are addressed by folder, not row position", () => {
  beforeEach(async () => {
    server = await start(testConfig(data.root));
  });

  it("uses the folder as the id", async () => {
    const rows = await (await server.call("GET", "/api/applications")).json();
    expect(rows.map((r) => r.id)).toEqual([FOLDER_A, FOLDER_B]);
  });

  it("serves the funnel and the nightly rejections, marking ones added anyway", async () => {
    const funnel = await (await server.call("GET", "/api/funnel")).json();
    expect(funnel.totals).toBeDefined();
    expect(funnel.forecast.scenarios).toHaveLength(5);

    mkdirSync(path.join(data.engine, "daily"), { recursive: true });
    writeFileSync(
      path.join(data.engine, "daily", "2026-10-03.md"),
      "## رد در پیش‌غربال\n| شرکت | عنوان | دلیل |\n|---|---|---|\n| Acme | Backend Developer | Python محور |\n| Initech | Dev | ۸+ سال |\n"
    );
    const initechAgain = "## رد در پیش‌غربال\n| شرکت | عنوان | دلیل |\n|---|---|---|\n| Initech | Dev | ۱۰+ سال |\n";
    writeFileSync(path.join(data.engine, "daily", "2026-10-04.md"), initechAgain);
    const body = await (await server.call("GET", "/api/rejections")).json();
    expect(body.unreviewed).toBe(2);
    expect(body.groups.map((g) => [g.company, g.bucket, g.trackedFolder, g.nights.length])).toEqual([
      ["Initech", "seniority", null, 2],
      ["Acme", "other stack", FOLDER_A, 1],
    ]);
    expect(body.trend.length).toBeGreaterThan(0);

    const initech = body.groups[0].key;
    const marked = await (await server.call("POST", "/api/rejections/review", { body: { keys: [initech] } })).json();
    expect(marked.unreviewed).toBe(1);
    expect((await (await server.call("GET", "/api/rejections?summary=1")).json()).unreviewed).toBe(1);
    // Turned down again on a later night -> it counts as new again.
    writeFileSync(path.join(data.engine, "daily", "2026-10-05.md"), initechAgain);
    expect((await (await server.call("GET", "/api/rejections?summary=1")).json()).unreviewed).toBe(2);
    expect((await server.call("POST", "/api/rejections/review", { body: { keys: [] } })).status).toBe(400);
  });

  it("lists earlier postings like this one with how each went", async () => {
    const write = (f, t) => writeFileSync(path.join(data.engine, "applications", f, "posting.txt"), t);
    write(FOLDER_A, "Senior C# .NET Core developer, Azure, SQL Server, React, banking.");
    write(FOLDER_B, "Senior C# .NET Core developer for a banking client: Azure, SQL Server, Angular.");
    const res = await server.call("GET", `/api/applications/${FOLDER_A}/similar`);
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list).toEqual([
      expect.objectContaining({ folder: FOLDER_B, company: "Globex", role: "Data Engineer", stage: expect.any(String) }),
    ]);
    expect(list[0].similarity).toBeGreaterThan(0.4);
    expect((await server.call("GET", "/api/applications/nope/similar")).status).toBe(404);
  });

  it("serves a file from the folder as a download, and only files listed there", async () => {
    writeFileSync(path.join(data.engine, "applications", FOLDER_A, "CoverLetter.md"), "Dear team");
    const res = await server.call("GET", `/api/applications/${FOLDER_A}/files/CoverLetter.md`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("attachment");
    expect(await res.text()).toBe("Dear team");

    const missing = await server.call("GET", `/api/applications/${FOLDER_A}/files/nope.pdf`);
    expect(missing.status).toBe(404);
    const escape = await server.call("GET", `/api/applications/${FOLDER_A}/files/..%2F..%2Fledger.csv`);
    expect(escape.status).toBe(404);
    const otherRow = await server.call("GET", `/api/applications/not-a-folder/files/CoverLetter.md`);
    expect(otherRow.status).toBe(404);
  });

  it("deletes exactly the requested row and its folder", async () => {
    const res = await server.call("DELETE", `/api/applications/${FOLDER_B}`);
    expect(res.status).toBe(200);
    expect(await ledgerFolders()).toEqual([FOLDER_A]);
    expect(existsSync(path.join(data.engine, "applications", FOLDER_B))).toBe(false);
    expect(existsSync(path.join(data.engine, "applications", FOLDER_A))).toBe(true);
  });

  it("still deletes the right row after an earlier row was removed", async () => {
    // With index ids, deleting row 0 turned the client's "row 1" into row 0.
    await server.call("DELETE", `/api/applications/${FOLDER_A}`);
    const res = await server.call("DELETE", `/api/applications/${FOLDER_B}`);
    expect(res.status).toBe(200);
    expect(await ledgerFolders()).toEqual([]);
  });

  it("refuses traversal-shaped ids and leaves the fact bank alone", async () => {
    const res = await server.call("DELETE", `/api/applications/${encodeURIComponent("../facts")}`);
    expect(res.status).toBe(404);
    expect(existsSync(path.join(data.engine, "facts", "projects.yml"))).toBe(true);
    expect(await ledgerFolders()).toEqual([FOLDER_A, FOLDER_B]);
  });

  it("edits the requested row by folder", async () => {
    const res = await server.call("PATCH", `/api/applications/${FOLDER_B}`, {
      body: { notes: "called back", company: "ignored — not editable" },
    });
    const row = await res.json();
    expect(row.folder).toBe(FOLDER_B);
    expect(row.notes).toBe("called back");
    expect(row.company).toBe("Globex");
  });

  it.skipIf(kind !== "csv")("writes the ledger atomically without leaving temp files", async () => {
    await server.call("PATCH", `/api/applications/${FOLDER_A}`, { body: { notes: "x" } });
    expect(readdirSync(data.engine).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});

describe("resume engine", () => {
  const packageInput = {
    summary: "Summary.",
    bullets: [{ fact_id: "proj.demo.one", text: "Built a demo." }],
    skill_ids: ["skill.languages"],
    match_report_markdown: "# Match",
    interview_questions_markdown: "# Questions",
    cover_letter_markdown: "Body.",
  };

  it("analyze creates a draft row and saves the posting", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 81, recommendation: "apply",
      reasoning: "Good fit.", gaps: ["No SSIS"], gap_tags: ["etl-ssis"],
    }));
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "SQL Developer", postingText: "We need SQL." },
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.id).toBe(body.folder);
    expect(readFileSync(path.join(data.engine, "applications", body.folder, "posting.txt"), "utf-8"))
      .toBe("We need SQL.");
  });

  it("analyze reports a rejected API key instead of a bare 500", async () => {
    const anthropic = fakeAnthropic(() => {
      throw new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, "invalid x-api-key", new Headers());
    });
    server = await start({ ...testConfig(data.root), production: true }, { anthropic });

    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "SQL Developer", postingText: "We need SQL." },
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("analyze sends a strict tool and cleans gap_tags before saving", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 140, recommendation: "apply",
      reasoning: "Good fit.", gaps: ["No SSIS", "No Redis"], gap_tags: ["ETL SSIS", "caching-redis", "etl-ssis"],
    }));
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "SQL Developer", postingText: "We need SQL." },
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(anthropic.calls[0].tools[0].strict).toBe(true);
    expect(body.match_score).toBe(100);
    const row = await (await server.call("GET", `/api/applications/${body.folder}`)).json();
    expect(row.gap_tags).toBe("etl-ssis,caching-redis");
  });

  it("files each Claude call's cost with its package and totals the month", async () => {
    const anthropic = {
      calls: [],
      messages: fakeMessages(() => ({
        model: "claude-sonnet-5",
        usage: { input_tokens: 1000, cache_read_input_tokens: 20000, cache_creation_input_tokens: 0, output_tokens: 2000 },
        content: [{ type: "tool_use", input: {
          base_variant: "dotnet_azure", match_score: 70, recommendation: "apply",
          reasoning: "Ok.", gaps: [], gap_tags: [],
        } }],
      })),
    };
    server = await start(testConfig(data.root, { aiMonthlyBudget: 20 }), { anthropic });
    const ai = { "X-AI-Request": "app" };
    const { folder } = await (await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dev", postingText: "C#" }, headers: ai,
    })).json();
    await server.call("POST", "/api/packages/reanalyze", { body: { folder }, headers: ai });

    // 1000*2 + 20000*0.2 + 2000*10 per million = $0.026 a call
    const row = await (await server.call("GET", `/api/applications/${folder}`)).json();
    expect(row.usage.calls).toBe(2);
    expect(row.usage.usd).toBeCloseTo(0.052, 6);
    expect(row.usage.byKind).toEqual({ analyze: 0.026, reanalyze: 0.026 });
    expect(row.usage.list[0]).toMatchObject({ kind: "analyze", model: "claude-sonnet-5", cache_read: 20000 });

    const month = await (await server.call("GET", "/api/usage")).json();
    expect(month.budget).toBe(20);
    expect(month.usd).toBeCloseTo(0.052, 6);
    expect(month.packages).toEqual([
      expect.objectContaining({ folder, company: "Initech", role: "Dev", calls: 2 }),
    ]);
    const empty = await (await server.call("GET", "/api/usage?month=2001-01")).json();
    expect(empty).toMatchObject({ usd: 0, calls: 0, packages: [] });

    const calls = await (await server.call("GET", "/api/usage/calls")).json();
    expect(calls.calls.map((c) => c.kind)).toEqual(["analyze", "reanalyze"]);
    expect(calls.calls[0]).toEqual({ at: expect.any(String), kind: "analyze", usd: 0.026, folder });
    const none = await (await server.call("GET", "/api/usage/calls?since=2999-01-01")).json();
    expect(none.calls).toEqual([]);
  });

  it("runs analyze and build on the model the request picks, and refuses an unknown one", async () => {
    const anthropic = fakeAnthropic((req) => (req.tools[0].name === "submit_package" ? packageInput : {
      base_variant: "dotnet_azure", match_score: 70, recommendation: "apply",
      reasoning: "Ok.", gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const posting = { company: "Initech", role: "Dev", postingText: "C#" };
    const { folder } = await (await server.call("POST", "/api/packages/analyze", { body: posting })).json();
    await server.call("POST", "/api/packages/reanalyze", { body: { folder, model: "claude-opus-5-5" } });
    const build = { ...posting, folder, base_variant: "dotnet_azure" };
    await server.call("POST", "/api/packages/build", { body: build });
    const paid = anthropic.calls.length;
    await server.call("POST", "/api/packages/build", { body: { ...build, model: "claude-sonnet-5" } });

    const [analyze, reanalyze, buildDefault] = anthropic.calls;
    expect(analyze).toMatchObject({ model: "claude-sonnet-5", tool_choice: { type: "tool", name: "submit_analysis" } });
    expect(analyze.output_config).toBeUndefined();
    // Opus 5.5 answers a forced tool_choice with a 400.
    const opus = { model: "claude-opus-5-5", tool_choice: { type: "auto" }, output_config: { effort: "high" } };
    expect(reanalyze).toMatchObject(opus);
    expect(buildDefault).toMatchObject(opus);
    expect(anthropic.calls[paid]).toMatchObject({
      model: "claude-sonnet-5", tool_choice: { type: "tool", name: "submit_package" },
    });

    const before = anthropic.calls.length;
    for (const [url, body] of [["analyze", posting], ["reanalyze", { folder }], ["build", build]]) {
      for (const model of ["claude-fable-5-2", "toString"]) {
        const res = await server.call("POST", `/api/packages/${url}`, { body: { ...body, model } });
        expect(res.status).toBe(400);
      }
    }
    expect(anthropic.calls).toHaveLength(before);
  }, 30_000);

  it("lists the owner's picker models and answers 503 when no API key is set", async () => {
    server = await start(testConfig(data.root));
    const models = await (await server.call("GET", "/api/ai/models")).json();
    expect(models.canPick).toBe(true);
    expect(models.models.map((m) => m.id)).toEqual(["claude-sonnet-5", "claude-opus-5-5"]);
    expect(models.defaults).toEqual({ analyze: "claude-sonnet-5", build: "claude-opus-5-5" });
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dev", postingText: "C#" },
    });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("lists the role families and labels each application with one", async () => {
    server = await start(testConfig(data.root));
    const { families } = await (await server.call("GET", "/api/role-families")).json();
    expect(families.find((f) => f.id === "integration").titles).toContain("API Developer");
    const rows = await (await server.call("GET", "/api/applications")).json();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(families.map((f) => f.id)).toContain(r.family);
    expect((await (await server.call("GET", "/api/funnel")).json()).byFamily).toBeInstanceOf(Array);
  });

  it("analyze drops a closed gap slug even when the model ignores the prompt", async () => {
    writeFileSync(
      path.join(data.engine, "gap_tags.yml"),
      "etl-ssis: ETL with SSIS\napp-security: JWT/RBAC — بسته شد ۲۶ سپتامبر\n"
    );
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 68, recommendation: "apply",
      reasoning: "Ok.", gaps: ["No OAuth certs", "No SSIS"], gap_tags: ["app-security", "etl-ssis"],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dev", postingText: "OAuth and SSIS." },
    });
    expect(res.status).toBe(200);
    const { folder } = await res.json();
    const row = await (await server.call("GET", `/api/applications/${folder}`)).json();
    expect(row.gap_tags).toBe("etl-ssis");
    expect(row.analysis.dropped_closed_gaps).toEqual(["app-security"]);
  });

  it("analyze saves nothing when the model lists gaps but no gap_tags", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 58, recommendation: "skip",
      reasoning: "Weak.", gaps: ["No DBA ownership"], gap_tags: [],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const before = (await (await server.call("GET", "/api/applications")).json()).length;

    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "DBA", postingText: "We need a DBA." },
    });
    expect(res.status).toBe(500);
    expect((await (await server.call("GET", "/api/applications")).json()).length).toBe(before);
  });

  it("analyze recovers gaps the model wrote inside the reasoning text", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "itsupport", match_score: 46, recommendation: "apply_with_caveats",
      reasoning: 'Fintech role.</reasoning>\n<parameter name="gaps">["No Interac experience."]</parameter>\n' +
        '<parameter name="gap_tags">["fintech-payments-domain"]</parameter>\n',
      gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "FIS", role: "Analyst", postingText: "Interac." },
    });
    expect(res.status).toBe(200);
    const { folder } = await res.json();
    const row = await (await server.call("GET", `/api/applications/${folder}`)).json();
    expect(row.gap_tags).toBe("fintech-payments-domain");
    expect(row.analysis.reasoning).toBe("Fintech role.");
    expect(row.analysis.gaps).toEqual(["No Interac experience."]);
  });

  it("analyze recovers a leaked last field that has no closing tag", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 70, recommendation: "apply",
      reasoning: 'Good fit.</reasoning>\n<parameter name="gaps">["No Kafka."]</parameter>\n' +
        '<parameter name="gap_tags">["kafka-streaming"]\n',
      gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Strive", role: "Dev", postingText: "Kafka." },
    });
    expect(res.status).toBe(200);
    const { folder } = await res.json();
    const row = await (await server.call("GET", `/api/applications/${folder}`)).json();
    expect(row.gap_tags).toBe("kafka-streaming");
    expect(anthropic.calls).toHaveLength(1);
  });

  it("analyze retries once when the leaked fields can't be recovered", async () => {
    let call = 0;
    const anthropic = fakeAnthropic(() => (++call === 1
      ? { base_variant: "dotnet_azure", match_score: 70, recommendation: "apply",
        reasoning: 'Ok.</reasoning><parameter name="gaps">[not json', gaps: [], gap_tags: [] }
      : { base_variant: "dotnet_azure", match_score: 80, recommendation: "apply",
        reasoning: "Ok.", gaps: ["No Kafka."], gap_tags: ["kafka-streaming"] }));
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Strive", role: "Dev", postingText: "Kafka." },
    });
    expect(res.status).toBe(200);
    expect(anthropic.calls).toHaveLength(2);
    expect((await res.json()).match_score).toBe(80);
  });

  it("analyze saves nothing when leaked fields can't be recovered", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "itsupport", match_score: 46, recommendation: "skip",
      reasoning: 'Weak.</reasoning><parameter name="gaps">[not json', gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root), { anthropic });
    const before = (await (await server.call("GET", "/api/applications")).json()).length;
    const res = await server.call("POST", "/api/packages/analyze", {
      body: { company: "FIS", role: "Analyst", postingText: "Interac." },
    });
    expect(res.status).toBe(500);
    expect((await (await server.call("GET", "/api/applications")).json()).length).toBe(before);
  });

  it("reanalyze re-scores a draft's saved posting and keeps its variant", async () => {
    let call = 0;
    const anthropic = fakeAnthropic(() => (++call === 1
      ? { base_variant: "dotnet_azure", match_score: 72, recommendation: "apply",
        reasoning: "Ok.", gaps: ["No MongoDB", "No degree"], gap_tags: ["mongodb-nosql", "bachelor-degree-cs"] }
      : { base_variant: "powerplatform", match_score: 80, recommendation: "apply",
        reasoning: "Better.", gaps: ["No degree"], gap_tags: ["bachelor-degree-cs"] }));
    server = await start(testConfig(data.root), { anthropic });
    const { folder } = await (await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dotnet Developer", postingText: "We need MongoDB." },
    })).json();

    const res = await server.call("POST", "/api/packages/reanalyze", { body: { folder } });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.previous.gap_tags).toBe("mongodb-nosql,bachelor-degree-cs");
    expect(body.application.gap_tags).toBe("bachelor-degree-cs");
    expect(body.application.match_score).toBe("80");
    expect(body.application.variant).toBe("dotnet_azure");
    expect(anthropic.calls[1].messages[0].content).toContain("We need MongoDB.");
    expect(anthropic.calls[1].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(anthropic.calls[1].system.map((b) => b.text).join(" ")).toContain("the fact wins");
    expect(anthropic.calls[1].system.map((b) => b.text).join(" ")).toContain("Never put a [CLOSED] slug in gap_tags");
  });

  it("refuses Claude calls that didn't come from a dashboard click, before calling the model", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "itsupport", match_score: 74, recommendation: "apply",
      reasoning: "Ok.", gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root, { aiScriptCalls: "none" }), { anthropic });
    const posting = { company: "Initech", role: "Help Desk", postingText: "We need help desk." };

    for (const url of ["/api/packages/analyze", "/api/packages/reanalyze", "/api/packages/build"]) {
      const res = await server.call("POST", url, { body: { ...posting, folder: FOLDER_A } });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("ai_manual_only");
    }
    expect(anthropic.calls).toHaveLength(0);

    // The script's way: save the posting unscored, then analyze it with a click.
    const draft = await server.call("POST", "/api/applications", { body: posting });
    const { folder, variant } = await draft.json();
    expect(variant).toBe("");
    expect(readFileSync(path.join(data.engine, "applications", folder, "posting.txt"), "utf-8"))
      .toBe("We need help desk.");
    const res = await server.call("POST", "/api/packages/reanalyze", {
      body: { folder }, headers: { "X-AI-Request": "app" },
    });
    expect(res.status).toBe(200);
    const { application } = await res.json();
    expect(application.variant).toBe("itsupport");
    expect(application.match_score).toBe("74");
  });

  it("saves the nightly search's own estimate without calling the model", async () => {
    const anthropic = fakeAnthropic(() => ({}));
    server = await start(testConfig(data.root, { aiScriptCalls: "none" }), { anthropic });
    const res = await server.call("POST", "/api/applications", {
      body: {
        company: "Initech", role: "Dev", postingText: "C# and Redis.", match_score: 68,
        variant: "dotnet_azure", gap_tags: ["Caching Redis", "etl-ssis"], gaps: ["No Redis."], reasoning: "Fits.",
      },
    });
    expect(res.status).toBe(201);
    const { folder } = await res.json();
    const row = await (await server.call("GET", `/api/applications/${folder}`)).json();
    expect(row.variant).toBe("dotnet_azure");
    expect(row.match_score).toBe("68");
    expect(row.gap_tags).toBe("caching-redis,etl-ssis");
    expect(row.analysis.source).toBe("nightly-estimate");
    expect(row.analysis.gaps).toEqual(["No Redis."]);
    expect(anthropic.calls).toHaveLength(0);

    const bad = await server.call("POST", "/api/applications", {
      body: { company: "Initech", role: "Dev", variant: "fullstack" },
    });
    expect(bad.status).toBe(400);
  });

  it("drops gap tags the dictionary marks closed from the nightly estimate", async () => {
    const dictPath = path.join(data.engine, "gap_tags.yml");
    writeFileSync(
      dictPath,
      "etl-ssis: ETL with SSIS\n" +
        "app-security: امنیت — بسته شد ۲۶ سپتامبر\n" +
        "containers-orchestration: Docker/K8s — کامل بسته شد\n" +
        "azure-devops: Azure DevOps — بسته شد ولی YAML هنوز نه\n"
    );
    server = await start(testConfig(data.root, { aiScriptCalls: "none" }));
    const res = await server.call("POST", "/api/applications", {
      body: {
        company: "Initech", role: "Dev", postingText: "C#", match_score: 70, variant: "dotnet_azure",
        gap_tags: ["containers-orchestration", "app-security", "azure-devops", "etl-ssis"],
      },
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.droppedClosedGaps).toEqual(["containers-orchestration", "app-security"]);
    const row = await (await server.call("GET", `/api/applications/${body.folder}`)).json();
    expect(row.gap_tags).toBe("azure-devops,etl-ssis");
    expect(row.analysis.gap_tags).toEqual(["azure-devops", "etl-ssis"]);
  });

  it("AI_SCRIPT_CALLS=analyze lets scripts analyze but not build", async () => {
    const anthropic = fakeAnthropic(() => ({
      base_variant: "dotnet_azure", match_score: 70, recommendation: "apply",
      reasoning: "Ok.", gaps: [], gap_tags: [],
    }));
    server = await start(testConfig(data.root, { aiScriptCalls: "analyze" }), { anthropic });
    const analyzed = await server.call("POST", "/api/packages/analyze", {
      body: { company: "Initech", role: "Dev", postingText: "C#" },
    });
    expect(analyzed.status).toBe(200);
    const { folder } = await analyzed.json();
    const built = await server.call("POST", "/api/packages/build", {
      body: { folder, company: "Initech", role: "Dev", postingText: "C#", base_variant: "dotnet_azure" },
    });
    expect(built.status).toBe(403);
    expect(anthropic.calls).toHaveLength(1);
  });

  it("reanalyze refuses a sent application and one without a posting, before calling the model", async () => {
    const anthropic = fakeAnthropic(() => ({}));
    server = await start(testConfig(data.root), { anthropic });

    expect((await server.call("POST", "/api/packages/reanalyze", { body: { folder: FOLDER_A } })).status)
      .toBe(422);
    writeFileSync(path.join(data.engine, "applications", FOLDER_A, "posting.txt"), "posting", "utf-8");
    await server.call("POST", "/api/pipeline-events", { body: { folder: FOLDER_A, stage: "applied" } });
    expect((await server.call("POST", "/api/packages/reanalyze", { body: { folder: FOLDER_A } })).status)
      .toBe(409);
    expect((await server.call("POST", "/api/packages/reanalyze", { body: { folder: "../facts" } })).status)
      .toBe(404);
    expect(anthropic.calls).toHaveLength(0);
  });

  it("build refuses a folder outside applications/ before calling the model", async () => {
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });

    for (const folder of ["../facts", "..", "", "../../engine"]) {
      const res = await server.call("POST", "/api/packages/build", {
        body: { folder, company: "x", role: "y", postingText: "z", base_variant: "dotnet_azure" },
      });
      expect(res.status).toBe(404);
    }
    expect(anthropic.calls).toHaveLength(0);
    expect(readdirSync(path.join(data.engine, "facts"))).toEqual(["projects.yml"]);
  });

  it("build runs validate + build asynchronously and fills the folder in", async () => {
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "dotnet_azure", match_score: 88, gap_tags: ["etl-ssis"],
      },
    });
    expect(res.status).toBe(201);
    const files = readdirSync(path.join(data.engine, "applications", FOLDER_A));
    expect(files).toEqual(expect.arrayContaining(["Resume.docx", "Match_Report.md", "CoverLetter.md"]));
    expect(readdirSync(data.engine).filter((f) => f.startsWith(".tmp-plan"))).toEqual([]);
  });

  it("build adds the cover letter and résumé combined in one PDF", async () => {
    const { PDFDocument } = await import("pdf-lib");
    const pdf = async (pages) => {
      const doc = await PDFDocument.create();
      for (let i = 0; i < pages; i++) doc.addPage();
      return doc.save();
    };
    writeFileSync(path.join(data.root, "r.pdf"), await pdf(2));
    writeFileSync(path.join(data.root, "c.pdf"), await pdf(1));
    // A stand-in build.py that "renders" both PDFs into the folder.
    writeFileSync(path.join(data.engine, "build.py"), `
      const fs = require("fs"), path = require("path"), out = process.argv[3];
      fs.copyFileSync(${JSON.stringify(path.join(data.root, "r.pdf"))}, path.join(out, "Arash_Keshtgar_Resume.pdf"));
      fs.copyFileSync(${JSON.stringify(path.join(data.root, "c.pdf"))}, path.join(out, "CoverLetter.pdf"));
    `);
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/build", {
      body: { folder: FOLDER_A, company: "Acme", role: "Backend Developer", postingText: "posting", base_variant: "dotnet_azure" },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).combined_pdf).toBe("Arash_Keshtgar_CoverLetter_and_Resume.pdf");
    const combined = readFileSync(path.join(data.engine, "applications", FOLDER_A, "Arash_Keshtgar_CoverLetter_and_Resume.pdf"));
    expect((await PDFDocument.load(combined)).getPageCount()).toBe(3);
  });

  it("build keeps the saved gap tags and score when the request doesn't send them", async () => {
    // The detail page used to send `gaps` instead of `gap_tags`; the server
    // treated "missing" as "empty" and wiped the tags /analyze had saved.
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });
    await server.call("PATCH", `/api/applications/${FOLDER_A}`, { body: { gap_tags: "etl-ssis,power-bi" } });

    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "powerplatform",
      },
    });
    const row = await res.json();
    expect(res.status).toBe(201);
    expect(row.gap_tags).toBe("etl-ssis,power-bi");
    expect(row.match_score).toBe("70");
    expect(row.variant).toBe("powerplatform");
    expect(row.track).toBe("dev");
  });

  it("build doesn't save a closed gap slug the page sent back", async () => {
    writeFileSync(path.join(data.engine, "gap_tags.yml"), "etl-ssis: ETL\napp-security: JWT — بسته شد\n");
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "dotnet_azure", gap_tags: ["app-security", "etl-ssis"],
      },
    });
    expect(res.status).toBe(201);
    expect((await res.json()).gap_tags).toBe("etl-ssis");
  });

  it("marks a package built from the itsupport variant as the IT track", async () => {
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Service Desk Analyst",
        postingText: "posting", base_variant: "itsupport",
      },
    });
    expect(res.status).toBe(201);
    const listed = (await (await server.call("GET", "/api/applications")).json())
      .find((r) => r.folder === FOLDER_A);
    expect(listed.track).toBe("it");
  });

  it("keeps serving other requests while a build runs, and refuses a second build of the same folder", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const anthropic = fakeAnthropic(async () => {
      await gate;
      return packageInput;
    });
    server = await start(testConfig(data.root), { anthropic });
    const buildBody = {
      folder: FOLDER_A, company: "Acme", role: "Backend Developer",
      postingText: "posting", base_variant: "dotnet_azure",
    };

    const first = server.call("POST", "/api/packages/build", { body: buildBody });
    await new Promise((r) => setTimeout(r, 50));

    expect((await server.call("GET", "/api/applications")).status).toBe(200);
    expect((await server.call("POST", "/api/packages/build", { body: buildBody })).status).toBe(409);
    expect((await server.call("DELETE", `/api/applications/${FOLDER_A}`)).status).toBe(409);

    release();
    expect((await first).status).toBe(201);
  });

  it("gives a guardian-rejected package one repair turn, then builds it with the errors as warnings", async () => {
    // Stand-in guardian: rejects until a marker file exists, which the test
    // creates between the two model calls.
    const marker = path.join(data.engine, "ok.marker");
    writeFileSync(
      path.join(data.engine, "validate.py"),
      `if (!require('fs').existsSync(${JSON.stringify(marker)})) { console.log("ERROR: summary: blacklisted guarantee-verb 'ensuring' found"); process.exit(1); }\n`
    );
    let repairable = true;
    const anthropic = fakeAnthropic(() => {
      if (repairable && anthropic.calls.length === 2) writeFileSync(marker, "");
      return packageInput;
    });
    server = await start(testConfig(data.root), { anthropic });
    const body = {
      folder: FOLDER_A, company: "Acme", role: "Backend Developer",
      postingText: "posting", base_variant: "dotnet_azure",
    };

    expect((await server.call("POST", "/api/packages/build", { body })).status).toBe(201);
    expect(anthropic.calls).toHaveLength(2);
    const repair = anthropic.calls[1].messages.at(-1).content[0];
    expect(repair.type).toBe("tool_result");
    expect(repair.content).toContain("'ensuring'");

    rmSync(marker);
    repairable = false;
    const warned = await server.call("POST", "/api/packages/build", { body });
    expect(warned.status).toBe(201);
    expect(anthropic.calls).toHaveLength(4);
    expect((await warned.json()).guardian_warnings[0]).toContain("'ensuring'");
    const folderPath = path.join(data.engine, "applications", FOLDER_A);
    const saved = JSON.parse(readFileSync(path.join(folderPath, "build_error.json"), "utf-8"));
    expect(saved.stage).toBe("guardian-warning");
    expect(saved.details[0]).toContain("'ensuring'");
    const plan = JSON.parse(readFileSync(path.join(folderPath, "plan.json"), "utf-8"));
    expect(plan.guardian_warnings[0]).toContain("'ensuring'");

    // A clean build afterwards clears the stale warning file.
    writeFileSync(marker, "");
    expect((await server.call("POST", "/api/packages/build", { body })).status).toBe(201);
    expect(existsSync(path.join(folderPath, "build_error.json"))).toBe(false);
  });

  it("sends a package that drops an employment role back for repair", async () => {
    writeFileSync(
      path.join(data.engine, "facts", "experience.yml"),
      "- id: exp.acme.role\n  claim: Developer at Acme\n  tags: [role_header]\n  strength: strong\n"
    );
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "dotnet_azure",
      },
    });
    expect(res.status).toBe(201);
    expect(anthropic.calls).toHaveLength(2);
    expect(anthropic.calls[1].messages.at(-1).content[0].content).toContain("exp.acme");
    expect((await res.json()).guardian_warnings[0]).toContain("exp.acme");
  });

  it("sends a developer package without the CTDI automation bullet back for repair, not an IT one", async () => {
    writeFileSync(
      path.join(data.engine, "facts", "experience.yml"),
      "- id: exp.ctdi.test_automation\n  claim: Built a test automation station\n  tags: [exp.ctdi]\n  strength: strong\n"
    );
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root), { anthropic });
    const body = {
      folder: FOLDER_A, company: "Acme", role: "Backend Developer",
      postingText: "posting", base_variant: "dotnet_azure",
    };

    const res = await server.call("POST", "/api/packages/build", { body });
    expect(res.status).toBe(201);
    expect(anthropic.calls[0].system.map((b) => b.text).join("")).toContain("exp.ctdi.test_automation");
    expect(anthropic.calls).toHaveLength(2);
    expect(anthropic.calls[1].messages.at(-1).content[0].content).toContain("exp.ctdi.test_automation");
    expect((await res.json()).guardian_warnings[0]).toContain("exp.ctdi.test_automation");

    const it = await server.call("POST", "/api/packages/build", { body: { ...body, base_variant: "itsupport" } });
    expect(it.status).toBe(201);
    expect(anthropic.calls).toHaveLength(3);
  });

  it("kills a hung validate step and answers 504 instead of hanging", async () => {
    writeFileSync(path.join(data.engine, "validate.py"), "setTimeout(() => {}, 60000);\n");
    const anthropic = fakeAnthropic(() => packageInput);
    server = await start(testConfig(data.root, { validateTimeoutMs: 500 }), { anthropic });

    const res = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "dotnet_azure",
      },
    });
    expect(res.status).toBe(504);
    // The lock is released, so the next build of this folder is allowed again.
    writeFileSync(path.join(data.engine, "validate.py"), "process.exit(0);\n");
    const retry = await server.call("POST", "/api/packages/build", {
      body: {
        folder: FOLDER_A, company: "Acme", role: "Backend Developer",
        postingText: "posting", base_variant: "dotnet_azure",
      },
    });
    expect(retry.status).toBe(201);
    // Two real child processes, one killed with its tree (taskkill on
    // Windows): with the SQL store this ran past vitest's 5 s default there.
  }, 20_000);
});

describe("undoing a stage marked by mistake", () => {
  beforeEach(async () => {
    server = await start(testConfig(data.root));
    for (const [folder, stage] of [[FOLDER_A, "draft"], [FOLDER_B, "draft"], [FOLDER_A, "applied"],
      [FOLDER_B, "applied"], [FOLDER_A, "rejected"]]) {
      await server.call("POST", "/api/pipeline-events", { body: { folder, stage } });
    }
  });

  const undo = (body) => server.call("POST", "/api/pipeline-events/undo", { body });
  const stagesOf = async (folder) =>
    (await (await server.call("GET", `/api/applications/${folder}`)).json()).stageHistory.map((h) => h.stage);

  it("removes only the latest event of that application", async () => {
    const res = await undo({ folder: FOLDER_A });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stage).toBe("applied");
    expect(body.removed.map((e) => e.stage)).toEqual(["rejected"]);
    expect(await stagesOf(FOLDER_A)).toEqual(["draft", "applied"]);
    expect(await stagesOf(FOLDER_B)).toEqual(["draft", "applied"]);
  });

  it("resets to the first event with all, then has nothing left to undo", async () => {
    expect((await (await undo({ folder: FOLDER_A, all: true })).json()).stage).toBe("draft");
    expect(await stagesOf(FOLDER_A)).toEqual(["draft"]);
    expect(await stagesOf(FOLDER_B)).toEqual(["draft", "applied"]);
    expect((await undo({ folder: FOLDER_A })).status).toBe(409);
  });

  it("404s an unknown folder", async () => {
    expect((await undo({ folder: "nope" })).status).toBe(404);
  });
});

describe("hiring contact", () => {
  beforeEach(async () => {
    server = await start(testConfig(data.root));
  });

  const patch = (body) => server.call("PATCH", `/api/applications/${FOLDER_A}`, { body });

  it("saves a published contact and returns it on the row", async () => {
    const res = await patch({ contact_name: "Jane Doe", contact_email: "Jane@Acme.com", contact_source: "ats_email" });
    expect(res.status).toBe(200);
    const row = await (await server.call("GET", `/api/applications/${FOLDER_A}`)).json();
    expect(row).toMatchObject({
      contact_name: "Jane Doe", contact_email: "jane@acme.com", contact_source: "ats_email", contact_verified: "true",
    });
  });

  it("refuses a guessed address and leaves the row unchanged", async () => {
    const res = await patch({ contact_email: "careers@acme.com", contact_source: "found" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/published or verified/);
    const row = await (await server.call("GET", `/api/applications/${FOLDER_A}`)).json();
    expect(row.contact_email).toBe("");
  });

  it("accepts a self-found address once marked verified, and clears it again", async () => {
    expect((await patch({ contact_email: "jane@acme.com", contact_source: "found", contact_verified: true })).status).toBe(200);
    const cleared = await (await patch({ contact_email: "" })).json();
    expect(cleared).toMatchObject({ contact_email: "", contact_source: "", contact_verified: "" });
  });

  it("returns empty contact fields on rows that never had one", async () => {
    const rows = await (await server.call("GET", "/api/applications")).json();
    expect(rows[1]).toMatchObject({ contact_name: "", contact_email: "", contact_source: "", contact_verified: "" });
  });
});

describe("password login", () => {
  const SECRET = "s".repeat(40);
  const PASSWORD = "correct-horse-battery";

  beforeEach(async () => {
    server = await start(testConfig(data.root, { password: PASSWORD, sessionSecret: SECRET }));
  });

  it("requires a session for the API", async () => {
    expect((await server.call("GET", "/api/applications")).status).toBe(401);
  });

  it("logs in with the right password and uses the session cookie", async () => {
    const login = await server.call("POST", "/api/login", { body: { password: PASSWORD } });
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    expect(cookie).toContain("ld_session=");
    const res = await server.call("GET", "/api/applications", { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
  });

  it("locks out an IP after 5 wrong passwords, even for the right one", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await server.call("POST", "/api/login", { body: { password: "nope" } })).status).toBe(401);
    }
    const blocked = await server.call("POST", "/api/login", { body: { password: PASSWORD } });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("API token", () => {
  const TOKEN = "t".repeat(40);

  beforeEach(async () => {
    server = await start(
      testConfig(data.root, { password: "correct-horse-battery", sessionSecret: "s".repeat(40), apiToken: TOKEN })
    );
  });

  it("lets a script in with the bearer token", async () => {
    const auth = { Authorization: `Bearer ${TOKEN}` };
    expect((await server.call("GET", "/api/applications", { headers: auth })).status).toBe(200);
    expect(await (await server.call("GET", "/api/session", { headers: auth })).json()).toMatchObject({ authed: true });
  });

  it("refuses a wrong or missing token", async () => {
    const wrong = { Authorization: `Bearer ${"x".repeat(40)}` };
    expect((await server.call("GET", "/api/applications", { headers: wrong })).status).toBe(401);
    expect((await server.call("GET", "/api/applications", { headers: { Authorization: TOKEN } })).status).toBe(401);
    expect((await server.call("GET", "/api/applications")).status).toBe(401);
  });
});

describe("recruiters", () => {
  it("uses a stable hash id instead of the row position", async () => {
    server = await start(testConfig(data.root));
    const { rows } = await (await server.call("GET", "/api/recruiters")).json();
    expect(rows[0].id).toMatch(/^[0-9a-f]{12}$/);

    const res = await server.call("POST", `/api/recruiters/${rows[0].id}`, {
      body: { field: "connect_sent" },
    });
    expect(res.status).toBe(200);
    expect((await res.json()).stage).toBe("connect_sent");
    expect((await server.call("POST", "/api/recruiters/0", { body: { field: "replied" } })).status).toBe(404);
  });

  it("marks who accepted and who wrote, then asks again a week later", async () => {
    server = await start(testConfig(data.root));
    await server.call("POST", "/api/recruiters", {
      body: { rows: [{ name: "Bob Ray", company: "Globex", linkedin_url: "https://linkedin.com/in/bob" }] },
    });
    const url = "/api/recruiters/linkedin-check";
    const post = async (body) => (await server.call("POST", url, { body })).json();
    const view = async () => (await server.call("GET", url)).json();
    expect(await view()).toMatchObject({ invited: [], connected: [], due: false });

    const { rows } = await (await server.call("GET", "/api/recruiters")).json();
    for (const r of rows) await server.call("POST", `/api/recruiters/${r.id}`, { body: { field: "connect_sent" } });
    expect((await view()).invited).toHaveLength(2);

    expect((await server.call("POST", url, { body: { accepted: "all" } })).status).toBe(400);
    // nobody can have written before accepting, so that tick is ignored
    const saved = await post({ accepted: [rows[0].id, "unknown"], wrote: [rows[1].id] });
    expect(saved).toMatchObject({ accepted: 1, wrote: 0, due: false, lastChecked: todayISO() });
    expect(saved.invited.map((r) => r.id)).toEqual([rows[1].id]);
    expect(saved.connected.map((r) => r.id)).toEqual([rows[0].id]);

    expect(await post({ wrote: [rows[0].id] })).toMatchObject({ accepted: 0, wrote: 1, connected: [] });
    const after = await (await server.call("GET", "/api/recruiters")).json();
    expect(after.funnel).toMatchObject({ connect_sent: 2, connect_accepted: 1, accepted_of_sent: 1 });
    expect(after.rows.find((r) => r.id === rows[0].id).next.step).toBe("answer");
    expect(after.today[0]).toBe(rows[0].id);
    const file = JSON.parse(readFileSync(path.join(data.engine, "daily", "linkedin_check.json"), "utf-8"));
    expect(file).toEqual({ date: todayISO(), accepted: 0, wrote: 1 });
  });

  // Moved to "applied" long enough ago that the follow-up is due.
  const applyOn = (folder, date) =>
    server.call("POST", "/api/pipeline-events", { body: { folder, stage: "applied", date } });

  it("offers applied rows with a due follow-up once, skipping companies already on the list", async () => {
    // Acme already has Jane Doe on the list; Globex has nobody.
    server = await start(testConfig(data.root));
    await applyOn(FOLDER_A, "2026-01-05");
    await applyOn(FOLDER_B, "2026-01-05");

    const first = await (await server.call("GET", "/api/recruiters/candidates")).json();
    expect(first.candidates.map((c) => c.folder)).toEqual([FOLDER_B]);
    expect(first.candidates[0]).toMatchObject({ company: "Globex", role: "Data Engineer" });

    const added = await server.call("POST", "/api/recruiters", {
      body: { rows: [{ name: "Gil Bates", company: "Globex Inc.", source: "inhouse", for_folder: FOLDER_B }] },
    });
    expect(added.status).toBe(201);
    expect((await (await server.call("GET", "/api/recruiters/candidates")).json()).candidates).toEqual([]);

    const lookups = JSON.parse(readFileSync(path.join(data.engine, "daily", "recruiter_lookups.json"), "utf-8"));
    expect(lookups[FOLDER_B]).toMatchObject({ result: "added" });
  });

  it("logs a lookup that found nobody so the application isn't offered again", async () => {
    server = await start(testConfig(data.root));
    await applyOn(FOLDER_B, "2026-01-05");
    expect((await (await server.call("GET", "/api/recruiters/candidates")).json()).candidates).toHaveLength(1);

    const bad = await server.call("POST", "/api/recruiters/lookups", { body: { folder: FOLDER_B, result: "maybe" } });
    expect(bad.status).toBe(400);
    const unknown = await server.call("POST", "/api/recruiters/lookups", { body: { folder: "nope", result: "not_found" } });
    expect(unknown.status).toBe(404);

    const ok = await server.call("POST", "/api/recruiters/lookups", {
      body: { folder: FOLDER_B, result: "not_found", note: "no recruiter on LinkedIn" },
    });
    expect(ok.status).toBe(200);
    expect((await (await server.call("GET", "/api/recruiters/candidates")).json()).candidates).toEqual([]);
  });
});

describe("AI assistant", () => {
  const reply = (obj, extra = {}) => ({
    model: "claude-sonnet-5-5",
    stop_reason: "end_turn",
    usage: { input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 500 },
    content: [{ type: "text", text: JSON.stringify(obj) }],
    ...extra,
  });
  const fakeBeta = (respond) => {
    const calls = [];
    return { calls, beta: { messages: { create: async (req) => { calls.push(req); return respond(req); } } } };
  };

  it("answers from a ledger snapshot, drops made-up folders and files the cost", async () => {
    const anthropic = fakeBeta(() => reply({
      answer: "Follow up with Acme.",
      actions: [
        { title: "Email Acme", why: "8 days silent.", folder: FOLDER_A, priority: "high" },
        { title: "Invented", why: "x", folder: "2026-01-01__Nope__Dev", priority: "urgent" },
      ],
    }));
    server = await start(testConfig(data.root), { anthropic });

    const res = await server.call("POST", "/api/assistant", { body: { mode: "brief" }, headers: { "X-AI-Request": "app" } });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.answer).toBe("Follow up with Acme.");
    expect(body.actions[0]).toMatchObject({ folder: FOLDER_A, priority: "high" });
    expect(body.actions[1]).toMatchObject({ folder: null, priority: "medium" });

    const req = anthropic.calls[0];
    expect(req.output_config.format.type).toBe("json_schema");
    const snapshot = req.system.map((b) => b.text).join("\n");
    expect(snapshot).toContain(FOLDER_A);
    expect(snapshot).not.toContain("contact_email");

    // 1000*2 + 500*10 per million = $0.007
    expect(body.usd).toBeCloseTo(0.007, 6);
    const usage = readFileSync(path.join(data.engine, "applications", "_assistant", "ai_usage.jsonl"), "utf-8");
    expect(JSON.parse(usage.trim())).toMatchObject({ kind: "assistant", model: "claude-sonnet-5-5" });
  });

  it("passes earlier turns along for a follow-up question", async () => {
    const anthropic = fakeBeta(() => reply({ answer: "Two.", actions: [] }));
    server = await start(testConfig(data.root), { anthropic });
    const res = await server.call("POST", "/api/assistant", {
      body: { mode: "ask", question: "And last week?", history: [{ question: "How many this week?", answer: "Three." }] },
      headers: { "X-AI-Request": "app" },
    });
    expect(res.status).toBe(200);
    expect(anthropic.calls[0].messages.map((m) => m.content)).toEqual(["How many this week?", "Three.", "And last week?"]);
  });

  it("validates the request and refuses scripts before calling the model", async () => {
    const anthropic = fakeBeta(() => reply({ answer: "", actions: [] }));
    server = await start(testConfig(data.root, { aiScriptCalls: "analyze" }), { anthropic });
    const ai = { "X-AI-Request": "app" };
    expect((await server.call("POST", "/api/assistant", { body: { mode: "ask" }, headers: ai })).status).toBe(400);
    expect((await server.call("POST", "/api/assistant", { body: { mode: "other" }, headers: ai })).status).toBe(400);
    expect((await server.call("POST", "/api/assistant", { body: { mode: "brief" } })).status).toBe(403);
    expect(anthropic.calls).toHaveLength(0);
  });

  it("reports a declined or unreadable reply instead of a blank answer", async () => {
    let n = 0;
    const anthropic = fakeBeta(() => (++n === 1
      ? reply({}, { stop_reason: "refusal", content: [] })
      : { ...reply({}), content: [{ type: "text", text: "not json" }] }));
    server = await start(testConfig(data.root), { anthropic });
    const ai = { "X-AI-Request": "app" };
    expect((await server.call("POST", "/api/assistant", { body: { mode: "brief" }, headers: ai })).status).toBe(422);
    expect((await server.call("POST", "/api/assistant", { body: { mode: "brief" }, headers: ai })).status).toBe(502);
  });
});

describe("nightly search settings", () => {
  const get = async () => (await server.call("GET", "/api/nightly/settings")).json();
  const put = (settings, base_updated_at) => server.call("PUT", "/api/nightly/settings", { body: { settings, base_updated_at } });

  it("starts from the defaults, saves a change and keeps a history", async () => {
    server = await start(testConfig(data.root));
    const first = await get();
    expect(first).toMatchObject({ custom: false, updated_at: null, history: [] });
    expect(first.settings).toEqual(first.defaults);

    const changed = { ...first.settings, thresholds: { dev: 60, it: 70 }, sites: { ...first.settings.sites, jobbank: false } };
    const res = await put(changed, null);
    expect(res.status).toBe(200);
    const saved = await get();
    expect(saved).toMatchObject({ custom: true, settings: { thresholds: { dev: 60 }, sites: { jobbank: false } } });
    expect(saved.history).toHaveLength(1);
    expect(existsSync(path.join(data.engine, "daily", "nightly_settings.json"))).toBe(true);

    // A save based on the old version is refused instead of overwriting.
    expect((await put(first.settings, null)).status).toBe(409);
  });

  it("refuses bad values with one message per field", async () => {
    server = await start(testConfig(data.root));
    const { settings } = await get();
    const bad = {
      ...settings,
      thresholds: { dev: 120, it: 70 },
      sites: { linkedin: false, indeed: false, ziprecruiter: false, jobbank: false },
      title_priority: [],
      linkedin: { ...settings.linkedin, ai_dev_query: "two\nlines" },
    };
    const res = await put(bad, null);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.errors).toEqual(expect.arrayContaining([
      "Developer threshold must be a whole number from 0 to 100.",
      "Turn on at least one site.",
      "Title priority needs at least 1 item.",
      "LinkedIn AI developer search must be one line.",
    ]));
    expect((await get()).custom).toBe(false);
  });
});
});
