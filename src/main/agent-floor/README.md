# `src/main/agent-floor/`: what the browser asks the person before an AI agent writes or spends

**What lives here.** The floors for every call an AI agent makes through a code: the core decides, from the section of the group a
function belongs to and its effect, whether the person must press for the call, and the agent's own code never decides it. The person
may put each agent in a mode that answers some of those questions for them (section Modes). An
agent is an integration whose registry row is of type `ai-agent`, whoever made it. A site that
calls the same group keeps the rules it has, so nothing here touches a call whose caller is not such an agent.

| File | Job |
|---|---|
| `gate.ts` | Pure over its dependencies: `declare` (the plan), `admit` (a call), `end` (Stop). Asks one question at a time per agent, refuses past four waiting, and turns every no into the same `denied` |
| `plan.ts` | Pure: reads a declared plan (`readPlan`), keeps the accepted one per agent, says which call it covers and when it ends (`PLAN_VALID_MS`) |
| `plan-card.ts` | Pure: the card drawn for a plan, or for a call outside the plan, as a question the shell draws; the card that ends Plan mode has three presses |
| `modes.ts` | Pure: the four modes (`manual`, `edits`, `plan`, `auto`), their words, and the table of what each does to a plan card (`planCardShown`) and to a composed read (`composedReadAsks`); what each does to a call (`callVerdict`) is [`../../standards/agent-modes.ts`](../../standards/agent-modes.ts), which an agent may read to word its tools, re-exported here |
| `answered-by-mode.ts` | `answeredByMode`: the one place that says whether Auto answers a question about an agent's call (`AUTO_ANSWERS`), counted |
| `mode-store.ts` | Each agent's mode, by principal, kept in the profile (`agent-modes.json`), bounded and validated; Manual for anything it cannot read |
| `agent-confirm.ts` | Pure: the confirmation sheet for one call, with the decoder's facts or the arguments in the shape language's words, and the agent's reason apart |
| `counts.ts` | Pure: how the questions ended, by section, what each mode answered itself, what Auto answered of the other questions, and how often the mode was changed and from where, for `orivon://report`. Counts only |
| `address-keys.ts` | Pure: an address or a content id as the record compares it (`normalAddress`, `readKey`), and the ones a text names (`keysIn`), to a bound |
| `seen-record.ts` | Pure: what the browser showed each agent, and what the person wrote to it, kept in memory and bounded, and ended with the run |
| `read-calls.ts` | Pure: the address a call sends out, read by what the module of its code says of the function (`sends`: the argument that holds it, a path inside, the scheme it is shown under and who receives it). A function that says nothing is no read; a string where an address goes that no key can be made of (a web address that is not http or https or is too long to name, empty text under a scheme) is `malformed` |
| `reads.ts` | Pure over its dependencies: `heard` (an answer the agent was given), `asked` (a request to the model), `admit` (a read of an address or a reference), `admitCall` (the same for a call, read by `read-calls.ts`) and `end`. Asks one question at a time per agent, refuses past four waiting, closes an open or waiting question when the agent stops, ends a call with a `malformed` address as `denied` at once with no question, and counts how each ended |
| `reads-question.ts`, `asker-words.ts` | Pure: the question for an address, reference or name the model composed, in full, and who receives it, and the words that name who asks: the declared name and the site |
| `seat.ts` | Where the gate, the record of what an agent was shown, the person's two questions and the store of modes are kept for the subsystems that start apart; `modeOf`, `setMode` (with the origin of a choice, which it counts) and `onModeChange` are how the shell's UI reaches a mode |
| `shell-asks.ts`, `install-agent-asks.ts` | The two questions over the shell's windows; the installer seats them |

The floor table itself is [`../../standards/floors.ts`](../../standards/floors.ts) (`agentFloor`), the view of a call that the
card and the sheet read is [`../../standards/call-view.ts`](../../standards/call-view.ts), and the payload a decoder reads from a
call's arguments is [`../../standards/decoders/call-payloads.ts`](../../standards/decoders/call-payloads.ts).

**Where a call is stopped.** In the integration host's channel ([`../integration-host/channel.ts`](../integration-host/channel.ts)),
between the broker's grant check and the router, for plain calls, streams and the Account's door alike. The router has no
confirmation of its own and is not the place: a call reaches it only after the person pressed. `agent.plan` and `agent.mode` (which only reads the seat's mode for the host's own principal) are members of
`window.orivonIntegration` that only an agent's host has (`INTEGRATION_HOST_AGENT_ARGUMENT`, set from the registry row), and a
plan or a mode request from any other host is refused and counts against that host.

**What an agent reads.** Reading an address is not a write and has no floor, but an address is also what an agent can send out: one its
model wrote can carry what it has read. A call of an agent that sends an address out (a function whose module says `sends`, for any code) therefore waits at the same door as the
floors, before any provider answers it, built in or the person's own: `read-calls.ts` reads the address from the call, and `reads.ts` lets the call
go on when the browser itself showed the agent that address in the run and asks the person otherwise. Whatever answers, the addresses in its answer
count as shown. An address that cannot be read as one is refused the same way, with no question, so a provider is never left to decide what it means. A call another integration makes inside one of the agent's calls meets the same rule, through the agent's door. The providers keep only what is
theirs; none of them knows whether a caller is an agent. The record is made at the same door, since the channel hands it each request and each answer; the installer is
[`../standards/install-agent-reads.ts`](../standards/install-agent-reads.ts).

