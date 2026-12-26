import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fetchAppVersion, fetchProfile, saveProfile } from "../api.js";
import ProfileHistory from "../components/ProfileHistory.jsx";

// The person's résumé rules (engine/profile.yml): which kinds of résumé
// they send, and what each must show, lead with or leave out. The résumé
// builder only reads these; nothing is set over there.

// One tab per part of the profile; the keys are the form's own.
const TABS = [
  ["resume_types", "Résumé types"],
  ["always_include", "Always include"],
  ["never_include", "Never include"],
  ["timeline", "Jobs on the timeline"],
  ["skills", "Skills section"],
];
const ALL_TABS = [...TABS, ["history", "History"]];
const TAB_LABELS = new Map(TABS);

const when = (iso) => new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });

const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const short = (s, n = 110) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// The file leaves empty fields out; the form always has them. `types: null`
// is "every résumé", an empty list is "none ticked yet".
function toForm(p) {
  return {
    resume_types: p.resume_types.map((t) => ({ use_for: "", score_against: "", guidance: "", lead_with: [], ...t })),
    always_include: p.always_include.map((r) => ({ types: null, word_toward: "", ...r })),
    never_include: p.never_include,
    timeline: { bridge: null, ...p.timeline },
    skills: p.skills,
  };
}

function toProfile(form) {
  const f = clone(form);
  for (const r of f.always_include) if (!r.types) delete r.types;
  if (!f.timeline.bridge) delete f.timeline.bridge;
  return f;
}

// What stops a save, each with the tab it is on.
function formErrors(f) {
  const errors = [];
  const add = (tab, text) => errors.push({ tab, text });
  f.resume_types.forEach((t) => {
    if (!t.name.trim()) add("resume_types", `Give the ${t.id} résumé a name.`);
  });
  f.always_include.forEach((r, i) => {
    if (!r.facts.length) add("always_include", `Always include, rule ${i + 1}: pick at least one bullet.`);
    if (r.types && !r.types.length) add("always_include", `Always include, rule ${i + 1}: tick at least one résumé.`);
    if (!r.reason.trim()) add("always_include", `Always include, rule ${i + 1}: say why.`);
  });
  if (f.timeline.bridge && (!f.timeline.bridge.fact || !f.timeline.bridge.label.trim())) {
    add("timeline", "Gap-filling job: pick its bullet and give it a short description.");
  }
  f.skills.conditional.forEach((c, i) => {
    if (!c.skills.length || !c.needs) add("skills", `Conditional skills, rule ${i + 1}: pick the skills and the job or project.`);
  });
  return errors;
}

// Every panel stays mounted, so an opened résumé type is still open when
// you come back to its tab.
function Panel({ tab, active, hint, children }) {
  return (
    <section role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} hidden={tab !== active} className="border border-top-0 rounded-bottom p-3 mb-4">
      {hint && <p className="small text-muted">{hint}</p>}
      {children}
    </section>
  );
}

function TextField({ id, label, hint, value, onChange, rows, placeholder }) {
  const props = {
    id, value, placeholder, className: "form-control form-control-sm",
    maxLength: rows ? 2000 : 300,
    onChange: (e) => onChange(e.target.value),
  };
  return (
    <div className="mb-3">
      <label htmlFor={id} className="form-label small fw-semibold mb-1">{label}</label>
      {rows ? <textarea rows={rows} {...props} /> : <input {...props} />}
      {hint && <div className="form-text small mt-1">{hint}</div>}
    </div>
  );
}

