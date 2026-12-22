# Design notes: the agent's codes

Why the code here has its shape. Read it only when changing a decision here; [`README.md`](README.md) is the map.

**What the agent may use is decided where every agent's is: when the person is asked, never by this page.** `orivonIntegration.use`
returns a handle for a code the person allowed and `null` for any other; it never opens a question of its own. So the agent's
declaration lists the codes it can use (`uses.ts`), the question the person answers the first time the panel opens shows them, and
what they change later on orivon://integrations changes the tools the next task is offered. Each task asks again, so a code allowed
or withdrawn between two tasks shows at once. *Provisional*: a question put at the moment a task first needs a code would need a host
member that asks, which the contracts do not have; the list of codes is the agent's to grow once the plan card has been used.

**The model is told which groups are off, in the browser's words, and nothing about why.** A handle holds the functions of the groups
the person allowed, so a group of the module with no function in the handle is off (`access.ts`'s `groupsOff`); a code with no handle
has every group off. The words are the module's own `words` for the group, which ships with the browser, so no word of a site or of the
person reaches the instructions. Without them a model asked to publish has no tool and nothing to say; with them it can name the group.
The instructions say where the person sees what they allowed, and not that a group can be turned on there: the entry lists the groups
the first question granted and has no switch for the rest. *Provisional*: a switch for a code's groups in the entry would settle it,
and the sentence of `answer.ts` would then say where to turn a group on.

**A tool is built from the module, never written by hand.** A function added to a standard becomes a tool with no change here, and a
function whose arguments cannot be a schema is left out and named in a test (`tools.test.ts`) instead of being offered half-described.
A function that streams its result is left out for now: the loop takes one result per call, and a stream would have to be read to a
bound the person has not been shown. *Provisional*: a bound for reading a stream, with the words the model is told when it is reached,
would settle this.

**The schema says what the browser will check, and the check runs first.** The model's arguments are checked against the function's
shapes before anything is sent, with the checker the browser itself runs, and a failure is the tool's error in the shape language's
words: "Nothing was sent." The check happens twice, in `prepareArguments` on what the model wrote and again in `execute`, because the
schema validation of the loop coerces (a string `"1"` becomes the number 1, `2.5` becomes 3) and an argument the model got wrong must
be refused as written, not repaired into one the person never saw. A quantity's `pattern` is the source of the expression
`call-shape.ts` checks, so the two cannot disagree.

**Bytes are base64 text.** A model writes text, so an argument of `bytes` is a base64 string with its length bound derived from the
byte bound, and a result of `bytes` is shown as text when it is UTF-8 and as its size when it is not. Neither the arguments nor the
results are kept: the person's card shows the code, the function and how the call ended.

**A name is the code and the function and nothing else, and it can be taken apart again.** `<CODE with each character outside
letters, digits and _ written as -xx->__<function>`, at most 64 characters, the rule the model API puts on a tool name. Two codes can
share a function name but not a tool name, and the panel and the report read a call's code back from its name without a table. A name
that does not fit is not offered.

**Every result reaches the model through the one function that wraps it.** The tools return text; `request.ts` wraps every tool
message, error or not, in the untrusted-data marker, so a page an agent fetched cannot give the model orders. A refusal says what the
browser said by its code. A call that failed also carries its message, one line of at most 500 characters, so the model can act on why an integration
could not answer (a node that is not running, a batch that is full). It is inside the same untrusted-data marker, never on the card, and a no of the
person carries no message.

**The plan tool never decides.** The page hands the steps to `orivonIntegration.agent.plan` unchanged and reports the browser's answer
to the model: Go ahead is success, Not now or a stopped agent is a result saying the person did not allow it, and the task goes on.
The page cannot skip a plan, answer one or confirm a call: the browser asks the person at the plan and again at each call that
writes, spends or reaches an Account. The instructions tell the model to declare a plan before such a call, which only saves the
person a surprise.

**The counts are numbers and the codes the agent has tools for.** A count carries a code name from `uses.ts`, one of five outcomes
(`ok`, `invalid`, `denied`, `failed`, `declined`) or one of three plan outcomes (`allowed`, `declined`, `failed`), and nothing the agent was
given or wrote. A rejection that says the person refused (a Reject on a sheet, a withdrawn grant, a Stop) counts as `denied`, a call that
resolved with the person's no as its answer counts as `declined`, and any other failure as `failed`.

**A no is a no whichever way the code answers it.** A function that asks the person itself (the announce, the upload, the name's record)
answers their no as a value, so a reader that counted every call that resolved as `ok` would show "done" for what the person refused.
`declines.ts` lists those answers: the verdicts `declined` (Not now), `dismissed` (the sheet closed), `exclude` and `ask-agent` (the other
two buttons of the check before publishing, each of which ends with nothing published) of `IPFS_0_2` `provide` and `namePublish` and of
`SWARM_0_4` `upload` and `uploadStatus`, and the status `declined` of `NAMES_0_2` `setRecord`. A test reads every line against the module it names, and fails
when an agent code gains a `declined` or `dismissed` the table lacks. A call whose answer matches is `declined` in the counts and on the
card, and so is a rejection `denied` and a plan the person did not allow; the card says "declined", with the words it already used for a
refusal under it, and a task that ended on its own with nothing else done reads "Nothing done after 3 steps: you said no", not "Done in 3 steps". The model is
told the answer exactly as the provider gave it, and a rejection in the words it always was; nothing names the person's reasons.
*Provisional*: `exclude` and `ask-agent` are the person choosing a different way forward, not saying no to the whole task. They are
listed because the call did not go ahead and a card reading "done" for it would be wrong; a card line of their own would settle it.

A code whose function rejects `denied` for the person's no needs no line here (the wallet's Reject, the feed target's Not now), because
the rejection is read by its code. A router rewrites a provider's message to one fixed wording per code, so a code is the only thing a
caller can read of a no.

**`keep_site` sends a folder the page made, and the model sends nothing of it.** A CAR is bytes no model can write, and a CAR in base64 through
`importChunk` would put a whole site into the model's context twice. So the tool reads the folder from the workspace, makes the directory
with the importer's fixed parameters ([`folder-car.ts`](folder-car.ts): the same files always come to the same content id),
and makes `importBegin`, one `importChunk` for each part the node says it takes, and `importEnd` through the handle the person's grant gave.
Every floor applies to those calls as it does to a model's own: the browser draws the plan card, then the sheet of each call, and a call
outside the plan is a question of its own. A Not now or a Reject on any one of them ends the tool there, so no later part is sent, and the card and the Record read it as the person's no, as for any call; the node
drops the open import when it has been idle for two minutes, since the code has no call to abandon one. A plan covers the tool's calls by
naming the three functions and not `keep_site`: the card is the browser's, drawn from the code's own functions, so a step that names the tool
would be refused as a function its code does not define. The tool is offered only beside all three functions, so a person who left the group
that keeps files off gives the model neither. Its bounds come from the code's own definition (the largest import `importBegin` takes, and the
largest part `importChunk` carries) and the workspace's file count, and a folder past either is refused in words before any call. The model is
answered with the content id, the number of files and their bytes, and the card with the numbers alone. Each call is counted under the code like
any other call of it, and the node's answer is held to what was sent (the bytes it counted, the content id it kept) before the folder is called kept.

**`publish_folder` sends the folder as `keep_site` does, as one ustar archive.** `SWARM_0_4` takes a folder as bytes a model cannot write, so the four
upload functions get no tool of their own. The tool follows an upload that outlasts its call with `uploadStatus`, which waits as long as a call may;
in a mode that asks, each of those reads is confirmed like any call of the publish group. Once `upload` has been made, a call that ends without an
answer is never reported as "nothing was published". *Provisional*: a long upload costs a question per status read; a floor that does not gate a status
read would settle it.
