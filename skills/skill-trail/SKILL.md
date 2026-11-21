---
name: skill-trail
description: Draw a skill as an interactive page that a person clicks through, to understand what the skill does without reading it. Use for /skill-trail with the name or path of a skill.
compatibility: Requires Node.js 18 or later. Screenshots need Chrome or Edge.
disable-model-invocation: true
---

# Skill trail

Build one page that shows how a skill works. The reader looks at one part at a time and clicks for more, so each part holds a few short lines and the detail sits one click down.

The reader trusts the page in place of the skill. Put on it only what the skill's files and its past runs show. Where they do not settle something the reader needs, mark a gap.

1. **Read all of the skill:** its `SKILL.md`, each file and skill it points to, and its scripts. Defaults, caps and file names are often only in the scripts. Read the doc of the skill's known limits when its repo has one.

   A skill of a few lines with no steps or choices gains nothing from a page: say what it does in the chat and stop.

2. **Find its shape:**
   - **Parts:** the steps in the order the skill runs them, and the rules that hold through the whole run. For a skill with no order, its topics.
   - **Who does each part:** the person, a script, or the model's judgment. This shows the reader where two runs can differ.
   - **Files** the skill writes, at the part that first writes each one.
   - **Limits:** known faults and caps, at the part they affect.
   - **The hard part,** when the skill has one: the thing that text explains worst, such as a formula, a choice or a state. Make it something the reader operates, with the skill's real values.
   - **A real run:** when a past run of the skill left files, show the numbers of the newest one. Leave out chat text and project names, because the reader can share the page.

3. **Write the map** in a new temp folder, because a map goes out of date when its skill changes. Copy `assets/map.js` there and fill it in. Its type comments define each field. Use the words the reader would say, not the skill's variable names.

4. **Build and look.** From this skill's folder:

   ```sh
   node scripts/build.mjs <temp folder>/map.js
   ```

   It prints errors, warnings, and the paths of its screenshots. Look at each screenshot: the build cannot see a part that is empty, crowded or hard to follow. Change the map and build again until each part reads at a glance. Then build with `--open`.

5. **Reply** with the page's path and the gaps you marked.
