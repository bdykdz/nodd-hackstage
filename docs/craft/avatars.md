# Building an avatar

## Who, before what they look like
A list of features gives a type. A life gives somebody. Ask for, or write, a few lines of life before any picture: age, what they do all day, what they own, what they'd never wear, how others see them. For example: "36, at a notary's counter, calls people all day by the name on their card; short, so heels every day; one good coat in its fifth winter; a hair clip half fallen out by evening." Clothes and acting follow from that.
Left alone, models return to the same few faces, and an added "oddity" (bent nose, ears that stick out, a scar) becomes a type of its own after a few people. Don't ask for oddities by habit. A handsome face, a plain one, a painted or masked one may be who the film needs.
When a model proposes talents for a brand or audience, ask for two or three, each as a short life, and let me choose.

## Candidates
Draw two candidates of the face first, from the life. I pick by eye. Then build the sheet from the picked one.

## The sheet: the default avatar picture
One landscape picture, three views of the same person, plain mid-grey. Prompt, exactly:

Horizontal 3:2 character reference sheet on one plain, even, mid-grey background with no dividing lines, soft flat overcast light. Three views of the SAME [man/woman], left to right: (1) a large head-and-shoulders view, head turned about thirty degrees, both eyes visible; (2) [his/her] whole figure from the front, [shoes/boots] included, head bowed so that the hair falls forward and hides the face; (3) [his/her] whole figure from behind. The face is readable only in view 1. Both whole figures are complete inside the picture, with space around them. [If drawn from a picked face: The [man/woman] in the reference picture: keep [his/her] face, [the exact features that make it this face], and exactly [hair, paint, marks].]

[Who they are, in two or three sentences: their life, and why they dress as they do. Then the clothes, each piece with its material, its wear and who made it. Then build, height and silhouette in one image ("the silhouette of a bear standing up").]

A real photograph from a feature-film costume fitting: natural skin, natural cloth, clean smooth tones, no oversharpening. Do not beautify [him/her] or make [him/her] more symmetrical or younger. No text, no logo.

Why it is built this way:
- Only one readable face. Two small faces that differ slightly get averaged by the video model into a third face.
- The front figure has its face hidden, so it shows clothes and build without competing with the face.
- The back view matters: cameras go behind people, and a coat's back is otherwise invented.
- Mid-grey leaks less into the film than a white studio does.
- "Costume fitting" gives a real photograph of real cloth, not a fashion shot or a render.

## Supporting people
For small parts, two people can share one sheet: each shown ONCE, whole figure from the front, large, well apart, nothing else. Prompt ending, exactly: "Show the two [men/women] once each, and nothing else ... The close-up views are left out: exactly two [people] in the picture." If a person appears twice on a picture, the video model may put an extra person in the film.
When a new person must belong with existing ones, draw from the existing sheets and say: "It shows NEW people; the people in the reference pictures are NOT in it, they only show [the clothes and craft they share]."

## Fix by editing, not by redrawing
A nearly right picture is edited. Name everything that stays, then the one change. Prompt shape, exactly:

Edit this character sheet. Keep everything exactly as it is: [faces, clothes, hair, background, layout, everything else visible]. Change only one thing: [the change, precisely, in every view where it appears]. [What must be nowhere: "No bones anywhere."]

Two numbered changes also work; beyond three it is a new picture. Edits hold the rest of the picture every time. Pictures made from an uncorrected picture stay wrong, so fix first, then derive.
To change only the close-up: "Change only the large head-and-shoulders view on the left: [what]." To steer an expression, use positive words: "eyes a little wider and softer, the gentle eyes of a shy man; mouth closed, not smiling."

## Look before keeping
Open every result at full size, versions side by side. What gets a picture rejected:
- a second readable face (tools often sneak a profile into the whole-figure views);
- the close-up in different clothes from the figures;
- hands near the face;
- a smile or a look into the lens that wasn't asked for;
- a colour that steals the one colour that must matter in the film;
- a detail that turned into a cartoon.

Leave small things alone (slightly warm hair, speckled skin): every extra pass risks something else.
Crunchy texture in a still shows in video. If it's there, redraw with "clean smooth tones, no oversharpening, no added grit or noise".

## Extra pictures, only if needed
The face from another angle, the hands, the thing they always carry. A prop drawn under someone's arm comes out crooked, so a prop that matters gets its own picture, alone on grey, with its real size stated.

