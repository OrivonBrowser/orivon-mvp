# `src/main/agent-floor/`: what the browser asks the person before an AI agent writes or spends

**What lives here.** The floors for every call an AI agent makes through a code: the core decides, from the section of the group a
function belongs to and its effect, whether the person must press for the call, and the agent's own code never decides it. An
agent is an integration whose registry row is of type `ai-agent`; the built-in agent and an installed one are alike. A site that
calls the same group keeps the rules it has, so nothing here touches a call whose caller is not such an agent.

| File | Job |
|---|---|
| `gate.ts` | Pure over its dependencies: `declare` (the plan), `admit` (a call), `end` (Stop). Asks one question at a time per agent, refuses past four waiting, and turns every no into the same `denied` |
| `plan.ts` | Pure: reads a declared plan (`readPlan`), keeps the accepted one per agent, says which call it covers and when it ends (`PLAN_VALID_MS`) |
| `plan-card.ts` | Pure: the card drawn for a plan, or for a call outside the plan, as a question the shell draws |
| `agent-confirm.ts` | Pure: the confirmation sheet for one call, with the decoder's facts or the arguments in the shape language's words, and the agent's reason apart |
| `counts.ts` | Pure: how the questions ended, by section, for `orivon://report`. Counts only |
| `seat.ts` | Where the gate and the person's two questions are kept for the subsystems that start apart |
| `shell-asks.ts`, `install-agent-asks.ts` | The two questions over the shell's windows; the installer seats them |

The floor table itself is [`../../standards/floors.ts`](../../standards/floors.ts) (`agentFloor`), the view of a call that the
card and the sheet read is [`../../standards/call-view.ts`](../../standards/call-view.ts), and the payload a decoder reads from a
call's arguments is [`../../standards/decoders/call-payloads.ts`](../../standards/decoders/call-payloads.ts).

**Where a call is stopped.** In the integration host's channel ([`../integration-host/channel.ts`](../integration-host/channel.ts)),
between the broker's grant check and the router, for plain calls, streams and the Account's door alike. The router has no
confirmation of its own and is not the place: a call reaches it only after the person pressed. `agent.plan` is a member of
`window.orivonIntegration` that only an agent's host has (`INTEGRATION_HOST_AGENT_ARGUMENT`, set from the registry row), and a
plan from any other host is refused and counts against that host.

**Tied to Electron, in `shell-asks.ts` and `install-agent-asks.ts` only.** The rest imports nothing from `electron` and runs
under plain vitest.

**What it depends on.** [`../shell/confirm-sheet/`](../shell/confirm-sheet/) and [`../shell/question/`](../shell/question/) for the
two questions, [`../../standards/`](../../standards/) for the registry's view, [`../wallet/confirm-facts.ts`](../wallet/confirm-facts.ts)
for the facts strip, [`../diagnostics/`](../diagnostics/) reads `counts.ts` through the agent panel's reader.

**What it must never import.** The agent's loop, model or panel: this folder decides what the person is asked and knows nothing of
what the agent is for.

**Owner stream.** `integrations`.

## Design notes

**The reason the agent gives is a label, not a fact.** The plan carries a short reason for each step; the sheet shows it apart
from the facts strip, under a caption that says the agent wrote it, as plain text of one line. The facts are the browser's:
the decoder's reading, or the arguments in words.

**An unreadable call is the worst one.** When a call has a decoder and the decoder refuses its payload, the sheet says the browser
cannot read the request and rates it severe. It is never shown as if it were harmless.

**Every no is the same no.** Not now, Reject, Escape, a tab that left and a seam that was never seated all reach the agent as
`denied` with the same message. Only the end of the call itself (Stop, the host going, the grant taken back) is `closed`.

**The floor table and the plan limits are provisional.** Practice tests with real tasks settle which sections tire the person and
which miss something; the table in `floors.ts` says why each section is where it is.

**A plan covers a call by the function the call is, whoever makes it.** The built-in agent's `keep_site` tool makes `importBegin`, `importChunk`
and `importEnd` of `IPFS_0_2` on the agent's behalf, and the gate sees three ordinary calls of an agent: the plan the person accepted covers
them when it names those three functions, and a call no accepted plan covers is put to the person as a call outside the plan, each time a
different function is first called. The plan names the functions, not the tool, because the card is drawn from the code's own definition and
must say what the browser will be asked; a step naming a tool the code does not define is refused. Nothing in the gate knows the tool exists.
