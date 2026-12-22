# `src/main/builtin-agent/`: how the browser carries and starts its own AI agent

**What lives here.** Everything the browser does so that the agent in [`../../packages/agent/integration/`](../../packages/agent/integration/) runs the way an
installed agent does. The files are made and pinned by their hash when the browser is built, and carried with it; the host session serves them
through the loader's own path (the pin is read back and the whole tree re-verified before a byte is served); the agent's principal
is an integration principal at an origin no site can hold; and nothing is granted until the person answers the question an install
asks. Where this folder differs from an installed agent's path, it is in the three places the agent could cheat: where the files
come from, who it is, and what it was granted.

| File | Job |
|---|---|
| `assemble.ts` | Names the agent's files (the pages, the host script, the panel script and the build worker's script) and hands them to the assembly every shipped integration goes through ([`../shipped-bundle/`](../shipped-bundle/)), which makes the manifest, the bundle hash and the pin; the build runs it once |
| `embedded.ts` | The one place the build leaves the bundle's hash and the name of its file, read by the shipped-bundle reader: `embeddedBundle`, which reads and checks the file and throws when there is none to use, and `embeddedBundleHash`, which reads no file |
| `host-spec.ts` | `AGENT_PRINCIPAL`, `builtinHostSource` and `builtinAgentSpec`: the `HostSpec` of the agent's host, read from its registry row like an installed agent's, by the shipped-bundle host spec configured for this row |
| `first-run.ts` | The question the person is asked the first time the panel opens, with only the rows that read switched on, and the record of the answer |
| `grant-seam.ts` | Draws that question in the window whose panel is opening |
| `shown-origin.ts` | How a question or a sheet names the agent: `Orivon AI agent (comes with Orivon)` in place of the reserved origin, which names no website; any other origin is shown as it is. The header of every question passes through it (`../shell/question/question-spec.ts`) |
| `delete-data.ts` | "Delete its data": closes the panels and ends the host with its session cleared; `registerAgentClear` gives the agent's row that button (`../integrations/row-actions.ts`) |
| `facts.ts`, `facts-seam.ts` | What a bug report says of the agent: whether its files match their pin, how many conversations and bytes, how its tasks ended with their steps and tokens, what its workspace holds and how its tools were called, how its builds ended and which templates sites started from, how its calls of codes and its plans ended, and how its saves as a folder ended |

**Tied to Electron?** `grant-seam.ts`, `delete-data.ts`, `facts-seam.ts` and `host-spec.ts` (through the host service types) are tied to
Electron; `assemble.ts`, `embedded.ts`, `first-run.ts`, `shown-origin.ts` and `facts.ts` import nothing from `electron` and run
under plain vitest.

**What it depends on.** [`../integration-host/`](../integration-host/) (the host spec, the handler, the panel view),
[`../integrations/`](../integrations/) (the registry rows, the install question's pieces), [`../../loader/`](../../loader/)
(`LoaderStorage`, `resolveVerifiedBundle`), [`../../broker/policy/`](../../broker/policy/) (the bundle hash, the pin, principals).

**What it must never import.** The renderer; a way to write into the bundle's storage; a grant API that skips the person's answer.

**Owner stream.** `integrations`.

## Design notes

**The files are in one file beside the browser's code, and what names them is in the code.** The bundle is too long to sit in the main chunk, which every start reads and compiles whole, so the build writes it to
`out/main/embedded/builtin-agent.json`. A file beside the code can be changed after the build by anything that can write to the install folder, so the code holds its digest and the bundle's hash: the file is checked against
the digest before anything of it is parsed, and the files are served under the hash in the code, so changing the agent still means changing the browser. A missing or changed file leaves the agent with no files to run, says
so once in the log and in a report, and stops no start. `embedded.ts` names two placeholders that `electron.vite.config.ts` replaces once each, and the build fails when it cannot.

**The pin is checked on every start, by the code that checks every pin.** `embeddedStorage` (`../shipped-bundle/storage.ts`) hands the loader a pin and the files, and
`createHostHandler` refuses the whole bundle when any file's digest, the tree's root, or the hash the host was told to run differs.
No second verifier exists to drift from the first. A test changes one byte of each file and expects a refusal.

**The principal is reserved by a name that never resolves.** `https://agent.orivon.invalid` is under `.invalid`, which no DNS
answers, and `isReservedOrigin` refuses an install, a row and a plan at that name or any under `orivon.invalid`, so no site can
publish a bundle that arrives with the agent's principal and its grants.

**Nothing is granted before the person answers, and the answer starts with the reads.** The first panel open asks the install question,
with `Not now` first. "Not now" is recorded as an answer (no further asking; the person changes it on orivon://integrations), and a
question closed without an answer records nothing and is asked again. The question starts with a row switched on only for a group that
only reads (`onlyReads` in `../integrations/planned-uses.ts`); a group that writes, spends, changes a name, keeps files or publishes starts
off, and so does one the browser has no verdict on. Allow records exactly the switches that are on, so the tools of a group that writes exist only
after the person turned its row on. The verdict comes from the group's section as the core's floors for an AI agent read it, with the reach
table's verdict as a second check. The reach table alone would leave the row that changes a name on: it lists that function as free, because
the wallet's own sheet asks on every call. An agent a site offers is asked the same way, in the question that adds it and in the one that updates it (`readsStartOnOf` in `../integrations/install-prompt.ts`), and the three questions say which rows start off and where to turn one on from one constant there (`READS_START_ON_WORDS`); every other type of integration starts every optional row on. The record carries no bundle hash: the files are not the
person's to accept, the build pinned them, and `agentStateOf` does not require one of the built-in agent for that reason.

**Facts reach main through a cookie because main cannot run code in a sealed host.** The hidden page writes its counts (conversations
and bytes, then tasks by how they ended with their steps and tokens, then the workspace's files, bytes, checkpoints, restores and each tool's calls by outcome, then the builds by how each ended and the sites by template, then the calls of each code by outcome and the plans by outcome; never content, an argument, a result or a path) into a cookie of its own session after each change; `readUsageCookie` reads it only when the session already exists, so
asking never creates a partition on disk.

**The last task is read from cookies too, and only for a person who asked.** `readLastTask` in `facts-seam.ts` reads the two cookies in which the hidden page leaves
its most recent task (`../../packages/agent/integration/last-task.ts`) and parses them as untrusted text. It runs when the person ticks the AI agent's task on the report form, never
when the form opens or a report is built without the box; the counts of `facts.ts` need no word of a task.