// A list of Truth Bank entries: what's picked, shown by its text, and a
// grouped dropdown to add another.
function FactPicker({ id, label, picked, options, sectionName, onChange, ordered = false, single = false, addLabel = "Add from the Truth Bank…" }) {
  const byId = new Map(options.map((o) => [o.id, o]));
  const left = options.filter((o) => !picked.includes(o.id));
  const groups = [...new Set(left.map((o) => o.section))];
  const move = (i, d) => {
    const next = [...picked];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="mb-3">
      <label htmlFor={id} className="form-label small fw-semibold mb-1">{label}</label>
      {picked.map((fid, i) => (
        <div key={fid} className="d-flex align-items-start gap-2 border rounded px-2 py-1 mb-1 small">
          <div className="flex-grow-1" style={{ minWidth: 0 }}>
            <div>{byId.has(fid) ? short(byId.get(fid).claim, 180) : <span className="text-danger">Not available for this rule any more</span>}</div>
            <div className="font-monospace text-muted text-break" style={{ fontSize: 11 }}>{fid}</div>
          </div>
          {ordered && picked.length > 1 && (
            <>
              <button type="button" className="btn btn-sm btn-outline-secondary py-0" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${fid} up`}>↑</button>
              <button type="button" className="btn btn-sm btn-outline-secondary py-0" disabled={i === picked.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${fid} down`}>↓</button>
            </>
          )}
          <button type="button" className="btn btn-sm btn-outline-danger py-0" onClick={() => onChange(picked.filter((x) => x !== fid))} aria-label={`Remove ${fid}`}>✕</button>
        </div>
      ))}
      {!(single && picked.length) && (
        <select id={id} className="form-select form-select-sm" value="" onChange={(e) => onChange([...picked, e.target.value])}>
          <option value="" disabled>{addLabel}</option>
          {groups.map((g) => (
            <optgroup key={g} label={sectionName(g)}>
              {left.filter((o) => o.section === g).map((o) => <option key={o.id} value={o.id}>{short(o.claim)}</option>)}
            </optgroup>
          ))}
        </select>
      )}
    </div>
  );
}

