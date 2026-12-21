import { useAiModels } from "../aiModels.js";

const LABELS = { analyze: "Analyze model", build: "Build model" };

// Which Claude model the button next to it will use. kind: "analyze" | "build".
// Hidden when this user can't pick (a guest) or the list hasn't loaded.
export default function ModelPicker({ kind, value, onChange, disabled }) {
  const info = useAiModels();
  if (!info?.canPick || !value) return null;
  return (
    <select
      className="form-select form-select-sm w-auto"
      aria-label={LABELS[kind]}
      title={`${LABELS[kind]} — average cost per call; remembered in this browser`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    >
      {info.models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name} (~{m.cost[kind]})
        </option>
      ))}
    </select>
  );
}
