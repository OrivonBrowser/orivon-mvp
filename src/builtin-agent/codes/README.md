# `src/builtin-agent/codes/`: the codes the AI agent may use, as its tools

**What lives here.** What turns a code the person allowed the built-in agent into tools its model can call. For each code the agent
asks to use, the hidden page asks `orivonIntegration.use` for the handle at the start of a task. A code the person allowed gives one
tool per function of the group they allowed, written from the standard's own module: the parameter schema from the argument shapes,
the description from the group's words and the module's description, the name from the code and the function. A code the person did
not allow gives no handle and no tool, and the model is told in words which code it may not use and each group of a code that is off. A `plan` tool lets the agent put the
calls it is about to make to the person before it makes them. Two more tools work on a folder of the workspace without the model handling its bytes: `keep_site` keeps it in the IPFS node through the
code's own import calls, and `check_site` runs it in a view nobody sees and gives the model a report and a picture of what it showed.

| File | Job |
|---|---|
| `uses.ts` | The codes the agent asks to use, each with the line the person reads, and the order their tools are offered in |
| `modules.ts` | The module of each of those codes (its functions, shapes and groups), bundled from the standards the browser ships |
| `names.ts` | The name of a tool from its code and function, its inverse, and the label the panel shows for a call |
| `schema.ts` | A parameter schema from the argument shapes of a function, and the positional arguments back from what the model gave |
| `results.ts` | A result or a refusal as text for the model, and as the outcome and card words the person sees; the mark of a call the person said no to; and the code and function of each call of a plan, which the task keeps for its record |
| `declines.ts` | The answers of the official codes that are the person's no, as a fixed table of code, function, result member and value, and the one question "is this answer one of them" |
| `tools.ts` | The tools of one code: the argument check before any call, the call, and how it is counted |
| `site-folder.ts` | What the two tools that send a folder share: which folder, whether it fits what the browser takes, and the CAR the page makes of it |
| `keep-site.ts` | The `keep_site` tool: sends the CAR of a folder of the workspace with `importBegin`, `importChunk` and `importEnd` through the code's handle |
| `check-site.ts` | The `check_site` tool: sends the CAR of a folder to the code's `previewInspectFolder`, and answers a short report and the picture it made |
| `plan-tool.ts` | The `plan` tool: the steps handed unchanged to the browser, and what each answer of the person means to the model |
| `access.ts` | The tools of a task: which codes are allowed now, the tools of those, the `plan` tool, the codes that are not allowed, and the groups that are off |
| `counts.ts` | Counts of calls by code and outcome and of plans by outcome, kept in the agent's session for a bug report |

**Tied to Electron?** No. Plain TypeScript for a Chromium page; the counts take the storage they are given and run under
`fake-indexeddb`. Durable: the module of a code is its standard, not an engine's API.

**What it depends on.** [`../../contracts/`](../../contracts/) for the handle, the plan step and the shape types; [`../workspace/`](../workspace/) and [`../build/bounds.ts`](../build/bounds.ts) for the files `keep_site` and `check_site` read and the name of the folder a build writes; [`../../protocols/ipfs/folder-car.ts`](../../protocols/ipfs/folder-car.ts) for the CAR of a folder;
[`../../standards/`](../../standards/) for the JSON modules the tools are made from;
[`../../broker/policy/`](../../broker/policy/) for the code grammar, the shape language's checker and its quantity expression, so a
tool refuses an argument in the words and by the rule the browser would; the tool type of `@earendil-works/pi-agent-core`.

**What it must never import.** `electron`, anything under `../../main/`, or a module that reaches the network. A call goes out only
through a handle `orivonIntegration.use` gave, and the browser decides whether it may run.

**Owner stream.** `integrations`.

## Design notes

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
browser said by its code, not by its own words, so a message from a code's provider is never repeated to the model.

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
`SWARM_0_2` `upload`, and the status `declined` of `NAMES_0_2` `setRecord`. A test reads every line against the module it names, and fails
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
with the importer's fixed parameters ([`folder-car.ts`](../../protocols/ipfs/folder-car.ts): the same files always come to the same content id),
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

**`check_site` looks at a site without keeping it, so the person is asked nothing, and the picture goes to the model only if the model can read one.** A
look that kept the folder first would be three calls that write, each its own sheet, every time the model looked again after a fix; so the tool
hands the CAR it made to `previewInspectFolder`, which takes the folder inline, runs it with no network in a view that is never shown, and keeps,
pins and writes nothing. Its bound on the CAR's bytes is read from the code's own definition, and its bound on the CAR's blocks is the one the browser applies; a folder past either is refused before any call, in
words that give its size and the bound and say to make the built folder smaller, never by falling back to keeping it. An answer of `invalid` for a folder the page built names those bounds too. The tool is offered only beside that function, and in
its place the model is not given the code's own `previewInspect` and `previewInspectFolder`: one way to look at a site, whose picture reaches the model
as a picture and not as the count of the bytes it is made of. The model reads a short report: what the page threw, the console's warnings and errors and
the loads that failed or were turned away (each list bounded, each line cut, and a count of what was left out), the title, an excerpt of the visible text, the
size of the picture, and a closing sentence that the check shows the page as it loads and cannot click, type or scroll, show a dialog (a call to `alert`, `confirm`
or `prompt` is ignored and only shows in the console) or see anything that needs the network. A load turned away because the view has no network is said to be a limit of the check, so the model does not chase it, and a file the folder lacks is
said to be a bug. The report and the picture are data the page produced, so the loop wraps them like any other result. The picture is passed on only when it
is a PNG or JPEG of at most the bound the code states; anything else is left out and the report says so. The card is one line, `checked: loaded, 2 errors, 1
console error`, or `checked: loaded, no problems`; the Record and the stored task keep that line and never a byte of the picture.

