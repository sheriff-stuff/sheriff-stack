---
name: skill-trail
description: Draw a skill as an interactive page that a person clicks through, to understand what the skill does without reading it. Use for /skill-trail with the name or path of a skill.
compatibility: Requires Node.js 18 or later. Screenshots need Chrome or Edge.
disable-model-invocation: true
---

# Skill trail

Build one page that shows how a skill works. The reader looks at one part at a time and clicks for more, so each part holds a few short lines and the detail sits one click down.

The reader trusts the page in place of the skill, and acts on what it says. Put on it only what the skill's files and its past runs show. Where nothing in the skill's repo settles something the reader needs, mark a gap.

1. **Read all of the skill:** its `SKILL.md`, each file and skill it points to, and its scripts. Defaults, caps and file names are often only in the scripts. Read the doc of the skill's known limits when its repo has one.

   A skill of a few lines with no steps or choices gains nothing from a page: say what it does in the chat and stop.

2. **Find its shape:**
   - **Parts:** the steps in the order the skill runs them. A rule that holds through the whole run is a part of its own, not a step. For a skill with no order, its topics.
   - **Who does each part:** the person, a script, or the model's judgment. This shows the reader where two runs can differ.
   - **Files** the skill writes, at the part that first writes each one.
   - **Limits:** known faults and caps, at the part they affect.
   - **The hard part,** when the skill has one: something the reader must try out to understand, such as a formula or a state that changes. Make it something the reader operates, with the skill's real values. A lookup reads faster as cards that are all in view.
   - **A real run:** when runs of the skill leave files, the numbers of the newest run, and where they come from. Leave out chat text and project names, because the reader can share the page.

3. **Write the map.** `node scripts/build.mjs --new` makes a temp folder, because a map goes out of date when its skill changes, and prints the path of a blank map in it. Fill that map in. Its comments define each field. Use the words the reader would say, not the skill's variable names.

4. **Build and look.**

   ```sh
   node scripts/build.mjs <map>
   ```

   It prints errors, warnings, and the screenshots that changed since the build before. Look at each of those: the build cannot see a part that is empty, crowded or hard to follow. Change the map and build again until each part reads at a glance. Then build with `--open`.

5. **Reply** with the page's path and the gaps you marked.
