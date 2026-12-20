import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchBank } from "../api.js";
import { usd } from "../costs.js";

// The weekly bank, reloaded after every bet.
export function useBank(enabled = true) {
  const [bank, setBank] = useState(null);
  const reload = useCallback(() => fetchBank().then(setBank).catch(() => setBank(null)), []);
  useEffect(() => {
    if (enabled) reload();
  }, [enabled, reload]);
  return [bank, reload];
}

// Beside an Analyze button: what's left, and why it's locked.
export function BankBar({ bank }) {
  if (!bank) return null;
  return (
    <div className="bet-odds small">
      <span>🏦 <Link to="/game">Bank</Link> <strong>{usd(Math.max(0, bank.balance))}</strong> of {usd(bank.budget)}</span>
      <span>💳 Real money this week {usd(bank.realSpent)} of {usd(bank.cap)}</span>
      {bank.locked === "bank" && <strong>🔒 The bank is empty until Monday</strong>}
      {bank.locked === "cap" && <strong>🔒 Real-money cap reached, closed until Monday</strong>}
    </div>
  );
}

// Asks before opening an empty bank. Returns null when the user backs out.
export function unlockFor(bank) {
  if (bank?.locked !== "bank") return false;
  return window.confirm("Your bank is empty until Monday. Unlock this one bet anyway? It will be counted as an unlock.") ? true : null;
}
