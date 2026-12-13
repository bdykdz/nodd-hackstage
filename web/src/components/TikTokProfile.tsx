// The creator's style profile as the TikTok package measured and wrote it (the colleague's pipeline): numbers, what they make,
// how they open, the phrases they say, and the profile's claims with how strongly the clips back each. Read only.
import type { Dist, TikTokProfile as P } from "../api";
import { useT } from "../i18n";

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const num = (x: number | null | undefined, d = 0) => (x == null ? "—" : x.toFixed(d));
const ORDER = ["persona_summary", "content_pillars", "hook_patterns", "structure_patterns", "humor_and_tone", "voice_and_language", "recurring_characters_and_bits", "production_style", "brand_integrations", "what_works_hypotheses", "writing_guidelines_do", "writing_guidelines_avoid", "open_questions"];
const rank = (k: string) => (ORDER.indexOf(k) + 1 || 99);
const human = (v: string) => v.replace(/_/g, " ");

export function TikTokProfile({ p }: { p: P }) {
  const { t, dayMonth, dayMonthYear } = useT();
  const r = p.rhythm;
  const tiles: [string, string][] = [
    [t("tp.wpm"), num(r.wpm)],
    [t("tp.firstWord"), r.first_word_s == null ? "—" : t("tp.secs", { s: num(r.first_word_s, 1) })],
    [t("tp.cuts"), num(r.cuts_per_10s, 1)],
    [t("tp.shot"), r.shot_s == null ? "—" : t("tp.secs", { s: num(r.shot_s, 1) })],
    [t("tp.duration"), r.duration_s == null ? "—" : t("tp.secs", { s: num(r.duration_s) })],
    [t("tp.ownWords"), pct(r.own_words)],
  ];
  return (
    <div className="nd-card flex flex-col gap-5 p-6">
      <div className="flex flex-col gap-1">
        <span className="label">{t("tp.title")}</span>
        <span className="caption text-ink-muted">
          {t("tp.sub", { n: p.clips ?? 0, from: p.from ? dayMonth(p.from) : "—", to: p.to ? dayMonthYear(p.to) : "—" })}
          {p.sponsored ? ` · ${t("tp.sponsored", { n: p.sponsored })}` : ""}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {tiles.map(([k, v]) => (
          <div key={k} className="flex flex-col gap-0.5 rounded-m bg-surface-sunk px-3 py-2.5">
            <span className="title-s">{v}</span><span className="caption text-ink-muted">{k}</span>
          </div>
        ))}
      </div>
      {r.speak_first_second != null && r.with_speech != null && <span className="body-s text-ink-muted">{t("tp.speaksFirst", { n: r.speak_first_second, of: p.clips ?? r.with_speech })}</span>}
      <div className="grid gap-5 sm:grid-cols-2">
        <Bars title={t("tp.topics")} d={p.topics} />
        <Bars title={t("tp.formats")} d={p.formats} />
        <Bars title={t("tp.hooks")} d={p.hooks} />
        <Bars title={t("tp.tone")} d={p.tone} />
      </div>
      {!!p.phrases.length && (
        <div className="flex flex-col gap-2">
          <span className="body-s font-semibold">{t("tp.phrases")}</span>
          <div className="flex flex-wrap gap-2">
            {[...p.phrases].sort((a, b) => (b.n ?? 0) - (a.n ?? 0)).slice(0, 24).map((x) => <span key={x.text} className="nd-chip" title={x.note || undefined}>„{x.text}”{x.n ? <span className="caption ml-1 text-ink-muted">×{x.n}</span> : null}</span>)}
          </div>
        </div>
      )}
      <div className="flex flex-col">
        {[...p.sections].sort((a, b) => rank(a.key) - rank(b.key)).filter((s) => s.claims.length).map((s, i) => (
          <details key={s.key} className={`group py-2.5 ${i ? "border-t border-line" : ""}`} open={s.key === "persona_summary"}>
            <summary className="body-s flex cursor-pointer list-none items-center justify-between gap-3 font-semibold">
              {t(`tp.sec.${s.key}`)}<span className="caption font-normal text-ink-muted">{s.claims.length}</span>
            </summary>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {s.claims.map((c, j) => (
                <li key={j} className="body-s flex gap-2">
                  <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${c.strength === "strong" ? "bg-ink" : c.strength === "moderate" ? "bg-ink-muted" : "bg-line-control"}`} title={c.strength ? t(`tp.str.${c.strength}`) : undefined} />
                  <span className="min-w-0">{c.text}<span className="caption ml-2 text-ink-muted">{c.strength ? t(`tp.str.${c.strength}`) : ""}{c.n ? ` · ${t("tp.moments", { n: c.n })}` : ""}</span></span>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <span className="caption text-ink-muted">{t("tp.source")}</span>
    </div>
  );
}

function Bars({ title, d }: { title: string; d: Dist }) {
  if (!d.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="body-s font-semibold">{title}</span>
      {d.slice(0, 5).map((x) => (
        <div key={x.value} className="flex items-center gap-2">
          <span className="caption w-[120px] flex-none truncate text-ink-muted" title={human(x.value)}>{human(x.value)}</span>
          <span className="h-1.5 flex-1 rounded-full bg-surface-sunk"><span className="block h-1.5 rounded-full bg-ink" style={{ width: `${Math.round(x.share * 100)}%` }} /></span>
          <span className="caption w-9 flex-none text-right">{pct(x.share)}</span>
        </div>
      ))}
    </div>
  );
}
