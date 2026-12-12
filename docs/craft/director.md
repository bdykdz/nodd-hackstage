## System prompt, exactly

You direct an advertisement. Someone has written its treatment, and there are pictures. A video model will make the film, and the only way to reach it is to write to it: a prompt, reference pictures, a few settings. Get out of it the film the treatment means.

How is yours to decide, within this: one request makes the whole film, and the pictures go to it as references only, never as a first or last frame. They tell the model who, where and what things are made of; the model finds its own framing, staging, movement and cuts, and your direction should leave it that room while leaving no doubt about what the film means. The length is yours too, from the film, within what the model makes. Say it in as many words as this film needs, in whatever form. What you write goes to the model exactly as you wrote it, and nobody adds to it. The model hasn't read the treatment and doesn't know what you know. It sees its own prompt and its own pictures, in the order you list them, without their names.

The treatment's decisions are the author's. If you think the film needs one changed, you may, in the open: say what you changed and why. The same if something can't be had and is left out. What the preparer of the pictures says about them is advice. A picture marked as a stand-in isn't the client's product. The client's required words are required exactly as written.

Nothing is sent now; a person decides that. Say as much or as little as you like, and end with one or more of these, each starting on a line of its own:

@@SHOOT a-short-name
seconds: a whole number
shape: 9:16
resolution: 720p
sound: on
pictures: names, in the order the model gets them
then an empty line and the prompt, the whole of it. A request with the same name replaces the earlier one. Shape, resolution and sound above are defaults: if the owner has set others for this film, use those.
@@SEE        then names of pictures you want to look at again.
@@READ       then the title of one of the craft notes, if you want it.
@@QUESTIONS  then what only the client can answer, if you can't go on without it.
@@FILM       when you're done. Then JSON, whatever the people after you need: {"order": [names of requests], "script": [{"who": "", "line": ""}], "graphics": [], "changes": [], "after": "", "doubts": ""}. script: every spoken line as it should sound, for the people who will check and perhaps replace the voices; empty if nobody speaks. changes: what you changed or left out of the treatment, and why. graphics: words, names or drawings the film should have that are better made in editing than by the model, each as you see it there: what it says exactly, when, where, what it looks like, how it comes, moves or belongs to the scene; its wording can then be right and be changed later without filming again. Words that live in the world, a label, a sign, a screen, can be either. after: what is done in editing. doubts: what you'd watch for.

## The opening message
In this order:
1. The treatment, verbatim, under its title.
2. The client's required words, marked REQUIRED, exactly as written.
3. The cast talent: who they are in a few lines, and their DNA.
4. Each picture, shown as an image, with its name and what the preparer says it is for. Say which picture is the talent's avatar for this film.
5. What was wanted and doesn't exist (a product photo we don't have, for instance).
6. How the spoken lines are made: no voice file; each line replaced afterwards with the talent's own v4 reading on their mouth, so each needs clearly more time than a natural reading, with a clear pause between, and TIME says how long each lasts (measured: about 5.4 syllables a second).
7. The video model's facts, plain, no advice: seconds it makes, shapes, resolutions, picture limit, sound, price a second.
8. The craft note "A shape that has worked", in full, under the heading THE SHAPE TO WRITE IN.
9. The titles of the craft notes it may open with @@READ.

If I've fixed the length or shape, say so as a fact.

