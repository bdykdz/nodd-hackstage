# Nodd: state

_Last updated 2026-12-12 · piece 1: talents · piece 2: avatar craft_

**How films are made:** [docs/way.md](docs/way.md) (the user's text; one line changed at their request: every Claude call goes through the Anthropic API, OpenRouter is for video only). It wins over later prompts unless the user says otherwise.
**Craft notes:** [docs/craft/avatars.md](docs/craft/avatars.md) (unchanged). Models open them through an `open_notes` tool; they are never pasted into instructions.

## Start it

```bash
npm install          # once; the only dependency is @anthropic-ai/sdk
npm start            # http://127.0.0.1:4317  (PORT / HOST to change)
node test/smoke.mjs  # 22 checks on a throwaway data folder; --codex <png> adds a real Codex edit (24)
```

Keys live in `.env` (git-ignored): `ANTHROPIC_API_KEY` (set), `OPENROUTER_API_KEY` and `ELEVENLABS_API_KEY` (empty, not used yet).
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

## Image tools and what they cost

- **Codex CLI 0.177.1, signed in with ChatGPT.** No extra cost; it uses the plan's limits. It runs `codex exec --json --skip-git-repo-check -s read-only` from an empty folder under `.cache/codex-runs/`, with no `OPENAI_*` or other API keys in its environment and stdin closed. References are passed as `-i`. The output is read from `~/.codex/generated_images/<thread_id>/` and copied into `data/media/`. About 2 minutes per picture, 1536×1024.
- **agy (Antigravity CLI 1.5.30), for Nano Banana.** Wired in (`server/agy.js`) but **unavailable**: for the `deploy` user, `agy usage` says "Please sign in" and `~/.config/antigravity/` doesn't exist. T3's own Antigravity provider shows a Google login, but the CLI doesn't see it. Once `agy usage` answers, someone must read it, confirm a picture costs nothing extra, and record that (setting `agy.free_verified`). Only then can it be chosen. The draw call (`agy -p … --output-format stream-json`, references copied into an empty folder, the picture picked up from that folder or agy's `brain/`) is **untested**.
- **No paid image service is used**, so nothing in piece 1 needs a purchase click.

## What's shaky

- **Nano Banana is built but has never drawn a picture** (agy is not signed in here).


- **A re-queued job runs again from the start.** A Claude job interrupted mid-stream is charged twice. The first, interrupted call is not in the ledger, so the cost shown can be slightly low. A Codex child process can outlive a killed server; its picture is then ignored.
- **DNA readiness rule.** "Ready" means at least one confirmed line in each of the four lists. That is my reading of your request; tell me if you want it different.
- **Concurrency limits** (2 Codex jobs at a time) are guesses; ChatGPT plan rate limits aren't known yet.
- **No login or users.** Local, single-user, bound to 127.0.0.1.
- **The browser preview inside T3 is blocked** on this host (AppArmor). I checked the pages with headless Chromium from `.cache/tools/` instead.

## Demo talent

**Tudor Mărgărit** (@tudor.la.nunti), synthetic wedding DJ and producer from near Dej, now in Mănăștur, Cluj.
- Proposed by Claude from a label brief; you picked him.
- Three Codex character sheets; you picked v3 as his avatar.
- 31 DNA lines proposed by Claude, all waiting for you to confirm.
- Rules (consent level, approver) not set yet. That's why his card says DNA ✗ and Rules ✗.
