---
name: skill-trail
description: Draw a skill as an interactive page that a person clicks through, to understand what the skill does without reading it. Use for /skill-trail with the name or path of a skill.
compatibility: Requires Node.js 18 or later. Screenshots need Chrome or Edge.
disable-model-invocation: true
---

# Skill trail

Build one page that shows how a skill works. The reader looks at one part at a time and clicks for more, so each part holds a few short lines and the detail sits one click down.

The reader trusts the page in place of the skill, and acts on what it says. Put on it only what the skill's files and its past runs show.

1. **Look for a finished page.**

   ```sh
   node scripts/build.mjs --skill <skill folder> --open
   ```

   It prints `{ map, page, commit }`. A `page` was built from the skill's files as they are now, and is open: reply with its path and `commit`, and stop, unless the person asked for the page to be drawn again. `map` is the skill's map: blank when there is no `page`, and the one the page was built from when there is.

2. **Read all of the skill:** its `SKILL.md`, each file and skill it points to, and its scripts. Defaults, caps and file names are often only in the scripts. Then search the skill's repo for the skill's name, and read the docs that cover all of the repo's skills. Other files often settle what the skill's own files leave out, such as who can start it.

   A page helps when there are steps, branches, scripts or files to follow. A skill of a few lines, or one that is a list of rules, reads faster as it is: say what it does in the chat and stop.

3. **Find its shape:**
   - **Parts:** the skill's own steps, in its order and with its numbers. A step is something each run does, and a branch belongs inside its step. A rule that holds through the whole run is a part of its own. For a skill with no order, its topics.
   - **Who does each part:** the person, a script, or the model's judgment. This shows the reader where two runs can differ.
   - **Files** the skill writes, at the part that writes each one.
   - **Limits:** the faults and caps that its files state.
   - **Gaps:** what the reader must know to use the skill, where a search of the repo finds no answer. The reader treats a gap as a fault to fix, so a false one costs them work. Two files that disagree are not a gap: show what each says.
   - **The hard part.** Most skills have none. A formula or a state that changes, which the reader must try out to understand, becomes something the reader operates, with only the skill's own values and rules. A lookup, where each choice shows fixed text, reads faster as cards or a grid that are all in view.
   - **A real run:** look where the skill writes its files. When the files of a run are there, show the numbers of the newest run and where they come from. Leave out chat text and project names, because the reader can share the page.

4. **Write the map.** Fill in `map`, or, to draw the page again, change the earlier map where the person asked. Its comments define each field. Use the words the reader would say, not the skill's variable names.

5. **Build and look.**

   ```sh
   node scripts/build.mjs <map>
   ```

   It prints errors and warnings, and writes one image of every part, `shots/sheet.png`. Look at the sheet after each build, and at the full screenshot of each part that the build lists as changed: the build cannot see a part that is empty, crowded or hard to follow. Change the map and build again until each part reads at a glance. Then build with `--open`, which marks the page as finished for the first step.

6. **Reply** with the page's path and the gaps you marked.