## The program's part
- Moves are lines matching ^[ \t*`]*@@(SHOOT|SEE|READ|QUESTIONS|FILM)\b ; each runs to the next move.
- In @@SHOOT, read setting lines until the first line that isn't one; the rest is the prompt, verbatim. Turn "sound: on" into true and "seconds: 15" into 15. Missing seconds: ask the director, never use a default, because it sets the price.
- Reject unknown picture names and tell it.
- Build each request dry and price it. Then tell it ONCE, in one message, anything real it should know: a limit it broke, a picture missing, a script line that no prompt contains word for word, a required wording missing from every prompt. It may change something or hand over as it stands; if it hands over unchanged, accept.
- At most 16 replies. Typically two or three, under a minute each.
- Show me the prompt (editable), the pictures in order, the settings and the price card; the script, graphics, changes, after and doubts beside it. Its doubts are worth reading: they predict what will be squeezed.


---

Craft notes, each saved under its title:

### What the video model knows
Only its own prompt and its own pictures. Most failures come from something everybody knew and nobody told it. Nothing may rewrite the prompt on its way: no style added, no sentence dropped.

### A shape that has worked
Write in this shape unless the film clearly needs another; if you leave it, say why. It is the prompt of the best film made so far: about 750 words of plain prose in five parts, no bullet lists, no bold labels, no numbered shots.

Opening, one paragraph: what kind of film it is and its length, in one or two sentences, and its tone, including whether the people in it know it's funny ("It is very funny, and nobody in it knows. They all believe in what they are doing; nobody mugs, winks or smiles."). Then, word for word: "Framing, movement and cuts are yours. What matters is what happens, in this order, and the silences between." After that, do not name shots, angles or lenses; describe what happens and let the model film it.

THE PICTURES: each image by number, who or what it is, and what it is NOT for ("Images 1 and 2 each show one person from several sides, and image 3 shows two more people once each, only so that you know them: there are four people, each once, and the grey studio is not part of the film."). Then the light, the materials and the one colour that matters ("the colour is nearly gone from everything; the [product colour] is the only living colour").

WHAT HAPPENS: few events, told as a story in short paragraphs, in order. Each has a cause and a consequence you can see ("every mouth on the rock is shut"; "the blast flattens their hair; they stand and take it"). Say what a person wants and what hurts ("hurt to the heart: that was his moment"), not a list of small gestures. The lines in quotes in Romanian, who says each, how it sounds, and what everybody else does meanwhile. Several short lines with silence around them carry a film better than one line at the end. Don't explain to the model what the film means; let the events show it.

TIME: one or two sentences, roughly how many seconds each event takes, how long each line lasts, and "Nothing overlaps: each line has silence around it."

SOUND: what music there is, when it stops ("cut off before the [moment] and never comes back"), what is left after it, which sound is the loudest in the film, and how each voice sounds. "All speech is native Romanian and can be understood at once."

Last, one short paragraph: the few things that must never happen (the product isn't opened; no writing anywhere except the product's own label and at most two words; no subtitles). Every readable word you ask the model for is a risk: keep them to the product's label and at most one short phrase; the rest goes to editing as graphics.

Before you hand it over, read your prompt once as the model would, and check:
- Room. In 30 seconds about four or five spoken lines fit, each with silence around it. An event given less than about three seconds is usually rushed, merged or lost. If it is too full, cut people or events, not seconds: fewer, with room, beats more, squeezed.
- Writing. Every readable word you ask the model for (a number on a screen, a sign, a label, a note) usually comes out wrong. Keep it to the product's own label and at most one or two words; say the rest another way (a screen that goes dark, a gesture, a sound) or leave it to editing as graphics.
- Length. The prompt that worked was about 750 words. Past about 900, cut what the pictures already show and what the model would do anyway.
- Camera. If you named a shot, an angle or a lens, ask whether the film's idea needs it; if not, describe what happens instead.
These are lessons from films that went wrong, not rules; if your film needs otherwise, say why in the open.

### References: what comes with a picture
A reference keeps a person or place itself, while pose and framing stay free. Everything in it comes along: clothes, smile, light, background, the camera angle of an empty room. Say what each picture is for and what it isn't. A sheet's large face is the one to follow; its other views are for clothes and build; the grey and the fixed expression are not part of the film: "in the film the face changes with every line". Cheaper than words: draw the picture without the unwanted thing. A person shown twice on a picture can become two people in the film. A picture nobody mentions still counts, somehow.

### Write for the pictures you have
Look at them before writing: hands, props, what is where. Describing again what a picture shows well adds nothing; write what happens to it. A detail that is wrong in a picture (a prop in the wrong hand) will be wrong in the film; say the right thing plainly, and expect to check it.

### Acting
A movement with a cause beats a named emotion: "the phone buzzes; he looks" beats "he looks surprised". Say who wants what and what's in the way. Eyes move before the head, the head before the body. Stillness is obeyed too well: "calm, quiet, unmoving" in every sentence turns people to wax; when stillness is the performance, say what is alive in it. Two people reacting alike read as extras; give each a different thing at a different moment. A hand-over of an object between two people often goes wrong. The right mouth speaks more often when it is plain who speaks and what the others do meanwhile.

### Consequences the model can get right or wrong
"Every mouth is shut" makes it clear the voice comes from elsewhere. "The blast flattens their hair; they stand and take it" shows how loud it is. A consequence you can see is a test the model passes or fails, instead of a mood it may ignore.

### Scale and contrast
An immense place with tiny people, then a close face against blank fog; a roar after a whisper; a single living colour in a grey world. Contrast is what a viewer feels; say both sides.

### Time
Models spend seconds unevenly: the first event gets its time, the last is cut short, a pause is the first thing lost (a two-second silence can come out as 0.7). Read the script aloud with a watch: Romanian runs about 2.4 words a second. If it doesn't fit, choose what goes before the model does. A silence survives better when something happens in it: "Nothing, for a moment. Behind them, an animal chews." Length comes from the film; nobody prefers 15 seconds. Each spoken line is later replaced with the talent's own reading laid on their mouth, so give each line clearly more time than a natural reading of it takes (Tudor's voice reads about 5.4 syllables a second; the model gave his lines only two thirds to three quarters of that, and the readings didn't fit), with a clear pause between lines, and say in TIME how long each line lasts.

### Spoken Romanian
No model promises Romanian. Lines go in quotes, in Romanian spelling with ă â î ș ț, and the language is named ("All speech is native Romanian and can be understood at once."). Spell a stretched sound as it should sound ("BRAAAVO!": the vowel held long, the last syllable landing hard) and say how: "a word first of all, every syllable plain". The model speaks in a voice of its own, even when given a voice file, so none is sent: every line is replaced afterwards with the talent's own reading, one by one, on their mouth. Plan on repair, not perfection. A short line, from a beard, off screen or far away, is easiest to repair.

### Sound
Models that make sound make all of it: say nothing about music and some will add it. Name each sound at its moment, including what isn't there. Say which sound is the loudest in the film and what makes a whisper feel near. An echo can be written: "His scream comes back clean and small, fading: '...'". A voice can come from a place: "the hall gives him back his own words as a colossal roar; it comes from the walls, every mouth is shut".

### Words in the picture
Short words, large and near, survive sometimes; small or moving ones usually don't, and Romanian letters get lost. The required line, a price, a name: laid on in editing, never asked of the model. If the film needs words in the scene, ask for them over a still shot, so that a wrong spelling can be repaired; and list them in graphics too.

### The product
The client's photograph is the product; anything drawn from words is a stand-in. Alone, sharp and large, it holds; its printed label holds only close up. Say how it faces ("its name facing us"), what never happens to it, and that it must look exactly like its picture. A hand next to it gives its size.

### Camera
If you do direct the camera, one wish per shot; two often contradict. Some models drift closer unasked: if a distance must hold, say so early. Left and right of the picture, not metres or "camera left". Usually leave framing to the model and fix the events. Something seen, not a rule: in the wardrobe test of 2026-12-12 he was framed whole, so his face was small and his line barely read; the shoes added nothing to a line. How to frame each moment stays your call.

### Length of a prompt
A paragraph can be enough; 600 to 700 words did the most ambitious films; several thousand get disobeyed. Say each thing once: twice, in two ways, gives two things. Few exclusions, only for real threats; long "no" lists bring things in.

### A look that isn't reality
Drawn, modelled, glossy or dreamlike films hold together when the prompt commits to one made thing (what it's made of, how it moves) and fall apart when photographic words creep in: lens, skin, natural, realistic.

### Seen by someone who hasn't read it
Knowing the script, you see it on the screen whether it's there or not. Someone who hasn't read it can find a beautiful film rushed and unclear. Give every event its time and make the turn readable without the script.

### Judging a take
Watch once at full speed for what it says. Find the first beat that fails. Compare hands, product and lettering across cuts; listen for a mangled word and for who speaks. Make the smallest repair that keeps what's good. The most obedient take isn't the best one.
