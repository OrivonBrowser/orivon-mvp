# `src/packages/agent/integration/codes/`: the codes the AI agent may use, as its tools

**What lives here.** What turns a code the person allowed the built-in agent into tools its model can call. For each code the agent
asks to use, the hidden page asks `orivonIntegration.use` for the handle at the start of a task. A code the person allowed gives one
tool per function of the group they allowed, written from the standard's own module: the parameter schema from the argument shapes,
the description from the group's words and the module's description, the name from the code and the function. A code the person did
not allow gives no handle and no tool, and the model is told in words which code it may not use and each group of a code that is off. A `plan` tool lets the agent put the
calls it is about to make to the person before it makes them. Two more tools work on a folder of the workspace without the model handling its bytes: `keep_site` keeps it in the IPFS node through the
code's own import calls, and `publish_folder` publishes it to Swarm through the code's own upload calls.

| File | Job |
|---|---|
| `uses.ts` | The codes the agent asks to use, each with the line the person reads, and the order their tools are offered in |
| `modules.ts` | The module of each of those codes (its functions, shapes and groups), bundled from the standards the browser ships |
| `names.ts` | The name of a tool from its code and function, its inverse, and the label the panel shows for a call |
| `schema.ts` | A parameter schema from the argument shapes of a function, and the positional arguments back from what the model gave |
| `results.ts` | A result or a refusal as text for the model, and as the outcome and card words the person sees; the mark of a call the person said no to; and the code and function of each call of a plan, which the task keeps for its record |
| `declines.ts` | The answers of the official codes that are the person's no, as a fixed table of code, function, result member and value, and the one question "is this answer one of them" |
| `tools.ts` | The tools of one code: the argument check before any call, the call, and how it is counted |
| `site-folder.ts` | What the tools that send a folder use: which folder, whether it fits what the browser takes, its files, and the CAR the page makes of it |
| `folder-call.ts` | What those two tools share: what their calls ask, and one call of the code through its handle, counted |
| `publish-folder.ts` | The `publish_folder` tool: sends a folder of the workspace as one ustar archive with `uploadBegin`, `uploadChunk`, `upload` and `uploadStatus` |
| `keep-site.ts` | The `keep_site` tool: sends the CAR of a folder of the workspace with `importBegin`, `importChunk` and `importEnd` through the code's handle |
| `plan-tool.ts` | The `plan` tool: the steps handed unchanged to the browser, and what each answer of the person means to the model |
| `access.ts` | The tools of a task: which codes are allowed now, the tools of those, the `plan` tool, the codes that are not allowed, and the groups that are off |
| `counts.ts` | Counts of calls by code and outcome and of plans by outcome, kept in the agent's session for a bug report |

**Tied to Electron?** No. Plain TypeScript for a Chromium page; the counts take the storage they are given and run under
`fake-indexeddb`. Durable: the module of a code is its standard, not an engine's API.

**What it depends on.** [`../../../../contracts/`](../../../../contracts/) for the handle, the plan step and the shape types; [`../workspace/`](../workspace/) and [`../build/bounds.ts`](../build/bounds.ts) for the files `keep_site` reads and the name of the folder a build writes; [`../../../../protocols/car/`](../../../../protocols/car/) for the CAR's bytes and [`../../../../protocols/tar/`](../../../../protocols/tar/) for the archive's;
[`../../../../standards/`](../../../../standards/) for the JSON modules the tools are made from;
[`../../../../broker/policy/`](../../../../broker/policy/) for the code grammar, the shape language's checker and its quantity expression, so a
tool refuses an argument in the words and by the rule the browser would; the tool type of `@earendil-works/pi-agent-core`.

**What it must never import.** `electron`, anything under `../../../../main/`, or a module that reaches the network. A call goes out only
through a handle `orivonIntegration.use` gave, and the browser decides whether it may run.

**Owner stream.** `integrations`.

## Design notes

In [`DESIGN.md`](DESIGN.md).
