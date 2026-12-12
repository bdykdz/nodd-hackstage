# Nodd: state

_Last updated 2026-12-12 · piece 1: talents · piece 2: avatar craft · piece 3: activations · piece 4: ideas and treatment craft · piece 5: clips (OpenRouter video) · piece 6: clips to video-api.md, and the director_

**How films are made:** [docs/way.md](docs/way.md) (the user's text; one line changed at their request: every Claude call goes through the Anthropic API, OpenRouter is for video only). It wins over later prompts unless the user says otherwise.
**Craft notes:** [docs/craft/avatars.md](docs/craft/avatars.md) and [docs/craft/ideas.md](docs/craft/ideas.md) (both unchanged). The prompts marked "exactly" are in `server/prompts.js` word for word; the smoke test checks them against the docs. The craft notes at the end of ideas.md are saved one per file in `docs/craft/notes/`. Models open notes (avatar builder: an `open_notes` tool; treatment author: `@@READ`); notes are never pasted into instructions.

## Start it

```bash
npm install          # once; the only dependency is @anthropic-ai/sdk
npm start            # listens on http://127.0.0.1:4317 (PORT / HOST); public at PUBLIC_URL
node test/smoke.mjs  # 215 checks on a throwaway data folder (no Claude: NODD_NO_CLAUDE makes any call fail; nothing leaves the machine); --codex <png> adds a real Codex edit (165)
```

The public address is `PUBLIC_URL` in `.env` (now `https://nodd.bdycot.com`). Keys live in `.env` (git-ignored): `ANTHROPIC_API_KEY` (set), `OPENROUTER_API_KEY` and `ELEVENLABS_API_KEY` (empty, not used yet).
They never reach the page or Codex. All data is in `data/` (SQLite `nodd.db` and `media/`) and caches are in `.cache/`. Neither is in git.

## What works

- **Roster.** One card per talent with Avatar / DNA / Rules marks. Each missing mark says why; a withdrawn talent, or a real talent without valid consent, also says so.
- **Talent page.** Who · Avatar · DNA · Rules · History, in any order, and you can come back later.
  - **Who.** Name, account, artist or creator, category; real or synthetic.
    - **Synthetic** is recorded as invented (`invented_note`).
    - **Real** requires the "I hold the image rights" tick and a consent record (who, for what, providers, until). Until then Avatar, DNA and Rules are locked, on the server too.
    - **Expired or revoked consent** blocks again and shows as ENDED.
    - **Provider check.** Before any picture of a real talent goes to Claude or Codex, the server checks that an active consent names that provider.
  - **Avatar.**
    - **Life:** write it yourself, or give a brief so Claude Opus 5.5 proposes N invented talents, and you pick one.
    - **Prompt:** Claude writes the image prompt from the life and an editable layout (character sheet by default). You can edit the prompt before it is sent verbatim.
    - **Drawing:** Codex draws N candidates. "Keep everything exactly as it is; change only…" edits make a child version.
    - **Uploads** are supported (for real talents only with consent).
    - The no-prettify line is on by default and can be switched off.
    - Every picture is a new file, write-once, with its SHA-256 stored. A changed file is refused when served, chosen, used as a reference or sent to a model.
  - **DNA.** Four lists. Claude proposes lines (it sees the chosen picture); you confirm, edit or delete each. Deleted lines are kept and Claude is told not to repropose them.
  - **Rules.** Banned topics and brands, exclusivities with an ACTIVE/ENDED badge, consent level 1–3, who approves clips. For a synthetic talent the approver is a person on our team.
  - **History.** Event log (renames, picks, consents, edits…), background jobs, Claude spend for this talent.
  - **Rename / withdraw / reinstate.** Nothing is deleted; pictures and history stay.
- **Dates.** Every Claude and Codex call gets today's date. Exclusivities and consents dated before today reach the model as "ENDED on …, no longer in force".
- **Background jobs.** Stored in SQLite: 3 Claude jobs and 2 Codex jobs at a time. A job left running when the server stopped is re-queued at start (tested by killing the server during a DNA proposal).
- **Costs.**
  - **Claude:** each call goes to the `costs` table (Opus 5.5 at $4 in / $20 out per MTok, thinking counted as output). The header shows the total and today's spend. Piece 1 so far: about $0.11.
  - **Codex:** runs are logged at $0.
  - **Refusal fallback:** server-side fallback is on, so if Opus declines, Anthropic's default fallback model answers and is billed at its own rate.

## Avatar builder (piece 2, from docs/craft/avatars.md)

- **Proposals:** two or three short lives; you pick. Claude can open the avatar note (it did, in testing).
- **1 · Face candidates:** Claude writes a face prompt from the life (two versions by default); you pick by eye.
- **2 · Character sheet:** your exact sheet prompt (`server/prompts.js`). Claude fills only the [brackets], looking at the picked face; with no face, it works from the life alone. You can edit the result before drawing.
- **Edits:** your exact edit shape. Keep list (default `faces, clothes, hair, background, layout, everything else visible`), one to three changes, optional "close-up only", optional "must be nowhere". It says "Edit this character sheet." for sheets and "Edit this picture." for anything else.
- **Look before keeping:** tick versions, then "Compare side by side" at full size.
- **Records:** each version keeps its prompt, references, hash, kind (face / sheet / picture / uploaded) and the tool that drew it.
- **Tool choice:** per draw or edit, Codex, Nano Banana or "whichever is free". "Whichever is free" tries Codex first; if Codex is out of quota it uses Nano Banana and says so on the picture. With a named tool, an out-of-quota or unavailable error says so and the failed tile offers "Retry with the other one".

## Activations (piece 3)

- **Brands:** name, category, products, restrictions (Brands page). Each brief version keeps a snapshot of the brand as it was.
- **New activation:** a brand plus one talent, or two for a crossover. Only usable talents can be ticked; the others show why.
- **Brief:** pasted and stored **exactly as typed**, with REQUIRED / ALLOWED / NOT TO BE CLAIMED, one item per line, also exactly as typed. "Ask Claude to split" proposes the three lists quoted from the brief; anything not found word for word in the brief is marked. Every save is a new brief version.
- **Rule check:** runs on every brief version.
  - **Plain comparisons:** a banned brand name, or an unended exclusivity in the same category with another brand, **stops** it. An exclusivity with no category is shown for you to decide. Ended and same-brand exclusivities are shown as information.
  - **Claude (effort medium):** reads the brief for banned topics and brands, and for exclusivities in the same market under another name. "Conflict" stops it; "possible" is shown for you to decide.
  - **Staleness:** the check goes stale if the brief, the brand, the rules or the date change; ideas and treatments then wait for "Check again".
- **Your own treatment:** write one, or edit any version; every save is a new version. Each treatment shows whether every REQUIRED item appears in it word for word.

## Ideas and treatment (piece 4, from docs/craft/ideas.md)

- **The brief, passed on:** every model in the chain gets `{"brief","required","allowed","notToClaim","language","lengthS","assumed"}`, reworded by no one. Language (default Romanian), length in seconds (empty: the idea decides) and ASSUMED are new brief fields. The talent goes in whole: life, confirmed DNA, dated rules, consent, and the avatar picture when consent allows.
- **Beginnings:** your exact system prompt, plain text. The user message is "THE BRIEF", an empty line, the brief, then the talent. **Three independent calls at once**; each reply is split on lines that are only `---`; the pieces are put together, shuffled and shown as cards. "Ask for more" runs another three. A tick gives one of the three (at random) your starting-point sentence, with a thing picked at random from your eight and my ten of the same kind (`server/prompts.js`). The run line says which thing was used, not which call.
- **Treatment:** your exact system prompt, as a conversation. The user message is the brief, the talent, then "THE ONE TO MAKE" / "Of many early notes for this, somebody stopped at this one:" / the beginning word for word (left out when going straight from the brief). The loop follows the last `@@` line:
  - `@@TREATMENT` stores what follows as a new treatment version and stops;
  - `@@QUESTIONS` stops and shows them, with an answer box; the answer goes back into the same conversation;
  - `@@MORE` gets "Go on.";
  - `@@READ` gets that craft note (titles listed in the first message);
  - no move, or more than one, gets asked which move it is.
  - **Limit:** twelve replies per run. Before the twelfth, it is asked to finish. If it still hasn't, the conversation shows "stopped after twelve replies" with a box to tell it to go on.
- **Readers, each in a fresh conversation, with your exact prompts:** the critic (brief + draft), the cold viewer (one call copies out what is seen and heard; a new conversation gets only that copy), and the colleague (brief + ideas). What they say goes back to the author after your exact sentence "It's your film. Take what's right…".
- **Automatic first round:** after the author's first `@@TREATMENT` in a conversation, that version is saved, then the critic and the cold viewer read it once, automatically, and both go back. The author's answer becomes a new version beside it ("answering readers on vN"). Tested on the copy: v10, then both readers, then v11 (≈ $0.29 author + $0.15 readers).
- **Readers you call yourself (later rounds):** under any treatment version, run the critic, the cold viewer or both. Tick at most one of each, optionally add a note, and "Send to the author".
- **The message back** is your exact wording (`readersMessage` in `server/prompts.js`, checked by the smoke test): "Two people read it." / "One person read it.", then "A COLLEAGUE, who has the brief:" and/or "A VIEWER, told only what would be seen and heard:", then "A NOTE FROM ME:", then "It's your film. … Then end with @@TREATMENT and the whole treatment as it now stands." With only a note, it is the note and that last paragraph.
- **Versions you edited:** the message goes into the conversation the original came from. It starts with "The version they read (I edited it since you handed it over):" and your full edited text, then the rest as above. A version written from scratch has no author conversation, so it can be read but not sent.
- **Restarts:** a version is saved once per author message, so a restart mid-round can't save it twice.
- **On the page:** each treatment conversation shows its status, cost, what the author was given, every reply with its move, what each reader said (and the viewer's copy), and what the author did next.
- **Stored:** every message sent and received (`conversations`, `messages`), each with its cost in the ledger. Pictures and PDFs are stored as references and hash- and consent-checked again whenever they're sent. A treatment run interrupted by a restart carries on from its stored messages (tested).
- **Additions after the talent:** the brand (name, category, products, restrictions), your wishes and your files are added after the talent when present. The ideas doc doesn't mention them; I kept them because piece 3 asked that ideas and treatments read them.
- **Dates:** the date reaches the author and beginnings through the talent block ("Today's date: …"). The critic and colleague get it as the first line of their message. The viewer's copy call gets it as a one-line system prompt. **The cold viewer's second call gets no date**: the doc says it is given only the copy.
- **Tested** on the copy of the database (Casa Mezelului, Tudor):
  - three calls gave 50 beginnings for ≈ $0.28 (one call had "a proverb taken literally");
  - a treatment from a beginning was handed over in one reply (≈ $0.15), and one straight from the brief also in one reply (≈ $0.20).
  - The author didn't call a reader by itself in these runs. So I seeded, in the test copy only, four conversations whose last author message asked for the viewer, the critic, the colleague and a note. All four readers and the author's next replies were real calls, and each ended in `@@TREATMENT`. After the viewer, the author kept the belt and the glance and changed the ending (≈ $0.24).
- **Tested** on a copy of the database, with Tudor's DNA confirmed and rules set in the copy only:
  - a telecom brand was stopped by a telecom exclusivity;
  - a betting contest hidden in the brief was stopped as a banned topic;
  - a food brief came out clear, then gave 16 beginnings and a treatment containing both required items.
  - The run cost about $0.43 of Claude.

## Clips (OpenRouter video, built to docs/craft/video-api.md)

- **Defaults, not requirements:** 720p, 9:16, sound on, no seed, take 1. docs/way.md now says so (your change). Any card, and any film (its settings on the activation), can change them within the model's limits.
- **Clips page:** prompt (sent exactly as typed), model, resolution, seconds, shape, sound, seed, take, and reference pictures clicked in the order the model gets them.
- **Models:** `google/gemini-omni-1.2-flash` (3–15 s, 360p/720p/1080p/4K, 16:9 or 9:16, always with sound, $0.0695/s at 720p, $0.1043/s at 1080p) and `bytedance/seedance-2.5` (4–30 s, 480p/720p/1080p, six shapes, sound on or off, tokens = width × height × seconds × 24 / 1024 at $10.70 per million, $11.70 at 1080p, so 720p 9:16 is $0.2311/s and 15 s cost $3.47). Limits and prices are read live from `GET /api/v1/videos/models` (re-checked 2026-12-12: unchanged since the morning).
- **Pictures are references only** (`input_references`, in the listed order; never `frame_images`), converted once from PNG to JPEG quality 96 with Pillow (`.cache/py`), stored write-once in `data/media/sent/` with their own hash and refused if changed. Picture limits from video-api.md: Omni 6, Seedance 30. Omni gets no provider option (see "What's shaky").
- **The card** shows the full prompt, the pictures as thumbnails in order, the settings, the exact JSON body (each picture replaced by its name, size and sha256), the arithmetic, the **maximum** (estimate + 20%, rounded up to the cent), the cap line and the **approval code**: a hash of the address, the model, the exact body (with the real picture bytes), the maximum and the take. The click must bring the code back; before sending, the body is rebuilt and must hash the same.
- **Withdraw:** an unsent card can be withdrawn ("Withdraw" on the card). It stays listed as "withdrawn: never sent", can't be approved, and its public audio copy is closed.
- **Takes:** a request is recorded by its body hash and take. The same body and take can't be carded or bought twice; another take needs its own number, card and click.
- **Under one lock** (`BEGIN IMMEDIATE`): the cap is checked, the card's maximum is written into the ledger as spent, the card becomes approved. Two clicks at once can't both pass the cap (tested).
- **Sent at most once, never retried.** The exact bytes sent are kept next to the clip as `<clip>.request.json` (pictures replaced by name, size and sha256). A 4xx refusal releases the hold (not billed). A timeout, a 5xx, no id, or a restart while sending: **counted as bought**, held at the maximum, never sent again.
- **The real price** comes from OpenRouter's generation record (`GET /api/v1/generation?id=…`, free; checked on the first real clip: $0.069516), else from the poll's `usage.cost`. A failure or unclear answer without a price **stays held at its maximum** until the record has a price ("Read OpenRouter's record") or you settle it by hand ("Settle at $…").
- **Polling** starts at 15 s and grows by half each time, to at most a minute; it resumes after a restart.
- **Account (free reads):** the Clips page shows the key's usage and limit (`/api/v1/key`) and the account's credits (`/api/v1/credits`).
- **Faces:** a talent's picture is sent only if an active consent names OpenRouter, checked again at the click and at sending. A refusal about a real person or face stops with "The provider refused a face"; nothing is worked around.
- **What arrived:** each film is saved write-once with its hash, served with byte ranges, and checked with ffprobe next to what the card asked for.
- **Test mode:** a separate fake transport returns `test/fixtures/test-clip.mp4` and can play out each outcome (film arrives, timeout, server error, no id, face refused, job fails with a $0 record, job fails with no price anywhere, and "a made-up 9:16 film arrives": `.cache/stand-in.mp4`, made by `python3 -I test/make-stand-in.py .cache/py .cache/stand-in.mp4`). Test clips never touch the cap or the ledger. The smoke test also routes real cards to the fake transport (only when both `NODD_FAKE_OPENROUTER` and the test model list are set), so the hold, the record and settling are tested without anything leaving the machine.
- **Audio references (Seedance 2.5 only: the model list says audio input):** upload an mp3, wav or m4a (≤ 20 MB) on the Clips page; it is kept write-once with its hash at `data/media/audio/` and playable at `/audio/<id>`. OpenRouter takes audio only as a public https URL, so a card with audio gets a **public copy** at `/pub/<43-char random token>/<file>` (`data/pub/`). It is served only while that one request is being sent or running (or for an hour after sending if its state is unknown), every fetch is logged (time, IP, user agent) and shown on the card, and the copy is deleted as soon as the request ends (checked every 30 s and after each send/poll). Approving refuses if the copy is gone or changed. The send key uses the audio's hash, not the token. **Needs a Cloudflare Access Bypass rule for `nodd.bdycot.com/pub/*`**; until then Access answers 302 and Seedance can't fetch it.
- **Changing a film's voice (`POST /api/clips/:id/voice-change-cards`):** a voice card with two ElevenLabs calls, each once: isolation of the film's sound (ElevenLabs refuses under 4.6 s, so `pad_s` adds silence at the end), then the Voice Changer (`eleven_voice_changer_v2`; there is no v4 voice changer) with the talent's voice. The first real one (vc_928856f9b6fc) used 112 (56 + 56, stated) and kept the timing to the sample. Laying it back over the room sound was done with `server/line.py` by hand: `data/clips/versions/clip_761851c2b55c.voice-tudor-v1.mp4` (+ .json, before/after .png); the film is unchanged.
- **Local voice for free:** Piper TTS (`.cache/tts`, voice `.cache/tts-voices/ro_RO-mihai-medium.onnx`): `echo "text" | PYTHONPATH=.cache/tts python3 -m piper -m .cache/tts-voices/ro_RO-mihai-medium.onnx -f out.wav`. One male Romanian voice, a little flat.
- **Comparing sound:** `python3 -I test/compare-audio.py .cache/py <ours.mp3> <clip.mp4> <out.png>` prints both ffprobes, the best-aligned correlation and offset, the beats of each, and draws both waveforms.
- **Bought so far:** one real clip, by your click: Omni 360p 3 s 9:16, $0.069516 (generation record), cap $1.

- **What the voice test taught us (2026-12-12), built in:**
  - **Faces for Seedance** (`faceProblems` in `server/clips.js`): a picture of kind face, sheet or crop, or a film's avatar, must be a Seedream picture bought here from text only (tool seedream, source openrouter, JPEG, sent byte for byte). Otherwise a Seedance card is refused when made and again at approval, and the director is told in its dry run. Pictures without a face (free, upload) aren't checked. The Clips page has a form for the Seedream picture card (text only; nothing bought until approved).
  - **No voice files with film requests:** `makeCard` and the director's card refuse them; a card made earlier with one is refused at approval. Audio files are still kept for recordings (`/api/clips/audio`).
  - **Time for lines:** both director openings (film and one card) carry `LINES_FACT`: no voice file; each line replaced afterwards with the talent's own v4 reading on the mouth; about 5.3–5.5 syllables a second measured; the model gave lines two thirds to three quarters of that; so clearly more time than a natural reading, clear pauses, and TIME says how long each line lasts. The shape note's TIME part and the notes Time and Spoken Romanian say the same.
  - **Mouths from frames:** `GET /api/activations/:id/mouth/:source/:sid?at=&before=&after=` gives every frame around a moment as one picture with times (Replace a spoken line → “Frames of the mouth”). The recording's place is now to 0.01 s. The how-to is in docs/craft/editing.md, “Laying a reading on a mouth”.

- **The voice test's result (2026-12-12):** `clip_761851c2b55c` has `voice-tudor-v2` marked as its chosen version (`POST /api/clips/:id/chosen-version`, a version in `data/clips/versions` checked against the sha256 in its .json; played on the clip card from `/clips/:id/chosen`). The film itself is unchanged. Tudor's avatar is now the Seedream sheet `img_13adddaebd17`, clothes included; the look lines of his DNA that described the old Codex man were replaced (kept as deleted) by six lines describing this man, all proposed.

- **Seedream editing its own picture (`edit_of` on `POST /api/talents/:id/image-cards`):** the one route not yet tried for a film's own clothes. Only a Seedream picture bought here (JPEG, as returned) of the same talent can be the reference; its exact bytes go in `input_references` (the card shows it by name, size and hash; the hash is checked at the click and at sending). Price: the picture out at the highest rate plus $0.008 for the picture in. The result is saved as returned, with `parent_id` the picture it was edited from. First card: `imc_992f81f21e07` made `img_413c07ccf1d0` (Tudor's sheet in a dark suit, $0.043). **Seedance refused it** (`clip_cdec884f90e2`, 4 s 480p, refused_face, $0): "may contain real person… generate it with seedream… then send that image unmodified". So the face rule now refuses Seedream edits too (only text-only Seedream faces pass); the talent keeps his text-only sheet and a film's clothes are asked for in the prompt.

- **One card, several pictures (`count` 1–4 on an image card):** Seedream makes one picture a request (`n` 1–1), so the same exact body is sent `count` times, each once, in order, under one click; the maximum covers all of them and the approval code includes the count. A refusal before any picture stops the rest (not billed); an unclear answer counts the card as bought. Every picture is saved as returned.
- **New plan for Tudor (2026-12-12): a neutral avatar plus a wardrobe pack per film.** Card `imc_1a8948f3cacb`: 3 text-only Seedream sheets in neutral clothes (grey t-shirt, dark jeans, nothing round the neck), not approved. The one chosen becomes his face for good; Bought ($0.105): `img_d0da890f9a2b`, `img_8e4739e701a9`, `img_10c9e92c3e11`; **chosen: `img_8e4739e701a9`, Tudor's avatar for good**; his look lines rewritten for this man (proposed). Wardrobe picture: the suit on a headless dummy, Codex, `img_aa224b9cda67`. Test card `clip_a6c01a55fa90` (4 s 480p, Image 1 the sheet, Image 2 the suit, no voice file), written by the director, not sent.

## Voices (ElevenLabs) and replacing a spoken line

- **Free reads** (no card): the Romanian models with their character cost, the account's voices, and the account's count (Creator: 160,100 a period). Key in `.env` as `ELEVENLABS_API_KEY`.
- **Money rule, as for video:** a voice card shows the exact requests (`xi-api-key` never shown) and the most characters they can use; your click approves that card only; each request is sent once, in order, never retried; an unclear answer counts as used (held at the card's maximum, "settle by hand" from the account's history). Everything comes out of a **character allowance you set** (Editing → Voices). The account's count is read before and after, so the card shows what was really used. Test cards use the local Piper voice; nothing leaves the machine.
- **Readings of a line:** several readings (1–6) of the same text, no seed, mp3 44.1 kHz 192 kbps, `language_code: "ro"` (not sent to multilingual v2, which refuses it). Default model eleven_v3. Each reading becomes a sound file in the activation.
- **A talent's voice** (talent → Rules → Voice), every change a new version: a voice already in the account, or **made here from a recording**: trimmed and encoded here (mp3 192 kbps, hashed), optionally isolated by ElevenLabs (1,000 characters a minute; the card holds whole minutes), then an instant clone (`/v1/voices/add`, named; ElevenLabs documents no charge, one voice slot). A real person's voice needs their written consent (who, the document, until when), checked at the card, the click and sending; a real talent also needs a consent record naming ElevenLabs. "Its terms allow advertising" is your tick with who confirmed it. The talent's lines are always read in their voice when it may be used; if it may not, the card is refused (no silent swap). A voice made by a test card is never used for a real one.
- **Replace a spoken line** (Editing): mark the stretch on the waveform; either remove it and fill with the quietest 0.4 s of background within 3 s (played forward and back), or (over music or noise) lower only 150–4000 Hz by N dB. Several lines can go in one run (“Keep this line and mark another”), each in its own stretch with its own recording, place, speed-up and, if measured from the frames, where the mouth closes (the version says how far each reading ends from it); in fill mode all of them get the same room sound (one 0.4 s of background outside all the stretches). Each recording can be sped up 0–10% with the pitch unchanged (ffmpeg rubberband, formants kept); the speed-up is in the version's name and report. Each recording is placed to 0.01 s, matched to the original's speech level (speech band, loudest moments) plus your dB, optional room echo (decaying noise, dB under the voice, decay). 10 ms edges inside the stretch. Every sample outside the stretch is checked equal before encoding; the picture is copied (md5 checked); after AAC 256 kbps the difference outside is measured (about −45 dB under the sound in tests). New clip with a before/after picture; the original stays. `server/line.py`, `server/linefix.js`, `server/voice.js`.

## The picture preparer (docs/craft/pictures.md; `server/pictures.js`)

- **Your doc, unchanged,** in `docs/craft/pictures.md`; the system prompt is `PICTURES_SYSTEM` in `server/prompts.js`, exactly (the smoke test compares it with the doc), with [N] (the video model's picture limit, 30 for Seedance 2.5) and [M] (the allowance) filled in when it is sent. The 15 craft notes at the end are one file each in `docs/craft/picture-notes/`; the "##" sections of `docs/craft/avatars.md` open by their titles too (read live from that file, not copied). `@@READ` opens one by title.
- **The opening:** today's date, the treatment verbatim, REQUIRED exactly, each talent (who they are, DNA confirmed and proposed) with their first sheet shown as the picture `<name>-sheet`, the client's own pictures (image files uploaded to the activation) shown under their file names, the video model's id, and the note titles. `GET /api/activations/:id/pictures/preview` shows it and the filled-in system prompt without calling Claude.
- **The loop (at most 24 replies):** `@@MAKE name` / `from: …` / the prompt goes to Codex as a background draw job (two at a time in the Codex lane), from the named pictures (a given one, a version like `kitchen-2`, or a name, meaning its latest version; a client's file is kept once as a picture so Codex can take it). It waits for all of a reply's drawings, numbers each result as a new version (`kitchen-1`, `kitchen-2`, …), and shows each at full size with its name. Past the allowance (default 16, set when you start, 0–60) a MAKE is refused and told. `@@SEE`, `@@READ`, `@@QUESTIONS` as with the director. `@@PACKAGE` JSON is kept; a file name it doesn't know is told once. A restart doesn't draw anything twice.
- **You choose (activation page → Film → Pictures for the director):** every version side by side, grouped by name, with the preparer's "for"; "Give to the director" makes it a film picture (name = the name it made, note = its "for"), marked as coming from that conversation. The package's notes reach the director with the pictures chosen from it ("WHAT THE PICTURE PREPARER ADDS"). An asset with no file can be added to "wanted and doesn't exist". You can answer its questions or steer it in your own words at any time it isn't working; steering after a hand-over reopens it (the earlier package is kept).
- **Not built yet:** uploading or drawing a picture yourself inside it (from the earlier message). **Known gap:** the system prompt says another person with a face comes from a text-only Seedream picture, but `@@MAKE` draws with Codex; such a picture passes our face check (kind "free") and Seedance would refuse it at sending ($0). Not tried yet: no activation exists in the real data.

## The director (docs/craft/director.md)

- **Your doc, unchanged,** in `docs/craft/director.md`; the system prompt is in `server/prompts.js` exactly (the smoke test compares it with the doc). The 17 craft notes are one file each in `docs/craft/director-notes/`, opened by title with `@@READ`, never pasted into instructions.
- **Film settings (activation page → Film):** video model (default Seedance 2.5), fixed seconds (empty: the director decides; a brief's length counts as fixed), shape, resolution, sound, seed (empty = the defaults), and "wanted and doesn't exist".
- **Film pictures:** chosen from the activation's talents' pictures, each with a name (no commas), your note on what it is for, one marked as the talent's avatar for this film, and a stand-in mark.
- **The opening message**, in the doc's order: today's date (the standing rule), the treatment verbatim under its title, REQUIRED exactly, the talent (who they are, and their DNA), each picture as an image with name, note and marks, what doesn't exist, the model's facts (seconds, shapes, resolutions, picture limit, sound, price a second), the note "A shape that has worked" in full under "THE SHAPE TO WRITE IN" (your addition; it stays openable by @@READ), the note titles, then what you fixed, as facts. A preview route shows it without calling Claude.
- **The loop:** moves are lines matching your pattern, each running to the next move. `@@SHOOT` settings run until the first line that isn't one; the rest is the prompt, verbatim. `sound: on` becomes true, `seconds: 15` becomes 15. Missing seconds are asked for, never defaulted; unknown picture names are rejected and named. `@@SEE` sends the pictures again; `@@READ` sends a note; `@@QUESTIONS` stops with an answer box. At `@@FILM` every request is built dry and priced, and anything real (a broken limit, a picture missing or not sendable, a fixed length or shape not kept, a script line in no prompt word for word, a required wording in no prompt, a prompt past 900 words: "The prompt for <name> is N words; the note says past about 900, cut.") is told **once**, in one message, with the prices. If it then hands over unchanged, that is accepted. At most 16 replies.
- **The shape note, told once (your decision, in docs/way.md):** for Seedance, the dry run also names the parts of “A shape that has worked” a prompt lacks: the opening paragraph, “Framing and movement are yours” (or “Framing, movement and cuts are yours…”), THE PICTURES (when there are pictures), WHAT HAPPENS, TIME (only past 8 s), SOUND, a last paragraph of what must never happen, and each Audio N by name. Handed over unchanged, it is accepted.
- **DNA:** the director gets confirmed lines and, after them, proposed lines marked “proposed and not yet confirmed by the owner”.
- **One card, no activation (Clips page, `POST /api/clips/director`):** every Seedance card is written by the director; `POST /api/clips/cards` refuses Seedance. The owner gives what they want in their words, the pictures (named Image 1, 2…) and fixed settings (seconds, shape, resolution, sound, seed, test or real). The director is given that, the talents' DNA, the pictures, how the spoken lines are made (below), the model's facts, the shape note and the note titles, and told that even a test is a short film in the same shape. Its hand-over becomes one card, not approved. `POST /api/clips/director/preview` shows what it would be given.
- **The hand-over** becomes a film: each request gets a **real card, not approved**. The prompt is editable (an edit makes a new card with a new code), with buttons for another take or a test card. Beside it: script, graphics, changes, after, doubts, and what it was told.

- **First run (2026-12-12, on the test copy `.cache/act-test`, port 4393; in the real data Tudor's DNA is still unconfirmed and his rules unset).** I invented a new brief: Firul, a braided 2 m USB-C cable at 49 lei, required „Firul. Când trebuie să meargă.” and „49 de lei”, no product photo. The treatment author wrote v2 "Tudore, îmi dai și mie puțin?" ($0.30). The director, given 3 sheets, sent only the avatar sheet and wrote one 30 s 720p 9:16 request plus @@FILM. It was told once that "49 de lei" is in no prompt, kept it in graphics and handed over unchanged ($0.29, two replies). The result is one real card, **not approved**: maximum $8.33 (estimate $6.93), over the $1 cap.

## Editing, approval, rights register (built to docs/craft/editing.md; `server/edits.js`, `server/letters.py`, `server/relabel.py`, `public/approve.html`)

- **The doc, unchanged,** is in `docs/craft/editing.md`. Its code is used as written, with a few changes, each noted here.
- **Sources:**
  - finished clips (from any activation; this activation's come first; test clips are marked TEST);
  - clips and sound files you upload (video: mp4 mov m4v webm mkv; sound: wav mp3 m4a aac flac ogg; up to 1 GB). Uploads are streamed to `data/videos/`, stored once, read-only, with their sha256, then probed;
  - clips made here: word repairs and sound put back.
- **The edit (edit.json):**
  - pieces in order, with in/out points and crop or bars;
  - film size (default 720×1280) and frame rate (default 24 fps, as in the doc's `join()`);
  - the treatment it comes from;
  - per piece, the doc's one-liners: crop for a reaction (in the clip's pixels), hold the last frame, slow down 1–2× (the UI says "a silent moment only: never stretch speech"; the sound is stretched with atempo), and gentle softening (the doc's filter, exactly);
  - per text: wording, font, size (% of height), colour, place, times, fade (default 0.2 s, as in the doc), and an optional box (dark, or solid to cover words).
  - Places: top; middle; bottom (in a vertical film just above the 80% line; otherwise the doc's `H*0.72`); a point you click on a still; or four corners you click on a still. The four-corner option warps plain words onto a sign or wall with Pillow PERSPECTIVE.
  - Every save is a new version, written as `data/edits/<edit>/v<N>.edit.json`; every export gets its own `<export>.edit.json`. Both are write-once.
- **Text** is drawn by the doc's `letters()` (`server/letters.py`), in Source Sans 3 (Bold by default; Semibold and Regular, plus Liberation, can be chosen).
  - Source Sans 3 is committed in `assets/fonts/` under the SIL Open Font License.
  - Every letter is checked against the font's missing glyph; a missing letter, or a word wider than the space, is refused.
  - Text is NFC-normalised. **Cedillas (ş ţ) are turned into commas (ș ț) on save, and the app says so.**
  - **Safe area:** in a vertical film (9:16, 4:5), texts stay out of the bottom 20% and the right 10% (TikTok and Reels buttons and caption) and out of the top 7% (5% on the left); in other shapes, 5% all round. Top, middle and bottom are placed inside it. Each text is reported as inside the safe area, outside it (by how many px), or touching the frame's edge, in the editor's still and again in the export checks. The AI label keeps its place (top left, 5%).
  - Changes to `letters()`: every missing letter is named at once, and the box option was added.
- **Joining** follows the doc's `join()`: whole frames per piece, each clip's own sound with 10 ms edges, and silence for a clip without sound. Changes:
  - a fit choice (crop or bars, always yours) replaces the fixed crop;
  - a one-frame clone pad stops a clip that ends a frame early from drifting;
  - ffprobe is used instead of reading FFmpeg's banner.
- **Overlay** follows the doc's `overlay()` (tight PNG, alpha fade in and out, `setpts=PTS+start/TB`, `eof_action=pass`). All texts go in one pass, at CRF 17.
- **"Generat cu AI":** every export has it, from the first frame, with no fade and no end. The export code adds it to every export and the render refuses an export without it. "Aprobat de [name]" goes beside it after approval.
- **The editor's still:** shows any moment of the unsaved edit as it will look (texts, label, safe-margin frame). You click on it to place a text, or its four corners.
- **Repairing words** (`server/relabel.py`): the doc's `relabel()` maths, kept as written. You choose a clip, look at a frame, drag a box around the wrong words and a still band elsewhere, and give the shot times, the clean frame, the frame where the words are fully there, the right words and a font.
  - The right words are drawn at 4×, fitted to the old words' width and shrunk with Lanczos; the result is encoded at CRF 12 with the sound copied, as a new clip. The model's clip is never changed.
  - Changes from the doc: frames stream through FFmpeg pipes (two passes) instead of all sitting in memory, and only frames inside the shot are lettered.
  - A picture of the frames around the words (before | after) comes with each repair, to look at one by one.
  - "No bright letters found…" (the doc's own refusal) is shown as it is. Tested on a made-up still shot, "Pret mic" to "Preț mic": the fade is kept and the picture outside the box is unchanged.
- **Putting sound back under the untouched picture:** a picture clip plus a sound file (or any clip with sound) and a start time. The picture is copied; the doc's md5 of the picture stream must be the same before and after, or nothing is kept. The result is a new clip.
- **Each export is checked:** size, length, frame count, sound present and not silent (volumedetect), black stretches (blackdetect), loudness (loudnorm input_* against −15 LUFS / −1.5 dBTP, shown as a working default), the label in frame 0, the brief's required lines on screen (or "may be spoken; a program can't check"), and each text against the safe margin.
  - **Stills** of the label (frame 0) and of the middle of each text moment come with every export.
- **Export** runs as a background job in its own lane, one at a time. It survives a restart and renders again from scratch. Every export is a new file (`data/exports/<id>.mp4`), write-once, with its sha256 kept, served with byte ranges and downloadable.
- **Approval:** "Send for the talent's approval" on an export makes one link per talent (a crossover gets one per talent), for the approver named in that talent's rules, at `PUBLIC_URL/a/<token>`.
  - Claude (Opus, medium effort, dated, about $0.04) first reads which confirmed DNA lines the film uses, and where. It reads the treatment, the prompts of the generated clips in the edit, and the on-screen text; it does not watch the film.
  - The phone page shows the film, the treatment and that DNA list. The approver either approves, or asks for changes in their own words; asking for changes creates a new version of the edit, carrying their words. Each link decides once.
  - When every talent's approver has approved, a new export is rendered with "Aprobat de [name]" beside the AI label. The approved film stays as it was.
- **Rights register** (one line per approval, never changed): talent, film (edit and version, export id and sha256), brand, date, approver, and which providers have seen the talent's pictures.
  - The providers are worked out from Nodd's records: Anthropic if a stored conversation or a picture-reading job carried one of their pictures; OpenAI or Google if Codex or Nano Banana drew one; OpenRouter if a real video request was sent with one. Test clips never leave the machine.
  - Lines are listed on the activation page and at `GET /api/register`.
- **Nothing is published from the app.**
- **The edit made by itself** (`server/autoedit.js`). When every shot of a director's film has a finished clip (test or real), or you click "Use this take" on a film's clip, an `auto_edit` job builds the edit from the director's hand-over and exports it. The producer button, later, calls the same step (`POST /api/films/:id/auto-edit`).
  - Claude (Opus, high effort, dated) reads the hand-over (graphics, after, script, changes, doubts), the prompts, the brief's required wordings, the safe area, and frames of the film about once a second (360 wide), but only if every talent in the film allows Anthropic to see their picture. It may open editing.md as a note. It returns the texts (graphic, exact words, times, place, size, font, box, fade), the end card's start, repairs it proposes, each part of "after" (done or not, and how), and graphics it can't lay on. About $0.25 for a 30 s film.
  - The code then checks every text is the hand-over's words exactly (a cedilla turned into a comma, spaces alike; nothing else forgiven) or a required wording, and drops and reports any other. Every required wording must be on the end card; if one isn't, it is added at the bottom (one line each) and reported. The AI label is added by the export as always.
  - A proposed repair is checked in code against the doc's conditions before it runs (`relabel.py` check mode: camera drift under 4 px on a still band it picks itself, the picture outside the words nearly unchanged, nothing passing in front of the words, light letters appearing on a darker ground between the clean frame and the last one). Claude's box is loosened until no letter touches its edge. If they hold, the repair runs and the repaired clip takes its shot's place; if not, it says why and gives the doc's way out (a box, or accept them).
  - The result is a new version of the film's edit (source "auto"), with a short readable list stored with it (clips, each text with its times, place and font and which graphic it comes from, the label, the end card, repairs, what was dropped or added, graphics not laid on, each part of "after", and Claude's cost), then a new export. The list shows on the export card. You correct anything in the editor: every change is a new version and a new export.
  - A restart doesn't ask Claude again or make a second version (the job keeps its state in `.cache/auto-edit/<job>/`). The same takes are edited once, unless the button asks again.
- **Tested on the copy (2026-12-12), the edit made by itself:** a test card (nothing bought) for the last test film, `noaptea-cablului`, with the new test outcome "a made-up 9:16 film arrives" (`test/make-stand-in.py`: 30 s, five night moments, a still dawn shot where a misspelled sign "CASA DE PATRA" fades in, a cable coil at the end). The edit came by itself: the five times at the top left under the label, the end card's two lines exactly, everything inside the safe area, both required wordings on screen; "1%" and the neutral screens not laid on (they need tracking or a drawn picture), and the sound parts of "after" not done. Claude saw the misspelled sign but proposed no repair, because nothing says what it should read. Two runs, about $0.25 each. The repair path was then run on the same film with a repair proposal I wrote by hand ("CASĂ DE PIATRĂ"; the version says so) and came out clean after the box-loosening fix (the first try left slivers of the old letters at the box's edges).
- **Tested on the copy (2026-12-12):** an uploaded test pattern, with bars and the text „acum”, exported in 9:16. It was sent for approval to Tudor's copy approver. The DNA reading cost $0.04 and found 12 lines. **Not decided.**

## Music (`server/music.js`), chosen per film at the brief

- **Why:** Seedance makes picture, voices, sounds and music in one track, and music it makes can't be taken out afterwards.
- **The choice** (panel under the brief; every change is a new version; the default is "No music in the film"):
  - no music in the film: only voices and the sounds of each place;
  - music is in the scene: someone plays or sings it in the film; an optional note says what;
  - the client's song: an uploaded file (kept once with its hash), a fragment picked by dragging across its waveform (peaks from FFmpeg, cached by hash) with a play button, an optional title and tempo, and the tick "the client confirmed the rights to the master and the composition" with who confirmed (both required).
- **Locked** once a real card for the film is approved (a video bought); with "music is in the scene" the music is then in the film for good. A card made before the choice changed can't be approved (make a new card).
- **The author** (beginnings and treatment author) gets the choice as a fact block after the brief; the brief JSON itself is unchanged. **The director** gets it among the owner's fixed facts: with no music or the client's song, every prompt must say there is no music at all; with the client's song it also gets the fragment's length and tempo (a beat every 60/BPM s) so events can land on it.
- **The one check message** says when a prompt asks for music under "no music" or "the client's song" (sentences with music words and no "no music"; quoted), or doesn't say there's no music.
- **Cards** show one line on sound: "voices and ambience, no music" or "music in the scene: …" (kept with the card as it stood).
- **The edit's music track:** a fragment, where it starts in the film, a level (dB), lowered under speech (FFmpeg sidechain compression keyed on the film's speech band), fades in and out. The automatic edit puts the client's fragment from the first frame at −10 dB with 0.5 s / 1.5 s fades, or leaves the track empty; with "music is in the scene" the track says the music is in the film and can't be removed. You slide it and change the level in the editor.
- **Two files per export:** complete, and clean (the same picture copied, md5 checked, with the film's own sound without the music added in editing), for posting where a platform sound is added. Without a music track the clean file sounds the same. With "music is in the scene" there's no clean file and the export says why.
- **The export, the approval page and the rights register** say which music: the song, the fragment, where it starts and who confirmed the rights; or "No music."; or "Music generated in the film".
- **Tested on the copy (2026-12-12), test mode, nothing bought:** a made-up tune (generated tones, recorded as such) as "the client's song", fragment 4.8–34.8 s at 100 BPM. The director's fact reads as above; the check on the old film's prompt quotes "Lăutari play a sârbă." A scene card showed "music in the scene: lăutari play a sârbă in the hall" and was refused once the choice changed. A stand-in test card came back, the automatic edit (about $0.24) put the fragment on the track, and the export made both files (same picture md5; the music audible at −29 dB mean in the quiet dawn, under the film's own sound elsewhere). The approval page shows the music; the register line needs an approver's decision, so it's tested only in the smoke test.

## Image tools and what they cost

- **Codex CLI 0.177.1, signed in with ChatGPT.** No extra cost; it uses the plan's limits. It runs `codex exec --json --skip-git-repo-check -s read-only` from an empty folder under `.cache/codex-runs/`, with no `OPENAI_*` or other API keys in its environment and stdin closed. References are passed as `-i`. The output is read from `~/.codex/generated_images/<thread_id>/` and copied into `data/media/`. About 2 minutes per picture, 1536×1024.
- **agy (Antigravity CLI 1.5.30), for Nano Banana.** Wired in (`server/agy.js`) but **unavailable**: for the `deploy` user, `agy usage` says "Please sign in" and `~/.config/antigravity/` doesn't exist. T3's own Antigravity provider shows a Google login, but the CLI doesn't see it. Once `agy usage` answers, someone must read it, confirm a picture costs nothing extra, and record that (setting `agy.free_verified`). Only then can it be chosen. The draw call (`agy -p … --output-format stream-json`, references copied into an empty folder, the picture picked up from that folder or agy's `brain/`) is **untested**.
- **Paid pictures, text only (`server/imagecards.js`):** a card for OpenRouter's images API (`POST /api/v1/images`), made with `POST /api/talents/:id/image-cards`. It shows the exact body, the price read from the model's endpoint list (maximum = the highest per-picture price + 20%, rounded up) and the cap line, and has its own approval code. It is approved and withdrawn on the Clips page under the same cap and ledger as clips, sent once, never retried; an unclear answer counts as bought. No reference picture is ever sent. The returned bytes are saved exactly as the talent's picture (with their sha256); a JPEG goes on to Seedance byte for byte, because `jpegFor` sends JPEGs as they are.

## What's shaky

- **Approval links rely on Cloudflare Access:** an approver outside the team needs to get through Access, or the link won't open for them. The token is the only check inside the app.
- **"Which providers saw the avatar"** is worked out from records that were never designed for it. Older Claude jobs that sent pictures are counted by kind (face prompt with references, sheet fill, DNA proposal), not per picture. A DNA proposal is counted even if no avatar was set at the time.
- **Mine, not the doc's:** the label in the top-left corner inside the 5% safe margin, "top" at 12% of the height (or below the 7% line), 5% on the left of a vertical film, and the 5% safe margin for other shapes. Tell me if you want them otherwise.
- **"Behind someone"** (words in the scene behind a person) isn't built: it needs a matte. Words on a sign or wall work with four corners; words arriving on a beat are just their times.
- **Word repair** needs light letters on a darker ground, a nearly still shot and a clean frame, as the doc says. It has been tested only on made-up shots, not yet on a real model clip with wrong words. The automatic repair has never been proposed by Claude in a test (the test film's sign had no known right words); its path was run with a hand-written proposal.
- **Music ducking** is keyed on the film's sound in the speech band, not on detected speech, so loud ambience or music in the clip also lowers it. The −10 dB default and the fades are mine. Tempo is only what you type; it isn't measured.
- **The music lock** counts a video as bought from your click on a real card for the film; cards made outside a director's film aren't linked to an activation and don't lock it.
- **The edit made by itself:** Claude sees about one frame a second and hears nothing, so text cuts are its estimate (it says so). The editor can't add sound, darken, cover a screen with a drawn picture or track a moving object; those parts of "after" come back as "not done". The thresholds of the repair check (18 levels outside the words, 60 around them) are mine. Long lines wrap by themselves; a number stays with the word after it (and with the one after "de"): "49 de lei", "2 metri", "30 %".

- **Omni and reference pictures:** video-api.md says to add `provider.options["google-ai-studio"].task = "reference_to_video"`. OpenRouter documents no such value (Omni's task values are generate, edit and extend, and a task that disagrees gives a 400), and its own Omni reference example sends no option. So none is sent. Untested with a real Omni clip with pictures.
- **Unconfirmed limits:** Omni's limit of 6 pictures and "two characters" aren't in OpenRouter's docs or list. Seedance's page says up to 50 reference assets; we keep your 30.
- **The director's "required wording in no prompt" check** flags required words the director rightly puts in graphics (as it did in the first run). That is your rule as written; it is told once and then accepted.

- **The author has never asked a reader, or a question, by itself in testing** (three runs, all straight to `@@TREATMENT`). Readers it calls itself are tested only from seeded conversations; readers you call are tested for real.
- **The Beginnings and Treatment prompts say "In Romanian" / "Write the treatment in Romanian"** whatever the brief's language field says, because they are your exact texts.
- **The viewer's language varies** (its prompt names none): English once, Romanian once.
- **The test clip doesn't match its card** (it's always 4 s, 640×360, unless the outcome is the 30 s 9:16 stand-in). The "What arrived" line shows the difference, which is how a real mismatch would look.
- **Ideas made in piece 3** (the old 4×4 run on the test copy) keep their "Uses:" DNA lines; new beginnings have none.
- **Word files (.docx) can't be uploaded yet**; text, PDF and pictures can.
- **Category comparison is literal** ("telecom" = "Telecom"). Different words for the same market rely on Claude's reading, which shows them as "possible" or "conflict".

- **ElevenLabs:** the response headers and the history's per-request count are undocumented, so use is measured as the account's count before/after (another use of the account at the same moment would be counted too). Whether `eleven_v4` works on text-to-speech (the docs say via Text to Dialogue) is untested; a refusal costs nothing. An instant clone from a non-Romanian recording speaking Romanian is undocumented.
- **Seedance with an audio reference is undocumented** beyond the request shape: no limits, no price change listed, nothing on whether our audio is kept or made again, or whether it follows a beat. Two test cards wait (not approved, not sent).
- **Nano Banana is built but has never drawn a picture** (agy is not signed in here).


- **A re-queued job runs again from the start.** A Claude job interrupted mid-stream is charged twice. The first, interrupted call is not in the ledger, so the cost shown can be slightly low. A Codex child process can outlive a killed server; its picture is then ignored.
- **DNA readiness rule.** "Ready" means at least one confirmed line in each of the four lists. That is my reading of your request; tell me if you want it different.
- **Concurrency limits** (2 Codex jobs at a time) are guesses; ChatGPT plan rate limits aren't known yet.
- **No login or users in the app.** It listens only on 127.0.0.1:4317. It is public at `PUBLIC_URL` (https://nodd.bdycot.com) through a Cloudflare Tunnel, and Cloudflare Access is the only gate. X-Forwarded-Proto/Host are trusted only from loopback. Browser requests that change things are refused unless they come from `PUBLIC_URL` or the local address.
- **The browser preview inside T3 is blocked** on this host (AppArmor). I checked the pages with headless Chromium from `.cache/tools/` instead.

## Demo talent

**Tudor Mărgărit** (@tudor.la.nunti), synthetic wedding DJ and producer from near Dej, now in Mănăștur, Cluj.
- Proposed by Claude from a label brief; you picked him.
- Three Codex character sheets; you picked v3 as his avatar.
- 31 DNA lines proposed by Claude, all waiting for you to confirm.
- Rules (consent level, approver) not set yet. That's why his card says DNA ✗ and Rules ✗.
