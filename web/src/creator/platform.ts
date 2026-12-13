// Where the creator app runs: installed (standalone) or in a phone browser, and which install screen fits (C1.02 / C1.03).
// The install screen shows on any phone browser while Nodd isn't installed, until she skips it (for this visit).
export const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const ua = () => navigator.userAgent || "";
export const isIos = () => /iP(hone|ad|od)/.test(ua()) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/i.test(ua());
/** In-app browsers (Instagram, Facebook, TikTok, Gmail, Google app…): on iPhone they can't add to the Home Screen. */
export const isInApp = () => /FBAN|FBAV|FB_IAB|Instagram|Line\/|GSA\/|Twitter|LinkedInApp|TikTok|musical_ly|Bytedance|Snapchat|Pinterest|WhatsApp|GmailApp|Messenger/i.test(ua());
export const isIosSafari = () => isIos() && /Safari/.test(ua()) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser/.test(ua()) && !isInApp();
export type InstallKind = "ios" | "ios-other" | "android";
export function installKind(): InstallKind | null {
  if (isStandalone()) return null;
  if (isIos()) return isIosSafari() ? "ios" : "ios-other";
  if (isAndroid()) return "android";
  return null;
}
const SKIP = "nodd.install.skipped";
export const installSkipped = () => { try { return sessionStorage.getItem(SKIP) === "1"; } catch { return false; } };
export const skipInstall = () => { try { sessionStorage.setItem(SKIP, "1"); } catch { /* private mode */ } };
export const needsInstall = () => !!installKind() && !installSkipped();
