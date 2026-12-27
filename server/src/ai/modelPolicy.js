// Which Claude model a call uses, and what the request for it looks like.
// The one list of models in the app: the client reads it from
// GET /api/ai/models instead of keeping its own copy.
//
// Roles: "owner" (Arash) picks Sonnet or Opus per call, as before.
// "guest" (invited users, not live yet) gets fixed cheap models and no
// picker: Analyze on Haiku, Build on Sonnet (decided 2026-12-21).

export class UnknownModelError extends Error {}

// Opus 5.5 always thinks and rejects a forced tool_choice, so it gets "auto"
// (the prompts name the one tool to call), an explicit effort (its default is
// medium) and room for the thinking in max_tokens. Sonnet 5 and Haiku 5.5
// accept a forced tool.
// 32000: 15 Opus builds used 11,500-15,900 tokens, and one posting hit the
// old limit of 16000 twice, paid for and thrown away (2026-12-26). Only what
// is used is billed.
const forcedTool = (id) => (tool, maxTokens) => ({
  model: id,
  max_tokens: maxTokens,
  tool_choice: { type: "tool", name: tool },
});

// `cost`: averages from the ledger's own usage records (2026-12-19); the Opus
// ones come from only a few calls. Haiku's are estimates from its price
// (1/20 of Sonnet 5) until it has records of its own.
// `picker`: offered in the owner's dropdowns.
export const MODELS = {
  "claude-sonnet-5": {
    name: "Sonnet 5",
    picker: true,
    cost: { analyze: "$0.05", build: "$0.11" },
    request: forcedTool("claude-sonnet-5"),
  },
  "claude-opus-5-5": {
    name: "Opus 5.5",
    picker: true,
    cost: { analyze: "$0.15", build: "$0.44" },
    request: () => ({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      output_config: { effort: "high" },
      tool_choice: { type: "auto" },
    }),
  },
  "claude-haiku-5-5": {
    name: "Haiku 5.5",
    picker: false,
    cost: { analyze: "~$0.003", build: "~$0.006" },
    request: forcedTool("claude-haiku-5-5"),
  },
};

// Used when an owner request names no model (a script, an old open tab).
// Analyze is on Sonnet because a re-analyze on Opus averaged $0.149 against $0.047.
export const OWNER_DEFAULTS = { analyze: "claude-sonnet-5", build: "claude-opus-5-5" };
export const GUEST_MODELS = { analyze: "claude-haiku-5-5", build: "claude-sonnet-5" };

export const KINDS = ["analyze", "build"];

export class ModelPolicy {
  constructor({ models = MODELS, ownerDefaults = OWNER_DEFAULTS, guestModels = GUEST_MODELS } = {}) {
    this.models = models;
    this.ownerDefaults = ownerDefaults;
    this.guestModels = guestModels;
  }

  canPick(role) {
    return role === "owner";
  }

  // The model for one call. An owner's unknown or non-picker id is a 400:
  // it must not reach the API, and must not silently become a different
  // (maybe pricier) model. A guest's request is ignored: the policy decides.
  modelFor(kind, { role = "owner", requested } = {}) {
    if (!KINDS.includes(kind)) throw new Error(`Unknown AI call kind: ${kind}`);
    if (!this.canPick(role)) return this.guestModels[kind];
    const model = requested ?? this.ownerDefaults[kind];
    if (typeof model === "string" && this.models[model]?.picker) return model;
    const ids = this.pickerModels().map((m) => m.id).join(", ");
    throw new UnknownModelError(`Unknown model. Use one of: ${ids}`);
  }

  // The model-specific part of a tool-calling request.
  requestFor(model, tool, maxTokens) {
    const entry = this.models[model];
    if (!entry) throw new UnknownModelError(`Unknown model: ${model}`);
    return entry.request(tool, maxTokens);
  }

  pickerModels() {
    return Object.entries(this.models)
      .filter(([, m]) => m.picker)
      .map(([id, m]) => ({ id, name: m.name, cost: m.cost }));
  }

  // What GET /api/ai/models sends: the dropdown list and defaults for an
  // owner; for a guest, only which models it will get.
  describe(role = "owner") {
    if (!this.canPick(role)) {
      return { canPick: false, models: [], defaults: { ...this.guestModels } };
    }
    return { canPick: true, models: this.pickerModels(), defaults: { ...this.ownerDefaults } };
  }
}
