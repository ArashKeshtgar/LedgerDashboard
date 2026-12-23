import { rmSync, writeFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadResumeProfile, ResumeProfile, ResumeProfileError } from "../src/domain/resumeProfile.js";
import { FOLDER_A, fakeAnthropic, makeDataDir, startApp, testConfig } from "./fixture.js";

const facts = Object.fromEntries(
  [
    { id: "exp.city.role", tags: ["role_header"] },
    { id: "exp.city.charge_nurse", tags: [] },
    { id: "exp.store.role", tags: ["role_header"] },
    { id: "exp.store.description", tags: [] },
    { id: "exp.old.role", tags: ["role_header", "only.admin"] },
  ].map((f) => [f.id, f])
);
const nurse = {
  resume_types: [
    { id: "nursing", name: "Nursing" },
    { id: "admin", name: "Admin", use_for: "office roles", score_against: "skill.admin_*", guidance: "This is an ADMIN resume." },
  ],
  always_include: [{ facts: ["exp.city.charge_nurse", "exp.gone.fact"], types: ["nursing"], reason: "the only leadership" }],
};

describe("ResumeProfile", () => {
  it("works for a profession the app knows nothing about", () => {
    const p = new ResumeProfile(nurse);
    expect(p.typeIds).toEqual(["nursing", "admin"]);
    expect(p.typeChoiceDescription()).toContain("Use admin for office roles (score those against skill.admin_*).");
    expect(p.typeRules("nursing", facts)).toContain("the only leadership: exp.city.charge_nurse. Word them toward the posting but");
    expect(p.typeRules("admin", facts)).toBe("This is an ADMIN resume.\n\n");
    const all = p.timelineRule(facts) + p.skillsDescription() + p.typeRules("nursing", facts);
    expect(all).not.toMatch(/ctdi|dena|tarashe|azure|canadian/i);
  });

  it("reports missing required facts, ignoring ones no longer in the fact bank", () => {
    const p = new ResumeProfile(nurse);
    expect(p.missingRequired("nursing", facts, new Set())).toEqual([
      { facts: ["exp.city.charge_nurse"], reason: "the only leadership" },
    ]);
    expect(p.missingRequired("nursing", facts, new Set(["exp.city.charge_nurse"]))).toEqual([]);
    expect(p.missingRequired("admin", facts, new Set())).toEqual([]);
  });

  it("lists every shared role, and singles out the bridge job when there is one", () => {
    expect(new ResumeProfile(nurse).timelineRule(facts)).toContain("EVERY employment role (exp.city, exp.store)");
    const bridged = new ResumeProfile({
      ...nurse,
      timeline: { bridge: { fact: "exp.store.description", label: "the store job" }, single_bullet_roles: ["exp.city"] },
    }).timelineRule(facts);
    expect(bridged).toContain("always include exp.store.description (the store job)");
    expect(bridged).toContain("EVERY employment role (exp.city)");
    expect(bridged).toContain("exactly one each for exp.city)");
  });

  it.each([
    [null, "empty"],
    [{ resume_types: [] }, "at least 1"],
    [{ resume_types: [{ id: "Bad Id", name: "x" }] }, "lower_snake_case"],
    [{ resume_types: [{ id: "a", name: "x" }, { id: "a", name: "y" }] }, "twice"],
    [{ ...nurse, always_include: [{ facts: ["f"], types: ["nope"], reason: "r" }] }, 'unknown résumé type "nope"'],
    [{ ...nurse, always_include: [{ facts: ["f"] }] }, "reason is required"],
  ])("refuses a broken profile %#", (spec, message) => {
    expect(() => new ResumeProfile(spec)).toThrow(ResumeProfileError);
    expect(() => new ResumeProfile(spec)).toThrow(message);
  });

  it("ships an example that loads", () => {
    const example = fileURLToPath(new URL("../profile.example.yml", import.meta.url));
    expect(loadResumeProfile(example).typeIds).toEqual(["hospital_nursing", "clinic_admin"]);
  });
});

describe("a missing or broken profile.yml", () => {
  let data, server;
  beforeEach(() => (data = makeDataDir()));
  afterEach(async () => {
    await server?.close();
    data.cleanup();
  });

  it("stops Analyze and Build before Claude is called", async () => {
    const anthropic = fakeAnthropic(() => ({}));
    server = await startApp(testConfig(data.root, { production: true }), { anthropic });
    const file = path.join(data.engine, "profile.yml");
    const body = { folder: FOLDER_A, company: "Acme", role: "Nurse", postingText: "p", base_variant: "dotnet_azure" };

    rmSync(file);
    for (const url of ["/api/packages/analyze", "/api/packages/build"]) {
      const res = await server.call("POST", url, { body });
      expect(res.status).toBe(500);
      expect((await res.json()).error).toContain("profile.yml: not found");
    }
    writeFileSync(file, "resume_types: [\n");
    const res = await server.call("POST", "/api/packages/build", { body });
    expect((await res.json()).error).toContain("not valid YAML");
    expect(anthropic.calls).toHaveLength(0);
  });
});
