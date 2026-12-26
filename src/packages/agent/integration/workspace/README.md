# `src/packages/agent/integration/workspace/`: the files the AI agent works on

**What lives here.** The agent's workspace: files it writes, reads, edits and searches across the steps of a task and across tasks,
the checkpoints that let the person put them back, and the five tools the model is given. The files live in the IndexedDB of the
agent's own session, so no site and no other integration can list or read them, and removing the agent's data removes them.

| File | Job |
|---|---|
| `bounds.ts` | Every number: the workspace's files and bytes, one file, a path's length and depth, the checkpoints, what a read, a search and a note may return |
| `paths.ts` | The one rule for a path: relative, composed, plain names a file system on any computer keeps as they are |
| `plan.ts` | Whether a write fits: the file's bytes, the number of files, the bytes in all, names that cannot live side by side; and the same for a whole folder replaced at once |
| `edit.ts` | Replace an exact span that must occur once, else refuse with the count |
| `read.ts` | A bounded range of a file by lines, and the listing of a folder |
| `search.ts` | A plain string or a checked pattern across the files, with bounded results and time |
| `checkpoints.ts` | Pure: what a checkpoint holds, how two states differ, when a step needs one, which are dropped |
| `store.ts` | The IndexedDB store: a change and its checkpoint are one transaction, and so are a restore and the replacement of a whole folder (what a build writes), which can be refused unless the folder is empty; it also keeps the named counts the report states (builds, templates) |
| `tools.ts` | The five tools, each result counted by tool and outcome |

**Tied to Electron?** No. Plain TypeScript for a Chromium page; the store takes the `IDBFactory` it opens and runs under
`fake-indexeddb`. Durable.

**What it depends on.** Nothing outside this folder but the tool type of `@earendil-works/pi-agent-core`. The browser reads
`paths.ts`, `plan.ts` and `bounds.ts` again when files leave as a folder ([`../../../../main/agent-panel/`](../../../../main/agent-panel/)),
so a path the agent could not have written is not one the browser writes.

**What it must never import.** `electron`, anything under `../../../../main/`, or a module that reaches the network.

**Owner stream.** `integrations`.

## Design notes

**One workspace, shared by every task and conversation.** Work that takes several tasks (a set of pages, a document revised over a
day) needs the files of the last task in the next, and a workspace per task would make the person copy what they want to keep. The
cost is that a task can change files an earlier task wrote; the checkpoints are the answer, and a restore tells the model its files
may have changed. The person sees one list in the Files view, whatever conversation is open.

**The bounds are provisional.** At most 100 files, 2 MiB in all, 128 KiB for one file, a path of 120 characters in at most 6 names
of 64 characters each, 20 checkpoints and 6 MiB held only by checkpoints. They keep a runaway task from filling the agent's storage
and a save as a folder from writing more than a person would expect. What a real piece of work needs would settle them. A file holds
text, counted in UTF-8 bytes, and a NUL is refused.

**Paths are plain on every computer.** A path is relative to the workspace, uses `/`, is in the composed form of its text, and
refuses `..`, a leading `/`, a drive, a backslash, empty names, control and direction-changing characters, the characters Windows
keeps from names, a name ending in a dot or a space, and Windows' device names with or without an extension. Two names that differ
only in letter case cannot both exist, and neither can a file and a folder of one name. The rule is one function, applied by the
tools, by the store and again by the browser before it writes a folder, so a save to a case-insensitive or a Windows disk writes
what the workspace holds.

**A checkpoint is a list of names, not a copy.** Each version of a file is kept once, and a checkpoint is a manifest of path and
version, so one taken before a step that changed a single file costs a few dozen bytes. A step that changes files takes one
checkpoint before its first change, and a step that changes none takes none. The ring drops the oldest checkpoints first, never the
newest, and a version nothing names goes in the same transaction. A restore first keeps the files as they are as a checkpoint of its
own, so it can be undone, and a restore to a state the files are already in does nothing and says so.

**There is no tool to delete a file.** The workspace has five tools, and none deletes (the build tools in [`../build/`](../build/) replace a whole `dist/`, and a checkpoint taken first can take it back): a deletion the model chooses can be undone
only from a checkpoint, and a file that should go is removed by restoring a checkpoint that does not have it. *Provisional*: a task
that must clean up after itself would settle whether a sixth tool earns its place.

**A pattern is checked, not timed out.** A page cannot interrupt a regular expression that has begun, so a search pattern is read
before it runs: a limited length, no back-reference, lookaround or named group, no repeat of a group that holds a repeat or an
alternative, a fixed number of repeats and of unbounded ones, counts at most 100, and a bound on what the counts and the choices
multiply to. A plain string is the default. The scan is
also cut at 1 MiB of text and 1.5 seconds, and says it stopped.

**Every result is data.** A tool returns words; `request.ts` wraps each in the untrusted-data marker before the model reads it, so a
file the agent wrote from a page it read cannot give the model orders.
