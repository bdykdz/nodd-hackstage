// 5.03–5.06 the video editor: a finished film (a producer run's export) opened on a timeline. Its pieces and their sound
// (the line-fixed dialogue, read as it is), layers over the picture (text, the brand's pictures, HTML graphics, captions
// with word times), extra sound and the music. Save keeps a new edit version; Export renders it (ffmpeg + the same overlay
// component in headless Chromium) into a new export that becomes the video's film and goes back to the agency's check.
// Layout: header (title, versions, status, save/export) · tools (rail + library) · the stage (the preview, the hero) ·
// one right panel (Properties or Changes with Nodd) · the timeline across the bottom.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "zustand";
import { ArrowCounterClockwise, ArrowClockwise, CaretLeft, CheckCircle, ClosedCaptioning, CornersOut, Export as ExportIcon, FilmStrip, ImageSquare, Pause, Play, Repeat, SkipBack, SkipForward, SlidersHorizontal, Sparkle, TextT, Warning } from "@phosphor-icons/react";
import { api } from "../api";
import { useT } from "../i18n";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { Player, startAudio } from "../editor/Player";
import { Timeline, fmtTime } from "../editor/Timeline";
import { Inspector, Library, saveSpec, type Tool } from "../editor/Panels";
import { NoddRail } from "../editor/NoddRail";
import { IconBtn, TipProvider } from "../editor/ui";
import { redo, undo, useProject, useUi } from "../editor/store";
import { clamp, deleteItem, removeAudio, removeLayers, snapFrame, splitAudio, splitItem, splitLayer, total } from "../editor/timeline";
import type { EditorData, ExportStatus } from "../editor/types";
import "../editor/fonts.css";
import "../editor/editor.css";

