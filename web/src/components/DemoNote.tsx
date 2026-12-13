import { useEffect, useState } from "react";

type Demo = { demo: boolean; code?: string; creators?: string[] };

/** The jury demo only (the server's NODD_DEMO): how to sign in, shown on both sign-in pages. Renders nothing elsewhere. */
export function DemoNote({ app }: { app: "agency" | "creator" }) {
  const [d, setD] = useState<Demo | null>(null);
  useEffect(() => { fetch("/api/demo").then((r) => r.json()).then(setD).catch(() => setD(null)); }, []);
  if (!d?.demo) return null;
  return (
    <div className="rounded-2xl border border-[#2a3be0]/30 bg-[#eef0fd] px-4 py-3 text-[14px] leading-snug text-[#111]">
      <div className="mb-1 font-semibold">Demo for the jury</div>
      {app === "agency"
        ? <div>Sign in with <b>any email</b>, then the code <b className="tracking-widest">{d.code}</b>. Nothing paid is sent from this demo.</div>
        : <div>Sign in as a creator: {d.creators?.map((c, i) => <span key={c}>{i ? " or " : ""}<b>{c}</b></span>)}, code <b className="tracking-widest">{d.code}</b>.</div>}
    </div>
  );
}