**Tied to Electron, in `shell-asks.ts` and `install-agent-asks.ts` only.** The rest imports nothing from `electron` and runs
under plain vitest.

**What it depends on.** [`../shell/confirm-sheet/`](../shell/confirm-sheet/) and [`../shell/question/`](../shell/question/) for the
two questions, [`../../standards/`](../../standards/) for the registry's view, [`../wallet/confirm-facts.ts`](../wallet/confirm-facts.ts)
for the facts strip, [`../diagnostics/`](../diagnostics/) reads `counts.ts` through the agent panel's reader.

**What it must never import.** The agent's loop, model or panel: this folder decides what the person is asked and knows nothing of
what the agent is for.

**Owner stream.** `integrations`.

## Modes

An agent is in `manual` until the person puts it in another mode; only main code sets one (`setMode` in `seat.ts`), never a page or the agent.

| Question | Manual | Edit automatically | Plan | Auto |
|---|---|---|---|---|
| Plan card | asks | only for steps that still ask | always, ends Plan | none |
| Call of a `gate` floor, effect `none` or `local` | plan, then a sheet each call | goes | refused, no question | goes |
| Call of a `gate` floor, effect `network` | plan, then a sheet each call | plan, then a sheet each call | refused, no question | goes |
| Call of an `own-sheet` floor | plan, then the Account's or the payment's sheet | the same | refused, no question | that sheet only |
| Call of an `each-call` floor | plan, then a sheet each call | the same | refused, no question | a sheet each call, no card |
| Read of an address the model composed | asks | asks | asks | goes |
| Read of a website, the sheet of a function that confirms each call | asks | asks | asks | goes, kept nowhere |

Go ahead on the Plan card accepts the plan and moves the agent to Manual or Edit automatically in one press; Keep planning is the way out
and the mode stays Plan. A refusal in Plan is `denied` like every no.

## Design notes

**A payment or a signature is pressed for each time, whoever answers it.** The wallet and the payments draw a sheet for every caller (`own-sheet`); for any other answerer (a resolver, a third party) the
confirmation here does in every mode (`each-call`, [`own-sheet.ts`](../../standards/own-sheet.ts)).

**A mode skips the agent's questions, never the Account's or the payment's.** The Account's signing sheet (`../wallet/sign-flow.ts`, through
`../wallet/crypto-provider.ts`), the payment sheet (`../payments/ask-payment.ts`) and the grant of a group are outside this folder and ask whoever the caller
is, so Auto lets the call past the floor and those still ask. The page reader and the sheet of a function its standard marks confirm each call ask `answeredByMode` where they would question the person about an agent's call, and Auto answers both. The answer is kept nowhere, so Manual asks about the same website or folder; a stored refusal still refuses. A plan the person never saw is not kept as accepted, so a later switch to Manual asks for it again; a mode is read at a call's turn, so a switch applies to calls waiting in the line.

**The reason the agent gives is a label, not a fact.** The plan carries a short reason for each step; the sheet shows it apart
from the facts strip, under a caption that says the agent wrote it, as plain text of one line. The facts are the browser's:
the decoder's reading, or the arguments in words.

**An unreadable call is the worst one.** When a call has a decoder and the decoder refuses its payload, the sheet says the browser
cannot read the request and rates it severe. It is never shown as if it were harmless.

**Every no is the same no.** Not now, Reject, Escape, a tab that left and a seam that was never seated all reach the agent as
`denied` with the same message. Only the end of the call itself (Stop, the host going, the grant taken back) is `closed`.

**An address the browser showed is the agent's to read; every other asks, once.** What the browser showed is the address each of its answers
ended at, the addresses and references in the text of what it answered. An answer of the model is never counted, whatever it holds. Nor is a read of
what the agent stored itself (a call that takes arguments, changes something and reads no address out): every byte of it is the agent's, so an address in
it was written, not shown. Its own content id stays readable. The addresses in
the person's own messages are not believed from any agent: only the agent knows what was typed, so an address the person typed is asked about once.
`believesWords` in `reads.ts` is the one predicate that says whose messages count. What was shown ends with the conversation: the request an agent sends its model names one, and a new name starts the record again, for any agent, since that only takes away what may be read unasked. Allow once lets that read go on and is not an allowance: what the read answered names the address it ended at, so the same address read again
goes on, and any other asks. A refusal is not kept, and a question that goes away with its call is counted `closed` and answers nothing.
A third-party provider the person placed ahead of a built-in one answers a read before this step is reached, which this rule cannot see.

**The floor table and the plan limits are provisional.** Practice tests with real tasks settle which sections tire the person and
which miss something; the table in `floors.ts` says why each section is where it is.

**A plan covers a call by the function the call is, whoever makes it.** The `keep_site` tool of the agent package ([`../../packages/agent/`](../../packages/agent/README.md)) makes `importBegin`, `importChunk`
and `importEnd` of `IPFS_0_2` on the agent's behalf, and the gate sees three ordinary calls of an agent: the plan the person accepted covers
them when it names those three functions, and a call no accepted plan covers is put to the person as a call outside the plan, each time a
different function is first called. The plan names the functions, not the tool, because the card is drawn from the code's own definition and
must say what the browser will be asked; a step naming a tool the code does not define is refused. Nothing in the gate knows the tool exists.
