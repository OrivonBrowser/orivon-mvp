# `src/builtin-agent/codes/`: the codes the AI agent may use, as its tools

**What lives here.** What turns a code the person allowed the built-in agent into tools its model can call. For each code the agent
asks to use, the hidden page asks `orivonIntegration.use` for the handle at the start of a task. A code the person allowed gives one
tool per function of the group they allowed, written from the standard's own module: the parameter schema from the argument shapes,
the description from the group's words and the module's description, the name from the code and the function. A code the person did
not allow gives no handle and no tool, and the model is told in words which code it may not use. A `plan` tool lets the agent put the
calls it is about to make to the person before it makes them.

| File | Job |
|---|---|
| `uses.ts` | The codes the agent asks to use, each with the line the person reads, and the order their tools are offered in |
| `modules.ts` | The module of each of those codes (its functions, shapes and groups), bundled from the standards the browser ships |
| `names.ts` | The name of a tool from its code and function, its inverse, and the label the panel shows for a call |
| `schema.ts` | A parameter schema from the argument shapes of a function, and the positional arguments back from what the model gave |
| `results.ts` | A result or a refusal as text for the model, and as the outcome and card words the person sees; and the code and function of each call of a plan, which the task keeps for its record |
| `tools.ts` | The tools of one code: the argument check before any call, the call, and how it is counted |
| `plan-tool.ts` | The `plan` tool: the steps handed unchanged to the browser, and what each answer of the person means to the model |
| `access.ts` | The tools of a task: which codes are allowed now, the tools of those, the `plan` tool, and the codes that are not allowed |
| `counts.ts` | Counts of calls by code and outcome and of plans by outcome, kept in the agent's session for a bug report |

**Tied to Electron?** No. Plain TypeScript for a Chromium page; the counts take the storage they are given and run under
`fake-indexeddb`. Durable: the module of a code is its standard, not an engine's API.

**What it depends on.** [`../../contracts/`](../../contracts/) for the handle, the plan step and the shape types;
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

**The counts are numbers and the codes the agent has tools for.** A count carries a code name from `uses.ts`, one of four outcomes
(`ok`, `invalid`, `denied`, `failed`) or one of three plan outcomes (`allowed`, `declined`, `failed`), and nothing the agent was
given or wrote. A refusal the person caused (Not now, Stop, a withdrawn grant) counts as `denied`, and any other failure as `failed`.
