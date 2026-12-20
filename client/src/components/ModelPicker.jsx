import { AI_MODELS } from "../aiModels.js";

const LABELS = { analyze: "Analyze model", build: "Build model" };

// Which Claude model the button next to it will use. kind: "analyze" | "build".
export default function ModelPicker({ kind, value, onChange, disabled }) {
  return (
    <select
      className="form-select form-select-sm rounded-pill w-auto"
      aria-label={LABELS[kind]}
      title={`${LABELS[kind]} — average cost per call; remembered in this browser`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    >
      {AI_MODELS.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name} (~{m.cost[kind]})
        </option>
      ))}
    </select>
  );
}
