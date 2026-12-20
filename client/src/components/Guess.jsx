// The guessing game's shared pieces: your score before the AI's is shown.

// A whole 0-100 typed in the box, or null while it's empty or not valid.
export function guessValue(text) {
  const s = String(text).trim();
  return /^\d{1,3}$/.test(s) && Number(s) <= 100 ? Number(s) : null;
}

export function GuessInput({ value, onChange, disabled, onEnter }) {
  const invalid = String(value).trim() !== "" && guessValue(value) === null;
  return (
    <input
      type="text"
      inputMode="numeric"
      maxLength={3}
      className={`form-control form-control-sm guess-input${invalid ? " is-invalid" : ""}`}
      aria-label="Your match score guess, 0 to 100"
      placeholder="🎯 0–100"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || !onEnter) return;
        e.preventDefault();
        onEnter();
      }}
      disabled={disabled}
    />
  );
}

export function GuessResult({ guess }) {
  if (!guess) return null;
  return (
    <span className="chip chip-info">
      🎯 You {guess.score} · AI {guess.ai_score} · {guess.coins ? `+${guess.coins} 🪙` : "no coins"}
    </span>
  );
}
