import { createServer } from "http";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { ModelPolicy, MODELS, UnknownModelError } from "../src/ai/modelPolicy.js";
import { AiGateway, MissingApiKeyError } from "../src/ai/aiGateway.js";
import { costOf } from "../src/aiUsage.js";
import { fakeMessages } from "./fixture.js";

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
      tool_choice: { type: "auto" }, max_tokens: 32000,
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
    const ai = new AiGateway({ client: { messages: fakeMessages((r) => (sent.push(r), { ok: true })) } });
    expect(await ai.createMessage({ model: "x" })).toEqual({ ok: true });
    expect(sent).toEqual([{ model: "x" }]);
  });

  // The real SDK against a local server: it throws before sending when a
  // request with Opus's max_tokens is not streamed.
  it("sends an Opus-sized request and puts the streamed reply back together", async () => {
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, cache_read_input_tokens: 7, cache_creation_input_tokens: 0, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "submit_package", input: {} } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"summary":' } },
      { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"x"}' } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 20000 } },
      { type: "message_stop" },
    ];
    const bodies = [];
    const api = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        bodies.push(JSON.parse(body));
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
      });
    });
    await new Promise((done) => api.listen(0, "127.0.0.1", done));
    try {
      const client = new Anthropic({ apiKey: "test", baseURL: `http://127.0.0.1:${api.address().port}` });
      const ai = new AiGateway({ client });
      const request = { ...ai.requestFor("claude-opus-5-5", "submit_package", 16000), messages: [{ role: "user", content: "hi" }] };
      const message = await ai.createMessage(request);
      expect(message).toMatchObject({
        stop_reason: "tool_use",
        usage: { input_tokens: 5, cache_read_input_tokens: 7, output_tokens: 20000 },
      });
      // The repair turn sends this content back, so it must be whole.
      expect(JSON.parse(JSON.stringify(message.content))).toEqual([
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "tool_use", id: "t1", name: "submit_package", input: { summary: "x" } },
      ]);
      expect(bodies).toEqual([{ ...request, stream: true }]);
    } finally {
      await new Promise((done) => api.close(done));
    }
  });
});