export function VideoEditor() {
  const { id: cid = "", videoId: rid = "" } = useParams(), [params] = useSearchParams(), key = params.get("key") || "";
  const { t, te } = useT(), qc = useQueryClient(), nav = useNavigate();
  const q = useQuery({ queryKey: ["vx", cid, rid], queryFn: () => api<EditorData>("GET", `/campaigns/${cid}/videos/${rid}/editor`), staleTime: Infinity, refetchOnWindowFocus: false });
  const load = useProject((s) => s.load), project = useProject((s) => s.project);
  const { playing, dirty, t: now, sel, loop, safe } = useUi(), set = useUi((s) => s.set);
  const [tool, setTool] = useState<Tool | null>("text");
  const [panel, setPanel] = useState<"props" | "nodd">("props");
  const [news, setNews] = useState(false);
  // the project is loaded before the workspace mounts (its children's effects, e.g. laying Nodd's proposal, act on it)
  const [loaded, setLoaded] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!q.data || loaded === q.data.film.version_id) return;
    load(q.data.project); set({ t: 0, sel: null, playing: false, dirty: false });
    setLoaded(q.data.film.version_id);
  }, [q.data, load, set, loaded]);
  useEffect(() => { if (sel) setPanel("props"); }, [sel]);
  const hist = { u: useStore(useProject.temporal, (s) => s.pastStates.length), r: useStore(useProject.temporal, (s) => s.futureStates.length) };

  const back = `/campaigns/${cid}${key ? `?video=${encodeURIComponent(key)}` : ""}`;
  const save = useMutation({ mutationFn: () => api<{ version: number }>("PUT", `/campaigns/${cid}/videos/${rid}/editor`, { spec: saveSpec(useProject.getState().project) }), onSuccess: () => set({ dirty: false }) });
  const [xid, setXid] = useState<string | null>(null);
  const exp = useMutation({ mutationFn: () => api<{ export: string; version: number }>("POST", `/campaigns/${cid}/videos/${rid}/editor/export`, { spec: saveSpec(useProject.getState().project) }), onSuccess: (r) => { setXid(r.export); set({ dirty: false }); } });
  const xs = useQuery({ queryKey: ["vx-x", xid], enabled: !!xid, queryFn: () => api<ExportStatus>("GET", `/campaigns/${cid}/videos/${rid}/editor/exports/${xid}`),
    refetchInterval: (x) => { const d = x.state.data; return !d || !["done", "failed"].includes(d.status) || (d.status === "done" && !d.applied) ? 1500 : false; } });
  useEffect(() => { // the new film: the campaign's pages refresh; the editor reloads only if nothing changed since the export
    if (!xs.data?.applied) return;
    void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== "vx" && x.queryKey[0] !== "vx-x" });
    if (!useUi.getState().dirty) void qc.invalidateQueries({ queryKey: ["vx", cid, rid] });
  }, [xs.data?.applied, qc, cid, rid]);

  // the keyboard: space plays, arrows step a frame (shift: a second), S splits, Delete removes, ⌘Z / ⌘⇧Z, ⌘S saves
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable], [role=spinbutton]")) return;
      const p = useProject.getState().project, u = useUi.getState(), mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save.mutate(); return; }
      if (mod) return;
      if (e.key === " ") { e.preventDefault(); startAudio(); u.set({ playing: !u.playing }); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const d = (e.shiftKey ? 1 : 1 / p.fps) * (e.key === "ArrowLeft" ? -1 : 1); u.set({ t: snapFrame(clamp(u.t + d, 0, total(p)), p.fps), playing: false }); }
      else if (e.key.toLowerCase() === "s") {
        const ap = useProject.getState().apply;
        if (u.sel?.type === "layer") ap((x) => splitLayer(x, u.sel!.id, u.t)); else if (u.sel?.type === "audio") ap((x) => splitAudio(x, u.sel!.id, u.t)); else ap((x) => splitItem(x, u.t));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const ap = useProject.getState().apply, s = u.sel; if (!s) return;
        e.preventDefault();
        if (s.type === "layer") ap((x) => removeLayers(x, [s.id])); else if (s.type === "audio") ap((x) => removeAudio(x, s.id)); else if (p.items.length > 1) ap((x) => deleteItem(x, Number(s.id)));
        u.set({ sel: null });
      } else if (e.key === "Home") u.set({ t: 0, playing: false });
      else if (e.key === "End") u.set({ t: total(p), playing: false });
      else if (e.key === "Escape") u.set({ sel: null });
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [save]);
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (useUi.getState().dirty) e.preventDefault(); }; window.addEventListener("beforeunload", f); return () => window.removeEventListener("beforeunload", f); }, []);

  // the preview fits the stage it has
  const stage = useRef<HTMLDivElement>(null);
  const [boxH, setBoxH] = useState(480);
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const ro = new ResizeObserver(() => { const [W, H] = project.size.split("x").map(Number); setBoxH(Math.max(200, Math.min(el.clientHeight - 88, ((el.clientWidth - 64) * H) / W))); });
    ro.observe(el); return () => ro.disconnect();
  }, [loaded, project.size]);

  const d = q.data && loaded === q.data.film.version_id ? q.data : undefined;
  const T = total(project), fps = project.fps || 24;
  const x = xs.data, working = exp.isPending || (!!x && !["done", "failed"].includes(x.status)), nNext = (d?.versions.length || 1) + 1;
  const step = (k: number) => set({ t: snapFrame(clamp(now + k / fps, 0, T), fps), playing: false });
  const tools: { k: Tool; icon: React.ReactNode }[] = [{ k: "text", icon: <TextT /> }, { k: "brand", icon: <ImageSquare /> }, { k: "captions", icon: <ClosedCaptioning /> }, { k: "material", icon: <FilmStrip /> }];

  const status = save.isError ? <span className="vx-status vx-status--bad" role="alert"><Warning />{te(save.error)}</span>
    : exp.isError ? <span className="vx-status vx-status--bad" role="alert" title={te(exp.error)}><Warning />{te(exp.error)}</span>
    : working ? <span className="vx-status" role="status" title={x?.live || ""}><Spinner />{t("vx.exporting")}{x?.live ? ` · ${x.live}` : ""}</span>
    : x?.status === "failed" ? <span className="vx-status vx-status--bad" role="alert" title={x.error || ""}><Warning />{t("vx.exportFailed")}</span>
    : x?.status === "done" ? (<span className="flex items-center gap-2"><span className="vx-status vx-status--ok" role="status"><CheckCircle weight="fill" />{x.applied ? t("vx.exportedShort") : t("vx.exportDone")}</span>
        {x.applied && <Link className="nd-btn nd-btn--ghost h-9 px-3 text-[13px]" to={back}>{t("vx.toCheck")}</Link>}</span>)
    : null;

  return (
    <TipProvider>
      <div className="nd vx flex h-screen flex-col overflow-hidden bg-bg">
        <TopNav />
        {q.isPending || (q.data && !d) ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : d && (
          <>
            <header className="flex items-center gap-4 border-b border-line bg-surface px-5" style={{ height: 64 }}>
              <IconBtn label={t("vx.back")} side="bottom" onClick={() => nav(back)}><CaretLeft /></IconBtn>
              <div className="flex min-w-0 flex-col">
                <span className="vx-label">{t("vx.crumb")}</span>
                <h1 className="m-0 truncate text-[20px] font-bold leading-tight">{key ? t("vx.videoKey", { key }) : t("vx.titleNoKey")}{d.video.n > 1 ? ` · v${d.video.n}` : ""}</h1>
              </div>
              {d.video.test && <span className="nd-tag">{t("v.test")}</span>}
              <span className="vx-seg" role="group" aria-label={t("vx.versions")}>
                {d.versions.map((v) => (
                  <a key={v.export} aria-pressed={v.current} href={v.url || undefined} target="_blank" rel="noreferrer" title={`${v.by === "nodd" ? t("vx.verNodd") : t("vx.verEditor")}${v.status === "failed" ? ` · ${t("vx.failed")}` : ""}`}
                    className="inline-flex h-[26px] items-center rounded-full px-3 text-[12px] font-semibold no-underline" style={v.current ? { background: "var(--surface)", color: "var(--ink)", boxShadow: "var(--shadow-hairline)" } : { color: "var(--ink-muted)" }}>
                    {t("vx.ver", { n: v.n })}</a>))}
              </span>
              <span className="ml-auto flex min-w-0 items-center gap-2">
                {status}
                <span className="vx-toolbar">
                  <IconBtn label={t("vx.undo")} kbd="⌘Z" side="bottom" disabled={!hist.u} onClick={() => undo()}><ArrowCounterClockwise /></IconBtn>
                  <IconBtn label={t("vx.redo")} kbd="⌘⇧Z" side="bottom" disabled={!hist.r} onClick={() => redo()}><ArrowClockwise /></IconBtn>
                </span>
                <button className="nd-btn nd-btn--outline h-10 px-4 text-[14px]" disabled={save.isPending || !dirty} onClick={() => save.mutate()}>{save.isPending && <Spinner />}{dirty ? t("vx.save") : t("vx.saved")}</button>
                <button className="nd-btn nd-btn--primary h-10 px-4 text-[14px]" disabled={working} onClick={() => exp.mutate()}>{working ? <Spinner /> : <ExportIcon />}{t("vx.export", { n: nNext })}</button>
              </span>
            </header>
            <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: `${tool ? 344 : 76}px minmax(0,1fr) 340px`, gridTemplateRows: "minmax(0,1fr) 292px" }}>
              <div className="flex min-h-0 border-r border-line">
                <nav className="vx-rail" role="tablist" aria-label={t("vx.library")}>
                  {tools.map((x) => (
                    <button key={x.k} role="tab" aria-selected={tool === x.k} onClick={() => setTool(tool === x.k ? null : x.k)}>{x.icon}<span>{t(`vx.lib.${x.k}`)}</span></button>
                  ))}
                </nav>
                {tool && <Library data={d} cid={cid} rid={rid} tool={tool} />}
              </div>
              <div ref={stage} className="vx-stage relative flex min-h-0 min-w-0 flex-col items-center justify-center gap-4 p-6">
                <Player data={d} boxH={boxH} />
                <div className="vx-transport">
                  <IconBtn cls="vx-icon--dark" label={t("vx.toStart")} kbd="Home" onClick={() => set({ t: 0, playing: false })}><SkipBack weight="fill" /></IconBtn>
                  <IconBtn cls="vx-icon--dark" label={t("vx.frameBack")} kbd="←" onClick={() => step(-1)}><CaretLeft weight="bold" /></IconBtn>
                  <button type="button" className="vx-play" aria-label={playing ? t("vx.pause") : t("vx.play")} onClick={() => { startAudio(); set({ playing: !playing, t: now >= T - 0.02 ? 0 : now }); }}>{playing ? <Pause weight="fill" /> : <Play weight="fill" />}</button>
                  <IconBtn cls="vx-icon--dark" label={t("vx.frameFwd")} kbd="→" onClick={() => step(1)}><CaretLeft weight="bold" style={{ transform: "scaleX(-1)" }} /></IconBtn>
                  <IconBtn cls="vx-icon--dark" label={t("vx.toEnd")} kbd="End" onClick={() => set({ t: T, playing: false })}><SkipForward weight="fill" /></IconBtn>
                  <span className="vx-time">{fmtTime(now, fps)} <span>/ {fmtTime(T, fps)}</span></span>
                  <IconBtn cls="vx-icon--dark" label={t("vx.loop")} pressed={loop} onClick={() => set({ loop: !loop })}><Repeat /></IconBtn>
                  <IconBtn cls="vx-icon--dark" label={t("vx.safe")} pressed={safe} onClick={() => set({ safe: !safe })}><CornersOut /></IconBtn>
                </div>
              </div>
              <div className="flex min-h-0 flex-col border-l border-line bg-surface">
                <div className="flex items-center gap-2 border-b border-line px-4 py-3">
                  <span className="vx-seg vx-seg--block flex-1" role="tablist">
                    <button role="tab" aria-pressed={panel === "props"} aria-selected={panel === "props"} onClick={() => setPanel("props")}><SlidersHorizontal />{t("vx.inspector")}</button>
                    <button role="tab" aria-pressed={panel === "nodd"} aria-selected={panel === "nodd"} onClick={() => { setPanel("nodd"); setNews(false); }}><Sparkle weight="fill" />Nodd{news && panel !== "nodd" && <span className="vx-dot" aria-label={t("vx.n.new")} />}</button>
                  </span>
                </div>
                <div className={`min-h-0 flex-1 overflow-y-auto ${panel === "props" ? "" : "hidden"}`}><Inspector data={d} /></div>
                <div className={`min-h-0 flex-1 flex-col ${panel === "nodd" ? "flex" : "hidden"}`}><NoddRail data={d} cid={cid} rid={rid} onNews={() => { if (useUi.getState().sel) setNews(true); else setPanel("nodd"); }} /></div>
              </div>
              <div className="col-span-3 flex min-h-0 flex-col"><Timeline data={d} cid={cid} rid={rid} /></div>
            </div>
          </>
        )}
      </div>
    </TipProvider>
  );
}
