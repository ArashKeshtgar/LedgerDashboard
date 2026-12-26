import { existsSync, readdirSync } from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PackageBuildError, PackageBuilder } from "../src/services/packageBuilder.js";
import { enginePaths } from "../src/services/enginePaths.js";
import { FOLDER_A, makeDataDir } from "./fixture.js";

// The HTTP side (repair turn, timeouts, saved files) is covered in
// api.test.js; these are the promises the service makes on its own.
describe("PackageBuilder", () => {
  let data;
  beforeEach(() => { data = makeDataDir(); });
  afterEach(() => data.cleanup());

  const job = (over = {}) => ({
    folder: FOLDER_A, company: "Acme", role: "Backend Developer", postingText: "C#", base_variant: "dotnet_azure", ...over,
  });
  const builder = (createMessage) =>
    new PackageBuilder({
      ai: { requestFor: (model) => ({ model }), createMessage },
      cfg: { python: process.execPath },
      gapTags: {},
      ledger: {},
      paths: enginePaths(data.root),
      profile: {
        load: () => ({
          visibleFacts: (facts) => facts, skillsDescription: () => "", timelineRule: () => "", typeRules: () => "",
          missingRequired: () => [],
        }),
      },
    });
  const tempPlans = () => readdirSync(data.engine).filter((f) => f.startsWith(".tmp-plan-"));

  it("refuses a second build of a folder until the first one ends, even when that fails", async () => {
    let fail;
    const b = builder(() => new Promise((_, reject) => { fail = reject; }));
    const first = b.build("claude-sonnet-5", job());
    expect(b.isBuilding(FOLDER_A)).toBe(true);
    await expect(b.build("claude-sonnet-5", job())).rejects.toMatchObject({ status: 409 });
    fail(new Error("network"));
    await expect(first).rejects.toThrow("network");
    expect(b.isBuilding(FOLDER_A)).toBe(false);
  });

  it("answers 404 for a folder that isn't there", async () => {
    const err = await builder(async () => {}).build("m", job({ folder: "2026-01-01__No__Where" })).catch((e) => e);
    expect(err).toBeInstanceOf(PackageBuildError);
    expect(err.status).toBe(404);
  });

  it("leaves no temporary plan behind when the repair turn is refused", async () => {
    let calls = 0;
    const b = builder(async () =>
      ++calls === 1
        ? { stop_reason: "tool_use", usage: {}, content: [{ type: "tool_use", id: "t1", input: { summary: "x" } }] }
        : { stop_reason: "refusal", usage: {}, content: [] }
    );
    await expect(b.build("claude-sonnet-5", job())).rejects.toThrow("refusal");
    expect(calls).toBe(2);
    expect(tempPlans()).toEqual([]);
    expect(existsSync(path.join(data.engine, "applications", FOLDER_A, "plan.json"))).toBe(false);
  });
});
