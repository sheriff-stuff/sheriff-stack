# bounty-hunter: scoring long conversations in chunks

## The problem

The `--full-transcripts` option keeps every entry of a session, but the scorers still don't read all of it.

In a test run on KingdomSlopMonster-main with full conversations, each scorer loaded its transcript into a script variable. For a long transcript, it then read only the user and assistant messages and a search for errors:

| Session | Transcript | Text the scorer read, rubrics included |
|---|---|---|
| `17f4b93a`, halberd 02 | 495 KB | 73 KB |
| `7a626e4f`, halberd 03 | 492 KB | 71 KB |
| `7fe1276e`, halberd 01 | 472 KB | 176 KB |

An instruction to read all of it won't fix this. An agent reads what the size and shape of its input let it read. So the fix changes the input: the collector cuts each long session into chunks that are small enough to read in full.

## The design

### Chunk criteria

**Terms**

- **Entry:** one user message, assistant message, tool call or tool output in the transcript.
- **Edge:** a place between two entries where a cut can go.

**Strong edges, from strongest to weakest**

1. Before a user message. A user message starts a new task or a correction.
2. Before a context compaction ("This session is being continued…"). There the agent restarted from a summary.
3. After a commit. A commit closes a piece of work.
4. Before a Skill call. A Skill call starts a new phase, such as build-ticket and then finish-ticket.

**Rules**

1. **A chunk is one unbroken slice of the transcript.** It never joins entries from different places.
2. **A chunk is at most 50 KB,** which is about 750 lines.
3. **A session of 50 KB or less is one chunk.**
4. **A cut never falls inside an entry.**
5. **A strong edge counts only from 20 KB into the chunk.** A strong edge at 7 KB would otherwise make a 7 KB chunk. Rules 7 and 8 have no minimum, because an assistant message where the agent changes its plan is worth a smaller chunk.
6. **The cut falls at the last strong edge before 50 KB.** If two strong edges are less than 5 KB apart, the cut falls at the stronger one.
7. **If the chunk has no strong edge that rule 5 counts, the cut falls before the last assistant message before 50 KB.** The next chunk then starts with the agent saying what it does next.
8. **If the chunk has no assistant message either, the cut falls before the last tool call before 50 KB.** The cut never falls before a `Poll` call, because a `Poll` collects the output of the `REPL` call before it.
9. **The last chunk of a session can be small.**

Rules 7 and 8 are needed for build sessions. Their strong edges can be far apart: the largest stretch without one is 316 KB in halberd 02.

### Files

With `--full-transcripts`, the collector writes these files for each sampled session:

- `transcripts/<id>.md`: the full transcript, with line numbers that every other file refers to.
- `transcripts/<id>/outline.md`: every user message, assistant message, Skill call and commit, with its line number, and no tool calls. This gives the order of the whole session.
- `transcripts/<id>/chunk-NN.md`: one file for each chunk. Its header gives its line range in the full transcript, the edge that started it, and its place, such as "chunk 5 of 11".

### Scoring

1. **Chunk readers.** One local subagent for each chunk. It gets the chunk and the four rubrics, and the chunk header gives the session's first prompt and the chunk's place. It reads the whole chunk and returns notes for each rubric, under 2 KB, with line numbers. It gives no scores, because one chunk can't be scored fairly alone.
2. **The main agent scores.** It reads every session's chunk notes in order and gives the scores. Where notes disagree, or a finding needs its exact moment, it opens the outline or the full transcript at the cited lines.

The main agent scores, and not a scorer for each session, because each handoff loses detail. The main agent writes the findings across sessions, so it needs the detail of every session in its own context. At about 2.6 KB for each chunk, the notes of a 12-session run are about 140 KB.

Steps 3 to 6 of `SKILL.md` don't change.

### Why a script cuts the chunks

The collector, `scripts/collect_sessions.py`, already reads every entry of every session.

- **The same cuts every time.** In the test run, each scorer skimmed in its own way.
- **Tests.** Unit tests can check each cut rule, such as "never cut inside an entry".
- **No tokens.** The cut costs nothing.

## Chunk size

These numbers come from the 12 sessions sampled on KingdomSlopMonster-main, at 50 KB for each chunk. The test cut only before assistant messages, so the chunk counts are estimates:

| Session | Size | User and assistant messages | Chunks | Largest stretch with no message |
|---|---|---|---|---|
| `17f4b93a`, halberd 02 | 483 KB | 34 | 10 | 116 KB |
| `7a626e4f`, halberd 03 | 481 KB | 44 | 11 | 85 KB |
| `7fe1276e`, halberd 01 | 462 KB | 51 | 11 | 40 KB |
| `a090c91d`, dagger 01 | 367 KB | 55 | 9 | 26 KB |
| `ae82b512` | 259 KB | 49 | 6 | 20 KB |
| `d53444c4`, dagger 02 | 212 KB | 30 | 6 | 40 KB |
| 6 shorter sessions | 343 KB | | 11 | |
| **Total** | **2.6 MB** | | **64** | |

So a run has 64 chunk readers and 12 session scorers.

- **Few assistant messages.** Build sessions write an assistant message only about every 15 KB. Four stretches with no user or assistant message are over 50 KB, and rule 8 cuts them before a tool call.
- **50 KB is a guess.** The scorers in the test run read pieces of 25 to 45 KB in full. A bigger chunk means fewer subagents, but the reader may skim again.

## Test results

Two runs on the same 12 sessions of KingdomSlopMonster-main, 56 chunks:

| | Scorer for each session in SKILL.md | Main agent scores |
|---|---|---|
| Readers that read at least 90% of their chunk | 64 of 66 | 53 of 53 |
| All notes together | about 271 KB | about 141 KB |
| Overall score | 0.84 | 0.85 |

Both runs found the same three problems, all in the middle of the build sessions. In the first run, the main agent did not start the session scorers and scored the sessions itself. In the second run, the main agent rejected a finding that the chunk readers made: they called a planned hand-over between folders a broken rule.

## Open questions

- **Repeat runs:** each version ran once. Run each more than once before comparing scores.
- **Cost:** compare a full-conversations run with a start-and-end run before making it the recommended option.
