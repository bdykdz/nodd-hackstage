// Text a model wrote (a script, a question, a note), shown in the page's own type styles. A small, safe markdown
// reader: headings, **bold**, *italic*, lists, quotes, rules and paragraphs. No raw HTML ever reaches the page
// (everything is a React text node), and no markdown sign is left on screen.
import { Fragment, type ReactNode } from "react";

/** Inline pieces: a hook may replace plain text (e.g. a file name with its picture chip). */
export type Decorate = (text: string, key: string) => ReactNode;

const strip = (s: string) => s.replace(/\*{1,3}|__|`/g, "");
/** Plain words without markdown signs, for one-line uses (a title, a list row). */
export const plain = (s: string) => strip(String(s || "").replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")).trim();

export function Inline({ text, decorate }: { text: string; decorate?: Decorate }) {
  return <>{inline(text, decorate, "i")}</>;
}
function inline(s: string, decorate: Decorate | undefined, k: string): ReactNode[] {
  // **bold**, then *italic* / _italic_, then `code`; whatever stays is plain text with stray signs removed
  const parts = s.split(/(\*\*[^*\n]+?\*\*|(?<![\w*])\*[^*\n]+?\*(?![\w*])|(?<!\w)_[^_\n]+?_(?!\w)|`[^`\n]+`)/g);
  return parts.map((p, i) => {
    const key = `${k}.${i}`;
    if (!p) return null;
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={key}>{inline(p.slice(2, -2), decorate, key)}</strong>;
    if ((p.startsWith("*") && p.endsWith("*") || p.startsWith("_") && p.endsWith("_")) && p.length > 2) return <em key={key}>{inline(p.slice(1, -1), decorate, key)}</em>;
    if (p.startsWith("`") && p.endsWith("`") && p.length > 2) return <code key={key} className="timecode">{p.slice(1, -1)}</code>;
    const t = strip(p);
    return decorate ? <Fragment key={key}>{decorate(t, key)}</Fragment> : <Fragment key={key}>{t}</Fragment>;
  });
}

type Block = { kind: "h"; level: number; text: string } | { kind: "p"; lines: string[] } | { kind: "ul"; items: string[] } | { kind: "ol"; items: string[] } | { kind: "quote"; lines: string[] } | { kind: "hr" };
const isHeadingLine = (l: string) => /^#{1,6}\s+/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l.trim());
export function blocksOf(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of String(text || "").replace(/\r/g, "").split("\n")) {
    const l = raw.trimEnd(), t = l.trim(), last = out.at(-1);
    if (!t) { out.push({ kind: "p", lines: [] }); continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { out.push({ kind: "hr" }); continue; }
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push({ kind: "h", level: h[1].length, text: h[2].replace(/\s*#+$/, "") }); continue; }
    if (/^\*\*[^*]+\*\*:?$/.test(t)) { out.push({ kind: "h", level: 4, text: t.replace(/:$/, "").slice(2, -2) }); continue; }
    const li = t.match(/^[-*+•]\s+(.*)$/), ol = t.match(/^\d+[.)]\s+(.*)$/);
    if (li || ol) {
      const kind = li ? "ul" : "ol", item = (li || ol)![1];
      if (last && last.kind === kind) last.items.push(item); else out.push({ kind, items: [item] });
      continue;
    }
    const q = t.match(/^>\s?(.*)$/);
    if (q) { if (last && last.kind === "quote") last.lines.push(q[1]); else out.push({ kind: "quote", lines: [q[1]] }); continue; }
    if (last && last.kind === "p" && last.lines.length) last.lines.push(t);
    else if (last && (last.kind === "ul" || last.kind === "ol") && /^\s{2,}/.test(raw)) last.items[last.items.length - 1] += " " + t; // a list item's next line
    else out.push({ kind: "p", lines: [t] });
  }
  return out.filter((b) => b.kind !== "p" || b.lines.length);
}

/** A whole text, block by block. `compact` for short notes (questions, alerts): smaller headings, tighter gaps. */
export function Markdown({ text, decorate, compact = false, className = "" }: { text: string; decorate?: Decorate; compact?: boolean; className?: string }) {
  const blocks = blocksOf(text), body = compact ? "body-s" : "body";
  return (
    <div className={`flex min-w-0 flex-col ${compact ? "gap-2" : "gap-3"} ${className}`}>
      {blocks.map((b, i) => {
        const k = String(i);
        if (b.kind === "hr") return <hr key={k} className="m-0 border-0 border-t border-line" />;
        if (b.kind === "h") return b.level <= 2 && !compact
          ? <h3 key={k} className="title m-0 pt-1">{inline(b.text, decorate, k)}</h3>
          : <h4 key={k} className="label m-0 pt-1">{inline(b.text, decorate, k)}</h4>;
        if (b.kind === "ul" || b.kind === "ol") {
          const L = b.kind === "ul" ? "ul" : "ol";
          return <L key={k} className={`${body} m-0 flex flex-col gap-1.5 pl-5 ${b.kind === "ul" ? "list-disc" : "list-decimal"}`}>{b.items.map((it, j) => <li key={j}>{inline(it, decorate, `${k}.${j}`)}</li>)}</L>;
        }
        if (b.kind === "quote") return <blockquote key={k} className={`${body} m-0 border-l-2 border-line-control pl-3`}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, decorate, `${k}.${j}`)}</Fragment>)}</blockquote>;
        return <p key={k} className={`${body} m-0`}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, decorate, `${k}.${j}`)}</Fragment>)}</p>;
      })}
    </div>
  );
}

