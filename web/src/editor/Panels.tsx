// The editor's side panels: the library (the film's material, the brand's pictures, text, captions; picked from the
// tool rail) and the inspector (whatever is selected: a layer, a piece of the film, a sound clip; with nothing selected,
// the film's sound). Nothing here decides how anything looks: the defaults are a starting point the owner or Nodd changes.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClosedCaptioning, CursorClick, Plus, Scissors, TextAlignCenter, TextAlignLeft, TextAlignRight, TextItalic, TextT, Trash, Waveform, FilmStrip } from "@phosphor-icons/react";
import { api } from "../api";
import { useT } from "../i18n";
import { Spinner } from "../components/Spinner";
import { useProject, useUi } from "./store";
import { addAudio, addItem, addLayers, captionGroups, clamp, deleteItem, filmWords, r3, removeAudio, removeLayers, setAudio, setItem, setLayer, splitAudio, splitItem, splitLayer, total, uid } from "./timeline";
import { IconBtn, Menu, Row, Section, Seg, Slider, Swatch, Toggle } from "./ui";
import type { EditorData, JobBrief, Layer, Project, TextProps } from "./types";

const TEXT0: TextProps = { value: "", font: "Source Sans 3", size: 4.5, weight: 800, color: "#ffffff", stroke: null, strokeW: 0, shadow: true, bg: null, bgOpacity: 0.55, align: "center", italic: false, upper: false, lineHeight: 1.15, spacing: 0 };
export function textLayer(p: Project, value: string, t: number, track = freeTrack(p, t, t + 3)): Layer {
  const T = total(p), s = r3(clamp(t, 0, Math.max(0, T - 0.5)));
  return { id: uid("T"), kind: "text", track, start: s, end: r3(Math.min(T, s + 3)), x: 50, y: 72, w: 84, rot: 0, opacity: 1, in: { kind: "fade", d: 0.3 }, out: { kind: "fade", d: 0.3 }, from: "you", note: null, text: { ...TEXT0, value } };
}
/** The lowest layer track with nothing between a and b. */
export function freeTrack(p: Project, a: number, b: number) {
  for (let k = 0; k < 12; k++) if (!p.editor.layers.some((l) => l.kind !== "caption" && l.track === k && l.start < b && l.end > a)) return k;
  return 0;
}
const freeAudioTrack = (p: Project, a: number, b: number) => { for (let k = 1; k <= 8; k++) if (!p.editor.audio.some((c) => c.track === k && c.at < b && c.at + c.out - c.in > a)) return k; return 1; };
const natural = (url: string) => new Promise<number>((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth / Math.max(1, i.naturalHeight)); i.onerror = () => res(1); i.src = url; });

export function useJob(cid: string, rid: string, job: JobBrief | null | undefined) {
  return useQuery({
    queryKey: ["vx-job", job?.id], enabled: !!job?.id, initialData: job || undefined,
    queryFn: () => api<NonNullable<JobBrief>>("GET", `/campaigns/${cid}/videos/${rid}/editor/jobs/${job!.id}`),
    refetchInterval: (q) => (q.state.data && ["queued", "running"].includes(q.state.data.status) ? 1500 : false),
  });
}
/** What is saved: the edit spec Nodd's export reads (the corner texts of the automatic edit stay as they were). */
export function saveSpec(p: Project) {
  return { size: p.size, fps: p.fps, items: p.items, texts: p.fixed_texts, music: p.music, music_in_film: p.music_in_film, treatment_id: p.treatment_id, editor: p.editor };
}

// ---------- the library ----------
export type Tool = "material" | "brand" | "text" | "captions";
export function Library({ data, cid, rid, tool }: { data: EditorData; cid: string; rid: string; tool: Tool }) {
  const { t } = useT();
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      <div className="px-5 pb-2 pt-5"><h2 className="m-0 text-[17px] font-bold">{t(`vx.lib.${tool}`)}</h2></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        {tool === "material" && <Material data={data} />}
        {tool === "brand" && <Brand data={data} />}
        {tool === "text" && <Texts data={data} />}
        {tool === "captions" && <Captions data={data} cid={cid} rid={rid} />}
      </div>
    </div>
  );
}

