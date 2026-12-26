import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchNightlySettings, saveNightlySettings } from "../api.js";
import { SettingsTabs, TabPanel } from "../components/SettingsTabs.jsx";
import { useTab } from "../useTab.js";

// What the nightly search does: sites, limits, queries, title order. The
// task reads these through the API at the start of each run, so a change
// here applies from the next night. The run time is not here: it lives in
// the Claude app on the PC (ask Claude in chat to change it).

const WEEKDAYS = [
  ["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"],
  ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"],
];
const SITES = [
  ["linkedin", "LinkedIn"], ["indeed", "Indeed"], ["ziprecruiter", "ZipRecruiter"], ["jobbank", "Job Bank"],
];

// [key, label, the settings that are on it]
const TABS = [
  ["sites", "Sites", ["sites"]],
  ["limits", "Limits", ["max_age_days", "thresholds", "quotas", "page_budget"]],
  ["linkedin", "LinkedIn searches", ["linkedin"]],
  ["other", "Other sites", ["indeed_queries", "ziprecruiter_keywords", "jobbank_keywords"]],
  ["titles", "Which titles first", ["title_priority", "blocked_titles"]],
  ["extra", "Extra instructions", ["extra_instructions"]],
];
const ALL_TABS = [...TABS, ["history", "History"]];

const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changedTabs = (a, b) => TABS.filter(([, , keys]) => keys.some((k) => !same(a[k], b[k])));
const when = (iso) =>
  new Date(iso).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Set a value deep inside the settings object by path, e.g. ["quotas", "dev"].
function setIn(obj, pathParts, value) {
  const next = clone(obj);
  let o = next;
  for (const k of pathParts.slice(0, -1)) o = o[k];
  o[pathParts.at(-1)] = value;
  return next;
}

function NumberField({ id, label, value, onChange, min, max, suffix }) {
  return (
    <div className="col-6 col-md-4 col-lg-3">
      <label htmlFor={id} className="form-label small mb-1">{label}</label>
      <div className="input-group input-group-sm">
        <input
          id={id}
          type="number"
          className="form-control"
          min={min}
          max={max}
          value={value}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
        {suffix && <span className="input-group-text">{suffix}</span>}
      </div>
    </div>
  );
}

// An editable list of one-line items; `ordered` adds ↑ ↓ to change the order.
function ListEditor({ id, items, onChange, ordered = false, placeholder, mono = false }) {
  const update = (i, v) => onChange(items.map((x, j) => (j === i ? v : x)));
  const remove = (i) => onChange(items.filter((_, j) => j !== i));
  const move = (i, d) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div id={id}>
      {items.map((item, i) => (
        <div key={i} className="input-group input-group-sm mb-1">
          {ordered && <span className="input-group-text" style={{ minWidth: 34 }}>{i + 1}</span>}
          <input
            className={`form-control${mono ? " font-monospace" : ""}`}
            value={item}
            placeholder={placeholder}
            aria-label={`${placeholder || "Item"} ${i + 1}`}
            onChange={(e) => update(i, e.target.value)}
          />
          {ordered && (
            <>
              <button type="button" className="btn btn-outline-secondary" disabled={i === 0} onClick={() => move(i, -1)} title="Move up">↑</button>
              <button type="button" className="btn btn-outline-secondary" disabled={i === items.length - 1} onClick={() => move(i, 1)} title="Move down">↓</button>
            </>
          )}
          <button type="button" className="btn btn-outline-danger" onClick={() => remove(i)} title="Remove">✕</button>
        </div>
      ))}
      <button type="button" className="btn btn-sm btn-link px-0" onClick={() => onChange([...items, ""])}>+ Add</button>
    </div>
  );
}

