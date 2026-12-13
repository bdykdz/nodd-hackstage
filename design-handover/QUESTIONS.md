# Questions for the owner (Vlad) or the designer (Alex)

From the creator-app work, 2026-12-13. For each, the reversible choice made meanwhile.

## Owner

1. **Which providers does the creator's "hold to give consent" (C1.08) cover?** The screen names none, so the record it makes names none (`providers: []`). It unblocks the "real talent needs a consent record" gate, but no picture of her goes to any provider until a consent record names it (as today, made by the agency). Should the hold also grant the defaults (Claude, Codex, Higgsfield), with the screen saying so?
2. **Real money from the creator's tap.** As decided, her approval of a script the agency approved and sent starts its video through "Make the video" (buys within the cap, voice allowance holds). While testing, do you want that tap to make a *test* video instead (a switch in settings)? Nothing is switched tonight: it buys.
3. **Scripts on her accepting an invite.** The flow says Nodd starts writing scripts when she accepts. Tonight accepting makes her the campaign's creator and the agency still presses "Write 3 scripts" (Claude spend stays on an agency click). Start them automatically?
4. **Export: approved by both?** The export page still lists videos the agency approved; her approval is stored and shown. Should export require her yes when the creator uses the app?
5. **"Email not found" (C1.07)** tells anyone whether an email is on the roster (the design asks for it). Accept that, or answer the same either way like the agency sign-in?
6. **Agency name** on the invite ("AS at Northlight Talent"): read from the setting `agency.name`; it's empty in the real data, so the invite says just "AS invited you". What name?
7. **Who can sign in as a creator:** any real, not withdrawn talent with an email on the roster (talents.email). Synthetic talents and creators without an email are still picked at once by the agency (no invite). OK?
8. **Remind (4.01, 2.03)** is recorded; the reminder email for the invite to join is built and sent by "Remind", but campaign-invite and request emails (docs/10) aren't built. No email was sent tonight.

## Designer (Alex)

9. **Kill switch (decision 3, "ask Alex")** isn't built tonight; the My twin screen shows no control rather than a fake one.
10. **Looks:** none exist yet, so C2.05 has no "Which look instead?" picker and My twin shows the twin's sheet as a still. Fine until looks are built?
11. **Scripts aren't split** into hook / body / call to action: the author writes freely (the owner's prompt), so C2.04 shows the script as written plus the card's fields (claims on screen, product moment, look, placement, length).
12. **Revised versions (C2.06, C2.09)** are marked "v2 · revised" with a note; there's no word-level highlight of what changed yet.
