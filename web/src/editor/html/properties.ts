// Adopted from Razvan's "nodd room" (his browser video editor, 2026-12), file src/overlays/properties.ts; his comments kept as he wrote them (Romanian); types from ../types.
// @property (variabile CSS animabile, ex. contoare) e ignorat de browser în shadow DOM, unde stau animațiile.
// Le mutăm la nivelul documentului (o singură dată pe nume), ca numerele să urce treptat, nu dintr-odată.

/** Blocurile @property dintr-un HTML / CSS. */
export function extractPropertyRules(source: string): { name: string; rule: string }[] {
  const out: { name: string; rule: string }[] = [];
  for (const m of source.matchAll(/@property\s+(--[A-Za-z0-9_-]+)\s*\{[^{}]*\}/g)) out.push({ name: m[1], rule: m[0] });
  return out;
}

/** Înregistrează regulile în documentul dat (preview sau pagina de export). */
export function registerPropertyRules(doc: Document, source: string) {
  const rules = extractPropertyRules(source);
  if (!rules.length) return;
  let style = doc.getElementById('overlay-properties') as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement('style');
    style.id = 'overlay-properties';
    doc.head.appendChild(style);
  }
  const have = new Set((style.textContent ?? '').match(/@property\s+--[A-Za-z0-9_-]+/g)?.map((x) => x.replace(/@property\s+/, '')) ?? []);
  const add = rules.filter((r) => !have.has(r.name)).map((r) => r.rule);
  if (add.length) style.textContent = (style.textContent ?? '') + '\n' + add.join('\n');
}