export default function NightlySettingsPage() {
  const [tab, setTab] = useTab(ALL_TABS);
  const [data, setData] = useState(null); // { settings, updated_at, custom, defaults, history }
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { kind, text, errors? }

  const load = () =>
    fetchNightlySettings()
      .then((d) => {
        setData(d);
        setForm(clone(d.settings));
      })
      .catch((e) => setLoadError(e.message));

  useEffect(() => {
    load();
  }, []);

  const unsaved = form ? changedTabs(form, data.settings) : [];
  const dirty = unsaved.length > 0;
  // Closing the page with unsaved settings asks first.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  if (loadError) return <div className="alert alert-danger">{loadError}</div>;
  if (!form) return <div className="text-muted">Loading…</div>;

  const d = data.defaults;
  const custom = changedTabs(form, d);
  const change = (next) => {
    setMessage(null);
    setForm(next);
  };
  const set = (pathParts) => (value) => change((f) => setIn(f, pathParts, value));

  const loadVersion = (h) => {
    if (dirty && !window.confirm("Replace your unsaved changes with this version?")) return;
    setForm(clone(h.settings));
    setMessage({ kind: "info", text: `Loaded the version from ${when(h.at)} into the form. Nothing is saved yet: check the tabs marked Unsaved, then save.` });
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await saveNightlySettings(form, data.updated_at);
      await load();
      setMessage({ kind: "success", text: "Saved. The nightly search uses these from its next run." });
    } catch (e) {
      setMessage({ kind: "danger", text: e.message, errors: e.errors });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ paddingBottom: 72 }}>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h2 className="h4 mb-0">⚙️ Search settings</h2>
        <Link to="/nightly" className="btn btn-sm btn-outline-secondary">← Nightly search</Link>
      </div>
      <p className="text-muted small">
        The nightly search reads these at the start of each run, so a change applies from the next night.{" "}
        {data.custom ? `Last saved ${when(data.updated_at)}.` : "Nothing saved yet: these are the rules it already follows."}
      </p>
      <div className="alert alert-light border small">
        <strong>Not here:</strong> the run time (11 AM) is set in the Claude app on your PC, so ask Claude in chat to
        change it or to run the search now. These settings can't turn off the safety rules either: read-only browsing,
        no logins, no CAPTCHAs, no applying or messaging.
      </div>

      <SettingsTabs
        label="Search settings" tabs={ALL_TABS} active={tab} onSelect={setTab}
        badgeOf={(key) => (unsaved.some(([k]) => k === key) ? "unsaved" : custom.some(([k]) => k === key) && "custom")}
      />

      <TabPanel tab="sites" active={tab}>
        <div className="d-flex flex-wrap gap-4">
          {SITES.map(([key, label]) => (
            <div key={key} className="form-check form-switch">
              <input
                id={`site-${key}`}
                type="checkbox"
                className="form-check-input"
                checked={form.sites[key]}
                onChange={(e) => set(["sites", key])(e.target.checked)}
              />
              <label htmlFor={`site-${key}`} className="form-check-label">{label}</label>
            </div>
          ))}
        </div>
      </TabPanel>

      <TabPanel
        tab="limits" active={tab}
        hint="Postings scoring under the threshold aren't saved. The quota caps how many drafts one night saves; extra ones wait for the next night."
      >
        <div className="row g-3">
          <NumberField id="th-dev" label="Developer threshold" value={form.thresholds.dev} onChange={set(["thresholds", "dev"])} min={0} max={100} />
          <NumberField id="th-it" label="IT threshold" value={form.thresholds.it} onChange={set(["thresholds", "it"])} min={0} max={100} />
          <NumberField id="q-dev" label="Developer drafts per night" value={form.quotas.dev} onChange={set(["quotas", "dev"])} min={0} max={50} />
          <NumberField id="q-it" label="IT drafts per night" value={form.quotas.it} onChange={set(["quotas", "it"])} min={0} max={50} />
          <NumberField id="age" label="Maximum posting age" value={form.max_age_days} onChange={set(["max_age_days"])} min={1} max={30} suffix="days" />
          <NumberField id="li-pages" label="LinkedIn search pages" value={form.page_budget.linkedin_search_pages} onChange={set(["page_budget", "linkedin_search_pages"])} min={0} max={10} />
          <NumberField id="li-views" label="LinkedIn job views" value={form.page_budget.linkedin_job_views} onChange={set(["page_budget", "linkedin_job_views"])} min={0} max={40} />
        </div>
        <p className="small text-muted mt-2 mb-0">
          Keep the LinkedIn page counts low: reading at human pace is what keeps the account free of bot checks.
        </p>
      </TabPanel>

      <TabPanel
        tab="linkedin" active={tab}
        hint="The AI searches run when LinkedIn is signed in. The daily searches run every night (past 24 hours); the weekday page adds one search for that day (past week)."
      >
        <label htmlFor="ai-dev" className="form-label small mb-1">AI search: developer</label>
        <input id="ai-dev" className="form-control form-control-sm mb-2" value={form.linkedin.ai_dev_query} onChange={(e) => set(["linkedin", "ai_dev_query"])(e.target.value)} />
        <label htmlFor="ai-it" className="form-label small mb-1">AI search: IT support</label>
        <input id="ai-it" className="form-control form-control-sm mb-3" value={form.linkedin.ai_it_query} onChange={(e) => set(["linkedin", "ai_it_query"])(e.target.value)} />
        <div className="row g-4">
          <div className="col-md-5">
            <div className="small fw-semibold mb-1">Daily searches</div>
            <ListEditor id="li-daily" items={form.linkedin.daily_searches} onChange={set(["linkedin", "daily_searches"])} placeholder="Keywords" />
            <div className="small text-muted">Don't use “C#” as a LinkedIn keyword: it returns nothing useful.</div>
          </div>
          <div className="col-md-7">
            <div className="small fw-semibold mb-1">Weekday page</div>
            {WEEKDAYS.map(([key, label]) => (
              <div key={key} className="input-group input-group-sm mb-1">
                <span className="input-group-text" style={{ minWidth: 100 }}>{label}</span>
                <input
                  className="form-control"
                  aria-label={`${label} search`}
                  placeholder="none"
                  value={form.linkedin.weekday_pages[key]}
                  onChange={(e) => set(["linkedin", "weekday_pages", key])(e.target.value)}
                />
              </div>
            ))}
          </div>
        </div>
      </TabPanel>

      <TabPanel
        tab="other" active={tab}
        hint="Indeed queries use Indeed's own syntax: title:(…) limits the job title, a minus sign excludes a word."
      >
        <div className="small fw-semibold mb-1">Indeed queries</div>
        <ListEditor id="indeed" items={form.indeed_queries} onChange={set(["indeed_queries"])} placeholder="Query" mono />
        <div className="row g-4 mt-1">
          <div className="col-md-6">
            <div className="small fw-semibold mb-1">ZipRecruiter keywords</div>
            <ListEditor id="zip" items={form.ziprecruiter_keywords} onChange={set(["ziprecruiter_keywords"])} placeholder="Keywords" />
          </div>
          <div className="col-md-6">
            <div className="small fw-semibold mb-1">Job Bank keywords</div>
            <ListEditor id="jobbank" items={form.jobbank_keywords} onChange={set(["jobbank_keywords"])} placeholder="Keywords" />
          </div>
        </div>
      </TabPanel>

      <TabPanel
        tab="titles" active={tab}
        hint="Developer postings are opened, scored and saved in this order. Titles in the blocked list are never opened."
      >
        <div className="row g-4">
          <div className="col-md-6">
            <div className="small fw-semibold mb-1">Title priority</div>
            <ListEditor id="priority" items={form.title_priority} onChange={set(["title_priority"])} ordered placeholder="Title group" />
          </div>
          <div className="col-md-6">
            <div className="small fw-semibold mb-1">Blocked titles</div>
            <ListEditor id="blocked" items={form.blocked_titles} onChange={set(["blocked_titles"])} placeholder="Title or word" />
          </div>
        </div>
      </TabPanel>

      <TabPanel
        tab="extra" active={tab}
        hint="Anything else for the next runs, in plain English (for example: “skip agency postings this week”)."
      >
        <textarea
          id="extra"
          aria-label="Extra instructions"
          className="form-control form-control-sm"
          rows={3}
          maxLength={2000}
          value={form.extra_instructions}
          onChange={(e) => set(["extra_instructions"])(e.target.value)}
        />
      </TabPanel>

      <TabPanel tab="history" active={tab} hint="The last 10 saves. Loading one only fills the form; it applies once you save it.">
        {!data.history.length && <div className="small text-muted">Nothing saved yet: these are the default rules.</div>}
        {data.history.map((h, i) => {
          // The very first save is compared with the defaults it replaced.
          const before = data.history[i + 1]?.settings ?? (data.history.length < 10 ? d : null);
          const parts = before && changedTabs(h.settings, before).map(([, label]) => label);
          return (
            <div key={h.at} className="border rounded px-3 py-2 mb-2 d-flex flex-wrap align-items-center gap-2">
              <div className="flex-grow-1">
                <div className="small fw-semibold">
                  {when(h.at)}
                  {h.at === data.updated_at && <span className="badge text-bg-success ms-2">In use</span>}
                </div>
                {parts && <div className="small text-muted">{parts.length ? `Changed: ${parts.join(", ")}` : "Nothing changed"}</div>}
              </div>
              {!same(h.settings, data.settings) && (
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => loadVersion(h)}>Load into the form</button>
              )}
            </div>
          );
        })}
      </TabPanel>

      <div
        className="position-sticky bottom-0 py-2 border-top bg-body"
        style={{ zIndex: 5 }}
      >
        {message && (
          <div className={`alert alert-${message.kind} small py-2 mb-2`} role="status">
            {message.text}
            {message.errors?.length > 1 && (
              <ul className="mb-0 mt-1">{message.errors.map((e) => <li key={e}>{e}</li>)}</ul>
            )}
          </div>
        )}
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save all tabs"}
          </button>
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!dirty || saving} onClick={() => change(clone(data.settings))}>
            Discard changes
          </button>
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={saving || same(form, d)} onClick={() => change(clone(d))}>
            Reset to defaults
          </button>
          {dirty && <span className="small text-warning-emphasis">Unsaved: {unsaved.map(([, label]) => label).join(", ")}</span>}
        </div>
      </div>
    </div>
  );
}
