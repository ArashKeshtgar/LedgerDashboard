import CollapsibleCard from "./CollapsibleCard.jsx";
import { FactLink } from "./TruthBits.jsx";

// The skills the posting names, against the résumé PDF as it was built.
// Worked out on the server without a Claude call. First what a rebuild can
// fix, then what only a true new fact can.

function Skill({ skill, children }) {
  return (
    <li className="mb-2">
      <span className="fw-semibold">{skill.name}</span>
      {skill.nice && <span className="badge text-bg-light border ms-2 fw-normal">nice to have</span>}
      {children}
      <div className="small text-muted text-break">“{skill.quote}”</div>
    </li>
  );
}

function Group({ title, hint, skills, children }) {
  if (!skills.length) return null;
  return (
    <section className="mb-3">
      <h3 className="h6 mb-1">{title} ({skills.length})</h3>
      <p className="small text-muted mb-2">{hint}</p>
      <ul className="ps-3 mb-0">
        {skills.map((s) => <Skill key={s.name} skill={s}>{children?.(s)}</Skill>)}
      </ul>
    </section>
  );
}

const Facts = ({ skill }) => (
  <span className="ms-2">{skill.facts.map((id) => <FactLink key={id} id={id} className="me-1" />)}</span>
);

// `check` and `error` come from usePostingCheck, shared with the light above.
// `openWhen`: the light's link opens this card (CollapsibleCard).
export default function PostingCheckCard({ check, error, openWhen }) {
  if (error) return <div className="alert alert-warning">Posting check: {error}</div>;
  if (!check?.ready) return null;

  const by = (status) => check.skills.filter((s) => s.status === status);
  const inPdf = by("shown");
  const choice = by("choice");
  const { asked, covered } = check.must;

  return (
    <CollapsibleCard name="posting_check" title="Posting check" id="posting-check" openWhen={openWhen}
      aside={asked > 0 && <span className="small">{covered} of {asked} asked-for skills covered</span>}>
      <div className="card-body">
        {check.spacedHeadings && (
          <div className="alert alert-warning py-2">
            The headings in this PDF are read letter by letter (“P R O F E S S I O N A L”). Send the Word file, or build again.
          </div>
        )}
        {check.years && <p>Asks for <strong>{check.years}+ years</strong> of experience.</p>}
        {check.skills.length === 0 && <p className="mb-0 text-muted">The posting names none of the skills on the list.</p>}

        <Group title="You have it, the résumé doesn't show it" skills={by("have")}
          hint="In your Truth Bank and allowed for this résumé type.">
          {(s) => <Facts skill={s} />}
        </Group>
        <Group title="You have it, but only for another résumé type" skills={by("other")}
          hint="In your Truth Bank, not offered to this résumé type.">
          {(s) => <Facts skill={s} />}
        </Group>
        <Group title="Not in your Truth Bank" skills={by("absent")}
          hint="Add a fact only if you have really done it." />

        {choice.length > 0 && (
          <p className="small mb-2">
            <span className="fw-semibold">Covered by an alternative: </span>
            {choice.map((s) => `${s.name} (you show ${s.instead})`).join(", ")}
          </p>
        )}
        {inPdf.length > 0 && (
          <p className="small mb-0">
            <span className="fw-semibold">In the résumé: </span>{inPdf.map((s) => s.name).join(", ")}
          </p>
        )}
      </div>
      <div className="card-footer small text-muted">
        Compares names from a fixed list of skills with the text of {check.file}. It is not an employer's own score.
      </div>
    </CollapsibleCard>
  );
}
