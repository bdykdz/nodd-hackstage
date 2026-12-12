# How I make a film

## The path
1. A brief comes in for a talent. It is split into three lists, in the client's own words: what is REQUIRED (exact wording; it must appear exactly so), what is ALLOWED (may be said, needn't be), what is NOT TO BE CLAIMED (limits claims, not imagination). The brief itself is passed on verbatim, too. Required words are carried to every later step, and every later model is told they are required.
2. Ideas: many unfinished beginnings from several independent calls, shuffled, shown to me. I stop at one. A model doesn't choose for me: its taste is steady, and it is not mine.
3. Treatment: a strong model develops the beginning I picked into a treatment, in Romanian, as long as it needs. A critic and a cold viewer may read it; the author decides what to take.
4. Pictures: the talent's avatar redrawn for this film; other people, the place and the product only if the film needs them. All drawn free with Codex. Several versions; I choose by eye; fixes are edits, not redraws.
5. Direction: a strong model that can see pictures writes the video request: the prompt, the pictures in order, and the settings. I read it, can edit it, and approve its price.
6. The film: ONE request for the whole film, to bytedance/seedance-2.5 through OpenRouter. Reference pictures only: never a first frame, never a last frame. By default 9:16, 720p, sound on, no seed; these are defaults, not requirements, and I can override any of them per film or per card. The model is free to find framing, staging, movement and cuts; the prompt fixes what happens, in what order, the silences, the time and the sound. One take, bought once, with my click; no retry by itself.
7. Repair: Romanian lines the model garbled are spoken again with ElevenLabs (text to speech, a Romanian library voice) and laid into the film's own sound. Everything else the film made stays.
8. Editing: words that must be exact (the required line, a price, a name) are laid on in editing, never trusted to the model. Words the model wrote wrong inside a still shot are repaired. The "Generat cu AI" label is on every export from the first frame.
9. The talent's approver sees it; nothing is published from the app.

## Models
- Ideas, treatment, direction, picture decisions, sound decisions: the strongest Claude model that can see pictures (Opus), through the Anthropic API; the OpenRouter balance is kept for video.
- Pictures: Codex CLI's built-in image tool, signed in with ChatGPT, at no extra cost.
- Video: Seedance 2.5 through OpenRouter. Gemini Omni 1.2 Flash only as a cheap test, if I ask.
- Voices: ElevenLabs, Romanian voices from the shared library (GET /v1/shared-voices?language=ro), used by id, never cloned or designed without consent.
- Transcription: faster-whisper, locally, language "ro", with word times.

## Length
The director chooses the length, from the film. No default of 15 seconds, no preferred length, no minimum. Only the client or the place it runs can fix a length. The provider's limits are technical facts (Seedance: 4 to 30 s a request).

## Decisions
Creative decisions belong to the models and to me. The software keeps no templates, required steps, style rules or quality scores. When a model offers options, I choose. Craft notes are given to models as notes they may open, never pasted whole into their instructions: followed every time, they make every film look the same.

By my decision (2026-12-12): every Seedance request is written by the director, never typed by hand (my own edits to a director's prompt on the film page stay). After it writes one, the program names, once, the parts of the note “A shape that has worked” that are missing (TIME only for films longer than 8 seconds) That is a note, not a requirement: handed over unchanged, it is accepted.

By my decision (2026-12-12), from the voice test: a face filmed with Seedance comes from a Seedream picture made from text only, sent as returned (pictures with no face can come from Codex); no voice files go with film requests, and each line is repaired afterwards with the talent's own v4 readings;
By my decision (2026-12-12), for the picture preparer: any other person with a face is asked for with @@MAKE as a text-only Seedream picture, which comes to me as a paid card like the others; nothing is bought without my click. My own pictures inside the preparer: not now; the client's pictures uploaded with the brief are enough.
By my decision (2026-12-12, later the same day), for the test with Tudor alone: people other than the talent aren't drawn and nothing waits for my click on a picture; the video model makes them from the director's words. For a film made with Seedance, the preparer never has Codex redraw the talent from their sheet (Seedance refuses a face redrawn from a picture): the talent goes on their sheet as it is, and their clothes are drawn with no face. the director is told, as a fact, that each line needs clearly more time than a natural reading, with a clear pause between lines, and that TIME says how long each line lasts; mouths are measured from frames.

## Money
Nothing paid is sent without my click on that exact request and its maximum price. Any change to the request means a new click. A request is sent once. A timeout, a server error or a missing id counts as bought; it is never sent again by itself. A restart collects a running film; it never buys it again.
