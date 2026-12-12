## Provider (2026-12-12): Seedance through Higgsfield

The user chose Higgsfield (it accepted a real person's face); OpenRouter keeps only Omni. `server/higgsfield.js` (from the spike's handoff) talks to `https://api.higgsfield.ai` with `Authorization: Key <HIGGSFIELD_API_KEY>`.
- Endpoint `bytedance/seedance-2.5/reference-to-video`: `{prompt, image_urls, duration 4–30, resolution 480p|720p|1080p, aspect_ratio, generate_audio}`. At least one picture. No seed.
- Price: the free estimate's rate table, rate × seconds (480p $0.1177/s, 720p $0.2647/s, 1080p $0.6518/s on 2026-12-12); the card's maximum is that + 20%.
- The card's code and send key read each picture by its JPEG's sha256 (`nodd-picture:<sha>`). The pictures are uploaded to Higgsfield (free) only at send time, after the click, and their URLs put where the hashes stood. Each card carries its own Idempotency-Key.
- `failed` and `nsfw` are terminal and not charged (settled at $0); the pipeline stops, and “Try to go on” makes a new card of the same request.
- No price record in the API: a finished clip stays held at the card's maximum until you settle it from Higgsfield's console.
- After the download the request is deleted from Higgsfield (photos, film, prompt).
- The face rule learned on OpenRouter stays for invented faces; a real talent's pictures pass on Higgsfield.

## The request
POST https://openrouter.ai/api/v1/videos with:
{"model": "bytedance/seedance-2.5", "prompt": "<the director's prompt, byte for byte>", "duration": <seconds>, "resolution": "720p", "aspect_ratio": "9:16", "generate_audio": true,
 "input_references": [{"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,..."}}, ...]}
- Reference pictures go in input_references, in the order the director listed them. Never frame_images: we don't use first or last frames. OpenRouter documents references as guidance "without locking the video to an exact starting pixel frame", which is what we want.
- A picture with a face (a face, a sheet, a crop, the film's avatar) is a Seedream picture made from text only (not a Seedream edit), sent as the unmodified JPEG it came as (see avatars.md, "For a film made by Seedance"). A JPEG is never converted again. Pictures with no face can come from Codex.
- The talent's clothes for a film come as their own pictures with no face (a flat lay, a headless dummy, a crop below the neck), after the neutral sheet, and the prompt says which picture he wears (avatars.md, "A neutral avatar and a wardrobe pack per film"). Seedance accepts pictures without a face from Codex, and dressed the talent from one in the test of 2026-12-12: he wore the suit from Image 2 and the face held. Something that worked: clothes other than the sheet's can come from a picture with no face, showing only what the film will see. Clothes I or the client give are a product: their own photo, exactly as they are (a product-only photo or a crop below the neck if it shows a face; ask me if there's none); clothes nobody gave are drawn by Codex with no face; a film that doesn't care about clothes sends none.
- No voice files go with a film request. Seedance fetched our voice file and made its own voice anyway. The director writes the lines; they are repaired afterwards with the talent's own v4 readings, line by line (editing.md, "Laying a reading on a mouth").
- Send other pictures as JPEG, quality 96, converted from the PNGs. Six PNG sheets are about 19 MB, too close to provider limits; as JPEG they are about 4.6 MB.
- No seed and one take by default.
- 720p, 9:16 and sound on are defaults, not requirements: I can change resolution, shape, sound or seed on any card, within the model's limits.
- Then poll GET /videos/{id} with a growing interval (start at 15 s, at most a minute), and fetch /content when it is done. A 15-second Seedance film takes several minutes.
- Keep the exact bytes that were sent (with the pictures replaced by their name, size and sha256) next to the clip.

## Models, as facts to show the director (not advice)
bytedance/seedance-2.5
- 4 to 30 whole seconds a request. Shapes 16:9, 4:3, 1:1, 3:4, 9:16, 21:9. Resolutions 480p, 720p, 1080p.
- Sound: on or off. Up to 30 reference pictures; or first/last frames, not both kinds at once (we use references).
- Price: computed from its token rate. Tokens a second = width × height × 24 / 1024; 0.0000107 $ a token at 720p, 0.0000117 $ at 1080p. At 720p that is about 0.231 $ a second; 15 s at 720p 9:16 costs about 3.47 $. Check the current rate first.
- Its filter refuses pictures that may show a real person. It refused realistic faces drawn by Codex (a close-up and a whole sheet) and a Seedream picture made from a photo; it accepted a Seedream face made from text alone, sent as returned, and refused a Seedream edit of that same sheet (new clothes). If it refuses: stop and tell me. Never work around it.
- It fetches an audio reference but speaks in a voice of its own: don't send one.
- Romanian speech is not promised; expect some lines to need repair.

google/gemini-omni-1.2-flash (only as a cheap test)
- 3 to 15 seconds. Shapes 16:9, 9:16. 360p, 720p, 1080p, 4K. Sound always on.
- Up to 6 reference pictures. With references, add "provider": {"options": {"google-ai-studio": {"task": "reference_to_video"}}}, so that no picture can be taken as a start frame.
- About 0.0695 $ a second at 720p, 0.104 $ at 1080p.
- Google talks of at most two characters (three pictures each).

## Approval, so nothing is bought twice
- The approval code is a hash of: the address, the model, the full request body, the maximum price in dollars, and the take number. Change any of them and the code no longer fits.
- Show me a card: the prompt in full, the pictures as thumbnails in order, the settings, the estimate, the maximum, the code. My click approves exactly that.
- Under one lock: check the total cap, write the maximum price down as SPENT, then send. Two clicks at once can't both pass the cap.
- Records are kept by what is sent (a hash of the body and the take), not by name, so the same request under another name isn't bought twice. A second take needs its own number and its own click.
- A failure without a price stays counted at its full estimate until the provider's price, or I, settle it. Never repeat it by yourself.
- The real price comes from the provider's generation record. Reading it, and the key's usage, is free (GET /api/v1/key, GET /api/v1/credits): show both.
