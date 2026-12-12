# Nodd: state

_Last updated 2026-12-12 · piece 1: talents · piece 2: avatar craft · piece 3: activations · piece 4: ideas and treatment craft_

**How films are made:** [docs/way.md](docs/way.md) (the user's text; one line changed at their request: every Claude call goes through the Anthropic API, OpenRouter is for video only). It wins over later prompts unless the user says otherwise.
**Craft notes:** [docs/craft/avatars.md](docs/craft/avatars.md) and [docs/craft/ideas.md](docs/craft/ideas.md) (both unchanged). The prompts marked "exactly" are in `server/prompts.js` word for word; the smoke test checks them against the docs. The craft notes at the end of ideas.md are saved one per file in `docs/craft/notes/`. Models open notes (avatar builder: an `open_notes` tool; treatment author: `@@READ`); notes are never pasted into instructions.

## Start it

```bash
npm install          # once; the only dependency is @anthropic-ai/sdk
npm start            # listens on http://127.0.0.1:4317 (PORT / HOST); public at PUBLIC_URL
node test/smoke.mjs  # 50 checks on a throwaway data folder; --codex <png> adds a real Codex edit (52)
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
- **What the author doesn't see:** for a version that is your edit, the message goes into the conversation the original came from, and the author is not shown your edited text (your wording has no place for it). Put it in your note if it matters. A version written from scratch has no author conversation, so it can be read but not sent.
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

## Image tools and what they cost

- **Codex CLI 0.177.1, signed in with ChatGPT.** No extra cost; it uses the plan's limits. It runs `codex exec --json --skip-git-repo-check -s read-only` from an empty folder under `.cache/codex-runs/`, with no `OPENAI_*` or other API keys in its environment and stdin closed. References are passed as `-i`. The output is read from `~/.codex/generated_images/<thread_id>/` and copied into `data/media/`. About 2 minutes per picture, 1536×1024.
- **agy (Antigravity CLI 1.5.30), for Nano Banana.** Wired in (`server/agy.js`) but **unavailable**: for the `deploy` user, `agy usage` says "Please sign in" and `~/.config/antigravity/` doesn't exist. T3's own Antigravity provider shows a Google login, but the CLI doesn't see it. Once `agy usage` answers, someone must read it, confirm a picture costs nothing extra, and record that (setting `agy.free_verified`). Only then can it be chosen. The draw call (`agy -p … --output-format stream-json`, references copied into an empty folder, the picture picked up from that folder or agy's `brain/`) is **untested**.
- **No paid image service is used**, so nothing in piece 1 needs a purchase click.

## What's shaky

- **The author has never asked a reader, or a question, by itself in testing** (three runs, all straight to `@@TREATMENT`). Readers it calls itself are tested only from seeded conversations; readers you call are tested for real.
- **The Beginnings and Treatment prompts say "In Romanian" / "Write the treatment in Romanian"** whatever the brief's language field says, because they are your exact texts.
- **The viewer's language varies** (its prompt names none): English once, Romanian once.
- **Ideas made in piece 3** (the old 4×4 run on the test copy) keep their "Uses:" DNA lines; new beginnings have none.
- **Word files (.docx) can't be uploaded yet**; text, PDF and pictures can.
- **Category comparison is literal** ("telecom" = "Telecom"). Different words for the same market rely on Claude's reading, which shows them as "possible" or "conflict".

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
