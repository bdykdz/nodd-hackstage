// 3.01–3.05 New brief: one question per step, a left rail with the answers so far, a keyboard hint bar.
// 1 the brief as the brand wrote it (Nodd reads brand, product, category, goal, placement), 2 deadline, 3 audience,
// 4 brand rules (optional), 5 creator. "Find creators" saves the campaign.
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CalendarBlank, CaretRight, Check, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { api, type BriefRead, type Creator, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { useT } from "../i18n";

type Form = { text: string; due: string; dueMode: "this" | "next" | "pick" | ""; country: string; age: string; gender: string; rules: string[]; named: "no" | "yes"; creator: string };
const COUNTRIES = ["Romania", "Moldova", "Anywhere"], AGES = ["18–24", "25–34", "35+"], GENDERS = ["All", "Mostly women", "Mostly men"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (s: string) => new Date(`${s}T12:00:00`);
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const fridayAfter = (d: Date) => plusDays(d, ((5 - d.getDay() + 7) % 7) || 7);

export function NewBrief() {
  const nav = useNavigate(), qc = useQueryClient(), { t, te, dayLong, month } = useT();
  const preset = new URLSearchParams(useLocation().search).get("creator") || ""; // "Start a campaign with …" on a creator's page
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const today = new Date(), thisFri = fridayAfter(today), nextFri = plusDays(thisFri, 7);
  const { register, watch, setValue } = useForm<Form>({
    defaultValues: { text: "", due: iso(thisFri), dueMode: "this", country: "Romania", age: "18–24", gender: "All", rules: [], named: preset ? "yes" : "no", creator: preset },
  });
  const f = watch();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);

  // 3.01: Nodd reads the brief a moment after typing stops. The read belongs to the exact text it read.
  const [read, setRead] = useState<{ text: string; data: BriefRead } | null>(null);
  const reading = useMutation({ mutationFn: (text: string) => api<BriefRead>("POST", "/brief/read", { text }), onSuccess: (data, text) => setRead({ text, data }) });
  useEffect(() => {
    if (f.text.trim().length < 40 || read?.text === f.text) return;
    const h = setTimeout(() => reading.mutate(f.text), 1200);
    return () => clearTimeout(h);
  }, [f.text]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = read && read.text === f.text ? read.data : null;
  const brand = fresh?.brand || read?.data.brand || "";
  const who = brand || t("brief.theBrand");

  const create = useMutation({
    mutationFn: () => api<{ id: string }>("POST", "/campaigns", {
      text: f.text, read: fresh, due: f.due, audience: { country: f.country, age: f.age, gender: f.gender },
      brand_rules: f.rules, named_talent_id: f.named === "yes" ? f.creator : null,
    }),
    onSuccess: ({ id }) => { qc.invalidateQueries(); nav(`/campaigns/${id}/match`); },
  });

  const can = [!!fresh?.brand, !!f.due && f.due >= iso(today), true, true, f.named === "no" || !!f.creator][step];
  const go = (to: number) => { if (to < 0 || to > 4) return; setDir(to > step ? 1 : -1); setStep(to); };
  const next = () => { if (!can || create.isPending) return; if (step === 4) create.mutate(); else go(step + 1); };

  const keys = useRef({ next, back: () => go(step - 1), skip: () => step === 3 && (setValue("rules", []), go(4)) });
  keys.current = { next, back: () => go(step - 1), skip: () => step === 3 && (setValue("rules", []), go(4)) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, typing = !!el.closest?.("input, textarea, [contenteditable]");
      if (e.key === "Enter" && e.shiftKey && !typing) { keys.current.back(); e.preventDefault(); }
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { keys.current.next(); e.preventDefault(); }
      else if (e.key === "Enter" && !typing && !(el instanceof HTMLButtonElement)) { keys.current.next(); e.preventDefault(); }
      else if ((e.key === "s" || e.key === "S") && !typing && !e.metaKey && !e.ctrlKey) keys.current.skip();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const answers = [
    fresh?.summary || "",
    f.due ? dayLong(f.due) : "",
    [t(`aud.${f.country}`), t(`aud.${f.age}`), t(`aud.list.${f.gender}`)].join(" · "),
    f.rules.length ? f.rules.join(" ") : t("brief.none"),
  ];

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <div className="flex min-w-0 flex-1 flex-wrap">
        <aside className="flex min-w-[220px] flex-[0_1_280px] flex-col border-r border-line px-6 py-8" aria-label={t("brief.steps")}>
          <span className="overline pb-2 text-ink-muted">{t("brief.overline").toUpperCase()}{brand ? ` · ${brand.toUpperCase()}` : ""}</span>
          {[0, 1, 2, 3, 4].map((i) => {
            const label = `${i + 1} · ${t(`brief.step${i}`, { brand: who })}`;
            return i < step ? (
              <button key={i} type="button" onClick={() => go(i)} className="flex flex-col gap-0.5 border-t border-line bg-transparent py-3 text-left">
                <span className="caption text-ink-muted">{i + 1} · {t(`brief.step${i}.short`, { brand: who })}</span><span className="body-s">{answers[i]}</span>
              </button>
            ) : (
              <div key={i} className={`caption flex gap-1.5 border-t border-line py-2.5 ${i === step ? "font-bold text-ink" : "text-ink-muted"}`} aria-current={i === step ? "step" : undefined}>{label}</div>
            );
          })}
        </aside>
        <main className="flex min-w-0 flex-[999_1_720px] flex-col gap-8 px-16 pt-12 pb-8">
          <div className="flex max-w-[760px] flex-col gap-3">
            <span className="caption text-ink-muted">{t("brief.stepOf", { n: step + 1 })} · {t(`brief.step${step}.head`, { brand: who })}</span>
            <div className="flex gap-1" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="h-1 flex-1 rounded transition-colors" style={{ background: i <= step ? "var(--ink)" : "var(--line-control)" }} />)}</div>
          </div>
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div key={step} className="flex flex-col gap-8" initial={{ opacity: 0, x: 16 * dir }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 * dir }} transition={{ duration: 0.18 }}>
              {step === 0 && (
                <Question title={t("brief.q0", { brand: who })} sub={t("brief.q0sub", { brand: who })}>
                  <div className="nd-field max-w-[820px]">
                    <label className="sr-only" htmlFor="brief">{t("brief.step0", { brand: who })}</label>
                    <textarea id="brief" autoFocus className="nd-input whitespace-pre-wrap" style={{ minHeight: 330, padding: "20px 24px", borderRadius: 16, font: "400 18px/1.55 var(--font-sans)" }} {...register("text")} />
                  </div>
                  <div className="body-s max-w-[820px] text-ink-muted" aria-live="polite">
                    {reading.isPending ? <span className="inline-flex items-center gap-2"><Spinner />{t("brief.reading")}</span>
                      : reading.isError && !fresh ? <span className="text-changes">{te(reading.error)} <button type="button" className="nd-btn nd-btn--ghost h-8" onClick={() => reading.mutate(f.text)}>{t("brief.readAgain")}</button></span>
                      : fresh ? (fresh.brand ? <><strong className="text-ink">{t("brief.read")}</strong> {readLine(fresh)}. {t("brief.readFix")}</>
                        : <span className="text-changes">{t("err.noBrand")}</span>)
                      : f.text.trim().length >= 40 ? t("brief.readsSoon") : null}
                  </div>
                </Question>
              )}
              {step === 1 && (
                <Question title={t("brief.q1")} sub={t("brief.q1sub")}>
                  <div className="nd-chips flex flex-wrap gap-2">
                    {([["this", t("brief.thisFri", { day: thisFri.getDate(), month: month(thisFri) }), iso(thisFri)], ["next", t("brief.nextFri", { day: nextFri.getDate(), month: month(nextFri) }), iso(nextFri)]] as const).map(([m, label, d]) => (
                      <Chip key={m} on={f.dueMode === m} onClick={() => { setValue("dueMode", m); setValue("due", d); }}>{label}</Chip>
                    ))}
                    <Chip on={f.dueMode === "pick"} onClick={() => { setValue("dueMode", "pick"); }}><CalendarBlank className="!block" />{f.dueMode === "pick" && f.due ? dayLong(f.due) : t("brief.pickDate")}</Chip>
                  </div>
                  {f.dueMode === "pick" && (
                    <label className="nd-field max-w-[320px]"><span className="label">{t("brief.date")}</span>
                      <input type="date" autoFocus className="nd-input" min={iso(plusDays(today, 1))} value={f.due} onChange={(e) => setValue("due", e.target.value)} /></label>
                  )}
                  {f.due && <div className="body text-ink-muted"><Gives due={f.due} /></div>}
                </Question>
              )}
              {step === 2 && (
                <Question title={t("brief.q2")} sub={t("brief.q2sub")}>
                  {([["country", COUNTRIES], ["age", AGES], ["gender", GENDERS]] as const).map(([k, opts]) => (
                    <div key={k} role="radiogroup" aria-label={t(`brief.${k}`)}><div className="overline pb-2.5 text-ink-muted">{t(`brief.${k}`).toUpperCase()}</div>
                      <div className="nd-chips flex flex-wrap gap-2">{opts.map((o) => <Chip key={o} on={f[k] === o} onClick={() => setValue(k, o)}>{t(`aud.${o}`)}</Chip>)}</div></div>
                  ))}
                </Question>
              )}
              {step === 3 && <Rules who={who} rules={f.rules} set={(r) => setValue("rules", r)} />}
              {step === 4 && <CreatorStep who={who} named={f.named} creator={f.creator} set={(k, v) => setValue(k, v as never)} />}
            </motion.div>
          </AnimatePresence>
          {create.isError && <p className="body text-changes" role="alert">{te(create.error)}</p>}
          <div className="mt-auto flex flex-wrap items-center gap-3 rounded-pill bg-surface p-4" style={{ boxShadow: "var(--shadow-hairline), var(--shadow-float)" }}>
            {step > 0 && <button type="button" className="nd-btn nd-btn--ghost" onClick={() => go(step - 1)}><kbd>⇧↵</kbd>{t("common.back")}</button>}
            {step === 3 && <button type="button" className="nd-btn nd-btn--ghost" onClick={() => keys.current.skip()}><kbd>S</kbd>{t("common.skip")}</button>}
            <button type="button" className="nd-btn nd-btn--primary nd-btn--touch ml-auto px-7" disabled={!can || create.isPending} onClick={next}>
              {create.isPending ? <Spinner /> : step === 4 ? <ArrowRight /> : <CaretRight />}{t(`brief.next${step}`)}
              <kbd className="ml-1" style={{ background: "var(--surface-dark)", color: "var(--ink-inverse)" }}>{step === 0 ? "⌘↵" : "↵"}</kbd>
            </button>
          </div>
        </main>
      </div>
    </div>
  );
  function readLine(r: BriefRead) {
    return (["product", "category", "goal", "placement"] as const).filter((k) => r[k]).map((k) => `${t(`brief.f.${k}`)} ${r[k]}`).join(", ") || `${t("brief.f.brand")} ${r.brand}`;
  }
}

