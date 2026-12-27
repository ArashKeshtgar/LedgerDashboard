// The one place the server talks to Claude. Routes ask it for a model
// (through its ModelPolicy) and send requests through it; nothing else
// creates an Anthropic client. Later steps (per-user caps, guest credit)
// hook in here.
import Anthropic from "@anthropic-ai/sdk";
import { ModelPolicy } from "./modelPolicy.js";

export class MissingApiKeyError extends Error {}

export class AiGateway {
  // `client`: a ready client (tests pass a fake). Otherwise one is made on
  // first use from `apiKey`, so a server without a key still starts and only
  // the AI buttons fail.
  constructor({ apiKey = null, client = null, policy = new ModelPolicy() } = {}) {
    this.apiKey = apiKey;
    this.policy = policy;
    this._client = client;
  }

  get client() {
    if (this._client) return this._client;
    if (!this.apiKey) {
      throw new MissingApiKeyError("ANTHROPIC_API_KEY is not set on the server (see server/.env.example)");
    }
    this._client = new Anthropic({ apiKey: this.apiKey });
    return this._client;
  }

  modelFor(kind, options) {
    return this.policy.modelFor(kind, options);
  }

  requestFor(model, tool, maxTokens) {
    return this.policy.requestFor(model, tool, maxTokens);
  }

  // Streamed, but answers with the whole message: the SDK refuses a plain
  // request whose max_tokens is above ~21,000, and Opus builds need more.
  async createMessage(request) {
    return this.client.messages.stream(request).finalMessage();
  }
}
