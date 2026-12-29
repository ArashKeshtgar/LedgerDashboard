import { useId, useState } from "react";

// Whether one card of the application page is open. Remembered in this
// browser by the card's name, for every application: fold Match Report once
// and it's folded on the next one too.
const key = (name) => `detailCardOpen.${name}`;
function readOpen(name) {
  try { return localStorage.getItem(key(name)) !== "0"; } catch { return true; }
}
function writeOpen(name, open) {
  try { localStorage.setItem(key(name), open ? "1" : "0"); } catch { /* storage blocked — just don't remember */ }
}

// openWhen: opens a folded card when something needs it seen (a link that
// jumps to it, its Edit button), each time the value changes to a new truthy
// one. That isn't the reader's own choice, so it isn't remembered.
export function useFold(name, openWhen = false) {
  const [open, setOpen] = useState(() => !!openWhen || readOpen(name));
  const [seen, setSeen] = useState(openWhen);
  const bodyId = useId();
  if (openWhen !== seen) {
    setSeen(openWhen);
    if (openWhen) setOpen(true);
  }
  const toggle = () => {
    setOpen(!open);
    writeOpen(name, !open);
  };
  return { open, toggle, bodyId };
}
