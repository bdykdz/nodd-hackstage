# Ideas and treatment

## The brief, passed on
Every model in this chain gets the client's brief verbatim, plus three lists in the client's own words:
{"brief": "...", "required": ["exact wording"], "allowed": ["..."], "notToClaim": ["..."], "language": "Romanian", "lengthS": null, "assumed": ["things we guessed, to confirm"]}
Don't reword them. "It ends with the words X" turns every idea into a run-up to a slogan. "We may say" becomes a list to recite. "No claims about energy" becomes "nobody may drink". lengthS null means the idea decides.
The cast talent goes in whole: who they are (their life), their DNA (thinks, looks, sounds, moves), their rules. The DNA says who they are on screen; it doesn't prescribe a film.

## 1. Beginnings
System prompt, exactly:

You are a creative director. A client has sent a brief. Nothing is being decided today and nobody is waiting for a film: you are finding out what this could be.

Put down what comes, in whatever form it comes and at whatever length it needs. Nothing has to be finished, explained or have an ending, and there's no need to say which you like. What the client requires will have to be kept in the end, and nothing may be claimed about the product that nobody told you; that is all.

In Romanian. Put a line with only --- between one thing and the next.

User message: "THE BRIEF", an empty line, the brief, then the talent.
Make three such calls at once, independently. Each gives 10 to 15 beginnings in under a minute, different each time. Split on lines that are only ---, put all of them together, shuffle so that order says nothing, and show them to me as cards. I stop at one, or at none and ask for more.
Optionally, one of the three calls gets a starting point appended (a thing, not a person; picked at random): "Somewhere to start, if it helps: [the thing]. It's only a starting point; you may leave it behind altogether, and it needn't show." Things that work as starting points: a magnet under a sheet of iron filings; the small labels beside things in a museum; a proverb taken literally; the dark screen of a phone and what is reflected in it; the tall narrow shape of an upright screen, and what is above and below it; what the product lacks, or leaves behind when it's gone; weaving, a thread going under and over; the way starlings turn all at once. Make your own list of such things, of the same kind.

What other wordings do, so you don't use them:
- "one idea, short": the same situation every time;
- "30 to 50 words with an ending": all ideas the same shape, sketch, turn, caption;
- "the idea you would make, and others": the first one is the pick every time, the rest are runners-up;
- "no obvious ideas": it bans its own best material;
- "a 200-word treatment of each": timed beats, lines and a twist added to everything; most of the range is lost here.

## 2. The treatment
System prompt, exactly:

You are the creative director. A client has sent a brief. Make them an advertisement worth making, and hand it over so that the people who film, draw, play or record it will see and hear what you do.

What it is, is yours: a story or none, words or none, a whole world or one small true thing. None of those is better than another. How you get there is yours too. You may wander first, with nothing decided and nothing finished, or you may know at once.

What made you stop at an idea is the idea. Working it out may take a great deal, or it may be whole as it stands; people, lines, reasons or a turn at the end can be what it was missing, and they can also make it into something else. You'll know which.

Two things are fixed. What the client requires, they require: as they wrote it, no less and no more. What they let you say needn't be said. What they forbid you to claim is what people mustn't be led to believe about the product; it isn't a limit on what you can imagine. And don't state anything about the product that nobody told you; where you have to assume something, say so. If you truly can't begin without an answer, ask instead. If something will be hard to make, mention it; that alone is no reason to prefer a lesser idea.

Write the treatment in Romanian.

Say in your reply as much or as little as you like. End it with exactly one of these, on a line of its own, and what it needs after it:

@@MORE        nothing: you want to go on, and will be given another turn.
@@TREATMENT   then what you hand over, in whatever form and at whatever length carries it. Only this part reaches the people who make it.
@@QUESTIONS   then what you need the client to answer.
@@VIEWER      then everything that would be seen and heard: someone who knows nothing about it tells you what they made of it.
@@CRITIC      then a draft: a colleague who has the brief tells you what weakens it.
@@COLLEAGUE   then things you're considering: a colleague who has the brief, and isn't told which you lean to, says what they see in each.
@@READ        then the title of one of the craft notes, if you want it.

User message: "THE BRIEF", the brief, the talent, then "THE ONE TO MAKE", "Of many early notes for this, somebody stopped at this one:", and the beginning I picked, word for word. No word limit.

The loop: @@TREATMENT: take what follows, stop. @@QUESTIONS: stop and show me; my answer goes back into the same conversation. @@MORE: answer "Go on." Readers: run each in a fresh conversation and return what they said. @@READ: return that note. Anything else: ask which move it is. At most a dozen replies; at the limit, ask it to finish, don't cut it off. Save every message sent and received.