function Material({ data }: { data: EditorData }) {
  const { t } = useT(), apply = useProject((s) => s.apply), now = useUi((s) => s.t);
  const [all, setAll] = useState(false);
  const list = data.sources.filter((s) => all || s.inFilm || s.role || s.origin === "line");
  return (
    <div className="flex flex-col gap-2.5">
      <p className="vx-label m-0">{t("vx.matHint")}</p>
      {list.map((s) => (
        <div key={`${s.source}:${s.id}`} className="vx-card">
          <span className="truncate text-[13px] font-semibold" title={s.label}>{s.label}</span>
          <span className="vx-label">{s.seconds != null ? `${s.seconds.toFixed(1)} s` : ""}{s.inFilm ? ` · ${t("vx.inFilm")}` : ""}{s.role === "film-own-sound" ? ` · ${t("vx.ownSound")}` : s.role === "music" ? ` · ${t("vx.music")}` : ""}</span>
          <div className="flex gap-1">
            {s.kind === "video" && <IconBtn label={t("vx.addPiece")} onClick={() => apply((p) => addItem(p, { source: s.source, id: s.id, in: 0, out: s.seconds || 1, fit: "crop" }))}><FilmStrip /></IconBtn>}
            {s.sound && <IconBtn label={t("vx.addSound")} onClick={() => apply((p) => { const len = s.seconds || 1; return addAudio(p, { id: uid("A"), source: s.source, src: s.id, name: s.label, in: 0, out: len, at: r3(now), gain: s.role === "film-own-sound" ? -12 : 0, fade_in: 0, fade_out: 0, track: freeAudioTrack(p, now, now + len), muted: false }); })}><Waveform /></IconBtn>}
          </div>
        </div>
      ))}
      <button className="nd-btn nd-btn--ghost h-9 self-start px-3 text-[13px]" onClick={() => setAll(!all)}>{all ? t("vx.matFew") : t("vx.matAll", { n: data.sources.length })}</button>
    </div>
  );
}

