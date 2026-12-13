// English for notifications in both apps: the creator's settings (c.ns.*), the agency's bell and user menu (nt.*).
// The push messages themselves are written on the server (server/notify.js), in the person's language.
import type { Dict } from "./en";

export const pushEn: Dict = {
  // creator app · Settings · Notifications
  "c.ns.title": "Notifications", "c.ns.device": "On this phone",
  "c.ns.devOn": "On: we'll tell you when something waits for you", "c.ns.devOff": "Off", "c.ns.devDenied": "Blocked in your phone's settings",
  "c.ns.devIos": "Needs Nodd on your Home Screen", "c.ns.devNone": "This browser can't show notifications",
  "c.ns.iosHelp": "On iPhone, notifications work only in the Nodd app on your Home Screen. Add it, open Nodd from there, and turn them on here.",
  "c.ns.howInstall": "How to add Nodd", "c.ns.deniedHelp": "Your phone blocks Nodd's notifications. To allow them, open your phone's Settings, find Nodd (or your browser), then Notifications.",
  "c.ns.error": "That didn't work. Try again in a moment.",
  "c.ns.what": "Tell me about", "c.ns.pause": "Pause all", "c.ns.pauseHint": "Nothing is pushed; you still see it all here and in Approvals",
  "c.ns.g.invites": "Campaign invites", "c.ns.g.invites.hint": "A brand invites you, and reminders from your agency",
  "c.ns.g.scripts": "Scripts", "c.ns.g.scripts.hint": "Scripts to approve, and revised ones",
  "c.ns.g.videos": "Videos", "c.ns.g.videos.hint": "A video waits for your yes",
  "c.ns.g.twin": "Your twin", "c.ns.g.twin.hint": "Your twin, a new look or your voice is ready",
  "c.ns.recent": "Recent", "c.ns.none": "Nothing yet. What we tell you shows up here too.", "c.ns.unread": "New",
  // creator app · C1.13–C1.15 (new lines)
  "c.no.iosFirst": "On iPhone, notifications work once Nodd is on your Home Screen.",
  "c.no.offNoPush": "This browser can't show notifications. Everything that waits for you is in Approvals when you open Nodd.",
  // agency app · the bell and the user menu
  "nt.bell": "Notifications", "nt.bellUnread": { one: "Notifications: {n} new", other: "Notifications: {n} new" },
  "nt.title": "Notifications", "nt.readAll": "Mark all read", "nt.empty": "Nothing yet. What Nodd tells you shows up here.",
  "nt.menu": "Your account and notifications", "nt.signedInAs": "Signed in as",
  "nt.device": "On this device", "nt.devOn": "On", "nt.devOff": "Off", "nt.devDenied": "Blocked in this browser", "nt.devIos": "Needs Nodd on the Home Screen", "nt.devNone": "Not available in this browser",
  "nt.turnOn": "Turn on notifications", "nt.turnOff": "Turn off on this device",
  "nt.deniedHelp": "This browser blocks Nodd's notifications. Allow them in the site settings (the icon left of the address), then try again.",
  "nt.iosHelp": "On iPhone and iPad, add Nodd to the Home Screen (Share, then Add to Home Screen), open it from there, and turn notifications on here.",
  "nt.noneHelp": "This browser can't show notifications. Everything still shows in the bell.",
  "nt.error": "That didn't work. Try again in a moment.",
  "nt.pause": "Pause all", "nt.pauseHint": "Nothing is pushed; the bell still shows everything",
  "nt.g.answers": "Creators' answers", "nt.g.answers.hint": "Invites accepted or declined, scripts and videos approved or sent back",
  "nt.g.videos": "Videos", "nt.g.videos.hint": "Ready to check, or stopped and waiting for a decision",
  "nt.g.scripts": "Scripts", "nt.g.scripts.hint": "Finished writing, or stopped",
  "nt.g.roster": "Roster", "nt.g.roster.hint": "TikTok readings and twins finished",
  "push.err.endpoint": "That isn't a push subscription.", "push.err.keys": "That isn't a push subscription.",
};
