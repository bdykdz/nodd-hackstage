// Adopted from Razvan's "nodd room" (his browser video editor, 2026-12), file src/overlays/sanitize.ts; his comments kept as he wrote them (Romanian); types from ../types.
// Cleaning an overlay's HTML: only what is safe and can be drawn frame by frame is kept.
// Runs in the browser: the editor's preview and the export's render page (both Chromium).

const BLOCKED_TAGS = new Set([
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'textarea',
  'select', 'option', 'link', 'meta', 'base', 'noscript', 'template', 'portal', 'audio', 'video', 'source', 'track', 'title',
]);
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'srcset', 'poster', 'background', 'data']);
// Doar referințe interne (#id) și imagini incluse în fișier (data:). Nimic încărcat de pe alte site-uri:
// animația rămâne de sine stătătoare, nu poate urmări pe nimeni, iar exportul nu depinde de internet.
const SAFE_URL = /^(#|data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,])/i;

function cleanCss(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, '') // fără resurse externe încărcate din CSS
    .replace(/expression\s*\(/gi, '')
    .replace(/url\(\s*(['"]?)\s*(?!data:image\/|#)[^)]*\)/gi, 'none') // url(...) extern sau javascript:
    .replace(/-moz-binding[^;]*/gi, '');
}

function cleanElement(el: Element) {
  for (const attr of [...el.attributes]) {
    const name = attr.name.toLowerCase();
    const value = attr.value.trim();
    if (name.startsWith('on')) el.removeAttribute(attr.name); // onload, onerror, onclick…
    else if (URL_ATTRS.has(name) && value && !SAFE_URL.test(value)) el.removeAttribute(attr.name);
    else if (name === 'style') el.setAttribute('style', cleanCss(value));
  }
  if (el.tagName.toLowerCase() === 'style') el.textContent = cleanCss(el.textContent ?? '');
  // <a> nu are ce căuta într-un video: păstrăm conținutul, scoatem legătura.
  if (el.tagName.toLowerCase() === 'a') el.removeAttribute('href');
}

/** Întoarce HTML sigur. Parametrii declarați în <script type="application/json" id="params"> sunt păstrați separat de `extractParamsJson`. */
export function sanitizeOverlayHtml(input: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><head></head><body>${input}</body></html>`, 'text/html');
  // <style> din <head> (fișiere HTML complete) se păstrează, mutat în corp.
  const styles = [...doc.head.querySelectorAll('style')];
  const walk = (root: Element) => {
    for (const child of [...root.children]) {
      const tag = child.tagName.toLowerCase();
      if (BLOCKED_TAGS.has(tag)) {
        child.remove();
        continue;
      }
      cleanElement(child);
      walk(child);
    }
  };
  walk(doc.body);
  for (const s of styles) cleanElement(s);
  // comentariile pot ascunde conținut condițional (IE) — le scoatem
  const it = doc.createNodeIterator(doc.body, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  for (let n = it.nextNode(); n; n = it.nextNode()) comments.push(n);
  comments.forEach((c) => c.parentNode?.removeChild(c));
  return styles.map((s) => s.outerHTML).join('') + doc.body.innerHTML;
}

/** Citește blocul JSON cu parametrii (dacă există), înainte de curățare. */
export function extractParamsJson(input: string): unknown {
  const m = input.match(/<script[^>]*type=["']application\/json["'][^>]*id=["']params["'][^>]*>([\s\S]*?)<\/script>/i)
    ?? input.match(/<script[^>]*id=["']params["'][^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}
