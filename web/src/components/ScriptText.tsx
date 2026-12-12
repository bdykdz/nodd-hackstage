// A script as the author wrote it (light markdown: **bold** lines as headings, *italics*, --- as a rule). Shown, never rewritten.
import { Fragment } from "react";
function inline(s: string) {
  return s.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith("*") && p.endsWith("*") && p.length > 2 ? <em key={i}>{p.slice(1, -1)}</em> : <Fragment key={i}>{p}</Fragment>);
}
export function ScriptText({ text, className = "" }: { text: string; className?: string }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {blocks.map((b, i) => {
        const t = b.trim();
        if (/^-{3,}$/.test(t)) return <hr key={i} className="m-0 border-0 border-t border-line" />;
        const lines = t.split("\n");
        if (lines.length === 1 && /^\*\*[^*]+\*\*$/.test(t)) return <h3 key={i} className="label m-0 pt-1">{t.slice(2, -2)}</h3>;
        return <p key={i} className="body m-0">{lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}</p>;
      })}
    </div>
  );
}
