import { useEffect, useState } from "react";
import { fetchPostingCheck } from "./api.js";

// The posting check of one application. builtKey changes after a build, so
// the new PDF is read. { check: null } while loading, or before a build.
export function usePostingCheck(folder, builtKey) {
  const key = folder ? `${folder}|${builtKey}` : null;
  const [state, setState] = useState({ key: null, check: null, error: null });

  useEffect(() => {
    if (!folder) return undefined;
    let current = true;
    const done = (part) => current && setState({ key, check: null, error: null, ...part });
    fetchPostingCheck(folder).then((check) => done({ check })).catch((e) => done({ error: e.message }));
    return () => { current = false; };
  }, [folder, key]);

  return state.key === key ? { check: state.check, error: state.error } : { check: null, error: null };
}
