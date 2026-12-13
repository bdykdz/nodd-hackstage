// C1.09–C1.12 Her photos and voice: her face from three angles, one or more outfits (each becomes a look), and her voice
// (C1.12: about 2 minutes reading a Romanian text, recorded here, or a recording or video she already has). Empty tiles open the camera or the library; a tile
// shows a ring while it uploads (C1.10); a photo too small or too dark gets the bottom sheet (C1.11). "Make my twin" waits
// for everything, then starts her twin and her voice by themselves and goes to notifications (C1.13).
// The same screen is "Edit my twin" (edit): her face photos and her voice as they are, each one she changes kept aside until
// she confirms; "Redraw my twin" says plainly what will be made again and what it costs, and one click starts it
// (server/redraw.js), then the preparing screen.
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowsClockwise, Camera, Check, Microphone, Pause, Play, UploadSimple, Warning } from "@phosphor-icons/react";
import { capi, capiUpload, type Setup, type TwinEdit } from "../capi";
import { useT } from "../../i18n";
import { Spinner } from "../../components/Spinner";
import { Bottom, Screen, Sheet } from "../bits";
import { Bars, Recorder, clock } from "../Recorder";
import { UploadVoice, VOICE_ACCEPT } from "../UploadVoice";

type Slot = "face_front" | "face_left" | "face_right" | "look";
type Bad = { slot: Slot; preview: string; reason: "small" | "dark" | "read"; name?: string };

/** The photo as it will be sent: decoded here (HEIC included on iPhone), at most 2048 px, JPEG; with a first quality check. */
export async function preparePhoto(file: File): Promise<{ blob: Blob; preview: string; problem: "small" | "dark" | null }> {
  const preview = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("read")); i.src = preview; });
  const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 2048 / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext("2d")!; g.drawImage(img, 0, 0, c.width, c.height);
  const s = document.createElement("canvas"); s.width = 48; s.height = 48;
  const sg = s.getContext("2d")!; sg.drawImage(img, 0, 0, 48, 48);
  const px = sg.getImageData(0, 0, 48, 48).data; let lum = 0;
  for (let i = 0; i < px.length; i += 4) lum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  lum /= px.length / 4;
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("read"))), "image/jpeg", 0.9));
  return { blob, preview, problem: Math.min(w, h) < 480 ? "small" : lum < 45 ? "dark" : null };
}

