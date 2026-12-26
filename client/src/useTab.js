import { useSearchParams } from "react-router-dom";

// The open tab, kept in the address (?tab=...) so a reload stays on it.
// `tabs` is a list of [key, label]; the first one is the default.
export function useTab(tabs) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.some(([key]) => key === asked) ? asked : tabs[0][0];
  return [tab, (key) => setParams({ tab: key }, { replace: true })];
}
