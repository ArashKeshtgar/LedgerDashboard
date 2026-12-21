import { describe, expect, it } from "vitest";
import { RoleFamilies, RoleFamilyError } from "../src/domain/roleFamilies.js";
import { buildFunnel } from "../src/funnel.js";

const families = RoleFamilies.load();
const idOf = (role, variant) => families.classify({ role, variant }).id;

describe("role families (server/role_families.yml)", () => {
  it("loads, with one fallback and every id unique", () => {
    const ids = families.toJSON().map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(families.fallback.id).toBe("generic");
  });

  it("puts the Integration titles of the 8020 analysis in Integration", () => {
    for (const role of ["Integration Developer", "API Developer", "Interface Developer", "Integration Specialist",
      "EDI Developer", "Middleware Developer", "HL7 Integration Analyst", "Senior Integrations Engineer"]) {
      expect(idOf(role)).toBe("integration");
    }
  });

  it("matches whole words only, symbols included", () => {
    expect(idOf("Medical Editor")).toBe("generic"); // not "edi"
    expect(idOf(".NET Developer")).toBe("dotnet_backend");
    expect(idOf("C# Developer")).toBe("dotnet_backend");
    expect(idOf("Back-End Developer")).toBe("dotnet_backend");
    expect(idOf("Full-Stack Developer")).toBe("full_stack");
  });

  it("checks families in file order, like the funnel analysis did", () => {
    expect(idOf("Data Integration Developer")).toBe("integration"); // before SQL/Data
    expect(idOf("SQL Server Developer (.NET)")).toBe("sql_data"); // before .NET
    expect(idOf("Application Support Analyst")).toBe("it_support"); // before Applications
    expect(idOf("Test Automation Engineer")).toBe("automation");
    expect(idOf("Power Platform Developer")).toBe("power_platform");
    expect(idOf("Software Engineer")).toBe("generic");
  });

  it("puts every itsupport row in IT Support whatever its title", () => {
    expect(idOf("Analyst", "itsupport")).toBe("it_support");
  });

  it("refuses a broken list", () => {
    expect(() => new RoleFamilies([])).toThrow(RoleFamilyError);
    expect(() => new RoleFamilies([{ id: "a", name: "A", track: "dev" }])).toThrow(/fallback/);
    expect(() => new RoleFamilies([{ id: "Bad Id", name: "A", track: "dev", fallback: true }])).toThrow(/id/);
    expect(() => new RoleFamilies([{ id: "a", name: "A", track: "ops", fallback: true }])).toThrow(/track/);
    const twice = { id: "a", name: "A", track: "dev" };
    expect(() => new RoleFamilies([twice, { ...twice, fallback: true }])).toThrow(/twice/);
  });
});

describe("funnel by role family", () => {
  it("counts sent applications per family, IT included", () => {
    const sent = (folder, familyName, track = "dev") => ({
      folder, familyName, track, stage: "applied", stageHistory: [{ stage: "applied", date: "2026-12-01" }],
    });
    const funnel = buildFunnel([
      sent("a", "Integration"), sent("b", "Integration"), sent("c", "IT Support", "it"),
    ], new Date("2026-12-10"), { samples: 10 });
    expect(funnel.byFamily.map((f) => [f.key, f.sent])).toEqual([["Integration", 2], ["IT Support", 1]]);
  });
});
