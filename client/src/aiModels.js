import { useEffect, useState } from "react";
import { fetchAiModels } from "./api.js";

// The model list comes from the server (GET /api/ai/models, built by
// server/src/ai/modelPolicy.js), so there is no second copy to keep in step.
// Loaded once per page load and shared by every picker.
let modelsPromise = null;
function loadModels() {
  if (!modelsPromise) {
    modelsPromise = fetchAiModels().catch((err) => {
      modelsPromise = null; // try again on the next picker that mounts
      throw err;
    });
  }
  return modelsPromise;
}

// { canPick, models: [{ id, name, cost }], defaults } or null while loading.
export function useAiModels() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let live = true;
    loadModels()
      .then((data) => live && setInfo(data))
      .catch(() => {}); // no picker; requests go out with no model and the server picks
    return () => {
      live = false;
    };
  }, []);
  return info;
}

const storageKey = (kind) => `aiModel.${kind}`;

function savedModel(kind) {
  try {
    return localStorage.getItem(storageKey(kind));
  } catch {
    return null; // storage blocked
  }
}

// The model picked for "analyze" or "build", remembered in this browser.
// null until the list has loaded (or when this user can't pick): a request
// with no model gets the server's choice.
export function useAiModel(kind) {
  const info = useAiModels();
  const [picked, setPicked] = useState(() => savedModel(kind));
  let model = null;
  if (info?.canPick) {
    model = info.models.some((m) => m.id === picked) ? picked : info.defaults[kind];
  }
  const pick = (id) => {
    setPicked(id);
    try {
      localStorage.setItem(storageKey(kind), id);
    } catch {
      // still applies until the page is left
    }
  };
  return [model, pick];
}
