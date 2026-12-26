import { spawnSync } from "child_process";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ResumeProfile } from "../src/domain/resumeProfile.js";
import { FOLDER_A, fakeAnthropic, makeDataDir, startApp, testConfig } from "./fixture.js";

const FACTS = `
- { id: exp.city.role, claim: Nurse at City, tags: [role_header], strength: strong }
- { id: exp.city.charge, claim: Led a shift, tags: [], strength: strong }
- { id: exp.city.secret, claim: Something private, tags: [], strength: strong }
- { id: exp.city.office, claim: Did office work, tags: [only.admin], strength: strong }
- { id: exp.store.role, claim: Store clerk, tags: [role_header], strength: strong }
- { id: exp.store.one, claim: Sold things, tags: [], strength: strong }
`;
const PROFILE = {
  resume_types: [{ id: "nursing", name: "Nursing" }, { id: "admin", name: "Admin", use_for: "office roles" }],
  always_include: [{ facts: ["exp.city.charge"], types: ["nursing"], reason: "the only leadership" }],
  never_include: ["exp.city.secret"],
  timeline: { single_bullet_roles: ["exp.store"] },
  skills: { core: "every shared line", conditional: [{ skills: ["skill.languages"], needs: "exp.city.*" }] },
};

describe("the Settings API", () => {
  let data, server, file;
  beforeEach(async () => {
    data = makeDataDir();
    file = path.join(data.engine, "profile.yml");
    writeFileSync(path.join(data.engine, "facts", "experience.yml"), FACTS);
    mkdirSync(path.join(data.engine, "templates"));
    for (const t of ["nursing", "admin", "spare"]) writeFileSync(path.join(data.engine, "templates", `resume_${t}.docx`), "x");
    writeFileSync(file, JSON.stringify(PROFILE)); // JSON is valid YAML
  });
  afterEach(async () => {
    await server?.close();
    data.cleanup();
  });
  const get = async () => (await server.call("GET", "/api/profile")).json();
  const put = (profile, base_version) => server.call("PUT", "/api/profile", { body: { profile, base_version } });

  it("round-trips a profile without changing it", () => {
    const once = new ResumeProfile(PROFILE).toJSON();
    expect(new ResumeProfile(once).toJSON()).toEqual(once);
    expect(once.always_include).toEqual(PROFILE.always_include);
  });

  it("shows the rules, the pickers' choices and no problems", async () => {
    server = await startApp(testConfig(data.root));
    const body = await get();
    expect(body.problems).toEqual([]);
    expect(body.templates).toEqual(["admin", "nursing", "spare"]);
    expect(body.sections.map((s) => s.section)).toEqual(["exp.city", "exp.store"]);
    expect(body.bullets.find((b) => b.id === "exp.city.office").only).toEqual(["admin"]);
  });

  it("saves as one commit, and refuses a save based on an older version", async () => {
    const git = (...args) => spawnSync("git", args, { cwd: data.engine, encoding: "utf-8" });
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "Test");
    server = await startApp(testConfig(data.root));
    const { profile, version } = await get();
    profile.resume_types[0].name = "Hospital nursing";
    expect((await put(profile, version)).status).toBe(200);
    expect(readFileSync(file, "utf-8")).toContain("name: Hospital nursing");
    expect(git("log", "-1", "--format=%s").stdout).toContain("Edit résumé rules");
    expect((await put(profile, version)).status).toBe(409);
  });

  it("lists earlier versions with what changed, and one can be saved back", async () => {
    const git = (...args) => spawnSync("git", args, { cwd: data.engine, encoding: "utf-8" });
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "Test");
    writeFileSync(file, "resume_types: 5\n"); // a version today's code can't read
    git("add", "profile.yml");
    git("commit", "-q", "-m", "broken");
    writeFileSync(file, JSON.stringify(PROFILE));
    git("commit", "-q", "-am", "by hand");
    writeFileSync(path.join(data.engine, "gap_tags.yml"), "a: b\n");
    git("add", "gap_tags.yml");
    git("commit", "-q", "-m", "not about the profile");
    server = await startApp(testConfig(data.root));
    const { profile, version } = await get();
    const edited = structuredClone(profile);
    edited.skills.core = "other lines";
    edited.never_include = [];
    const saved = await (await put(edited, version)).json();

    const { enabled, versions } = await (await server.call("GET", "/api/profile/history")).json();
    expect(enabled).toBe(true);
    expect(versions.map((v) => v.changed)).toEqual([["never_include", "skills"], null, null]);
    expect(versions.map((v) => v.first)).toEqual([false, false, true]);
    expect(versions[2].profile).toBe(null);
    expect(versions[1].profile).toEqual(profile);
    expect((await put(versions[1].profile, saved.version)).status).toBe(200);
    expect((await get()).profile).toEqual(profile);
  });

  it("has an empty history when the engine isn't a git repo", async () => {
    server = await startApp(testConfig(data.root));
    expect(await (await server.call("GET", "/api/profile/history")).json()).toEqual({ enabled: false, versions: [] });
  });

  it.each([
    ["a fact in both lists", (p) => p.never_include.push("exp.city.charge"), "both"],
    ["a bullet the type can't show", (p) => (p.always_include[0].facts = ["exp.city.office"]), "Nursing"],
    ["a type without a template", (p) => p.resume_types.push({ id: "nope", name: "Nope" }), "no template"],
    ["hiding a job's only bullet", (p) => p.never_include.push("exp.store.one"), "exp.store"],
    ["a rule for no résumé at all", (p) => (p.always_include[0].types = []), "at least 1"],
    ["a line break in a one-line field", (p) => (p.always_include[0].reason = "a\nb"), "one line"],
  ])("refuses %s and leaves the file alone", async (_name, change, message) => {
    server = await startApp(testConfig(data.root));
    const before = readFileSync(file, "utf-8");
    const { profile, version } = await get();
    change(profile);
    const res = await put(profile, version);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect([body.error, ...body.errors].join(" ")).toContain(message);
    expect(readFileSync(file, "utf-8")).toBe(before);
  });

  it("keeps a hidden fact out of everything Claude sees, and puts lead bullets in the build", async () => {
    const anthropic = fakeAnthropic((req) =>
      req.tools[0].name === "submit_analysis"
        ? { base_variant: "nursing", match_score: 70, recommendation: "apply", reasoning: "ok", gaps: [], gap_tags: [] }
        : { summary: "s", bullets: [], skill_ids: [], match_report_markdown: "m", interview_questions_markdown: "q", cover_letter_markdown: "c" }
    );
    server = await startApp(testConfig(data.root), { anthropic });
    const { profile, version } = await get();
    profile.resume_types[0].lead_with = ["exp.city.charge"];
    await put(profile, version);
    const posting = { company: "Initech", role: "Nurse", postingText: "p" };
    await server.call("POST", "/api/packages/analyze", { body: posting });
    await server.call("POST", "/api/packages/build", { body: { ...posting, folder: FOLDER_A, base_variant: "nursing" } });
    expect(anthropic.calls.length).toBeGreaterThan(1);
    const sent = JSON.stringify(anthropic.calls);
    expect(sent).not.toContain("exp.city.secret");
    expect(sent).not.toContain("Something private");
    expect(sent).toContain("in this order: exp.city.charge.");
  });
});
