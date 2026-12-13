// 1.01 email · 1.02 code · 1.03 wrong code. Email, then a 6-digit code. No password.
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Envelope, Warning } from "@phosphor-icons/react";
import { authClient } from "../auth";
import { Spinner } from "../components/Spinner";
import { LangPicker } from "../components/LangPicker";
import { DemoNote } from "../components/DemoNote";
import { getLang, useT } from "../i18n";

const fade = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.2 } };

export function SignIn() {
  const [email, setEmail] = useState<string | null>(null);
  return (
    <div className="nd relative flex min-h-screen items-center justify-center bg-bg p-8">
      <div className="absolute top-6 right-6"><LangPicker signedIn={false} /></div>
      <div className="nd-card flex w-full max-w-[440px] flex-col gap-5 p-10">
        <img src="/app/assets/nodd-symbol.svg" alt="nodd" className="h-11 w-11" />
        <DemoNote app="agency" />
        <AnimatePresence mode="wait">
          {email == null
            ? <motion.div key="email" {...fade} className="flex flex-col gap-5"><EmailStep onSent={setEmail} /></motion.div>
            : <motion.div key="code" {...fade} className="flex flex-col gap-5"><CodeStep email={email} /></motion.div>}
        </AnimatePresence>
      </div>
    </div>
  );
}

function EmailStep({ onSent }: { onSent: (email: string) => void }) {
  const { t } = useT();
  const { register, handleSubmit, watch, formState } = useForm<{ email: string }>({ defaultValues: { email: "" } });
  const [error, setError] = useState<string | null>(null);
  const filled = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(watch("email").trim());
  const send = handleSubmit(async ({ email }) => {
    setError(null);
    const clean = email.trim().toLowerCase();
    const { error } = await authClient.emailOtp.sendVerificationOtp({ email: clean, type: "sign-in", fetchOptions: { headers: { "x-nodd-lang": getLang() } } });
    if (error) setError(t("signin.sendFailed"));
    else onSent(clean);
  });
  return (
    <form onSubmit={send} className="flex flex-col gap-5" noValidate>
      <h1 className="display-m m-0">{t("signin.title")}</h1>
      <p className="body m-0 text-ink-muted">{t("signin.sub")}</p>
      <div className="nd-field">
        <label htmlFor="em">{t("signin.email")}</label>
        <input id="em" className="nd-input" type="email" autoComplete="email" autoFocus {...register("email")} aria-invalid={!!error} aria-describedby={error ? "em-err" : undefined} />
        {error && <FieldError id="em-err">{error}</FieldError>}
      </div>
      <button className="nd-btn nd-btn--primary nd-btn--block" type="submit" disabled={!filled || formState.isSubmitting}>
        {formState.isSubmitting ? <Spinner /> : <Envelope />}{t("signin.send")}
      </button>
    </form>
  );
}

function CodeStep({ email }: { email: string }) {
  const { t } = useT();
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resent, setResent] = useState(false);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const nav = useNavigate(), loc = useLocation(), qc = useQueryClient();
  const full = digits.every((d) => d !== "");

  const put = (i: number, raw: string) => {
    const got = raw.replace(/\D/g, "");
    if (!got) { setDigits((d) => d.map((x, j) => (j === i ? "" : x))); return; }
    setWrong(null);
    setDigits((d) => { const n = [...d]; for (let k = 0; k < got.length && i + k < 6; k++) n[i + k] = got[k]; return n; });
    boxes.current[Math.min(5, i + got.length)]?.focus();
  };
  const signIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!full || busy) return;
    setBusy(true);
    const { error } = await authClient.signIn.emailOtp({ email, otp: digits.join("") });
    if (error) { setWrong(t("signin.wrong")); setBusy(false); return; }
    await qc.invalidateQueries({ queryKey: ["me"] });
    nav((loc.state as { from?: string } | null)?.from || "/campaigns", { replace: true });
  };
  const resend = async () => {
    await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in", fetchOptions: { headers: { "x-nodd-lang": getLang() } } });
    setDigits(Array(6).fill("")); setWrong(null); setResent(true);
    boxes.current[0]?.focus();
  };

  return (
    <form onSubmit={signIn} className="flex flex-col gap-5">
      <h1 className="display-m m-0">{t("signin.check")}</h1>
      <p className="body m-0 text-ink-muted">{t("signin.enter")} <strong className="text-ink">{email}</strong>.</p>
      <div className="grid grid-cols-6 gap-2" role="group" aria-label={t("signin.codeGroup")}>
        {digits.map((d, i) => (
          <input key={i} ref={(el) => { boxes.current[i] = el; }} aria-label={t("signin.digit", { n: i + 1 })} value={d} inputMode="numeric" autoComplete={i === 0 ? "one-time-code" : "off"}
            autoFocus={i === 0} maxLength={i === 0 ? 6 : 1}
            onChange={(e) => put(i, e.target.value)}
            onPaste={(e) => { e.preventDefault(); put(i, e.clipboardData.getData("text")); }}
            onKeyDown={(e) => { if (e.key === "Backspace" && !d && i > 0) boxes.current[i - 1]?.focus(); }}
            className="h-14 w-full border-0 text-center font-mono text-[24px] font-bold"
            style={{ borderRadius: 12, background: "var(--surface)", boxShadow: wrong ? "inset 0 0 0 2px var(--expired)" : "inset 0 0 0 1.5px var(--line-control)" }}
            onFocus={(e) => { e.currentTarget.select(); if (!wrong) e.currentTarget.style.boxShadow = "inset 0 0 0 2px var(--ink)"; }}
            onBlur={(e) => { if (!wrong) e.currentTarget.style.boxShadow = "inset 0 0 0 1.5px var(--line-control)"; }} />
        ))}
      </div>
      {wrong && <div className="body-s flex items-center gap-2 font-semibold text-expired" role="alert"><Warning size={18} />{wrong}</div>}
      <button className="nd-btn nd-btn--primary nd-btn--block" type="submit" disabled={!full || busy}>{busy && <Spinner />}{t("signin.go")}</button>
      <button type="button" onClick={resend} className="body-s cursor-pointer border-0 bg-transparent text-center font-semibold">
        {resent ? t("signin.resent") : t("signin.resend")}
      </button>
    </form>
  );
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return <span id={id} className="body-s flex items-center gap-2 font-semibold text-changes"><Warning size={16} />{children}</span>;
}
