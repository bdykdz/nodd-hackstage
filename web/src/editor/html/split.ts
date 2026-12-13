// Adopted from Razvan's "nodd room" (his browser video editor, 2026-12), file src/overlays/split.ts; his comments kept as he wrote them (Romanian); types from ../types.
// Text împărțit pe litere / cuvinte pentru animații pe rând, dintr-un singur parametru editabil:
// <span data-param="title" data-split="chars"></span> → fiecare literă devine <span class="ch" style="--i:N">.
export function applyTextParam(el: Element, value: string) {
  const mode = el.getAttribute('data-split');
  if (mode !== 'chars' && mode !== 'words') {
    if (el.textContent !== value) el.textContent = value;
    return;
  }
  const key = `${mode}:${value}`;
  if (el.getAttribute('data-split-done') === key) return;
  const doc = el.ownerDocument;
  el.textContent = '';
  const parts = mode === 'chars' ? [...value] : value.split(/(\s+)/);
  let i = 0;
  for (const part of parts) {
    if (mode === 'words' && /^\s+$/.test(part)) {
      el.appendChild(doc.createTextNode(part));
      continue;
    }
    const span = doc.createElement('span');
    span.className = mode === 'chars' ? 'ch' : 'w';
    span.style.setProperty('--i', String(i++));
    span.style.display = 'inline-block';
    span.textContent = part === ' ' ? ' ' : part;
    el.appendChild(span);
  }
  el.setAttribute('data-split-done', key);
}
