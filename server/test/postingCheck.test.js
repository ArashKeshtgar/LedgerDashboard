import { utimesSync, writeFileSync } from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backedSkills, checkPosting, loadSkillTerms, readyToSend } from "../src/domain/postingCheck.js";
import { FOLDER_A, FOLDER_B, makeDataDir, startApp, testConfig } from "./fixture.js";

const terms = loadSkillTerms();
const check = (posting, resume, facts = []) => checkPosting({ posting, resume, facts, terms });
const statusOf = (result) => Object.fromEntries(result.skills.map((s) => [s.name, s.status]));

describe("checkPosting", () => {
  it("tells apart shown, in the bank, in the bank for another type, and absent", () => {
    const facts = [
      { id: "skill.pg", claim: "PostgreSQL on a home server", usable: true },
      { id: "exp.old", claim: "ITIL", usable: false },
    ];
    const r = check("Requirements:\n- C#\n- PostgreSQL\n- ITIL\n- Kafka", "C# developer", facts);
    expect(statusOf(r)).toEqual({ "C#": "shown", PostgreSQL: "have", ITIL: "other", Kafka: "absent" });
    expect(r.skills.find((s) => s.name === "PostgreSQL").facts).toEqual(["skill.pg"]);
    expect(r.must).toEqual({ asked: 4, covered: 1 });
  });

  it("counts a choice as covered by the skill that is shown", () => {
    const r = check("- Cloud: AWS, Azure or GCP\n- React/Vue", "Azure, React");
    expect(statusOf(r)).toEqual({ AWS: "choice", Azure: "shown", GCP: "choice", React: "shown", Vue: "choice" });
    expect(r.skills.find((s) => s.name === "AWS").instead).toBe("Azure");
    expect(r.must).toEqual({ asked: 5, covered: 5 });
  });

  it("does not call a plain list, or a bracket after another skill, a choice", () => {
    expect(statusOf(check("- Azure, AWS and Docker", "Azure"))).toMatchObject({ AWS: "absent", Docker: "absent" });
    expect(statusOf(check("- CI/CD (Jenkins or GitHub Actions)", "CI/CD"))).toMatchObject({ Jenkins: "absent" });
  });

  it("keeps a skill missing when one of its lines asks for it alone", () => {
    expect(statusOf(check("- AWS or Azure\n- Deep AWS knowledge", "Azure")).AWS).toBe("absent");
  });

  it("leaves nice-to-have skills out of the count, up to the next heading", () => {
    const r = check("Nice to have:\n- Kafka\nRequirements:\n- Docker\n- Redis is an asset", "");
    expect(r.skills.map((s) => [s.name, s.nice])).toEqual([["Redis", true], ["Docker", false], ["Kafka", true]]);
    expect(r.must).toEqual({ asked: 1, covered: 0 });
  });

  it("doesn't take ordinary words for skills", () => {
    expect(check("You react quickly, have a solid understanding of the rest, and go the extra mile.", "").skills).toEqual([]);
    expect(statusOf(check("JavaScript", "Java"))).toEqual({ JavaScript: "absent" });
  });

  it("reads the years asked for and headings split into letters", () => {
    expect(check("5+ years of experience. 3-5 years experience in SQL. 40 years in business.", "").years).toBe(5);
    expect(check("x", "P R O F E S S I O N A L S U M M A R Y\nC#").spacedHeadings).toBe(true);
    expect(check("x", "PROFESSIONAL SUMMARY\nA B testing").spacedHeadings).toBe(false);
  });
});

describe("readyToSend", () => {
  const light = (posting, resume, facts = [], warnings = []) => {
    const { ok, checks } = readyToSend(check(posting, resume, facts), warnings);
    return { ok, failed: checks.filter((c) => !c.ok).map((c) => c.key) };
  };
  it("is green only when every check passes", () => {
    expect(light("- C#\n- Docker", "C#, Docker")).toEqual({ ok: true, failed: [] });
    expect(light("A posting without skill names", "x")).toEqual({ ok: true, failed: [] });
    const facts = [{ id: "skill.x", claim: "Kafka", usable: true }];
    expect(light("- C#\n- Kafka", "E D U C A T I O N\nC#", facts, ["ERROR: a word"]))
      .toEqual({ ok: false, failed: ["headings", "left-out", "coverage", "warnings"] });
  });
});

describe("backedSkills", () => {
  it("lists what the posting names and the bank has, skills lines first", () => {
    const facts = [{ id: "proj.a.db", claim: "PostgreSQL\n  store" }, { id: "skill.db", claim: "PostgreSQL" }, { id: "skill.j", claim: "Java" }];
    expect(backedSkills("PostgreSQL and Kafka", facts, terms)).toEqual([{ name: "PostgreSQL", facts: ["skill.db", "proj.a.db"] }]);
  });
});

describe("GET /api/applications/:id/posting-check", () => {
  let data, server, reads;
  const url = (folder) => `/api/applications/${folder}/posting-check`;
  const put = (name, text) => writeFileSync(path.join(data.engine, "applications", FOLDER_A, name), text);
  beforeEach(async () => {
    data = makeDataDir();
    reads = [];
    server = await startApp(testConfig(data.root), {
      readPdfs: async (files) => files.map((f) => { reads.push(path.basename(f)); return "SQL developer"; }),
    });
  });
  afterEach(async () => { await server.close(); data.cleanup(); });

  it("says what is missing before there is something to check", async () => {
    expect(await (await server.call("GET", url(FOLDER_B))).json()).toEqual({ ready: false, reason: "no-posting" });
    put("posting.txt", "C# and Kafka");
    expect(await (await server.call("GET", url(FOLDER_A))).json()).toEqual({ ready: false, reason: "no-resume" });
    expect((await server.call("GET", url("2026-01-01__No__Where"))).status).toBe(404);
  });

  it("checks the résumé, not the combined file, and reads it again after a rebuild", async () => {
    put("posting.txt", "C# and Kafka");
    put("A_CoverLetter_and_Resume.pdf", "x");
    put("A_Resume.pdf", "x");
    const body = await (await server.call("GET", url(FOLDER_A))).json();
    expect(body).toMatchObject({ ready: true, file: "A_Resume.pdf", must: { asked: 2, covered: 0 } });
    expect(statusOf(body)).toEqual({ "C#": "have", Kafka: "absent" });
    await server.call("GET", url(FOLDER_A));
    expect(reads).toEqual(["A_Resume.pdf"]);
    const later = new Date(Date.now() + 5000);
    utimesSync(path.join(data.engine, "applications", FOLDER_A, "A_Resume.pdf"), later, later);
    await server.call("GET", url(FOLDER_A));
    expect(reads).toHaveLength(2);
  });

  it("lists every built application with what its résumé doesn't show", async () => {
    put("posting.txt", "C#\nKafka is a plus");
    put("A_Resume.pdf", "x");
    const body = await (await server.call("GET", "/api/posting-checks")).json();
    expect(body.unread).toBe(0);
    expect(body.applications).toEqual([{
      folder: FOLDER_A, company: "Acme", role: "Backend Developer", date: "2026-09-01", stage: "draft",
      missing: [{ name: "C#", status: "have", nice: false }, { name: "Kafka", status: "absent", nice: true }],
    }]);
  });

  it("gives a clear message when the PDF can't be read", async () => {
    await server.close();
    // cfg.python is Node here, so the real reader fails on the .py script.
    server = await startApp(testConfig(data.root));
    put("posting.txt", "C#");
    put("A_Resume.pdf", "not a pdf");
    const res = await server.call("GET", url(FOLDER_A));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/could not be read/);
  });
});
