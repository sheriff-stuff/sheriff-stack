# bounty-hunter limits

## 1. By default, the middle of long transcripts is cut

**What happens:** unless the user chooses full conversations, `scripts/collect_sessions.py` keeps the first 100 and the last 40 entries of a session and drops the rest (`TranscriptBuffer`). A scorer reads only what is left.

**The cost:** user corrections and code diffs often sit in the middle of a long session.
- In the run on 2026-11-19 on sheriff-stack, the cut dropped 168 entries, and every user correction was among them.
- In the run on KingdomSlopMonster-main, the cut dropped 86 to 550 entries in 3 of 5 transcripts. No session showed enough diff to score code quality.

**Full conversations:** this answer keeps every entry and scores each long session in chunks, as `bounty-hunter-chunked-scoring.md` describes. A run costs several times more.

## 2. Some skills count as used when they were only named

**What happens:** the collector counts a skill as used when its name appears in any tool call's arguments, such as `"name": "<skill>"` or a `skills/<skill>/` path. This includes text the agent writes into a file.

**The cost:** the counts are wrong. Skill coverage and the per-skill sample come out too high. On KingdomSlopMonster-main, session `a6fbf18f` counted `write-ticket` as used, but the skill was never run or read.

**Possible change:** count only Skill tool calls, slash commands and reads of the skill's `SKILL.md`.

## 3. Edits are drafted without spec-guard

**What happens:** Step 4 drafts skill edits in the report's `proposed/` folder, outside any repo. spec-guard's hooks don't fire there, and the agent doesn't run `spec-guard:read-guides`.

**The cost:** the drafts aren't checked against the guides. Problems show up only later, when spec-guard reviews the applied edit at commit.

**Possible change:** run `spec-guard:read-guides` on each target file before drafting its edit.