// ---------- a script, read into its parts (the card on the campaign page) ----------
export type Section = { heading: string; body: string };
/** The title (first line), the meta line under it, and the sections under their headings (## or a **bold** line). */
export function scriptParts(text: string) {
  const lines = String(text || "").replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  const title = plain(lines[i] || ""); i++;
  while (i < lines.length && !lines[i].trim()) i++;
  let meta = "";
  if (i < lines.length && !isHeadingLine(lines[i]) || /^\*\*[^*]*·[^*]*\*\*$/.test((lines[i] || "").trim())) { meta = plain(lines[i] || ""); i++; }
  const sections: Section[] = [];
  let cur: Section = { heading: "", body: "" };
  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    const words = plain(t.replace(/^#{1,6}\s+/, ""));
    // a timecode line in bold, a quoted line (words on screen) or a long bold sentence stays in the body
    if (isHeadingLine(t) && !/^\*\*[^*]{0,40}\d+([.,]\d+)?\s*(–|-|—)\s*\d/.test(t) && !/^[„“"'«]/.test(words) && words.length <= 70) {
      if (cur.heading || cur.body.trim()) sections.push(cur);
      cur = { heading: plain(t.replace(/^#{1,6}\s+/, "")).replace(/:$/, ""), body: "" };
    } else cur.body += lines[i] + "\n";
  }
  if (cur.heading || cur.body.trim()) sections.push(cur);
  return { title, meta, sections: sections.map((s) => ({ ...s, body: s.body.trim() })) };
}
/** A rights or consent section the author put in the script: shown as pills from the records, not as body text. */
export const isConsentHeading = (h: string) => /cons[iî]m[tț][aă]m|consent|acordul|drepturi|rights|permission/i.test(h);
export const isIdeaHeading = (h: string) => /^(ideea|idea|the idea|concept)/i.test(h.trim());
/** What a speaker says in the script: lines like **VLAD:** „…” (or > **VLAD** *(…)*: “…”), as plain quotes. */
export function spokenLines(text: string, who?: string) {
  const out: { who: string; line: string }[] = [];
  for (const raw of String(text || "").split("\n")) {
    const m = raw.match(/^\s*>?\s*\*\*([^*:\n]{1,30}?):?\*\*[^„“"\n]{0,60}?[„“"]([^”"\n]+)[”"]/);
    if (m && /^[A-ZĂÂÎȘȚŞŢ0-9 .'-]+$/.test(m[1].trim())) out.push({ who: m[1].trim(), line: plain(m[2]) });
  }
  const mine = who ? out.filter((x) => x.who.toLowerCase().startsWith(who.toLowerCase().split(" ")[0])) : [];
  return mine.length ? mine : out;
}
/** The first sentence of a paragraph (the one-line idea). */
export const firstSentence = (s: string) => { const p = plain(s.split(/\n\s*\n/)[0]).replace(/\s+/g, " "); const m = p.match(/^.{20,}?[.!?…](?=\s|$)/); return m ? m[0] : p; };
