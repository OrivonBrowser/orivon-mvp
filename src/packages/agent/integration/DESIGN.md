# Design notes: the built-in agent

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A request carries a bounded part of the transcript, and the bound is made, not assumed.** The loop keeps every message of a task,
and a task of many steps would outgrow what a `respond` call may carry (one MiB) and what the model's window takes. `boundContext`
(`context.ts`) is the loop's `transformContext`: each request is made of the transcript cut to `MAX_CONTEXT_BYTES`, counting the
instructions and the tool definitions, and to the most messages a request may hold. It acts only when the transcript is over, and
works from the oldest: the results of earlier steps are replaced by a note that says the result was cleared and the tool can be
called again (a result shorter than the note stays); then the long text arguments of earlier calls, such as the text of a file the
agent wrote, are replaced by a note of their size; then the oldest messages of the conversation before the task are left out; and
only then whole earlier steps, each call with its result. The system message, the message that starts the task, every word the person
added and the newest step with its results are never touched, so the transcript stays valid (a result is never without its call, nor a
call without its result) and the person's words are never lost; what is left after that is the newest step at its largest, eight
results at their bound, beside the person's first message, and `context.test.ts` proves that this fits with room for the instructions
and the tools. The loop's own transcript is not changed, so nothing is lost from the record, and the workspace holds what the agent
wrote: it is told in its instructions that an old result may be cleared and that it can read again. The bound is provisional: a recorded
site build, with the tokens each step used, settles it.

**A picture is a result's largest part, so it is counted apart and cleared first.** A result may carry a picture, which a request carries as an image
part when the first model the browser lists reads pictures (`readsPictures`, from `models()`) and as a one-line note when it does not, since a request that
holds an image for a model that reads none is refused. The words of the transcript stay within `MAX_CONTEXT_BYTES`; the request as a whole, with its
pictures counted by the length of their base64 text, stays within `MAX_REQUEST_BYTES`, under the one MiB a `respond` call may carry. A cut clears every
picture of an earlier result before it touches anything else, since a picture of a site goes stale as soon as the site is fixed, and the note that replaces it
says to call the tool again. Pictures are cleared only at a cut and never at another step, so the cut stays where it is across steps: a clear anywhere else
would change an earlier message and end a Claude Code session. A task whose tool returns a picture after every step cuts about as often as one that never does, apart
from a picture at every step, which `context-stability.test.ts` measures. No tool of the agent returns a picture now; the handling is kept for one that does. The stored task and the Record keep the line the tool gave the card, never a byte
of a picture.

