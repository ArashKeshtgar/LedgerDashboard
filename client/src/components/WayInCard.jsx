import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { addWayInPerson, fetchWayIn, logWayIn, markWayInReply, undoWayIn, updateRecruiterStatus } from "../api.js";
import CollapsibleCard from "./CollapsibleCard.jsx";

// "Way in": who to write to at this company, a message to start from, and
// what was sent. Nothing is sent from here — the user sends it on LinkedIn or
// by email, then logs it. The server decides which postings get the card.
export default function WayInCard({ folder, stage }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState(null);
  const [adding, setAdding] = useState(false);
  const [params] = useSearchParams();
  const box = useRef(null);
  const jumpHere = params.get("card") === "way-in";

  // The stage decides whether the card shows, so "mark as sent" reloads it.
  useEffect(() => {
    let stale = false;
    setCard(null);
    setPicked(null);
    setAdding(false);
    setError(null);
    fetchWayIn(folder)
      .then((c) => { if (!stale) setCard(c); })
      .catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [folder, stage]);

  const shown = !!card?.show;
  useEffect(() => {
    if (shown && jumpHere) box.current?.scrollIntoView({ block: "start" });
  }, [shown, jumpHere]);

  if (error && !card) return <div className="alert alert-warning py-2 px-3">Way in: {error}</div>;
  if (!shown) return null;

  // Runs one change; resolves to the new card, or null when it failed.
  async function run(change) {
    setBusy(true);
    setError(null);
    try {
      const next = await change();
      setCard(next);
      return next;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  const { people, sent } = card;
  const person = people.find((p) => p.id === picked) || people.find((p) => p.suggested) || people[0];
  const showForm = card.open && (adding || people.length === 0);

  async function add(input) {
    const next = await run(() => addWayInPerson(folder, input));
    if (!next) return false;
    setPicked(next.added.id);
    setAdding(false);
    return true;
  }

  return (
    <CollapsibleCard
      name="way_in"
      title={`🚪 Way in: write to someone at ${card.company}`}
      openWhen={jumpHere}
      ref={box}
      style={{ scrollMarginTop: 80 }}
      aside={
        <span className="small text-muted fw-normal"
          title="A free LinkedIn account can add a note to only a few invites a month. Counted from what you log here.">
          Invites with a note this month: {card.notes.used} of about {card.notes.perMonth}
        </span>
      }
    >
      <div className="card-body">
        {error && <div className="alert alert-danger py-2 px-3" role="alert">{error}</div>}

        {people.length > 0 && (
          <div className="list-group mb-3" role="group" aria-label="People at this company">
            {people.map((p) => (
              <PersonRow key={p.id} person={p} active={p === person} onPick={() => setPicked(p.id)} />
            ))}
          </div>
        )}

        {card.open && (
          <div className="mb-3">
            <div className="small text-muted mb-2">
              {people.length === 0
                ? "Nobody from this company is on your list yet. Search, pick one person, then add them here."
                : "Looking for someone closer to the team?"}
              {card.named && <> The posting names <strong>{card.named}</strong>.</>}
            </div>
            <div className="d-flex flex-wrap gap-2">
              {card.searches.map((s) => (
                <a key={s.kind} className="btn btn-sm btn-outline-primary" href={s.url} target="_blank" rel="noreferrer">
                  🔎 {s.label}
                </a>
              ))}
              {!showForm && (
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setAdding(true)}>
                  ➕ Add a person
                </button>
              )}
            </div>
            {showForm && (
              <AddPersonForm kinds={card.kinds} first={card.searches[0].kind} busy={busy} onAdd={add}
                onCancel={people.length > 0 ? () => setAdding(false) : null} />
            )}
          </div>
        )}

        {card.open && person && !showForm && (
          <Composer
            key={`${person.id}-${person.next.step}-${person.suggested}`}
            person={person}
            card={card}
            busy={busy}
            onSent={(entry) => run(() => logWayIn(folder, { person: person.id, ...entry }))}
            onAccepted={() => run(async () => {
              await updateRecruiterStatus(person.id, "connect_accepted", true);
              return fetchWayIn(folder);
            })}
          />
        )}

        {sent.length > 0 && (
          <SentLog sent={sent} busy={busy}
            onReply={(e) => run(() => markWayInReply(folder, e.id, !e.replied))}
            onUndo={(e) => run(() => undoWayIn(folder, e.id))} />
        )}
      </div>
    </CollapsibleCard>
  );
}

function personStatus(p) {
  if (p.replied) return { text: `Replied ${p.replied}`, tone: "text-bg-success" };
  if (p.followup_sent) return { text: `Message sent ${p.followup_sent}`, tone: "text-bg-primary" };
  if (p.connect_accepted) return { text: "Accepted your invite", tone: "text-bg-info" };
  if (p.connect_sent) return { text: `Invited ${p.connect_sent}`, tone: "text-bg-secondary" };
  return { text: "Not contacted", tone: "text-bg-light border" };
}

function PersonRow({ person, active, onPick }) {
  const status = personStatus(person);
  return (
    <div className={`list-group-item d-flex flex-wrap align-items-center gap-2 ${active ? "border-primary" : ""}`}>
      <div className="me-auto">
        <span className="fw-semibold">{person.name}</span>
        {person.linkedin_url && (
          <a className="small ms-2" href={person.linkedin_url} target="_blank" rel="noreferrer">LinkedIn</a>
        )}
        <div className="small text-muted">{person.title || person.kindLabel}</div>
      </div>
      <span className={`badge rounded-pill ${status.tone}`}>{status.text}</span>
      <button type="button" className={`btn btn-sm ${active ? "btn-primary" : "btn-outline-primary"}`}
        aria-pressed={active} onClick={onPick}>
        {active ? "Selected" : "Select"}
      </button>
    </div>
  );
}

function AddPersonForm({ kinds, first, busy, onAdd, onCancel }) {
  const [form, setForm] = useState({ name: "", linkedin_url: "", title: "", kind: first });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  return (
    <form className="border rounded p-3 mt-3" onSubmit={(e) => { e.preventDefault(); onAdd(form); }}>
      <div className="row g-2">
        <label className="col-md-6 small">
          Name
          <input className="form-control form-control-sm" required value={form.name} onChange={set("name")} />
        </label>
        <label className="col-md-6 small">
          LinkedIn link
          <input className="form-control form-control-sm" placeholder="linkedin.com/in/…" value={form.linkedin_url}
            onChange={set("linkedin_url")} />
        </label>
        <label className="col-md-6 small">
          Job title
          <input className="form-control form-control-sm" value={form.title} onChange={set("title")} />
        </label>
        <label className="col-md-6 small">
          Who they are
          <select className="form-select form-select-sm" value={form.kind} onChange={set("kind")}>
            {kinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </label>
      </div>
      <div className="d-flex gap-2 mt-3">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Add person</button>
        {onCancel && <button type="button" className="btn btn-sm btn-link" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

// Where things stand with this person, in one line.
function statusLine(p) {
  switch (p.next.step) {
    case "wait_accept": return "Your invite is waiting. When they accept, mark it here and the message is ready.";
    case "stale": return "No accept marked in two weeks. Look for them in your LinkedIn Connections; if they aren't there, write to someone else.";
    case "followup": return p.suggested ? "A week without an answer: one short follow-up." : `Message sent. If there's no answer, follow up on ${p.next.due}.`;
    case "answer": return "They wrote to you. Answer them where they wrote, then log it here.";
    case "checkin": return "They replied. Carry on the conversation where they answered.";
    default: return null;
  }
}

function Composer({ person, card, busy, onSent, onAccepted }) {
  const [channel, setChannel] = useState(person.suggested || "message");
  const [writing, setWriting] = useState(!!person.suggested);
  const [example, setExample] = useState(0);
  const status = statusLine(person);
  const waiting = person.next.step === "wait_accept" || person.next.step === "stale";
  // An invite can only be sent once.
  const channels = card.channels.filter((c) => !(person.connect_sent && (c.key === "invite" || c.key === "note")));

  return (
    <div className="border rounded p-3 mb-3">
      <div className="fw-semibold mb-1">Write to {person.name}</div>
      {status && <div className="small text-muted mb-2">{status}</div>}
      <div className="d-flex flex-wrap gap-2 mb-2">
        {waiting && (
          <button type="button" className="btn btn-sm btn-success" disabled={busy} onClick={onAccepted}>
            🤝 They accepted
          </button>
        )}
        {!writing && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setWriting(true)}>
            Write to them now
          </button>
        )}
      </div>
      {writing && (
        <>
          <div className="row g-2 mb-2">
            <label className="col-md-4 small">
              How
              <select className="form-select form-select-sm" value={channel} onChange={(e) => setChannel(e.target.value)}>
                {channels.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            {card.examples.length > 1 && (channel === "message" || channel === "email") && (
              <label className="col-md-8 small">
                Example from your work
                <select className="form-select form-select-sm" value={example} onChange={(e) => setExample(Number(e.target.value))}>
                  {card.examples.map((ex, i) => <option key={ex.fact_id} value={i}>{ex.text}</option>)}
                </select>
              </label>
            )}
          </div>
          <MessageBox key={`${channel}-${example}`} person={person} channel={channel} busy={busy} limit={card.noteLimit}
            draft={draftFor(person.drafts[example], channel)} onSent={(text) => onSent({ channel, text })} />
        </>
      )}
    </div>
  );
}

const draftFor = (drafts, channel) =>
  channel === "note" ? drafts.note : channel === "followup" ? drafts.followup : drafts.message;

function MessageBox({ person, channel, draft, limit, busy, onSent }) {
  const [text, setText] = useState(draft);
  const [copied, setCopied] = useState(null); // null | "yes" | "no"
  const plain = channel === "invite";
  const tooLong = channel === "note" && text.length > limit;
  const link = channel !== "email" && person.linkedin_url;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <>
      {plain ? (
        <p className="small mb-2">
          On their profile: Connect → Send without a note. The message comes after they accept.
        </p>
      ) : (
        <>
          <textarea className="form-control" rows={channel === "note" ? 4 : 11} value={text} aria-label="Message"
            onChange={(e) => { setText(e.target.value); setCopied(null); }} />
          {channel === "note" && (
            <div className={`small mt-1 ${tooLong ? "text-danger" : "text-muted"}`}>
              {text.length} of {limit} characters{tooLong ? ": LinkedIn will cut it off" : ""}
            </div>
          )}
        </>
      )}
      <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
        {!plain && (
          <button type="button" className="btn btn-sm btn-primary" onClick={copy}>
            {copied === "yes" ? "✅ Copied" : "📋 Copy message"}
          </button>
        )}
        {link && (
          <a className="btn btn-sm btn-outline-primary" href={person.linkedin_url} target="_blank" rel="noreferrer">
            Open their LinkedIn
          </a>
        )}
        <button type="button" className="btn btn-sm btn-success" disabled={busy || tooLong || (!plain && !text.trim())}
          onClick={() => onSent(text)}>
          ✓ I sent it
        </button>
        {copied === "no" && <span className="small text-danger">Couldn't copy. Select the text and copy it yourself.</span>}
      </div>
    </>
  );
}

function SentLog({ sent, busy, onReply, onUndo }) {
  return (
    <div>
      <div className="small fw-semibold mb-1">Sent</div>
      <ul className="list-group">
        {sent.map((e) => (
          <li key={e.id} className="list-group-item">
            <div className="d-flex flex-wrap align-items-center gap-2">
              <span className="me-auto small">
                {e.date} · {e.channelLabel} · <strong>{e.name}</strong>
                {e.replied && <span className="badge text-bg-success ms-2">Replied {e.replied}</span>}
              </span>
              <button type="button" className={`btn btn-sm ${e.replied ? "btn-link" : "btn-outline-success"}`}
                disabled={busy} onClick={() => onReply(e)}>
                {e.replied ? "Not a reply" : "They replied"}
              </button>
              <button type="button" className="btn btn-sm btn-link text-danger" disabled={busy} onClick={() => onUndo(e)}>
                Didn't send
              </button>
            </div>
            {e.text && (
              <details className="small mt-1">
                <summary className="text-muted">Show the text</summary>
                <div style={{ whiteSpace: "pre-wrap" }}>{e.text}</div>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
