// A script as the author wrote it, shown, never rewritten: the safe markdown reader in the page's type styles.
import { Markdown, type Decorate } from "./Markdown";
export function ScriptText({ text, className = "", decorate }: { text: string; className?: string; decorate?: Decorate }) {
  return <Markdown text={text} className={className} decorate={decorate} />;
}