## In a new film
The talent's identity is fixed; clothes, mood and place belong to each film. Redraw them from their FIRST sheet, never from a copy of a copy, which drifts:
"The same [person] as in the picture, exactly the same face: [the features that make it them]. Change the rest: [this film's clothes, place, light, mood]." Then make this film's sheet from that, with the same sheet prompt. If the old sheet is sent to the video model instead, its clothes and grey wall come into the film.

## For a film made by Seedance: the face from Seedream, text only
What our voice test taught us (2026-12-12): Seedance refuses realistic faces drawn by Codex, as a close-up crop and as a whole sheet. It accepted a face Seedream made from text alone, sent exactly as returned. (An earlier test showed it also refuses a Seedream picture made from a photo.)
So an avatar filmed with Seedance gets its sheet from Seedream (bytedance-seed/seedream-5-5 through OpenRouter's images API), from text only: no reference picture, the sheet prompt above written out in full words. The returned JPEG is kept exactly as it came: no crop, no resize, no re-encoding, and that same file goes to Seedance. Edits by another tool make it a new picture, and a face edited by Codex is a Codex face again.
A Seedream picture is paid: it comes as a picture card with its price and maximum, and I approve it myself. I judge the face by eye before it goes into a film.
Pictures with no face (places, objects, the product, a figure from behind) can still come from Codex.
Tested the same day: Seedream editing its own text-only sheet (same face, new clothes) was refused by Seedance too ("may contain real person"). So the talent keeps their text-only Seedream sheet as it is.

## A neutral avatar and a wardrobe pack per film (for Seedance)
The avatar sheet is neutral: drawn by Seedream from text only, in plain clothes that are easy to dress over (a plain mid-grey crew-neck t-shirt, plain dark jeans, plain dark shoes; nothing round the neck, no watch, no jewellery, nothing in the hands). Draw three, I choose one; it becomes the talent's face for good, since it can't be drawn again identically. Only then is the DNA confirmed.
For a film, the clothes are separate pictures with no face in them: a flat lay, a headless dummy, or a crop below the neck, drawn with Codex (free). They go to the video model as extra pictures after the sheet, and the prompt says so: "in this film Tudor wears the clothes in Image 2; the t-shirt, jeans and grey studio of Image 1 are not in the film; the dummy and its stand are not in the film."
Tested 2026-12-12 (clip_a6c01a55fa90, 4 s, 480p, $0.42): Seedance accepted the neutral sheet with a Codex suit on a headless dummy, and dressed him from the suit picture: charcoal jacket worn open, white shirt open at the collar, black belt; no trace of the grey t-shirt, no dummy, the face his.
Something that worked: clothes other than the sheet's can come from a picture with no face. Showing only what the film will see seemed enough.
Where the clothes come from:
- Clothes I or the client give (merch, a uniform, the client's own garment): their photo is the reference, and they must appear exactly as they are, like any product. If the photo shows a person's face, use a product-only photo (a flat lay, a mannequin) or a crop below the neck; if there's none, ask me.
- Clothes the film needs but nobody gave: drawn with Codex, no face.
- A film that doesn't care about clothes: none sent.

## Codex as the image tool
Run from an empty folder, with no OpenAI API key in the environment:
codex exec --json --skip-git-repo-check -s read-only -i ref1.png -i ref2.png "Use your built-in image generation tool exactly once, with this prompt, verbatim: <prompt>"
The picture lands in ~/.codex/generated_images/<thread_id from the JSON>/. Keep the prompt, the references and the result together, with a hash. Run several at once in the background; each takes about a minute.

## Nano Banana as a second image tool
The agy CLI (Antigravity) is installed and signed in here; through it Google's Nano Banana image model draws within the subscription. Offer it next to Codex, so that drawing doesn't stop when Codex's limit runs out: I choose per picture, or say "use whichever is free". Find the exact command with `agy --help`, check with `agy usage` that a picture costs nothing extra before the first one, and if it would cost money it falls under the click rule like any paid image service. Same rules as Codex: the prompt verbatim, the same reference pictures, one picture per call, kept with its prompt, references and hash, and the tool recorded on each version. If one tool refuses or is out of quota, say so and offer the other; don't switch silently.
