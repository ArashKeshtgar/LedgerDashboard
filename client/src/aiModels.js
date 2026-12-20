import { useState } from "react";

// What the pickers offer. The ids must match AI_MODELS in server/src/app.js.
// The costs are averages from the ledger's own usage records (2026-12-19);
// the Opus ones come from only a few calls.
export const AI_MODELS = [
  { id: "claude-sonnet-5", name: "Sonnet 5", cost: { analyze: "$0.05", build: "$0.11" } },
  { id: "claude-opus-5-5", name: "Opus 5.5", cost: { analyze: "$0.15", build: "$0.44" } },
];

// Keep in step with DEFAULT_MODELS in server/src/app.js.
const DEFAULT_MODELS = { analyze: "claude-sonnet-5", build: "claude-opus-5-5" };

const storageKey = (kind) => `aiModel.${kind}`;

function savedModel(kind) {
  try {
    const id = localStorage.getItem(storageKey(kind));
    if (AI_MODELS.some((m) => m.id === id)) return id;
  } catch {
    // storage blocked: fall through to the default
  }
  return DEFAULT_MODELS[kind];
}

// The model picked for "analyze" or "build", remembered in this browser.
export function useAiModel(kind) {
  const [model, setModel] = useState(() => savedModel(kind));
  const pick = (id) => {
    setModel(id);
    try {
      localStorage.setItem(storageKey(kind), id);
    } catch {
      // still applies until the page is left
    }
  };
  return [model, pick];
}