export function Photos({ edit = false }: { edit?: boolean }) {
  const { t, te } = useT(), nav = useNavigate(), qc = useQueryClient();
  const qk = edit ? ["twinEdit"] : ["setup"], base = edit ? "/twin/edit" : "/setup";
  const q = useQuery({ queryKey: qk, queryFn: () => capi<Setup & Partial<TwinEdit>>("GET", base) });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<Record<string, { p: number; preview: string }>>({});
  const [bad, setBad] = useState<Bad | null>(null), [naming, setNaming] = useState<{ blob: Blob; preview: string } | null>(null), [lookName, setLookName] = useState("");
  const voicePick = useRef<HTMLInputElement>(null), [upFile, setUpFile] = useState<File | null>(null);
  const pickVoice = () => { if (voicePick.current) { voicePick.current.value = ""; voicePick.current.click(); } };
  const [rec, setRec] = useState(false), [err, setErr] = useState<string | null>(null), [making, setMaking] = useState(false), [menu, setMenu] = useState<{ slot: Slot; id: string; url: string } | null>(null);
  const pick = useRef<HTMLInputElement>(null), cam = useRef<HTMLInputElement>(null), target = useRef<Slot>("face_front");
  const d = q.data;

  const open = (slot: Slot, camera = false) => { target.current = slot; setBad(null); setMenu(null); (camera ? cam : pick).current?.click(); };
  const upload = async (slot: Slot, blob: Blob, preview: string, name?: string) => {
    const k = slot === "look" ? `look_${Date.now()}` : slot;
    setBusy((b) => ({ ...b, [k]: { p: 0, preview } })); setErr(null);
    try {
      const s = await capiUpload<Setup>(`${base}/photo?slot=${slot}${name ? `&name=${encodeURIComponent(name)}` : ""}`, blob, (p) => setBusy((b) => ({ ...b, [k]: { p, preview } })));
      qc.setQueryData(qk, s);
    } catch (e) { setErr(te(e)); }
    finally { setBusy((b) => { const n = { ...b }; delete n[k]; return n; }); }
  };
  const chosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    const slot = target.current;
    let p;
    try { p = await preparePhoto(f); } catch { setBad({ slot, preview: "", reason: "read" }); return; }
    if (p.problem) { setBad({ slot, preview: p.preview, reason: p.problem }); return; }
    if (slot === "look") { setLookName(""); setNaming({ blob: p.blob, preview: p.preview }); return; }
    upload(slot, p.blob, p.preview);
  };
  const remove = async (id: string) => { setMenu(null); try { qc.setQueryData(qk, await capi<Setup>("DELETE", `/setup/photo/${id}`)); } catch (e) { setErr(te(e)); } };
  const redraw = async () => { // "Edit my twin": her one click
    setMaking(true); setErr(null);
    try { await capi("POST", "/twin/edit/confirm", {}); qc.removeQueries({ queryKey: ["twinEdit"] }); await qc.invalidateQueries({ queryKey: ["twin"] }); nav("/twin/edit/preparing", { replace: true }); }
    catch (e) { setErr(te(e)); setMaking(false); setConfirm(false); }
  };
  const cancel = async () => { try { await capi("DELETE", "/twin/edit"); } catch { /* nothing was kept */ } qc.removeQueries({ queryKey: qk }); nav("/twin"); };
  const make = async () => {
    setMaking(true); setErr(null);
    try { await capi("POST", "/setup/done", {}); await qc.invalidateQueries({ queryKey: ["cme"] }); nav("/setup/notifications", { replace: true }); }
    catch (e) { setErr(te(e)); setMaking(false); }
  };

  const faces: [Slot, "front" | "left" | "right", string][] = [["face_front", "front", "c.ph.front"], ["face_left", "left", "c.ph.left"], ["face_right", "right", "c.ph.right"]];
  const looksBusy = Object.entries(busy).filter(([k]) => k.startsWith("look_"));
  const uploading = Object.keys(busy).length > 0;
  const missing = d && !edit ? [...faces.filter(([, k]) => !d.face[k]).map(([, k]) => t(`c.ph.need.${k}`)), ...(d.looks.length ? [] : [t("c.ph.need.look")]), ...(d.voice ? [] : [t("c.ph.need.voice")])] : [];
  const changed = !!d?.changed && Object.values(d.changed).some(Boolean);
  const lookNo = (d?.looks.length || 0) + looksBusy.length + 1;
  return (
    <Screen bottom={edit ? <Bottom>
      {err ? <p className="caption m-0 text-center font-semibold text-expired" role="alert">{err}</p>
        : <p className="caption m-0 text-center text-ink-muted">{d?.blocked ? t(d.blocked as never) : changed ? t("c.ed.ready") : t("c.ed.nothing")}</p>}
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={() => setConfirm(true)} disabled={!d || !changed || !!d.blocked || uploading || making} data-edit="review"><ArrowsClockwise />{t("c.ed.review")}</button>
      <button className="nd-btn nd-btn--ghost nd-btn--block c-btn" onClick={cancel} disabled={making}>{t(changed ? "c.ed.discard" : "c.ed.back")}</button>
    </Bottom> : <Bottom>
      {err ? <p className="caption m-0 text-center font-semibold text-expired" role="alert">{err}</p>
        : missing.length > 0 && <p className="caption m-0 text-center text-ink-muted">{t("c.ph.still", { what: listOf(missing, t("c.ph.and")) })}</p>}
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={make} disabled={!d || missing.length > 0 || uploading || making}>{making && <Spinner />}{t("c.ph.make")}</button>
    </Bottom>}>
      <input ref={pick} type="file" accept="image/*" hidden onChange={chosen} />
      <input ref={cam} type="file" accept="image/*" capture="user" hidden onChange={chosen} />
      <input ref={voicePick} type="file" accept={VOICE_ACCEPT} hidden data-testid="voice-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) setUpFile(f); }} />
      <div className="c-pad flex flex-col gap-3 pt-10 pb-4">
        <h1 className="display-l m-0">{t(edit ? "c.ed.title" : "c.ph.title")}</h1>
        <p className="body-s m-0 text-ink-muted">{t(edit ? "c.ed.sub" : "c.ph.sub")}</p>
        <span className="overline mt-2 text-ink-muted">{t("c.ph.face")}</span>
        <div className="grid grid-cols-3 gap-2.5">
          {faces.map(([slot, k, label]) => <Tile key={slot} label={t(label)} photo={d?.face[k]?.url} busy={busy[slot]} bad={bad?.slot === slot} fresh={!!d?.face[k]?.changed}
            onEmpty={() => open(slot)} onFilled={() => setMenu({ slot, id: d!.face[k]!.id, url: d!.face[k]!.url })} />)}
        </div>
        {edit ? <p className="caption m-0 text-ink-muted">{t("c.ed.looksNote")}</p> : <><span className="overline mt-2 text-ink-muted">{t("c.ph.looks")}</span>
        <div className="grid grid-cols-3 gap-2.5">
          {d?.looks.map((l, i) => <Tile key={l.id} label={l.name || t("c.ph.lookN", { n: i + 1 })} photo={l.url} onFilled={() => setMenu({ slot: "look", id: l.id, url: l.url })} />)}
          {looksBusy.map(([k, b]) => <Tile key={k} label={t("c.ph.uploading")} busy={b} />)}
          {(d?.looks.length || 0) + looksBusy.length < 6 && <Tile label={d?.looks.length ? t("c.ph.another") : t("c.ph.firstLook")} bad={bad?.slot === "look"} onEmpty={() => open("look")} />}
        </div></>}
        <span className="overline mt-2 text-ink-muted">{t("c.ph.voice")}</span>
        <VoiceCard v={d?.voice || null} onRecord={() => setRec(true)} onUpload={pickVoice} />
      </div>

      <Recorder open={rec} onClose={() => setRec(false)} onDone={(s) => qc.setQueryData(qk, s)} onUpload={pickVoice} path={`${base}/voice`} />
      <UploadVoice file={upFile} onClose={() => setUpFile(null)} onPick={pickVoice} onDone={(s) => qc.setQueryData(qk, s)} path={`${base}/voice`} />
      {edit && <ConfirmRedraw open={confirm} d={d} busy={making} onClose={() => setConfirm(false)} onGo={redraw} />}

      <Sheet open={!!bad} onClose={() => setBad(null)} title={t("c.ph.badTitle")} footer={<div className="flex flex-col gap-3 pt-4">
        <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={() => open(bad!.slot, true)}><Camera />{t("c.ph.retake")}</button>
        <button className="nd-btn nd-btn--outline nd-btn--block c-btn" onClick={() => open(bad!.slot)}>{t("c.ph.chooseAnother")}</button>
      </div>}>
        {bad && <div className="flex items-start gap-4">
          {bad.preview && <img src={bad.preview} alt="" className="h-24 w-[72px] flex-none rounded-m object-cover" />}
          <span className="body-s"><strong className="label block pb-1">{t(bad.slot === "look" ? "c.ph.anOutfit" : `c.ph.${bad.slot.slice(5)}`)}</strong><span className="text-ink-muted">{t(`c.ph.bad.${bad.reason}`)}</span></span>
        </div>}
      </Sheet>

      <Sheet open={!!naming} onClose={() => setNaming(null)} title={t("c.ph.nameTitle")} footer={<div className="pt-4">
        <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={() => { const n = naming!; setNaming(null); upload("look", n.blob, n.preview, lookName.trim() || t("c.ph.lookN", { n: lookNo })); }}>{t("c.ph.addLook")}</button>
      </div>}>
        {naming && <div className="flex items-start gap-4">
          <img src={naming.preview} alt="" className="h-28 w-[84px] flex-none rounded-m object-cover" />
          <div className="nd-field flex-1">
            <label htmlFor="look-name">{t("c.ph.nameLabel")}</label>
            <input id="look-name" className="nd-input" value={lookName} maxLength={40} placeholder={t("c.ph.namePh")} onChange={(e) => setLookName(e.target.value)} />
          </div>
        </div>}
      </Sheet>

      <Sheet open={!!menu} onClose={() => setMenu(null)} title={t(menu?.slot === "look" ? "c.ph.anOutfit" : menu ? `c.ph.${menu.slot.slice(5)}` : "c.ph.title")} footer={<div className="flex flex-col gap-3 pt-4">
        {menu?.slot !== "look" && <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={() => open(menu!.slot, true)}><Camera />{t("c.ph.retake")}</button>}
        {menu?.slot !== "look" && <button className="nd-btn nd-btn--outline nd-btn--block c-btn" onClick={() => open(menu!.slot)}>{t("c.ph.chooseAnother")}</button>}
        {menu?.slot === "look" && <button className="nd-btn nd-btn--outline nd-btn--block c-btn" onClick={() => remove(menu.id)}>{t("c.ph.remove")}</button>}
      </div>}>
        {menu && <img src={menu.url} alt="" className="mx-auto max-h-[40dvh] rounded-m object-contain" />}
      </Sheet>
    </Screen>
  );
}

