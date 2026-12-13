// English for the creator app (/c) and for what the agency sees of creators (the invite, 4.01/4.02, sending scripts,
// her answers). Kept apart from en.ts so both apps' words merge cleanly; the Romanian file has the same keys.
import type { Dict } from "./en";

export const creatorEn: Dict = {
  // ----- the creator app -----
  "c.tab.label": "Nodd", "c.tab.twin": "My twin", "c.tab.approvals": "Approvals", "c.tab.rules": "Rules", "c.tab.usage": "Usage",
  "c.tab.waiting": { one: "{n} waiting", other: "{n} waiting" },
  "c.close": "Close",
  "c.reason.script.never_say": "I'd never say that", "c.reason.script.tone": "Wrong tone", "c.reason.script.salesy": "Too salesy", "c.reason.script.long": "Too long",
  "c.reason.script.look": "Wrong look", "c.reason.script.claim": "Claim feels off",
  "c.reason.video.looks_off": "Looks off", "c.reason.video.voice_off": "Voice sounds off", "c.reason.video.lipsync": "Lip-sync off", "c.reason.video.not_how": "Not how I'd say it",
  "c.reason.decline.not_my_brand": "Not my kind of brand", "c.reason.decline.clash": "Clashes with a deal", "c.reason.decline.no_time": "Not enough time", "c.reason.decline.other": "Other",

  "c.inv.over": "Your invite", "c.inv.title": "Hi {name}, let's make your twin",
  "c.inv.lead": "Nodd makes short brand videos with an AI twin of you. Nothing goes out without your yes.",
  "c.inv.by": "{by} invited you", "c.inv.byAt": "{by} at {agency} invited you", "c.inv.toDo": "to set up your twin and approve their campaigns",
  "c.inv.s1": "Put Nodd on your phone", "c.inv.s1d": "It works like an app, no App Store",
  "c.inv.s2": "Give consent, add photos and voice", "c.inv.s2d": "Your face, your outfits, one recording",
  "c.inv.s3": "Set your rules", "c.inv.s3d": "Then you approve every script and video",
  "c.inv.signAs": "You'll sign in as", "c.inv.start": "Get started",
  "c.inv.gone": "This invite doesn't work any more", "c.inv.goneSub": "Ask your agency to send you a new one.",

  "c.ins.over": "Step 1 of 3", "c.ins.iosTitle": "Add Nodd to your Home Screen", "c.ins.andTitle": "Install Nodd",
  "c.ins.lead": "Nodd works like an app. Once it's on your Home Screen, you'll sign in there.",
  "c.ins.ios1": "Tap Share in Safari's toolbar", "c.ins.ios2": "Choose Add to Home Screen", "c.ins.ios3": "Open Nodd from your Home Screen and sign in there",
  "c.ins.and1": "Tap Install Nodd and confirm", "c.ins.and2": "Open Nodd from your Home Screen and sign in",
  "c.ins.browser": "Continue in the browser", "c.ins.install": "Install Nodd", "c.ins.notNow": "Not now",

  "c.si.title": "Sign in to Nodd", "c.si.sub": "Use the email your invite came to. We'll send you a code.", "c.si.email": "Email",
  "c.si.send": "Send code", "c.si.notFound": "We don't know this email. Use the one your invite came to.",
  "c.si.check": "Check your email", "c.si.sent": "We sent a 6-digit code to", "c.si.noPassword": "No password needed.",
  "c.si.wrong": "That code isn't right. Check it, or send a new one.", "c.si.go": "Sign in",
  "c.si.didnt": "Didn't get it?", "c.si.resendIn": "Resend in {s}", "c.si.resend": "Send a new code", "c.si.newCode": "Send a new code",

  "c.con.over": "Before we make your twin",
  "c.con.p1": "Your face and voice", "c.con.p1d": "Used only for videos you approve, one by one.",
  "c.con.p2": "Your rules, always", "c.con.p2d": "Refused categories, usage limits and exclusivity are hard limits. Nobody can change them but you.",
  "c.con.p3": "Off whenever you want", "c.con.p3d": "Hold one button to switch your twin off. You don't need anyone's permission.",
  "c.con.p4": "Who makes it", "c.con.p4d": "Your photos and voice go only to the tools that make your twin and videos: Claude (Anthropic), Codex (OpenAI) and Higgsfield.",
  "c.con.hold": "Hold to give consent", "c.con.given": "Consent given", "c.con.keep": "Keep holding · recorded in your vault on {date}",

  "c.ap.title": "Approvals", "c.ap.sub": { one: "{n} waiting · soonest deadline first", other: "{n} waiting · soonest deadline first" },
  "c.ap.kind.invite": "Invite", "c.ap.kind.scripts": "Scripts", "c.ap.kind.video": "Video",
  "c.ap.inviteSub": "Up to 3 videos · {placement}", "c.ap.scriptsSub": { one: "{n} script to answer", other: "{n} scripts, each with its look" },
  "c.ap.videoSub": (v) => (Number(v.n) > 1 ? `Video ${v.key} · v${v.n} with your change` : `Video ${v.key}`),
  "c.ap.due": "Due {day}", "c.ap.revised": "Revised", "c.ap.new": "New", "c.ap.start": "Start with {brand}",
  "c.ap.swipeHint": "Swipe right to approve, left to ask for changes. Every card has the buttons too.",
  "c.ap.caught": "All caught up", "c.ap.caughtSub": { one: "Nothing waits for you. You approved {n} thing this month.", other: "Nothing waits for you. You approved {n} things this month." },

  "c.it.gone": "This isn't waiting for you any more.", "c.it.back": "Back to Approvals",
  "c.it.newInvite": "New invite", "c.it.inviteOver": "Campaign invite", "c.it.inviteTitle": { one: "{brand} wants {n} video of your twin", other: "{brand} wants {n} videos of your twin" },
  "c.it.brand": "Brand", "c.it.scope": "Scope", "c.it.upTo": { one: "Up to {n} video", other: "Up to {n} videos" }, "c.it.placement": "Placement", "c.it.due": "Due",
  "c.it.allowed": "Allowed by your rules", "c.it.allowedNoClash": "Allowed by your rules · no clash with {what}",
  "c.it.decline": "Decline", "c.it.accept": "Accept", "c.it.declineTitle": "Why not this one?", "c.it.declineGo": "Decline campaign",
  "c.it.noteOpt": "Anything else? (optional)", "c.it.agencySees": "Your agency sees your reasons.",
  "c.it.scriptOf": "Script {key} · {i} of {n}", "c.it.dueShort": "due {day}", "c.it.scriptOver": "Script {key} · what your twin will say",
  "c.it.revisedV": "v{n} · revised", "c.it.revisedNote": "This is v{n}, written after your request. Read it again before you answer.",
  "c.it.onScreen": "On screen", "c.it.product": "Product:", "c.it.reading": "Reading the details…", "c.it.yourTwin": "Your twin",
  "c.it.changes": "Request changes", "c.it.approve": "Approve", "c.it.swipe": "Swipe right to approve, left to ask for changes",
  "c.it.whatChange": "What should change?", "c.it.anythingElse": "Anything else? (optional)", "c.it.sendAgency": "Send to agency",
  "c.it.videoKey": "Video {key}", "c.it.videoV": "Video · v{n}", "c.it.madeWithTwin": "Made with your approved AI twin",
  "c.it.tapSound": "Tap for sound", "c.it.mute": "Mute", "c.it.fromScript": "From your approved script {key}",
  "c.it.testFilm": "A test film: made without buying a real video.", "c.it.lookStays": "Your look stays the same at this stage.",

  "c.tw.title": "My twin", "c.tw.sub": "Your twin, as your agency made it", "c.tw.made": { one: "Made {n} video for you this week", other: "Made {n} videos for you this week" },
  "c.tw.alt": "{name}'s twin", "c.tw.none": "Your twin isn't ready yet. Your agency is preparing it.",
  "c.tw.look": "Your twin", "c.tw.lookSub": "One picture for now · looks come later", "c.tw.consent": "Your consent",

  "c.mc.title": "Your consent", "c.mc.given": "Given on {date}", "c.mc.how": "By holding to agree, at {time}, in this app",
  "c.mc.none": "You haven't given consent in the app yet.", "c.mc.promises": "What you agreed to", "c.mc.keeps": "What Nodd keeps",
  "c.mc.photos": "Photos you gave", "c.mc.recordings": "Voice recordings", "c.mc.private": "Private to your vault and the campaigns you approve.",

  "c.ru.title": "Your rules", "c.ru.setTitle": "Set your rules", "c.ru.sub": "Hard limits for every campaign. Changes apply at once; your agency sees them, read only.",
  "c.ru.never": "Never in these ads", "c.ru.refused": "Refused: your twin never appears in these ads", "c.ru.justNow": "Refused just now", "c.ru.allowed": "Allowed",
  "c.ru.brandRefused": "Brand refused", "c.ru.toast": "{what} is refused for every campaign from now on.",
  "c.ru.limits": "Limits", "c.ru.usage": "Usage limit", "c.ru.usageSub": "Across every brand", "c.ru.perMonth": { one: "{n} video a month", other: "{n} videos a month" },
  "c.ru.noLimit": "No limit", "c.ru.excl": "Exclusivity", "c.ru.exclSub": "Competitors are ruled out", "c.ru.none": "None", "c.ru.finish": "Finish setup",
  "c.cat.Alcohol": "Alcohol", "c.cat.Gambling": "Gambling", "c.cat.Politics": "Politics", "c.cat.Fast food": "Fast food",

  "c.us.title": "My usage", "c.us.month": "This month", "c.us.of": "{n} of {limit} videos", "c.us.count": { one: "{n} video", other: "{n} videos" },
  "c.us.reset": "Resets on {day}", "c.us.near": "After your last video this month, Nodd won't match you to new briefs until {day}.",
  "c.us.every": "Every video made with your twin", "c.us.none": "No videos yet. Each one shows here once you and your agency both approve it.",

  // ----- the server's codes -----
  "c.err.notFound": "We don't know this email. Use the one your invite came to.", "c.err.wait": "Wait {s} s before asking for a new code.",
  "c.err.noInvite": "This invite link doesn't work any more. Ask your agency for a new one.", "c.err.noItem": "That isn't waiting for you.",
  "c.err.notLatest": "That isn't the version waiting for you.", "c.err.answered": "You already answered this one.", "c.err.why": "Pick what should change, or write it.",
  "c.err.category": "No such category.", "c.err.limit": "Pick a number of videos a month.", "c.err.noFile": "Not yours.",
  "c.err.inviteWaiting": "An invite for this campaign is already waiting.", "c.err.declined": "{name} declined this campaign.",
  "c.err.noEmail": "{name} needs an email on the roster first.", "c.err.sent": "The invite was already sent; remind them instead.", "c.err.notSent": "Send the invite first.",
  "c.err.remindLater": "You can remind them again 24 hours after the last time.", "c.err.noInviteWaiting": "No invite is waiting.",
  "c.err.noCreatorApp": "This creator doesn't use the creator app.", "c.err.answerAll": "Approve every script first.", "c.err.alreadySent": "Already sent.",

  // ----- what the agency sees -----
  "status.waiting": "Waiting on creator",
  "st.inviteWaiting": "Invite sent, waiting on {name}", "st.declined": "{name} declined", "st.herRequest": "{name} asked for changes", "st.waitingOn": "Waiting on {name}",
  "task.remindInvite": "Remind {name} about the invite", "task.herScript": "{name} asked for changes on Script {key}", "task.herVideo": "{name} asked for changes on Video {key}",
  "setup.invite": "Invite sent", "setup.consent": "Signs in and gives consent", "setup.twinReady": "Twin ready", "setup.rulesSet": "Sets their rules",
  // 2.07 / 2.03 the invite to join
  "ci.title": "Invite to Nodd", "ci.lead": "{first} gets this message at {email}, with a personal link to set up their twin on their phone.",
  "ci.onPhone": "What {first} does on their phone",
  "ci.s1": "Signs in with a code sent to this email", "ci.s2": "Gives consent (holding one button)", "ci.s3": "Adds photos and their voice", "ci.s4": "Sets their rules",
  "ci.copy": "Copy invite link", "ci.copied": "Copied", "ci.send": "Send invite to {first}",
  "ci.sent": "Invite sent on {date} at {time}", "ci.opened": "opened on {date}", "ci.notOpened": "not opened yet", "ci.reminded": { one: "reminded once", other: "reminded {n} times" },
  "ci.remind": "Remind {first}", "ci.remindAt": "You can remind again from {time}",
  // 4.01 / 4.02 the campaign invite
  "kv.over": "Invite", "kv.title": "Invite sent to {first}", "kv.sent": "Sent on {date} at {time}", "kv.opened": "Opened on {date} at {time}", "kv.notOpened": "Not opened yet",
  "kv.reminded": { one: "reminded once", other: "reminded {n} times" }, "kv.note": "Nothing expires: the invite waits until {first} answers or you pick someone else.",
  "kv.remind": "Remind {first}", "kv.another": "Pick another creator", "kv.sees": "What {first} sees on their phone",
  "kv.declined": "{first} declined on {date}", "kv.leftOut": "They're left out of this campaign's shortlist.", "kv.back": "Back to the shortlist",
  // the creator's side of a script (4.08–4.12)
  "cs.title": "{name}'s answer", "cs.ready": "All three are approved. Send them to {name} together.", "cs.notYet": "Approve all three scripts, then send them to {name} together.",
  "cs.goSend": "Send to {name}", "cs.waiting": "v{n} sent to {name} on {date} at {time}, waiting", "cs.opened": "opened", "cs.notOpened": "not opened yet",
  "cs.both": "v{n} approved by both", "cs.bothShort": "Approved by both", "cs.videoStarted": "{name}'s yes started its video", "cs.videoNot": "its video didn't start (see the campaign)",
  "cs.asked": "{name} asked for changes on v{n} ({date})", "cs.draft": "Draft a new version from their request", "cs.sendV": "Send v{n} to {name}",
  "cs.sendNote": "Sending a version counts as your approval of it.", "cs.herWords": "The creator asked for changes:", "cs.herNote": "Their note:",
  // 4.08 / 4.09
  "ss.crumb": "Send scripts", "ss.title": { one: "Send {n} script to {name}", other: "Send {n} scripts to {name}" }, "ss.sentTitle": "Scripts sent to {name}",
  "ss.sub": "One request: they answer each script on their phone. Each one moves on by itself; their yes starts its video.",
  "ss.noApp": "{name} doesn't use the creator app, so scripts aren't sent; their video starts from the campaign page.",
  "ss.waiting": "Sent {date} {time}", "ss.open": "Open", "ss.send": { one: "Send {n} script to {name}", other: "Send {n} scripts to {name}" },
};