/** "That gives the creator until Wednesday to answer scripts, and until Thursday for videos." */
function Gives({ due }: { due: string }) {
  const { t, weekday } = useT();
  const d = parse(due), s = plusDays(d, -2), v = plusDays(d, -1);
  return <>{s <= new Date() ? t("brief.close") : t("brief.gives", { scripts: weekday(s), videos: weekday(v) })}</>;
}

function Question({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <>
      <div className="flex max-w-[760px] flex-col gap-4"><h1 className="display-l m-0">{title}</h1><p className="body-l m-0 text-ink-muted">{sub}</p></div>
      <div className="flex flex-col gap-5">{children}</div>
    </>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className="nd-chip min-h-14 px-[22px] text-[18px]" aria-pressed={on} onClick={onClick}><Check />{children}</button>;
}

function Rules({ who, rules, set }: { who: string; rules: string[]; set: (r: string[]) => void }) {
  const { t } = useT();
  const [draft, setDraft] = useState<string | null>(rules.length ? null : "");
  const add = () => { const t = (draft || "").trim(); if (t) set([...rules, t]); setDraft(""); };
  return (
    <Question title={t("brief.q3", { brand: who })} sub={t("brief.q3sub", { brand: who })}>
      {!!rules.length && (
        <ol className="m-0 flex max-w-[760px] list-none flex-col gap-2.5 p-0">
          {rules.map((r, i) => (
            <motion.li layout key={r + i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="flex items-center gap-3.5 rounded-[16px] bg-surface px-5 py-4" style={{ boxShadow: "var(--shadow-hairline)" }}>
              <span className="timecode text-ink-muted">{i + 1}</span>
              <span className="flex-1" style={{ font: "500 20px/1.35 var(--font-sans)" }}>{r}</span>
              <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("brief.removeRule")} onClick={() => set(rules.filter((_, j) => j !== i))}><X /></button>
            </motion.li>
          ))}
        </ol>
      )}
      {draft === null ? (
        <button type="button" className="nd-btn nd-btn--ghost self-start" onClick={() => setDraft("")}><Plus />{t("brief.addRule")}</button>
      ) : (
        <div className="flex max-w-[760px] gap-2">
          <label className="sr-only" htmlFor="rule">{t("brief.ruleFrom", { brand: who })}</label>
          <input id="rule" autoFocus className="nd-input flex-1" placeholder={t("brief.rulePh")} value={draft}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); add(); } if (e.key === "Escape") setDraft(null); }} />
          <button type="button" className="nd-btn nd-btn--outline" disabled={!draft.trim()} onClick={add}><Plus />{t("common.add")}</button>
        </div>
      )}
    </Question>
  );
}