const listOf = (xs: string[], and: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${and} ${xs.at(-1)}`);

function Tile({ label, photo, busy, bad, fresh, onEmpty, onFilled }: { label: string; photo?: string | null; busy?: { p: number; preview: string }; bad?: boolean; fresh?: boolean; onEmpty?: () => void; onFilled?: () => void }) {
  const { t } = useT();
  const src = busy?.preview || photo;
  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" onClick={src ? onFilled : onEmpty} disabled={!!busy} aria-label={src ? label : `${t("c.ph.add")}: ${label}`}
        className="relative flex aspect-[3/4] w-full cursor-pointer items-center justify-center overflow-hidden rounded-[14px] border-0 p-0"
        style={src ? { background: "var(--surface-sunk)", boxShadow: bad ? "inset 0 0 0 2px var(--expired)" : undefined } : { background: "transparent" }}>
        {src ? <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" style={busy ? { opacity: 0.55 } : undefined} />
          : <span className="flex flex-col items-center gap-2"><Camera size={22} /><span className="caption font-semibold">{t("c.ph.add")}</span></span>}
        {!src && <span className="pointer-events-none absolute inset-0 rounded-[14px]" style={{ border: `1.5px dashed ${bad ? "var(--expired)" : "var(--ink-muted)"}` }} />}
        {busy && <Ring p={busy.p} />}
        {photo && !busy && !fresh && <span className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Check size={14} weight="bold" /></span>}
        {photo && !busy && fresh && <span className="caption absolute top-2 right-2 rounded-pill px-2 py-0.5 font-semibold" style={{ background: "var(--accent-soft)", color: "var(--ink)" }} data-fresh="1">{t("c.ed.new")}</span>}
        {bad && <span className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-surface text-expired"><Warning size={14} weight="fill" /></span>}
      </button>
      <span className="caption truncate font-medium">{label}</span>
    </div>
  );
}
function Ring({ p }: { p: number }) {
  const r = 18, c = 2 * Math.PI * r;
  return (
    <svg width="48" height="48" viewBox="0 0 48 48" className="relative" role="progressbar" aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100}>
      <circle cx="24" cy="24" r={r} fill="rgba(17,18,20,0.45)" stroke="rgba(255,255,255,0.35)" strokeWidth="4" />
      <circle cx="24" cy="24" r={r} fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0.04, p))} transform="rotate(-90 24 24)" />
    </svg>
  );
}

function VoiceCard({ v, onRecord, onUpload }: { v: Setup["voice"]; onRecord: () => void; onUpload: () => void }) {
  const { t } = useT();
  const a = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  if (!v) return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={onRecord} className="nd-card flex w-full cursor-pointer items-center gap-4 border-0 p-4 text-left">
        <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Microphone size={20} weight="fill" /></span>
        <span className="body-s"><strong className="label block pb-0.5">{t("c.ph.record")}</strong><span className="text-ink-muted">{t("c.ph.recordSub")}</span></span>
      </button>
      <button type="button" onClick={onUpload} className="nd-card flex w-full cursor-pointer items-center gap-4 border-0 p-4 text-left">
        <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-surface-sunk text-ink"><UploadSimple size={20} weight="bold" /></span>
        <span className="body-s"><strong className="label block pb-0.5">{t("c.up.have")}</strong><span className="text-ink-muted">{t("c.up.haveSub")}</span></span>
      </button>
    </div>
  );
  const toggle = () => {
    if (!a.current || a.current.src !== new URL(v.url, location.href).href) { a.current?.pause(); a.current = new Audio(v.url); a.current.onended = () => setPlaying(false); }
    if (playing) { a.current.pause(); setPlaying(false); } else a.current.play().then(() => setPlaying(true)).catch(() => {});
  };
  return (
    <div className="nd-card flex flex-col gap-2 p-4">
      <div className="flex items-center gap-4">
        <button type="button" onClick={toggle} aria-label={t(playing ? "c.rec.pause" : "c.rec.listen")} className="flex h-12 w-12 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-surface-dark text-ink-inverse">{playing ? <Pause weight="fill" /> : <Play weight="fill" />}</button>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <Bars levels={Array.from({ length: 40 }, (_, i) => 0.25 + 0.35 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)))} n={34} />
          <span className="caption text-ink-muted">{t(v.from === "upload" ? "c.up.done" : "c.ph.voiceDone", { len: clock(v.seconds || 0) })} · <button type="button" onClick={onRecord} className="caption cursor-pointer border-0 bg-transparent p-0 font-semibold text-ink underline">{t("c.rec.again")}</button> · <button type="button" onClick={onUpload} className="caption cursor-pointer border-0 bg-transparent p-0 font-semibold text-ink underline">{t("c.up.another")}</button></span>
        </span>
      </div>
      {v.changed && <p className="caption m-0 font-semibold" data-fresh="1">{t("c.ed.newVoice")}</p>}
      {v.trimmedFrom != null && <p className="caption m-0 text-ink-muted">{t("c.up.trimmed", { len: clock(v.trimmedFrom), keep: clock(v.seconds || 180) })}</p>}
      {(v.seconds || 0) < 60 && <p className="caption m-0 text-ink-muted">{t("c.ph.voiceShortish")}</p>}
    </div>
  );
}

/** Before her one click: what will be made again, what it costs, and that nothing is tried again by itself. */
function ConfirmRedraw({ open, d, busy, onClose, onGo }: { open: boolean; d?: Setup & Partial<TwinEdit>; busy: boolean; onClose: () => void; onGo: () => void }) {
  const { t } = useT();
  const q = d?.quote;
  if (!q) return null;
  const usd = (n: number) => `$${n.toFixed(2)}`;
  return (
    <Sheet open={open} onClose={onClose} title={t("c.ed.confirmTitle")} footer={<div className="flex flex-col gap-3 pt-4">
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={busy} onClick={onGo} data-edit="confirm">{busy ? <Spinner /> : <ArrowsClockwise />}{t("c.ed.go")}</button>
      <button className="nd-btn nd-btn--outline nd-btn--block c-btn" disabled={busy} onClick={onClose}>{t("c.ed.notNow")}</button>
    </div>}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {q.photos && <li className="body-s"><strong className="label block pb-0.5">{t(q.looks ? "c.ed.whatTwinLooks" : "c.ed.whatTwin", { n: q.looks })}</strong>
          <span className="text-ink-muted">{t("c.ed.costTwin", { claude: q.claude, per: usd(q.perSheet), usd: usd(q.usd), drawings: q.drawings })}</span></li>}
        {q.voice && <li className="body-s"><strong className="label block pb-0.5">{t("c.ed.whatVoice")}</strong>
          <span className="text-ink-muted">{t("c.ed.costVoice", { chars: q.sampleChars })}</span></li>}
        <li className="body-s text-ink-muted">{t("c.ed.keep")}</li>
      </ul>
    </Sheet>
  );
}