**The cut stays where it is across steps, so the cache of a provider and a Claude Code session last.** A cut that took just what a
request needed would move one more old result at every step past the bound, and a provider's prompt cache misses from the first
message that changes, while the Claude Code route continues its program only when a call begins with every message the session
already holds, and ends it otherwise. `boundContext` therefore replays the transcript one request at a time, as the loop made them, and
cuts only a request that is over the bound, taking it down to `LOW_WATER` (0.6) of the room that the messages it never cuts leave (the
system message, the first message of the task, the person's words, the newest step). Cuts only move forward, so the request of the next
step is this one with the new messages after it, until the bytes added have used that room again: two cuts are more than 0.4 of the
room apart. A task of the usual steps (a few KB of results each) cuts once in about eight steps, not at every step past the bound
(`context-stability.test.ts` proves the count for five kinds of task). A step larger than that room, such as eight results at their bound, which
is over half of a request, cuts at every step: nothing keeps it stable.

**A task has no limit of its own, and the only number kept is the size of one step's output.** The person owns the AI model and the day, and the agent
works for them, so no count of steps or tokens ends a task: it ends when the model is done, when the person presses Stop, or when the router refuses a
call because a daily budget the person set is spent (`describeFailure('budget')` says where to change it). `MAX_OUTPUT_TOKENS` is 32,000 for one step: the
cut counts what the model thinks as well as what it writes, and a step that thinks and then writes a whole file needs room for both. The tokens are the
`inputTokens` and `outputTokens` of the final value of each `respond` call, the figures the router meters, so the task's count and the budget's agree
whenever a call ends in a value; the task keeps counting them for its record and the report, and no decision reads the count. A call the browser cuts
off, or one that fails, may have been metered for more than the task counted; that call ends the task, so the difference is at most one step. The
`step-limit` and `token-limit` states stay in the types and in the words of the panel, because a task stored by a build that stopped at them must still read
and draw. A task keeps a step each in its record, never a step fewer, but only the newest `MAX_WORDED_STEPS` keep their words: an older step keeps the names
and outcomes of its calls and its tokens (`compactTask`), and the task says how many of its first steps this is done to (`StoredTask.compacted`), as the card of the
task says to the person. A record is about 40 KB for steps of a couple of calls with short summaries and at most about 150 KiB for the newest steps when every one
stores the most words and eight calls with the longest names and summaries, where it would be 450 KiB; the reasoning of a step (`MAX_STEP_THINKING_CHARS`) is kept and
dropped by the same rule, and adds up to 40 KB to that. Each older step then adds a few hundred bytes (a bare step), so a task of a thousand steps is a record of a few
hundred KB, written whole at each step through `withTask`, and nothing but the person, the model or the router ends a task that goes on. The record of a task is never
cut, so the conversation it fills takes no new message (`hasRoom`: "This conversation is full") until the person starts another; that is the one bound a very long task meets.
A conversation that its tasks fill gives the older ones up (`makeRoom`) before it stops taking new messages at `MAX_CONVERSATION_BYTES`.

**The mode is read at the start of each request and never kept, and a mode changes the words, never the tools.** The person can change the mode at any moment, and a press on Go ahead on a Plan card changes it in the middle of a task, so a mode read when the task began would tell the model something false by the next step. `transformContext` (`task.ts`) therefore reads it before each request and rewrites the leading message of that request alone (`inMode` in `modes.ts`): the instructions of the mode, and a line on each tool whose calls ask something. The transcript the loop keeps is not rewritten, so the next request can be made in another mode, and the tool list, its order and its names are the transcript's own: a mode that added or removed a tool would change what the model believes it can do. The line on a tool comes from `callVerdict` (`../../../standards/agent-modes.ts`), the rule the browser's gate answers the same call with, so what the model is told and what the person is asked cannot drift apart; a tool says it asks only where the browser will ask. A read that fails, or answers none of the four, leaves the agent told Manual, the mode that asks the most. A call the browser refuses in Plan mode is told to the model as the mode's refusal, not as the person's no (`refusedByMode` in `codes/results.ts`): the person was not asked, and a model told otherwise would conclude the person had refused the plan. The task keeps how many requests ran in each mode as counts (`StoredTask.modes`) and nothing else, so a report can say what the agent was told without saying what was asked.

**The panel learns the mode by asking, because nothing pushes it.** The person changes the mode in the frame the browser draws around the panel, which
tells the panel's page nothing (it fires no focus, resize or visibility event in it: measured), and the panel has no `orivonIntegration`: only the hidden
page does, so only it can read `agent.mode()`. The hidden page says the mode it read (`mode`) with `ready` and whenever the panel asks, and the panel asks
when the person starts a new conversation and, while the empty conversation is in view, every 1.5 seconds. The empty conversation is the one place the
panel words what the agent does, so it is the one place a stale mode would say something untrue; every later message the person reads comes from a request
that told the model its mode (`modes.ts`).

**A folder's content id is fixed by [`folder-car.ts`](codes/folder-car.ts), not by whoever calls it.** The importer is run with CIDv1, raw
leaves, a directory wrapping the files, and its own default chunker and layout, and the files are taken in the order of their paths, so
the same files come to the same content id from any caller and in any order. A test holds it equal to the content id the tests' own DAG
builder gives, which would catch a new version of the importer that changed a default. The CAR is written root first by
[`car-write.ts`](../../../protocols/car/car-write.ts), the one place a CAR header is written; the reader of a header is [`car-root.ts`](../../ipfs/library/car-root.ts).
