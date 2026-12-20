// A small Markdown renderer for the nightly reports: headings, paragraphs,
// lists, blockquotes, tables, **bold**, `code` and [links](url). It builds
// React elements (never innerHTML), so report text can't inject markup.
// dir="auto" on each block lets Persian lines run right-to-left on their own.

const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;

function inline(text, keyBase) {
  const parts = [];
  let last = 0;
  let m;
  let i = 0;
  INLINE_RE.lastIndex = 0;
  while ((m = INLINE_RE.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (tok.startsWith("**")) parts.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) parts.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else {
      const label = tok.slice(1, tok.indexOf("]("));
      parts.push(<a key={key} href={m[2]} target="_blank" rel="noreferrer noopener">{label}</a>);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isDivider = (line) => /^\s*\|?\s*:?-{2,}/.test(line);

export default function Markdown({ text }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `b${i}`;
    if (!line.trim()) { i++; continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const Tag = `h${Math.min(6, h[1].length + 3)}`;
      blocks.push(<Tag key={key} dir="auto" className="mt-3">{inline(h[2], key)}</Tag>);
      i++;
    } else if (line.trim().startsWith("|") && i + 1 < lines.length && isDivider(lines[i + 1])) {
      const head = cells(line);
      const body = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) body.push(cells(lines[i++]));
      blocks.push(
        <div key={key} className="table-responsive mb-3">
          <table className="table table-sm table-bordered small mb-0" dir="auto">
            <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `${key}h${j}`)}</th>)}</tr></thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c, `${key}r${k}c${j}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    } else if (/^\s*>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push(
        <blockquote key={key} dir="auto" className="border-start border-3 ps-3 text-body-secondary">
          {quote.filter(Boolean).map((q, j) => <p key={j} className="mb-1">{inline(q, `${key}q${j}`)}</p>)}
        </blockquote>
      );
    } else if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ""));
      blocks.push(<ul key={key} dir="auto">{items.map((t, j) => <li key={j}>{inline(t, `${key}l${j}`)}</li>)}</ul>);
    } else {
      blocks.push(<p key={key} dir="auto">{inline(line, key)}</p>);
      i++;
    }
  }
  return <div className="markdown-body">{blocks}</div>;
}
