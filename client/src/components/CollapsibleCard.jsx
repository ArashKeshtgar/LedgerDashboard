import { useFold } from "../useFold.js";

// A card whose title folds it down to its header line, for the application
// page. FoldToggle and FoldBody are for a card with a header of its own.

export function FoldToggle({ fold, children }) {
  return (
    <button type="button" className="fold-toggle" aria-expanded={fold.open} aria-controls={fold.bodyId}
      onClick={fold.toggle}>
      <span className="fold-chevron" aria-hidden="true">▾</span>
      <span>{children}</span>
    </button>
  );
}

// Stays mounted while folded, so it can slide and a half-written form
// survives; inert keeps it out of the tab order.
export function FoldBody({ fold, children }) {
  return (
    <div id={fold.bodyId} className={`fold-body ${fold.open ? "" : "fold-closed"}`} inert={!fold.open}>
      <div className="fold-clip">{children}</div>
    </div>
  );
}

// aside: what stays on the right of the header, folded or not.
// openWhen: see useFold.
export default function CollapsibleCard({ name, title, aside, openWhen, children, ...rest }) {
  const fold = useFold(name, openWhen);
  return (
    <div className="card mb-4" {...rest}>
      <div className="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
        <FoldToggle fold={fold}>{title}</FoldToggle>
        {aside}
      </div>
      <FoldBody fold={fold}>{children}</FoldBody>
    </div>
  );
}