function Brand({ data }: { data: EditorData }) {
  const { t } = useT(), apply = useProject((s) => s.apply), set = useUi((s) => s.set);
  if (!data.files.length) return <p className="vx-label m-0">{t("vx.noBrand")}</p>;
  const add = async (f: EditorData["files"][number]) => {
    const aspect = await natural(f.url), now = useUi.getState().t;
    const p0 = useProject.getState().project, T = total(p0), s = r3(clamp(now, 0, Math.max(0, T - 0.5)));
    const l: Layer = { id: uid("I"), kind: "image", track: freeTrack(p0, s, s + 3), start: s, end: r3(Math.min(T, s + 3)), x: 50, y: 50, w: 50, rot: 0, opacity: 1,
      in: { kind: "pop", d: 0.35 }, out: { kind: "fade", d: 0.3 }, from: "you", note: null, image: { file: f.id, name: f.name, crop: null, radius: 0, blend: "normal", aspect: r3(aspect), shadow: false, cutout: null } };
    apply((p) => addLayers(p, [l])); set({ sel: { type: "layer", id: l.id } });
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="vx-label m-0">{t("vx.brandHint")}</p>
      <div className="grid grid-cols-2 gap-2.5">
        {data.files.map((f) => (
          <button key={f.id} type="button" className="vx-thumb" onClick={() => void add(f)} aria-label={`${t("vx.addAt")}: ${f.name}`}>
            <img src={f.url} alt="" />
            <span className="truncate text-[12px] font-semibold">{f.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Texts({ data }: { data: EditorData }) {
  const { t } = useT(), apply = useProject((s) => s.apply), set = useUi((s) => s.set);
  const [v, setV] = useState("");
  const add = (value: string) => { const p = useProject.getState().project, l = textLayer(p, value, useUi.getState().t); apply((x) => addLayers(x, [l])); set({ sel: { type: "layer", id: l.id } }); };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <textarea className="vx-area min-h-[72px]" value={v} onChange={(e) => setV(e.target.value)} placeholder={t("vx.newTextPh")} aria-label={t("vx.newText")} />
        <button className="nd-btn nd-btn--dark h-9 self-start px-4 text-[13px]" disabled={!v.trim()} onClick={() => { add(v.trim()); setV(""); }}><Plus />{t("vx.addText")}</button>
      </div>
      {!!data.handover.words.length && (
        <div className="flex flex-col gap-2">
          <span className="vx-overline">{t("vx.handoverWords")}</span>
          <div className="flex flex-col items-start gap-1.5">{data.handover.words.map((w) => <button key={w} className="vx-word" onClick={() => add(w)}><TextT size={14} />{w}</button>)}</div>
        </div>
      )}
      {!!data.handover.graphics.length && (
        <details className="text-[13px]"><summary className="vx-overline cursor-pointer">{t("vx.handover", { n: data.handover.graphics.length })}</summary>
          <ol className="mt-2 flex list-decimal flex-col gap-2 pl-5">{data.handover.graphics.map((g, i) => <li key={i} className="vx-label">{g}</li>)}</ol>
        </details>
      )}
    </div>
  );
}

function Captions({ data, cid, rid }: { data: EditorData; cid: string; rid: string }) {
  const { t, te } = useT(), qc = useQueryClient(), apply = useProject((s) => s.apply), project = useProject((s) => s.project);
  const [job, setJob] = useState<JobBrief | null>(data.jobs.transcribe);
  const jq = useJob(cid, rid, job);
  const tq = useQuery({ queryKey: ["vx-tr", rid, jq.data?.status], queryFn: () => api<{ transcripts: EditorData["transcripts"] }>("GET", `/campaigns/${cid}/videos/${rid}/editor/transcripts`), initialData: jq.data?.status === "done" ? undefined : { transcripts: data.transcripts } });
  const tr = tq.data?.transcripts || data.transcripts;
  const missing = project.items.some((it) => !tr[`${it.source}:${it.id}`]);
  const listen = useMutation({ mutationFn: () => api<JobBrief>("POST", `/campaigns/${cid}/videos/${rid}/editor/transcribe`, { spec: saveSpec(project) }), onSuccess: (j) => setJob(j) });
  useEffect(() => { if (jq.data?.status === "done") void qc.invalidateQueries({ queryKey: ["vx-tr", rid] }); }, [jq.data?.status, qc, rid]);
  const per = project.editor.captions?.per ?? 4;
  const caps = project.editor.layers.filter((l) => l.kind === "caption");
  const style = caps[0];
  const make = () => apply((p) => {
    const words = filmWords(p, tr), groups = captionGroups(words, per), base = style;
    const ls: Layer[] = groups.map((g) => ({ id: uid("C"), kind: "caption", track: 0, start: g[0].s, end: r3(Math.max(g.at(-1)!.e, g[0].s + 0.3)), x: base?.x ?? 50, y: base?.y ?? 62, w: base?.w ?? 84, rot: 0, opacity: 1,
      in: { kind: "none", d: 0 }, out: { kind: "none", d: 0 }, from: "captions", note: null, words: g, highlight: base ? base.highlight ?? null : "#ffe58a",
      text: base?.text ? { ...base.text, value: "" } : { ...TEXT0, size: 4.2, weight: 800, stroke: "#000000", strokeW: 4, shadow: true } }));
    return { ...p, editor: { ...p.editor, layers: [...p.editor.layers.filter((l) => l.kind !== "caption"), ...ls], captions: { per } } };
  });
  const styleAll = (patch: Partial<Layer>, text?: Partial<TextProps>) => apply((p) => ({ ...p, editor: { ...p.editor, layers: p.editor.layers.map((l) => (l.kind === "caption" ? { ...l, ...patch, ...(text && l.text ? { text: { ...l.text, ...text } } : {}) } : l)) } }), "capstyle");
  const running = jq.data && ["queued", "running"].includes(jq.data.status);
  return (
    <div className="flex flex-col gap-4">
      <p className="vx-label m-0">{t("vx.capHint")}</p>
      {missing ? (
        <div className="flex flex-col gap-2">
          <button className="nd-btn nd-btn--dark h-9 self-start px-4 text-[13px]" disabled={!!running || listen.isPending} onClick={() => listen.mutate()}>{running || listen.isPending ? <Spinner /> : <Waveform />}{t("vx.listen")}</button>
          {running && <span className="vx-label">{jq.data?.live || t("vx.listening")}</span>}
          {jq.data?.status === "failed" && <span className="text-[13px] text-changes" role="alert">{jq.data.error}</span>}
          {listen.isError && <span className="text-[13px] text-changes" role="alert">{te(listen.error)}</span>}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Slider label={t("vx.capPerShort")} value={per} min={1} max={8} onChange={(v) => apply((p) => ({ ...p, editor: { ...p.editor, captions: { per: v } } }), "capper")} />
          <button className="nd-btn nd-btn--dark h-9 self-start px-4 text-[13px]" onClick={make}><ClosedCaptioning />{caps.length ? t("vx.capRemake") : t("vx.capMake")}</button>
        </div>
      )}
      {!!caps.length && style?.text && (
        <div className="-mx-5 flex flex-col">
          <Section title={t("vx.capStyle", { n: caps.length })}>
            <FontMenu data={data} value={style.text.font} onChange={(v) => styleAll({}, { font: v })} />
            <Slider label={t("vx.p.size")} value={style.text.size} min={1} max={12} step={0.1} unit="%" onChange={(v) => styleAll({}, { size: v })} />
            <Slider label={t("vx.p.y")} value={style.y} min={5} max={95} step={0.5} unit="%" onChange={(v) => styleAll({ y: v })} />
            <Swatch label={t("vx.p.color")} value={style.text.color} onChange={(v) => styleAll({}, { color: v || "#ffffff" })} />
            <Swatch label={t("vx.p.highlight")} value={style.highlight || null} nullable noneLabel={t("vx.none")} onChange={(v) => styleAll({ highlight: v })} />
            <Swatch label={t("vx.p.stroke")} value={style.text.stroke} nullable noneLabel={t("vx.none")} onChange={(v) => styleAll({}, { stroke: v, strokeW: v ? style.text!.strokeW || 4 : 0 })} />
          </Section>
          <div className="px-5"><button className="nd-btn nd-btn--ghost h-9 px-3 text-[13px] text-changes" onClick={() => apply((p) => removeLayers(p, caps.map((l) => l.id)))}><Trash />{t("vx.capRemove")}</button></div>
        </div>
      )}
    </div>
  );
}

function FontMenu({ data, value, onChange }: { data: EditorData; value: string; onChange: (v: string) => void }) {
  const { t } = useT();
  return <Menu label={t("vx.p.font")} value={value} options={data.fonts.map((f) => ({ v: f, label: f }))} onChange={onChange} render={(o) => <span style={{ fontFamily: `"${o.v}"`, fontSize: 15 }}>{o.label}</span>} />;
}

// ---------- the inspector ----------
export function Inspector({ data }: { data: EditorData }) {
  const { t } = useT(), project = useProject((s) => s.project), apply = useProject((s) => s.apply);
  const { sel, safe, t: now } = useUi(), set = useUi((s) => s.set);
  const layer = sel?.type === "layer" ? project.editor.layers.find((l) => l.id === sel.id) : undefined;
  const item = sel?.type === "item" ? project.items[Number(sel.id)] : undefined;
  const clip = sel?.type === "audio" ? project.editor.audio.find((c) => c.id === sel.id) : undefined;
  const anims = data.anims.map((a) => ({ v: a, label: t(`vx.anim.${a}`) }));
  const L = (patch: Partial<Layer>, key = "L") => layer && apply((p) => setLayer(p, layer.id, patch), `${key}:${layer.id}:${Object.keys(patch).join()}`);
  const TP = (patch: Partial<TextProps>) => layer?.text && L({ text: { ...layer.text, ...patch } }, `T${Object.keys(patch).join()}`);
  const head = (title: string, sub: string | null, actions: React.ReactNode) => (
    <div className="flex items-start gap-2 px-5 pb-3 pt-5">
      <div className="flex min-w-0 flex-1 flex-col gap-1"><h2 className="m-0 truncate text-[17px] font-bold">{title}</h2>{sub && <span className="vx-label">{sub}</span>}</div>
      <div className="vx-toolbar">{actions}</div>
    </div>
  );
  const timeRow = (a: number, b: number, onA: (v: number) => void, onB: (v: number) => void, la = t("vx.p.start"), lb = t("vx.p.end")) => (
    <div className="grid grid-cols-2 gap-2">
      <label className="flex flex-col gap-1"><span className="vx-label">{la}</span><input className="vx-num" type="number" step={0.04} value={a} onChange={(e) => onA(Number(e.target.value))} /></label>
      <label className="flex flex-col gap-1"><span className="vx-label">{lb}</span><input className="vx-num" type="number" step={0.04} value={b} onChange={(e) => onB(Number(e.target.value))} /></label>
    </div>
  );

  if (layer) return (
    <div className="flex flex-col">
      {head(layer.kind === "image" ? layer.image?.name || t("vx.kind.image") : layer.kind === "html" ? layer.html?.name || t("vx.kind.html") : t(`vx.kind.${layer.kind}`), layer.from !== "you" ? t(`vx.from.${layer.from}`) : null, <>
        <IconBtn label={t("vx.splitShort")} kbd="S" onClick={() => apply((p) => splitLayer(p, layer.id, now))}><Scissors /></IconBtn>
        <IconBtn label={t("vx.deleteShort")} kbd="Del" cls="vx-icon--danger" onClick={() => { apply((p) => removeLayers(p, [layer.id])); set({ sel: null }); }}><Trash /></IconBtn>
      </>)}
      {layer.note && <p className="vx-label m-0 px-5 pb-3">{layer.note}</p>}
      {(layer.kind === "text" || layer.kind === "caption") && (
        <Section title={t("vx.s.words")}>
          {layer.kind === "text" && layer.text && <textarea className="vx-area min-h-[60px]" value={layer.text.value} onChange={(e) => TP({ value: e.target.value })} aria-label={t("vx.p.words")} />}
          {layer.kind === "caption" && layer.words && (
            <input className="vx-area" value={layer.words.map((w) => w.w).join(" ")} aria-label={t("vx.p.words")}
              onChange={(e) => { // the same number of words keeps their times; a different number spreads them over the caption
                const ws = e.target.value.split(/\s+/).filter(Boolean), old = layer.words!;
                const words = ws.length === old.length ? old.map((w, i) => ({ ...w, w: ws[i] })) : ws.map((w, i) => ({ w, s: r3(layer.start + ((layer.end - layer.start) * i) / ws.length), e: r3(layer.start + ((layer.end - layer.start) * (i + 1)) / ws.length) }));
                L({ words });
              }} />
          )}
        </Section>
      )}
      <Section title={t("vx.s.timing")}>
        {timeRow(layer.start, layer.end, (v) => L({ start: r3(clamp(v, 0, layer.end - 0.05)) }), (v) => L({ end: r3(Math.max(layer.start + 0.05, v)) }))}
      </Section>
      <Section title={t("vx.s.place")}>
        <Slider label={t("vx.p.x")} value={layer.x} min={-50} max={150} step={0.5} unit="%" onChange={(v) => L({ x: v })} />
        <Slider label={t("vx.p.y")} value={layer.y} min={-50} max={150} step={0.5} unit="%" onChange={(v) => L({ y: v })} />
        <Slider label={t("vx.p.w")} value={layer.w} min={1} max={300} step={0.5} unit="%" onChange={(v) => L({ w: v })} />
        <Slider label={t("vx.p.rot")} value={layer.rot} min={-180} max={180} unit="°" onChange={(v) => L({ rot: v })} />
        <Slider label={t("vx.p.opacity")} value={Math.round(layer.opacity * 100)} min={0} max={100} unit="%" onChange={(v) => L({ opacity: v / 100 })} />
      </Section>
      {layer.text && (
        <Section title={t("vx.s.type")}>
          <FontMenu data={data} value={layer.text.font} onChange={(v) => TP({ font: v })} />
          <Slider label={t("vx.p.size")} value={layer.text.size} min={1} max={20} step={0.1} unit="%" onChange={(v) => TP({ size: v })} />
          <Row label={t("vx.p.weight")}><Seg label={t("vx.p.weight")} value={String(layer.text.weight)} options={["400", "600", "800", "900"].map((w) => ({ v: w, label: w }))} onChange={(v) => TP({ weight: Number(v) })} /></Row>
          <Row label={t("vx.p.align")}>
            <Seg label={t("vx.p.align")} value={layer.text.align} options={[{ v: "left", label: t("vx.p.left"), icon: <TextAlignLeft /> }, { v: "center", label: t("vx.p.center"), icon: <TextAlignCenter /> }, { v: "right", label: t("vx.p.right"), icon: <TextAlignRight /> }]} onChange={(v) => TP({ align: v })} />
            <Seg label={t("vx.p.italic")} value={layer.text.italic ? "i" : ""} options={[{ v: "i", label: t("vx.p.italic"), icon: <TextItalic /> }]} onChange={() => TP({ italic: !layer.text!.italic })} />
            <Seg label={t("vx.p.upper")} value={layer.text.upper ? "u" : ""} options={[{ v: "u", label: "AA" }]} onChange={() => TP({ upper: !layer.text!.upper })} />
          </Row>
          <Swatch label={t("vx.p.color")} value={layer.text.color} onChange={(v) => TP({ color: v || "#ffffff" })} />
          <Swatch label={t("vx.p.stroke")} value={layer.text.stroke} nullable noneLabel={t("vx.none")} onChange={(v) => TP({ stroke: v, strokeW: v ? layer.text!.strokeW || 4 : 0 })} />
          {layer.text.stroke && <Slider label={t("vx.p.strokeW")} value={layer.text.strokeW} min={0} max={12} step={0.5} onChange={(v) => TP({ strokeW: v })} />}
          <Swatch label={t("vx.p.bg")} value={layer.text.bg} nullable noneLabel={t("vx.none")} onChange={(v) => TP({ bg: v })} />
          {layer.text.bg && <Slider label={t("vx.p.bgOpacity")} value={Math.round(layer.text.bgOpacity * 100)} min={0} max={100} unit="%" onChange={(v) => TP({ bgOpacity: v / 100 })} />}
          {layer.kind === "caption" && <Swatch label={t("vx.p.highlight")} value={layer.highlight || null} nullable noneLabel={t("vx.none")} onChange={(v) => L({ highlight: v })} />}
          <Toggle label={t("vx.p.shadow")} value={layer.text.shadow} onChange={(v) => TP({ shadow: v })} />
        </Section>
      )}
      {layer.image && (
        <Section title={t("vx.s.picture")}>
          <Slider label={t("vx.p.radius")} value={layer.image.radius} min={0} max={50} unit="%" onChange={(v) => L({ image: { ...layer.image!, radius: v } })} />
          <Row label={t("vx.p.blend")}><Seg label={t("vx.p.blend")} value={layer.image.blend} options={data.blends.map((b) => ({ v: b as "normal", label: t(`vx.blend.${b}`) }))} onChange={(v) => L({ image: { ...layer.image!, blend: v } })} /></Row>
          <Toggle label={t("vx.p.shadow")} value={!!layer.image.shadow} onChange={(v) => L({ image: { ...layer.image!, shadow: v } })} />
        </Section>
      )}
      {layer.html && (
        <Section title={t("vx.s.graphic")}>
          {Object.entries(layer.html.params).map(([k, p]) => p.type === "color"
            ? <Swatch key={k} label={p.label} value={String(p.value)} onChange={(v) => L({ html: { ...layer.html!, params: { ...layer.html!.params, [k]: { ...p, value: v || "#000000" } } } })} />
            : p.type === "number" ? <Slider key={k} label={p.label} value={Number(p.value)} min={p.min ?? 0} max={p.max ?? 100} onChange={(v) => L({ html: { ...layer.html!, params: { ...layer.html!.params, [k]: { ...p, value: v } } } })} />
            : <Row key={k} label={p.label}><input className="vx-num" style={{ fontFamily: "var(--font-sans)" }} value={p.value} onChange={(e) => L({ html: { ...layer.html!, params: { ...layer.html!.params, [k]: { ...p, value: e.target.value } } } })} /></Row>)}
          <details><summary className="vx-label cursor-pointer">{t("vx.p.html")}</summary>
            <textarea className="vx-area mt-2 min-h-[120px] font-mono text-[11px]" value={layer.html.source} onChange={(e) => L({ html: { ...layer.html!, source: e.target.value } })} /></details>
        </Section>
      )}
      {layer.kind !== "caption" && (
        <Section title={t("vx.s.motion")}>
          <Menu label={t("vx.p.in")} value={layer.in.kind} options={anims} onChange={(v) => L({ in: { kind: v, d: layer.in.d || 0.3 } })} />
          {layer.in.kind !== "none" && <Slider label={t("vx.p.dur")} value={layer.in.d} min={0.05} max={3} step={0.05} unit="s" onChange={(v) => L({ in: { ...layer.in, d: v } })} />}
          <Menu label={t("vx.p.out")} value={layer.out.kind} options={anims} onChange={(v) => L({ out: { kind: v, d: layer.out.d || 0.3 } })} />
          {layer.out.kind !== "none" && <Slider label={t("vx.p.dur")} value={layer.out.d} min={0.05} max={3} step={0.05} unit="s" onChange={(v) => L({ out: { ...layer.out, d: v } })} />}
        </Section>
      )}
    </div>
  );

  if (item) { const i = Number(sel!.id); return (
    <div className="flex flex-col">
      {head(t("vx.piece", { n: i + 1 }), data.sources.find((s) => s.id === item.id)?.label || null, <>
        <IconBtn label={t("vx.splitShort")} kbd="S" onClick={() => apply((p) => splitItem(p, now))}><Scissors /></IconBtn>
        <IconBtn label={t("vx.deleteShort")} kbd="Del" cls="vx-icon--danger" disabled={project.items.length < 2} onClick={() => { apply((p) => deleteItem(p, i)); set({ sel: null }); }}><Trash /></IconBtn>
      </>)}
      <Section title={t("vx.s.timing")}>
        {timeRow(item.in, item.out, (v) => apply((p) => setItem(p, i, { in: r3(clamp(v, 0, item.out - 0.1)) })), (v) => apply((p) => setItem(p, i, { out: r3(Math.max(item.in + 0.1, v)) })), t("vx.p.in"), t("vx.p.outPoint"))}
        <Slider label={t("vx.p.hold")} value={item.hold || 0} min={0} max={10} step={0.1} unit="s" onChange={(v) => apply((p) => setItem(p, i, { hold: v }), `ih${i}`)} />
      </Section>
      <Section title={t("vx.s.frame")}>
        <Row label={t("vx.p.fit")}><Seg label={t("vx.p.fit")} value={item.fit || "crop"} options={[{ v: "crop", label: t("vx.p.fitCrop") }, { v: "bars", label: t("vx.p.fitBars") }]} onChange={(v) => apply((p) => setItem(p, i, { fit: v }))} /></Row>
      </Section>
      <Section title={t("vx.s.sound")}>
        <Slider label={t("vx.p.gain")} value={item.gain || 0} min={-60} max={12} step={0.5} unit="dB" onChange={(v) => apply((p) => setItem(p, i, { gain: v }), `ig${i}`)} />
        <p className="vx-label m-0">{t("vx.pieceSound")}</p>
      </Section>
    </div>
  ); }

  if (clip) return (
    <div className="flex flex-col">
      {head(clip.name, t("vx.kind.sound"), <>
        <IconBtn label={t("vx.splitShort")} kbd="S" onClick={() => apply((p) => splitAudio(p, clip.id, now))}><Scissors /></IconBtn>
        <IconBtn label={t("vx.deleteShort")} kbd="Del" cls="vx-icon--danger" onClick={() => { apply((p) => removeAudio(p, clip.id)); set({ sel: null }); }}><Trash /></IconBtn>
      </>)}
      <Section title={t("vx.s.sound")}>
        <Slider label={t("vx.p.gain")} value={clip.gain} min={-60} max={12} step={0.5} unit="dB" onChange={(v) => apply((p) => setAudio(p, clip.id, { gain: v }), `ag${clip.id}`)} />
        <Slider label={t("vx.p.fadeIn")} value={clip.fade_in} min={0} max={5} step={0.1} unit="s" onChange={(v) => apply((p) => setAudio(p, clip.id, { fade_in: v }), `afi${clip.id}`)} />
        <Slider label={t("vx.p.fadeOut")} value={clip.fade_out} min={0} max={5} step={0.1} unit="s" onChange={(v) => apply((p) => setAudio(p, clip.id, { fade_out: v }), `afo${clip.id}`)} />
        <Toggle label={t("vx.mute")} value={clip.muted} onChange={(v) => apply((p) => setAudio(p, clip.id, { muted: v }))} />
      </Section>
    </div>
  );

  return (
    <div className="flex flex-col">
      {head(t("vx.filmSound"), null, null)}
      <Section title={t("vx.s.sound")}>
        <Slider label={t("vx.track.film")} value={project.editor.film.gain} min={-60} max={12} step={0.5} unit="dB" onChange={(v) => apply((p) => ({ ...p, editor: { ...p.editor, film: { ...p.editor.film, gain: v } } }), "fg")} />
        <Toggle label={t("vx.mute")} value={project.editor.film.muted} onChange={(v) => apply((p) => ({ ...p, editor: { ...p.editor, film: { ...p.editor.film, muted: v } } }))} />
        {project.music && <Slider label={t("vx.music")} value={project.music.level} min={-60} max={6} step={0.5} unit="dB" onChange={(v) => apply((p) => ({ ...p, music: p.music && { ...p.music, level: v } }), "ml")} />}
        <p className="vx-label m-0">{t("vx.filmSoundHint")}</p>
      </Section>
      <Section title={t("vx.s.view")}>
        <Toggle label={t("vx.safe")} value={safe} onChange={(v) => set({ safe: v })} />
      </Section>
      <div className="flex flex-col items-center gap-2 px-8 py-8 text-center">
        <CursorClick size={26} className="text-ink-muted" />
        <p className="vx-label m-0">{t("vx.selectHint")}</p>
      </div>
    </div>
  );
}