function Checks({ legend, items, isOn, onToggle }) {
  return (
    <fieldset className="mb-3">
      <legend className="form-label small fw-semibold mb-1">{legend}</legend>
      <div className="d-flex flex-wrap column-gap-4 row-gap-1">
        {items.map(({ key, label }) => (
          <label key={key} className="form-check small mb-0">
            <input type="checkbox" className="form-check-input" checked={isOn(key)} onChange={() => onToggle(key)} />
            <span className="form-check-label">{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const replaceAt = (list, i, patch) => list.map((x, j) => (j === i ? { ...x, ...patch } : x));
const removeAt = (list, i) => list.filter((_, j) => j !== i);
const toggle = (list, key) => (list.includes(key) ? list.filter((x) => x !== key) : [...list, key]);

export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = ALL_TABS.some(([k]) => k === params.get("tab")) ? params.get("tab") : TABS[0][0];
  const [appVersion, setAppVersion] = useState(null);
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { kind, text, errors? }

  const show = (d) => {
    setData(d);
    setForm(toForm(d.profile));
  };
  useEffect(() => {
    fetchProfile().then(show).catch((e) => setLoadError(e.message));
    fetchAppVersion().then(setAppVersion).catch(() => {}); // only a footnote
  }, []);

  const saved = form && toForm(data.profile);
  const changed = form ? TABS.filter(([k]) => !same(form[k], saved[k])) : [];
  const dirty = changed.length > 0;
  // Closing the tab with unsaved rules asks first.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  if (loadError) return <div className="alert alert-danger">{loadError}</div>;
  if (!form) return <div className="text-muted">Loading…</div>;

  const set = (patch) => {
    setMessage(null);
    setForm((f) => ({ ...f, ...patch }));
  };
  const setTimeline = (patch) => set({ timeline: { ...form.timeline, ...patch } });
  const setSkills = (patch) => set({ skills: { ...form.skills, ...patch } });

  const headers = new Map(data.sections.map((s) => [s.section, s.claim]));
  const sectionName = (s) => (headers.has(s) ? short(headers.get(s), 90) : s);
  const jobs = data.sections.filter((s) => s.section.startsWith("exp."));
  const typeName = (id) => form.resume_types.find((t) => t.id === id)?.name || id;
  // Bullets every one of these résumé types can show.
  const bulletsFor = (types) => data.bullets.filter((b) => !b.only.length || types.every((t) => b.only.includes(t)));
  const allTypes = form.resume_types.map((t) => t.id);
  const unusedTemplates = data.templates.filter((t) => !allTypes.includes(t));
  const errors = formErrors(form);

  // A rule that was only for the removed résumé goes with it; otherwise it
  // would have no résumé left to apply to.
  const removeType = (i) => {
    const { id } = form.resume_types[i];
    set({
      resume_types: removeAt(form.resume_types, i),
      always_include: form.always_include
        .map((r) => (r.types ? { ...r, types: r.types.filter((t) => t !== id) } : r))
        .filter((r) => !r.types || r.types.length),
    });
  };

  const loadVersion = (v) => {
    if (dirty && !window.confirm("Replace your unsaved changes with this version?")) return;
    setForm(toForm(v.profile));
    setMessage({ kind: "info", text: `Loaded the version from ${when(v.date)} into the form. Nothing is saved yet: check the tabs marked Unsaved, then save.` });
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      show(await saveProfile(toProfile(form), data.version));
      setMessage({ kind: "success", text: "Saved. The next Analyze and Build use these rules." });
    } catch (e) {
      setMessage({ kind: "danger", text: e.message, errors: e.errors });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ paddingBottom: 72 }}>
      <h2 className="h4 mb-2">Résumé settings</h2>
      <p className="text-muted small">
        These rules apply to every résumé you build. The experience itself is in the <Link to="/truth">Truth Bank</Link>;
        what the nightly search looks for is in <Link to="/nightly/settings">Search settings</Link>.
      </p>
      <div className="alert alert-light border small">
        <strong>Always on:</strong> a résumé only uses facts from the Truth Bank, never invents a number, and shows every
        job so the timeline has no hole. No setting turns these off.
      </div>
      {data.problems.length > 0 && (
        <div className="alert alert-warning small">
          <strong>Some saved rules no longer match the Truth Bank or the templates.</strong> Fix them before the next save.
          <ul className="mb-0 mt-1">{data.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <div className="nav nav-tabs" role="tablist" aria-label="Résumé settings">
        {ALL_TABS.map(([key, label]) => (
          <button
            key={key} type="button" role="tab" id={`tab-${key}`} aria-controls={`panel-${key}`} aria-selected={key === tab}
            className={`nav-link small${key === tab ? " active" : ""}`} onClick={() => setParams({ tab: key }, { replace: true })}
          >
            {label}
            {errors.some((e) => e.tab === key) ? (
              <span className="badge text-bg-danger ms-2">To fix</span>
            ) : changed.some(([k]) => k === key) && (
              <span className="badge text-bg-warning ms-2">Unsaved</span>
            )}
          </button>
        ))}
      </div>

      <Panel
        tab="resume_types" active={tab}
        hint="One for each kind of job you apply to. Analyze picks the type that fits a posting. Each type has its own Word template."
      >
        {form.resume_types.map((t, i) => {
          const edit = (patch) => set({ resume_types: replaceAt(form.resume_types, i, patch) });
          return (
            <details key={t.id} className="border rounded mb-2">
              <summary className="px-3 py-2">
                <span className="fw-semibold">{t.name || "(no name)"}</span>
                <span className="font-monospace small text-muted ms-2">resume_{t.id}.docx</span>
              </summary>
              <div className="px-3 pb-3 pt-2">
                <TextField id={`${t.id}-name`} label="Name" value={t.name} onChange={(v) => edit({ name: v })} />
                <TextField
                  id={`${t.id}-use`} label="Use it for" value={t.use_for} onChange={(v) => edit({ use_for: v })}
                  placeholder="help desk, service desk and desktop support roles"
                  hint="The job titles that should get this résumé. Leave empty to let Analyze decide from the template's name."
                />
                <TextField
                  id={`${t.id}-score`} label="Score postings against" value={t.score_against} onChange={(v) => edit({ score_against: v })}
                  hint="Optional: the part of your experience that counts for these jobs. Used only when “Use it for” is filled in."
                />
                <FactPicker
                  id={`${t.id}-lead`} label="Lead with" ordered picked={t.lead_with} options={bulletsFor([t.id])}
                  sectionName={sectionName} onChange={(v) => edit({ lead_with: v })}
                />
                <TextField
                  id={`${t.id}-guidance`} label="Other notes for this résumé" rows={6} value={t.guidance} onChange={(v) => edit({ guidance: v })}
                  hint="In plain English: what to stress, what to play down, limits on what to claim."
                />
                <button type="button" className="btn btn-sm btn-outline-danger" disabled={form.resume_types.length === 1} onClick={() => removeType(i)}>
                  Remove this type
                </button>
              </div>
            </details>
          );
        })}
        {unusedTemplates.map((id) => (
          <button
            key={id} type="button" className="btn btn-sm btn-outline-secondary me-2 mt-1"
            onClick={() => set({ resume_types: [...form.resume_types, { use_for: "", score_against: "", guidance: "", lead_with: [], id, name: id.replace(/_/g, " ") }] })}
          >
            + Add resume_{id}.docx
          </button>
        ))}
      </Panel>

      <Panel tab="always_include" active={tab} hint="Bullets that must be on the résumé whatever the posting asks for. A build without them is sent back.">
        {form.always_include.map((r, i) => {
          const edit = (patch) => set({ always_include: replaceAt(form.always_include, i, patch) });
          const types = r.types || allTypes;
          return (
            <div key={i} className="border rounded p-3 mb-2">
              <FactPicker
                id={`always-${i}`} label={`Rule ${i + 1}: bullets`} picked={r.facts} options={bulletsFor(types)}
                sectionName={sectionName} onChange={(v) => edit({ facts: v })}
              />
              <Checks
                legend="On these résumés" items={form.resume_types.map((t) => ({ key: t.id, label: typeName(t.id) }))}
                isOn={(k) => types.includes(k)}
                onToggle={(k) => {
                  const next = toggle(types, k);
                  edit({ types: allTypes.every((t) => next.includes(t)) ? null : next });
                }}
              />
              <TextField
                id={`always-${i}-why`} label="Why: they are…" value={r.reason} onChange={(v) => edit({ reason: v })}
                placeholder="the candidate's only leadership experience"
              />
              <TextField
                id={`always-${i}-word`} label="Word them toward" value={r.word_toward} onChange={(v) => edit({ word_toward: v })}
                placeholder="training, scheduling, safety" hint="Optional: themes to stress. The facts stay the same."
              />
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => set({ always_include: removeAt(form.always_include, i) })}>
                Remove rule {i + 1}
              </button>
            </div>
          );
        })}
        <button
          type="button" className="btn btn-sm btn-outline-secondary"
          onClick={() => set({ always_include: [...form.always_include, { facts: [], types: null, reason: "", word_toward: "" }] })}
        >
          + Add a rule
        </button>
      </Panel>

      <Panel tab="never_include" active={tab} hint="Hidden from both Analyze and Build. They stay in the Truth Bank.">
        <FactPicker
          id="never" label="Hidden bullets and skills" picked={form.never_include} options={[...data.bullets, ...data.skills]}
          sectionName={(s) => (s.startsWith("skill.") ? "Skills" : sectionName(s))} onChange={(v) => set({ never_include: v })}
        />
      </Panel>

      <Panel tab="timeline" active={tab} hint="Every job is always shown. These rules decide how much room it gets.">
        <Checks
          legend="Exactly one bullet each (older or less relevant jobs)"
          items={jobs.map((j) => ({ key: j.section, label: short(j.claim, 70) }))}
          isOn={(k) => form.timeline.single_bullet_roles.includes(k)}
          onToggle={(k) => setTimeline({ single_bullet_roles: toggle(form.timeline.single_bullet_roles, k) })}
        />
        <FactPicker
          id="bridge" label="Gap-filling job (off-topic, but explains a gap between two jobs)" single addLabel="None. Pick its bullet…"
          picked={form.timeline.bridge?.fact ? [form.timeline.bridge.fact] : []} options={data.bullets.filter((b) => b.section.startsWith("exp.") && !b.only.length)}
          sectionName={sectionName} onChange={([fact]) => setTimeline({ bridge: fact ? { label: form.timeline.bridge?.label || "", fact } : null })}
        />
        {form.timeline.bridge && (
          <TextField
            id="bridge-label" label="Short description of that job" value={form.timeline.bridge.label} placeholder="the warehouse job"
            onChange={(v) => setTimeline({ bridge: { ...form.timeline.bridge, label: v } })}
          />
        )}
      </Panel>

      <Panel tab="skills" active={tab}>
        <TextField
          id="core-skills" label="Skill lines every résumé keeps" value={form.skills.core} onChange={(v) => setSkills({ core: v })}
          hint="In plain English. These stay even when a posting doesn't mention them."
        />
        {form.skills.conditional.map((c, i) => {
          const edit = (patch) => setSkills({ conditional: replaceAt(form.skills.conditional, i, patch) });
          return (
            <div key={i} className="border rounded p-3 mb-2">
              <FactPicker
                id={`cond-${i}`} label={`Conditional rule ${i + 1}: show these skills…`} picked={c.skills} options={data.skills}
                sectionName={() => "Skills"} onChange={(v) => edit({ skills: v })}
              />
              <label htmlFor={`cond-${i}-needs`} className="form-label small fw-semibold mb-1">…only when a bullet from this job or project is on the résumé</label>
              <select id={`cond-${i}-needs`} className="form-select form-select-sm mb-3" value={c.needs} onChange={(e) => edit({ needs: e.target.value })}>
                <option value="" disabled>Pick a job or project…</option>
                {c.needs && !headers.has(c.needs.replace(/\.\*$/, "")) && <option value={c.needs}>{c.needs}</option>}
                {data.sections.map((s) => <option key={s.section} value={`${s.section}.*`}>{short(s.claim)}</option>)}
              </select>
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setSkills({ conditional: removeAt(form.skills.conditional, i) })}>
                Remove conditional rule {i + 1}
              </button>
            </div>
          );
        })}
        <button
          type="button" className="btn btn-sm btn-outline-secondary"
          onClick={() => setSkills({ conditional: [...form.skills.conditional, { skills: [], needs: "" }] })}
        >
          + Add a conditional rule
        </button>
      </Panel>

      <Panel tab="history" active={tab} hint="Every save is kept. Loading an earlier version only fills the form; it applies once you save it.">
        {tab === "history" && (
          <ProfileHistory
            key={data.version} labels={TAB_LABELS} when={when} onLoad={loadVersion}
            isCurrent={(p) => same(toForm(p), saved)}
          />
        )}
      </Panel>

      {appVersion && (
        <p className="small text-muted">
          Dashboard version <span className="font-monospace">{appVersion.commit}</span>
          {appVersion.local
            ? ` (local copy, last commit ${when(appVersion.committed_at)})`
            : `, built ${when(appVersion.built_at)}${appVersion.release ? ` (${appVersion.release})` : ""}`}
        </p>
      )}

      <div className="position-sticky bottom-0 py-2 border-top bg-body" style={{ zIndex: 5 }}>
        {message && (
          <div className={`alert alert-${message.kind} small py-2 mb-2`} role="status">
            {message.errors?.length > 1 ? (
              <ul className="mb-0">{message.errors.map((e) => <li key={e}>{e}</li>)}</ul>
            ) : message.text}
          </div>
        )}
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || saving || errors.length > 0} onClick={save}>
            {saving ? "Saving…" : "Save all tabs"}
          </button>
          <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!dirty || saving} onClick={() => { setMessage(null); setForm(toForm(data.profile)); }}>
            Discard changes
          </button>
          {dirty && <span className="small text-warning-emphasis">{errors[0]?.text || `Unsaved: ${changed.map(([, label]) => label).join(", ")}`}</span>}
        </div>
      </div>
    </div>
  );
}