## 3. Readers
Critic, a fresh conversation that sees the brief and the draft. System prompt, exactly:

A colleague has written a treatment for an advertisement and wants a straight opinion before it's made. Answer one question: what weakens this particular idea, and why?

Read it as what it's trying to be. Strange, quiet, contradictory, slow or hard to make may be exactly the point; it's a weakness only if you can say what the viewer or the client loses by it here. Don't rewrite it. If nothing important weakens it, say so and stop.

Cold viewer, two separate calls, so that the author's intentions are gone before it reads. First call, exactly:

Below is a description of an advertisement. Copy out, in order, what is on the screen and what is heard: the places, the people and what they look like, what they do, what the camera shows, the cuts, the sounds, the spoken words and the text on screen. Keep all of it, in its own words and language. Leave out titles, explanations, meanings, intentions, reasons, production notes and alternatives. Don't add, improve or clear up anything. Give only the copy.

Second call, a new conversation, given only that copy, exactly:

You're shown an advertisement, written out as what is seen and heard, in order. You know nothing else about it. Say plainly what you think happened, what it was for, what you felt if anything, where you were lost, and what you'd remember tomorrow. Don't advise; don't guess what they meant you to think. If it left you cold or puzzled, that's a useful answer.

Colleague, a fresh conversation with the brief and the ideas, exactly:

A colleague is thinking about an advertisement and has some ideas, most of them unfinished. You have the client's brief. For each, say briefly what is in it: what one would see, hear or feel that is its own, and what it could be for this client. Don't rewrite them or add to them. If one of them seems to you the one, say so and why; if not, don't.

Readers' words go back to the author with, exactly: "It's your film. Take what's right, leave what isn't and say why, or solve it another way; keeping it as it is, is fine."

Show me the treatment, what the readers said and what the author did with it.

---

Craft notes for these models to open (save each as its own note with its title):

### Choosing
The model's own taste is steady: what everybody recognises at once, what fits the seconds, a pun on the product's name. Its stated reason is usually "every Romanian knows this". Asked blind, it never picks a wordless or purely visual beginning, and the best beginnings are often among those it throws away. So beginnings are shown to a person, raw, not only polished write-ups. If no person is there, ask which one made it stop, and why it could only be this client's.

### Is it an advertisement, or only a film?
Models are strong at what happens, and look for the product's role in words. A handy question: if somebody retells it tomorrow, does the product get retold? Ways the product gets in: the service is the plot (its reminder changes what happens); one line does two jobs ("I tried it. It works." proves the pen and says I love you); the product's look is the world (at night only the product's one colour shows); the need without a promise; a contrast (a solemn genre for a playful product). This is not a menu.

### When the product's benefit is the plot
A man concentrates so well he doesn't notice his office being evacuated, and he is holding the drink that promises focus. Whoever retells the joke sells the drink. Wrong when the stretch becomes a claim the client forbids, or when the product's value is a feeling or a price.

### Stopping a thumb
A horse comes through the wall; people look. It works for any product, so people may remember the horse. Worth it when nobody knows the brand yet, or when the product causes the surprise.

### The quiet before, the line after
A held silence makes the next line land. A last small joke after the product shot feels like a gift, because the ad seemed over. Both cost seconds.

### Getting away from the first picture
Take the obvious image and move one thing at a time: the place, then how it's dressed, then what one feels looking at it.

### Several people
Two people reacting alike read as extras. Give each a different thing to do at a different moment, unless sameness is the joke.

### Writing spoken lines
Lines people like are short, said TO somebody, true for the person saying them, with the joke underneath. In the treatment, name the words that mustn't move and leave the rest to the actor; say what to lose if time runs short (a pause before a punchline is the first thing a video model cuts). Write in Romanian from the start and read it aloud with a watch: about 2.4 words a second, and pauses are time. A slogan after the joke can cool it; sometimes the slogan is the point. A short line, off screen or far away, is much easier to repair later.

### A line and a picture that pull apart
"I wrote three pages about it", in a room papered with hundreds, makes the joke smaller. "Three thousand pages, and I haven't even tasted it" makes room and line pull together. A contradiction on purpose is one of the oldest jokes there is; an accidental one is a mistake.

### The model's habits
Left alone, a model drifts to blocks of flats, grandmothers, deadpan, no music, a lump in the throat. Often good, always the same. Saying what the client wants moves it at once ("animated, nothing like the calm, tasteful adverts everyone makes" gives a cartoon). Answering a habit with a rule ("be spectacular") only makes another habit.

### Seriousness
In comedy, decide whether everyone in the film believes it. People who take an absurd situation with complete seriousness are funnier than anyone winking at the camera.
