// The language picker: the interface and everything Nodd writes for the agency follow it.
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { LANGS, setLang, useT, type Lang } from "../i18n";

export function LangPicker({ dark = false, signedIn = true }: { dark?: boolean; signedIn?: boolean }) {
  const { lang, t } = useT(), qc = useQueryClient();
  const pick = async (l: string) => {
    if (l !== "en" && l !== "ro") return;
    setLang(l as Lang);
    if (signedIn) { await api("PUT", "/me", { lang: l }).catch(() => {}); qc.invalidateQueries(); }
  };
  return (
    <ToggleGroup.Root type="single" value={lang} onValueChange={pick} aria-label={t("lang.label")}
      className="inline-flex h-9 items-center gap-0.5 rounded-pill p-0.5" style={{ background: dark ? "var(--surface-dark-raised)" : "var(--surface-sunk)" }}>
      {LANGS.map((l) => (
        <ToggleGroup.Item key={l.id} value={l.id} aria-label={l.label} title={l.label}
          className="caption h-8 min-w-9 cursor-pointer rounded-pill border-0 px-2.5 font-bold uppercase transition-colors"
          style={lang === l.id ? { background: dark ? "var(--ink-inverse)" : "var(--surface)", color: "var(--ink)" } : { background: "transparent", color: dark ? "var(--ink-inverse-muted)" : "var(--ink-muted)" }}>
          {l.id}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
