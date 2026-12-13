// C1.06 email (returning) → C1.04 the code (6 boxes, resend after 60 s) · C1.05 wrong code · C1.07 email not found.
// From the invite the code is sent at once to her invited email.
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Warning } from "@phosphor-icons/react";
import { authClient } from "../../auth";
import { capi, ApiError } from "../capi";
import { getLang, useT } from "../../i18n";
import { Spinner } from "../../components/Spinner";
import { Bottom, LangSwitch, Logo, Screen } from "../bits";
import { InviteCard } from "./Invite";
import { installKind, needsInstall } from "../platform";
import { DemoNote } from "../../components/DemoNote";

type St = { email?: string; invite?: { by: string; agency: string | null }; autoSend?: boolean; from?: string } | null;
const send = (email: string) => capi<{ sent: boolean; wait: number }>("POST", "/sign-in/code", { email, lang: getLang() });

export function SignIn() {
  const st = (useLocation().state as St) || {};
  if (needsInstall()) return <Navigate to={`/install?p=${installKind()}`} replace state={{ ...st, back: "/sign-in" }} />; // a phone browser: install first (C1.02/C1.03)
  return <SignInSteps />;
}
function SignInSteps() {
  const st = (useLocation().state as St) || {};
  const [email, setEmail] = useState<string | null>(st.autoSend && st.email ? st.email : null);
  const [sentAt, setSentAt] = useState<number>(0);
  const once = useRef(false);
  useEffect(() => { // from the invite: the code goes to her invited email by itself
    if (!st.autoSend || !st.email || once.current) return;
    once.current = true;
    send(st.email).then(() => setSentAt(Date.now())).catch((e) => { if (e instanceof ApiError && e.status === 429) setSentAt(Date.now() - (60 - Number(e.vars?.s || 60)) * 1000); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <div className="fixed inset-x-6 bottom-28 z-50"><DemoNote app="creator" /></div>
    {email == null ? <EmailStep onSent={(e) => { setEmail(e); setSentAt(Date.now()); }} /> : <CodeStep email={email} invite={st.invite} sentAt={sentAt} onResent={() => setSentAt(Date.now())} from={st.from} />}
  </>;
}

function EmailStep({ onSent }: { onSent: (email: string) => void }) {
  const { t, te } = useT();
  const [v, setV] = useState(""), [err, setErr] = useState<{ notFound: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const ok = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (!ok || busy) return;
    setBusy(true); setErr(null);
    const em = v.trim().toLowerCase();
    try { await send(em); onSent(em); }
    catch (x) { setErr({ notFound: x instanceof ApiError && x.status === 404, text: x instanceof ApiError && x.status === 404 ? t("c.si.notFound") : te(x) }); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={go} className="contents" noValidate>
      <Screen bottom={<Bottom><button className="nd-btn nd-btn--primary nd-btn--block c-btn" type="submit" disabled={!ok || busy}>{busy && <Spinner />}{t("c.si.send")}</button></Bottom>}>
        <div className="c-pad flex flex-col gap-5 pt-6">
          <div className="flex items-center justify-between"><Logo /><LangSwitch /></div>
          <h1 className="display-m m-0">{t("c.si.title")}</h1>
          <p className="body m-0 text-ink-muted">{t("c.si.sub")}</p>
          <div className="nd-field">
            <label htmlFor="em">{t("c.si.email")}</label>
            <input id="em" className="nd-input" type="email" inputMode="email" autoComplete="email" autoFocus value={v} onChange={(e) => { setV(e.target.value); setErr(null); }}
              aria-invalid={!!err} aria-describedby={err ? "em-err" : undefined} style={err?.notFound ? { boxShadow: "inset 0 0 0 2px var(--expired)" } : undefined} />
            {err && <span id="em-err" role="alert" className="body-s flex items-start gap-2 font-semibold text-expired"><Warning size={18} className="mt-0.5 flex-none" />{err.text}</span>}
          </div>
        </div>
      </Screen>
    </form>
  );
}

function CodeStep({ email, invite, sentAt, onResent, from }: { email: string; invite?: { by: string; agency: string | null }; sentAt: number; onResent: () => void; from?: string }) {
  const { t, te } = useT();
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [wrong, setWrong] = useState<string | null>(null), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now());
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const nav = useNavigate(), qc = useQueryClient();
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, []);
  const left = Math.max(0, 60 - Math.floor((now - sentAt) / 1000));
  const full = digits.every((d) => d !== "");
  const put = (i: number, raw: string) => {
    const got = raw.replace(/\D/g, "");
    if (!got) { setDigits((d) => d.map((x, j) => (j === i ? "" : x))); return; }
    setWrong(null);
    setDigits((d) => { const n = [...d]; for (let k = 0; k < got.length && i + k < 6; k++) n[i + k] = got[k]; return n; });
    boxes.current[Math.min(5, i + got.length)]?.focus();
  };
  const signIn = async (e?: React.FormEvent) => {
    e?.preventDefault(); if (!full || busy) return;
    setBusy(true);
    const { error } = await authClient.signIn.emailOtp({ email, otp: digits.join("") });
    if (error) { setWrong(t("c.si.wrong")); setBusy(false); return; }
    await qc.invalidateQueries();
    nav(from || "/approvals", { replace: true });
  };
  const resend = async () => {
    try { await send(email); onResent(); setDigits(Array(6).fill("")); setWrong(null); boxes.current[0]?.focus(); } catch (x) { setWrong(te(x)); }
  };
  return (
    <form onSubmit={signIn} className="contents">
      <Screen bottom={<Bottom><button className="nd-btn nd-btn--primary nd-btn--block c-btn" type="submit" disabled={!full || busy}>{busy && <Spinner />}{t("c.si.go")}</button></Bottom>}>
        <div className="c-pad flex flex-col gap-5 pt-6">
          <Logo />
          <h1 className="display-m m-0">{t("c.si.check")}</h1>
          <p className="body m-0 text-ink-muted">{t("c.si.sent")} <strong className="text-ink">{email}</strong>. {t("c.si.noPassword")}</p>
          <div className="grid grid-cols-6 gap-2" role="group" aria-label={t("signin.codeGroup")}>
            {digits.map((d, i) => (
              <input key={i} ref={(el) => { boxes.current[i] = el; }} aria-label={t("signin.digit", { n: i + 1 })} value={d} inputMode="numeric" autoComplete={i === 0 ? "one-time-code" : "off"}
                autoFocus={i === 0} maxLength={i === 0 ? 6 : 1} onChange={(e) => put(i, e.target.value)}
                onPaste={(e) => { e.preventDefault(); put(i, e.clipboardData.getData("text")); }}
                onKeyDown={(e) => { if (e.key === "Backspace" && !d && i > 0) boxes.current[i - 1]?.focus(); }}
                className="h-14 w-full border-0 text-center font-mono text-[24px] font-bold"
                style={{ borderRadius: 12, background: "var(--surface)", boxShadow: wrong ? "inset 0 0 0 2px var(--expired)" : d ? "inset 0 0 0 2px var(--ink)" : "inset 0 0 0 1.5px var(--line-control)" }} />
            ))}
          </div>
          {wrong && <div className="body-s flex items-center gap-2 font-semibold text-expired" role="alert"><Warning size={18} />{wrong}</div>}
          <p className="caption m-0">{t("c.si.didnt")} {left > 0
            ? <span className="font-semibold text-ink-muted underline">{t("c.si.resendIn", { s: `0:${String(left).padStart(2, "0")}` })}</span>
            : <button type="button" onClick={resend} className="caption cursor-pointer border-0 bg-transparent p-0 font-semibold underline">{wrong ? t("c.si.newCode") : t("c.si.resend")}</button>}</p>
          {invite && <InviteCard by={invite.by} agency={invite.agency} />}
        </div>
      </Screen>
    </form>
  );
}
