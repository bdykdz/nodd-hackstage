// Adopted from Razvan's "nodd room" (his browser video editor, 2026-12), file src/overlays/params.ts (overlayFromHtml, cssVars, overlayToHtml); his comments kept as he wrote them (Romanian); types from ../types.
// Transformă un fișier / fragment HTML într-un overlay editabil.
//
// Convenția pentru parametri (șabloane, Claude, furnizori):
//   <script type="application/json" id="params">{"color": {"label": "Culoare", "type": "color", "value": "#ff3b30"}}</script>
//   - parametrii de tip color/number devin variabile CSS: var(--color)
//   - parametrii de tip text înlocuiesc conținutul elementelor cu data-param="numele"
//   <meta name="overlay-size" content="1080x1920">   (opțional: mărimea pentru care e desenat)
//   <meta name="overlay-duration" content="3">        (opțional: durata în secunde)
// Fișierele fără convenție primesc parametri detectați automat (texte și culori).
import type { HtmlOverlay, HtmlParam } from '../types';
import { extractParamsJson, sanitizeOverlayHtml } from './sanitize';

const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/;

function validParam(p: unknown): p is HtmlParam {
  if (!p || typeof p !== 'object') return false;
  const o = p as Record<string, unknown>;
  if (o.type !== 'text' && o.type !== 'color' && o.type !== 'number') return false;
  if (typeof o.label !== 'string') return false;
  if (o.type === 'number') return typeof o.value === 'number' && Number.isFinite(o.value);
  return typeof o.value === 'string';
}

function readMeta(raw: string, name: string): string | null {
  const m = raw.match(new RegExp(`<meta[^>]*name=["']${name}["'][^>]*content=["']([^"']+)["']`, 'i'))
    ?? raw.match(new RegExp(`<meta[^>]*content=["']([^"']+)["'][^>]*name=["']${name}["']`, 'i'));
  return m ? m[1] : null;
}

/** Durata naturală a animațiilor CSS (cea mai lungă întârziere + durată), în secunde. */
export function naturalDurationSec(source: string): number | null {
  let max = 0;
  const toSec = (v: string, unit: string) => (unit === 'ms' ? parseFloat(v) / 1000 : parseFloat(v));
  for (const m of source.matchAll(/animation\s*:\s*([^;}"]+)/gi)) {
    if (/infinite/i.test(m[1])) continue;
    for (const part of m[1].split(',')) {
      const times = [...part.matchAll(/(\d*\.?\d+)(ms|s)\b/g)].map((t) => toSec(t[1], t[2]));
      if (times.length) max = Math.max(max, times[0] + (times[1] ?? 0));
    }
  }
  const durations = [...source.matchAll(/animation-duration\s*:\s*(\d*\.?\d+)(ms|s)/gi)].map((t) => toSec(t[1], t[2]));
  const delays = [...source.matchAll(/animation-delay\s*:\s*(\d*\.?\d+)(ms|s)/gi)].map((t) => toSec(t[1], t[2]));
  if (durations.length) max = Math.max(max, Math.max(...durations) + (delays.length ? Math.max(...delays) : 0));
  return max > 0 ? Math.round(max * 100) / 100 : null;
}

/** Fără convenție: textele vizibile și culorile din CSS devin parametri editabili. */
function autoParams(clean: string): { source: string; params: Record<string, HtmlParam> } {
  const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, 'text/html');
  const params: Record<string, HtmlParam> = {};
  let ti = 0;
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (ti >= 8 || ['style', 'svg'].includes(el.tagName.toLowerCase()) || el.closest('svg')) continue;
    const ownText = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
    if (!ownText || el.children.length > 0 || el.hasAttribute('data-param')) continue;
    ti++;
    const name = `text${ti}`;
    el.setAttribute('data-param', name);
    params[name] = { label: ti === 1 ? 'Text' : `Text ${ti}`, type: 'text', value: ownText };
  }
  let source = doc.body.innerHTML;
  // culorile hex din <style> → variabile CSS
  const colors = [...new Set([...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].flatMap((m) => [...m[1].matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)].map((c) => c[0].toLowerCase())))].slice(0, 6);
  colors.forEach((hex, i) => {
    const name = `color${i + 1}`;
    params[name] = { label: colors.length === 1 ? 'Culoare' : `Culoare ${i + 1}`, type: 'color', value: hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex };
    source = source.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, (block) => block.replace(new RegExp(hex.replace('#', '#'), 'gi'), `var(--${name})`));
  });
  return { source, params };
}

export type OverlayInput = { name: string; width: number; height: number };

/** Din HTML brut (șablon, fișier importat, răspuns Claude) → overlay curățat, cu parametri. */
export function overlayFromHtml(raw: string, defaults: OverlayInput): HtmlOverlay & { durationSec: number | null } {
  const json = extractParamsJson(raw);
  const size = readMeta(raw, 'overlay-size')?.match(/^(\d{2,5})\s*[x×]\s*(\d{2,5})$/);
  const declaredDuration = Number(readMeta(raw, 'overlay-duration'));
  let source = sanitizeOverlayHtml(raw);
  let params: Record<string, HtmlParam> = {};
  if (json && typeof json === 'object') {
    for (const [k, v] of Object.entries(json as Record<string, unknown>)) if (PARAM_NAME.test(k) && validParam(v)) params[k] = { ...v };
  }
  if (!Object.keys(params).length) ({ source, params } = autoParams(source));
  return {
    source,
    params,
    speed: 1,
    width: size ? Number(size[1]) : defaults.width,
    height: size ? Number(size[2]) : defaults.height,
    name: defaults.name,
    durationSec: declaredDuration > 0 ? declaredDuration : naturalDurationSec(source),
  };
}

/** Variabilele CSS pentru parametrii de tip culoare / număr. */
/** Overlay → document HTML complet (cu mărime, durată și parametrii cu valorile actuale), ex. pentru a-l da lui Claude să-l modifice. */
export function overlayToHtml(ov: HtmlOverlay, durationSec?: number): string {
  const meta = [`<meta name="overlay-size" content="${ov.width}x${ov.height}">`];
  if (durationSec) meta.push(`<meta name="overlay-duration" content="${Math.round(durationSec * 100) / 100}">`);
  const json = JSON.stringify(ov.params).replace(/</g, '\\u003c'); // nu poate închide tag-ul <script>
  return `${meta.join('\n')}\n<script type="application/json" id="params">${json}</script>\n${ov.source}`;
}
/** Variabilele CSS pentru parametrii de tip culoare / număr. */
export function cssVars(params: Record<string, HtmlParam>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, p] of Object.entries(params)) if (p.type !== 'text') out[`--${k}`] = String(p.value);
  return out;
}
