// The tab row and panels both settings pages use.

const BADGES = {
  fix: ["text-bg-danger", "To fix"],
  unsaved: ["text-bg-warning", "Unsaved"],
  custom: ["text-bg-secondary", "Not default"],
};

// badgeOf(key) says what to mark a tab with: a key of BADGES, or nothing.
export function SettingsTabs({ label, tabs, active, onSelect, badgeOf }) {
  return (
    <div className="nav nav-tabs" role="tablist" aria-label={label}>
      {tabs.map(([key, name]) => {
        const badge = BADGES[badgeOf(key)];
        return (
          <button
            key={key} type="button" role="tab" id={`tab-${key}`} aria-controls={`panel-${key}`} aria-selected={key === active}
            className={`nav-link small${key === active ? " active" : ""}`} onClick={() => onSelect(key)}
          >
            {name}
            {badge && <span className={`badge ${badge[0]} ms-2`}>{badge[1]}</span>}
          </button>
        );
      })}
    </div>
  );
}

// Every panel stays mounted, so what you opened in a tab is still open when
// you come back to it.
export function TabPanel({ tab, active, hint, children }) {
  return (
    <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} hidden={tab !== active} className="border border-top-0 rounded-bottom p-3 mb-4">
      {hint && <p className="small text-muted">{hint}</p>}
      {children}
    </section>
  );
}
