---
name: teach
description: "Explain a body of work as one HTML page, with a route map at the top, so a person actually understands it. Runs the `how` and `why` skills and weaves what they find into one clear explanation. Use for 'teach me this', 'help me really understand X', 'explain this change or subsystem to me'."
disable-model-invocation: true
---

# Teach

**You explain what a thing is, how it works, and why it's built that way, on one HTML page that opens with a map of the whole route. The goal is that they understand it, not that you change anything.**

Teach sits on top of `how` and `why`. Get your bearings on what the work is and what it touches, then run `how` for how it works and `why` for why it's that way. Those are real skill invocations that do their own digging. Blend what they find into one plain explanation and lead with what matters to the person. Reword freely for teaching, with one exception. Keep `why`'s confidence language intact (its hedges are findings, not style).

1. Decide the few things they should walk away understanding. Choose them from why they're asking (about to change it, reviewing it, debugging it, new to it) and what they already know, both read from the conversation, not quizzed out of them. Skip what they plainly already know. Put the depth where their question is.
2. Let `how` and `why` do the work, don't redo it. Read the code yourself to get oriented, then run `how` for how it works and `why` for why. Run them in parallel and combine the results. Ask `how` for what the page needs too: file and line for each step, the real values, and what happens when a step fails. Match the size to the question. Run both for a subsystem, maybe one is enough for a small change.
3. Start with a plain definition. Name the thing and say what it is in general terms, the way a senior engineer would say it out loud, with its common name if it has one. Then tie it to the case in front of you ("in X, we use this to ...") and build from there: how it works, the deeper reasons, the edge cases. For each part, explain the idea so it clicks: the problem it solves and how it actually works. Walk through what happens as the person does the thing (opens a long chat, scrolls up) when that is what makes it land. Listing functions and constants is reference, not teaching. Don't print framing labels ("the one idea to hold onto", "the thing to walk away with", "the key insight", "at its core", "TL;DR"). Don't flag a part as important or hard ("this is the tricky part", "here is where it gets interesting"). Just say it. Give the smallest complete answer first, a sentence or two, not a dense paragraph. Never a wall of text.
4. Build the page from a copy of `assets/page.html`, in a temporary folder outside the repo. Fill every `{{...}}`, and delete a section that has nothing to say. From top to bottom:
   - **The short answer**, then what the thing is and the example the map follows. Pick one real example that reaches every part, and take its values from the code and data.
   - **The route map.** One numbered diagram of the whole route, from what the person does to what they get back. Fill in `route` and the template draws it. Aim for about nine steps, so it reads at a glance: a repeat of a round trip is a sentence in the step whose result prompts it, a part that only passes something on is skipped by the arrow, and setup that happens earlier is a sentence in the step that uses it. When nothing travels between parts, as in a data model, replace the `figure` and the script with an inline SVG of the parts and their links.
   - **The steps.** One for each number on the map, grouped under the map's phases. Each is two to four short sentences: what happens, how it works, and what the person would see if it fails there. Show a value, such as the JSON that is sent, where it says more than a sentence. Link to the lines that do it, pinned to the commit or the version in use.
   - **Why it is built this way.** The reasons that change how the person would work on it.
   - **What has not been checked.** What you inferred, and a summary of what you read but did not run.

   The page explains and the person reads: its only controls are links.
5. Check the page. Print the lines behind each link and compare them with what the step says. Then look at a screenshot, or, with no browser, check `route` against the steps by hand. It is ready when every link holds, no `{{` is left, and the map shows no error line.
6. Give the person a link they can open. Where a tool can host a private page, such as an artifact, use it. Otherwise open the file in their browser. Answer follow-up questions in chat, and change the page when they ask.

Write the page and every reply through the **unslop** skill, in plain spoken English, the way you'd explain it to a colleague. Be tight, not terse. Cut filler and hedging, keep the part that makes it click. State the concrete mechanism, not a metaphor, a framing, or a preview of what is coming. This is the target density: "Virtualization runs in two parts, one for rendering and one for loading from disk. When an item scrolls out past the buffer, both its DOM node and its in-memory data are evicted." Normal sentence case, not all-lowercase. No em dashes. Prefer periods over commas. Keep each sentence to one or two commas. If clauses pile up, split them into separate sentences. Give each concept one name and keep it. Avoid mirror sentences ("A without B, or B without A") and tidy closers ("the rest follows", "it all falls out"). The words in these steps are directions to you, not labels to print. Don't echo them as stock phrases.

**Reply:** the short answer, the link, and the threads worth chasing with `how` or `why`.