function CreatorStep({ who, named, creator, set }: { who: string; named: "no" | "yes"; creator: string; set: (k: "named" | "creator", v: string) => void }) {
  const { t } = useT();
  const q = useQuery({ queryKey: ["creators"], queryFn: () => api<{ creators: Creator[] }>("GET", "/creators"), enabled: named === "yes" });
  const [find, setFind] = useState("");
  const list = (q.data?.creators ?? []).filter((c) => !find.trim() || `${c.name} ${c.handle || ""}`.toLowerCase().includes(find.trim().toLowerCase().replace(/^@/, "")));
  const card = (v: "no" | "yes", title: string, sub: string) => (
    <label className="flex flex-[1_1_300px] cursor-pointer items-start gap-4 bg-surface px-6 py-[22px]"
      style={{ borderRadius: "var(--radius-l) var(--radius-l) var(--radius-l) var(--radius-tail)", boxShadow: named === v ? "inset 0 0 0 2px var(--ink)" : "inset 0 0 0 1.5px var(--line-control)" }}>
      <input type="radio" name="named" checked={named === v} onChange={() => set("named", v)} className="mt-[5px] h-5 w-5" style={{ accentColor: "var(--ink)" }} />
      <span className="flex flex-col gap-1"><span style={{ font: "600 20px/1.3 var(--font-sans)" }}>{title}</span><span className="body text-ink-muted">{sub}</span></span>
    </label>
  );
  return (
    <Question title={t("brief.q4", { brand: who })} sub={t("brief.q4sub")}>
      <div className="flex max-w-[860px] flex-wrap gap-4">
        {card("no", t("brief.noSuggest"), t("brief.noSuggestSub", { brand: who }))}
        {card("yes", t("brief.yesNamed", { brand: who }), t("brief.yesNamedSub"))}
      </div>
      {named === "yes" && (
        <div className="flex max-w-[860px] flex-col gap-2">
          <div className="relative">
            <MagnifyingGlass className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-ink-muted" />
            <label className="sr-only" htmlFor="find">{t("brief.yesNamedSub")}</label>
            <input id="find" autoFocus className="nd-input w-full" style={{ paddingLeft: 44 }} placeholder={t("brief.findPh")} value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          <div role="radiogroup" aria-label={t("brief.roster")} className="flex flex-col">
            {q.isPending ? <span className="body-s p-3 text-ink-muted"><Spinner /></span> : !list.length ? <span className="body-s p-3 text-ink-muted">{t("brief.noMatch", { q: find })}</span> : list.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={creator === c.id} onClick={() => set("creator", c.id)}
                className="flex items-center gap-3 border-t border-line bg-transparent px-2 py-2.5 text-left hover:bg-surface-sunk" style={creator === c.id ? { background: "var(--surface)" } : undefined}>
                {c.photo ? <img src={c.photo} alt="" className="h-9 w-9 rounded-full object-cover" /> : <span className="nd-avatar">{c.name[0]}</span>}
                <span className="flex-1"><span className="label block">{c.name}</span>{c.handle && <span className="caption text-ink-muted">@{c.handle.replace(/^@/, "")}</span>}</span>
                {creator === c.id && <Check weight="bold" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </Question>
  );
}
