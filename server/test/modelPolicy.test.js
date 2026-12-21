import { describe, expect, it } from "vitest";
import { ModelPolicy, MODELS, UnknownModelError } from "../src/ai/modelPolicy.js";
import { AiGateway, MissingApiKeyError } from "../src/ai/aiGateway.js";
import { costOf } from "../src/aiUsage.js";

describe("ModelPolicy", () => {
  const policy = new ModelPolicy();

  it("gives the owner the picked model, or the default when none is named", () => {
    expect(policy.modelFor("analyze", { role: "owner", requested: "claude-opus-5-5" })).toBe("claude-opus-5-5");
    expect(policy.modelFor("analyze", { role: "owner" })).toBe("claude-sonnet-5");
    expect(policy.modelFor("build", { role: "owner", requested: null })).toBe("claude-opus-5-5");
  });

  it("refuses an owner's unknown, prototype or non-picker model", () => {
    for (const requested of ["claude-fable-5-2", "toString", "claude-haiku-5-5", 42]) {
      expect(() => policy.modelFor("analyze", { role: "owner", requested })).toThrow(UnknownModelError);
    }
  });

  it("puts a guest on Haiku for analyze and Sonnet for build, whatever it asks for", () => {
    expect(policy.modelFor("analyze", { role: "guest", requested: "claude-opus-5-5" })).toBe("claude-haiku-5-5");
    expect(policy.modelFor("build", { role: "guest", requested: "claude-opus-5-5" })).toBe("claude-sonnet-5");
  });

  it("forces the tool on Sonnet and Haiku, but not on Opus 5.5 (it rejects that)", () => {
    expect(policy.requestFor("claude-haiku-5-5", "submit_analysis", 4096)).toEqual({
      model: "claude-haiku-5-5", max_tokens: 4096, tool_choice: { type: "tool", name: "submit_analysis" },
    });
    expect(policy.requestFor("claude-opus-5-5", "submit_package", 4096)).toMatchObject({
      tool_choice: { type: "auto" }, max_tokens: 16000,
    });
  });

  it("shows the owner the picker list and a guest none", () => {
    const owner = policy.describe("owner");
    expect(owner.canPick).toBe(true);
    expect(owner.models.map((m) => m.id)).toEqual(["claude-sonnet-5", "claude-opus-5-5"]);
    expect(owner.defaults).toEqual({ analyze: "claude-sonnet-5", build: "claude-opus-5-5" });
    expect(policy.describe("guest")).toEqual({
      canPick: false, models: [], defaults: { analyze: "claude-haiku-5-5", build: "claude-sonnet-5" },
    });
  });

  it("has a real price for every model it can send", () => {
    const usage = { input_tokens: 1_000_000, output_tokens: 0 };
    expect(costOf("claude-haiku-5-5", usage)).toBe(0.1);
    for (const id of Object.keys(MODELS)) expect(costOf(id, usage)).toBeGreaterThan(0);
  });
});

describe("AiGateway", () => {
  it("fails with MissingApiKeyError only when a call is made without a key", () => {
    const ai = new AiGateway({ apiKey: null });
    expect(() => ai.client).toThrow(MissingApiKeyError);
  });

  it("sends requests through the client it was given", async () => {
    const sent = [];
    const ai = new AiGateway({ client: { messages: { create: async (r) => (sent.push(r), { ok: true }) } } });
    expect(await ai.createMessage({ model: "x" })).toEqual({ ok: true });
    expect(sent).toEqual([{ model: "x" }]);
  });
});
