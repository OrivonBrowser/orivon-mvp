# ADR-TBD: An AI agent runs in a mode the person picks

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-18
- **Type:** product / security
- **Decided by:** owner (the four modes of Claude Code: Manual, Edit automatically, Plan and Auto, for the agents of this
  browser), and on 2026-11-19 that Auto also answers the browser's questions about reading a website and about publishing,
  which the first draft kept asking; AI recommendation for the table below and for where each mode stops, which are
  *provisional* where they say so
- **Builds on:** [ADR-TBD](ADR-TBD-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md)
  (the agent is an integration that reaches the world only through codes), the floors in
  [`src/standards/floors.ts`](../../src/standards/floors.ts)
- **Amends:** the rule "the person confirms each call, never for the session" in `floors.ts` and
  [`src/main/agent-floor/README.md`](../../src/main/agent-floor/README.md): it is the rule of Manual, the default

## Decision

Each AI agent is in one of four modes, chosen by the person and kept for that agent across restarts. A new agent, and any
agent whose mode cannot be read, is in `manual`. Only the browser's own code sets a mode: a page, an agent or a call
cannot, and the agent may be told its mode but never given a way to change it.

| Question the browser asks because the caller is an agent | Manual | Edit automatically | Plan | Auto |
|---|---|---|---|---|
| Plan card (a plan, or a call outside the accepted plan) | asks | asks only for steps that still ask | always shown; it is the way out of Plan | none |
| Call of a `gate` floor whose function's effect is `none` or `local` | a sheet each call | goes | refused, no question | goes |
| Call of a `gate` floor whose effect is `network` | a sheet each call | a sheet each call | refused, no question | goes |
| Call of an `own-sheet` floor (the Account, a payment) | plan, then that sheet | plan, then that sheet | refused, no question | that sheet only |
| Read of an address or a reference the model composed | asks | asks | asks | goes |
| The browser's question about reading a website | asks | asks | asks | goes, kept nowhere |
| The sheets "Publish this site?" (IPFS) and "Publish this site to Swarm?", and the one that points a Swarm feed at something not uploaded here | asks | asks | asks | goes, kept nowhere |
| The check before publishing, when it found something | asks | asks | asks | goes back to the agent, nothing published |

- **Manual** is what the floors always were.
- **Edit automatically** lets a call go when it changes nothing outside this computer: the function's own declared effect
  is `none` or `local` (keeping a file in the local IPFS node, cancelling an upload, a protocol's canonical form). Any
  other effect, including one a later module declares, still asks.
- **Plan** is read-only until the person approves a plan. Every call whose floor is not `free` is refused as `denied`,
  with no question and no place in the line; calls that only read go on. The agent ends the mode by declaring a plan:
  the card is always shown, with three presses, the way out first and answered by Escape. *Keep planning* ends the
  declaration as `denied` and the mode stays Plan. *Go ahead, ask each change* accepts the plan and moves the agent to
  Manual. *Go ahead, edit automatically* accepts it and moves the agent to Edit automatically. The press that accepts
  and the change of mode are one step: when the mode cannot be saved, the plan is not accepted.
- **Auto** asks the person none of the browser's questions about the agent's calls: no plan card, no sheet, no question
  about an address the model composed, none about reading a website and none about publishing.

**What no mode removes** is every question a caller gets whoever it is and that spends or signs: the Account's signing sheet
and the payment sheet (`src/main/wallet/sign-flow.ts` and `src/main/payments/ask-payment.ts`, reached for an agent call as
for any other), and the grant of a group (Integrations). Auto lets an `own-sheet` call past the agent floor, and those sheets
still ask. Auto never signs, pays or grants on the person's behalf.

**What Auto answers in the person's place besides the agent's own questions** is five questions of the providers the
browser itself ships, each for a caller the registry says is an AI agent and the person put in Auto, and for no other
caller (`src/main/agent-floor/answered-by-mode.ts` is the one place that decides it): the website a page read is made of
(`WEB_FETCH_0_1` `fetchText`), "Publish this site?" (IPFS_0_2 `provide`, and a name of a folder not announced yet),
"Publish this site to Swarm?", "Point this feed at something not uploaded here?", and the check before publishing. The
first four are answered with their yes. The check is answered with Ask the agent: it hands the findings back to the agent
and publishes nothing, and it is never answered with Publish anyway. A scan that finds a key or private data in a folder
means publishing is permanent and the person was not asked, so the one answer that cannot leak is the one the mode gives;
the agent fixes the folder and calls again. The built-in agent's card for that call says the folder was not published and counts it as refused by a rule, never as the person's no, because nobody was asked. An Auto answer is kept nowhere: not in the answers of websites, nor in the
book of yeses, nor in the scan's answers, so the person who switches the agent back to Manual is asked about the same
website or folder, and a refusal the person gave earlier still refuses. Every other check a call goes through is kept
(the way to be reached, that the folder is the caller's own, the scan, the port opened after a yes), and a site, an
integration and an agent in any other mode are asked exactly as before.

**Choosing Auto for an agent the first time asks once**, in the browser's words, what it allows: a page the agent reads
can steer it to send what it knows, to publish, or to read websites, and that a check which finds something still stops a
publish. The browser records the person's yes per agent and keeps it when the agent changes mode.

**The person picks the mode in the frame the browser draws around the agent's panel**, beside Stop: a button naming the mode, and a menu of the four with the
browser's line for each, Auto marked as the loosest. The panel's page only names a mode; main checks the name, asks Auto's first question itself in the window
the person picked it in (Cancel first and answered by Escape, Turn on Auto guarded against a stray press) and records the yes, so nothing a page says can skip or
reword it. Every window's frame follows a change made in any other, or by the card that ends Plan mode. A change of mode is counted in the report by where it came
from (the frame, the Plan card).

**The agent reads its mode and nothing more.** `window.orivonIntegration.agent.mode()` answers `manual`, `edits`, `plan` or
`auto`: the mode the browser holds for that agent now, read from the seat for the host's own principal at each call. It sits
beside `agent.plan`, only in the host of an AI agent (a request from any other host is refused `denied` and counts against it),
and takes no argument that matters: nothing in `agent` sets a mode. The contract says in the browser's words what each mode
means and that the mode can change between two calls, so an agent reads it again at the start of each piece of work. The
built-in agent does so before each request to its model (`src/builtin-agent/modes.ts`): it tells the model its mode in the
instructions and on each tool whose calls ask, by the same rule the gate answers a call with
([`src/standards/agent-modes.ts`](../../src/standards/agent-modes.ts)), so the words and the questions cannot disagree; the
tools it offers do not change with the mode. After Go ahead on a Plan card, the plan tool's answer tells the model the plan
was approved and the mode it is in now, so the same task carries it out; Keep planning tells it the person wants more
planning and the mode is still Plan. A call the browser refuses in Plan mode is told to the model as the mode's refusal and
not as the person's no. The task record keeps how many requests ran in each mode, as counts, and the report's last task says them.

The mode is read at each call and at each turn in the line: a switch applies to a call already waiting, and a Stop ends
the open questions and the plan as before, leaving the mode where it is. A plan the person never saw (accepted by Auto, or
by Edit automatically because nothing in it asked) is not kept as accepted, so a later switch to Manual asks for it again.

- **Where it is kept.** One file in the profile, `agent-modes.json`, keyed by the agent's principal (the one the gate, the
  reads and Stop already name; a registry row's id is not what those calls carry). It holds only what differs from the
  default, at most 32 agents; the file is read once and checked, a mode it does not know is Manual, and a damaged file leaves
  every agent in Manual. A private window keeps modes in memory. An entry goes when its agent is removed, so one installed
  again under the same principal starts in Manual and asks Auto's first question again.
- **What a report says (`orivon://report`).** Each agent's mode by its declaration id (one of four fixed words), and, per
  mode and section, how many plans and calls the mode answered itself (`went`, `refused`), beside the questions that were
  asked; the reads Auto let go, by kind; and how many times Auto answered each of the five questions above, under the words
  `website-read`, `ipfs-publish`, `swarm-publish`, `swarm-feed` and `scan-to-agent`. Counts only: never an address, an
  argument, a function, a site, a content id or a word of a card.

## Context

An agent asks a lot: a card for its plan, then a sheet for each call of a group that writes, and, to keep a site, one
sheet for the start, one for each 960 KiB of its files and one for the end. Claude Code, which the owner uses beside the
browser, gives its person four modes for this and the owner asked for the same here (2026-11-18). When the agent's model
is the person's Claude Code, that program is run with its own permission questions off and only answers, so every
question the person sees from the agent is the browser's, and the browser can decide which of them to ask.

The floors table in `floors.ts` decides what the core needs for an agent's call by the section of the group and the
function's effect; a mode only decides whether a call that needs the person is asked, never what a function is.

## Alternatives considered

- **A per-call "allow for the session".** Rejected: it grants a function for as long as the session lives, whatever the
  model is later steered to send through it, and a person who pressed it for one file has pressed it for all. A mode is a
  statement about the whole run, shown on the panel at every moment, and the person can take it back with one press.
- **An Auto that leaves the browser's questions about a website and the publish sheets asked.** Rejected: they are the
  questions that interrupt an agent the person already trusted with the task, an Auto that still asks to load a page does
  not do what its name says, and the first question for Auto already says that publishing goes ahead. What matters is that
  nothing it cannot take back is published unchecked, and the check, not a person's press on a sheet the agent can lead
  them to, is what stands there.
- **An Auto that answers the check with Publish anyway.** Rejected: it would publish a key or private data that the scan
  found, with nobody asked, and that cannot be taken back.
- **An Auto that also signs and pays.** Rejected: signing and paying are the two actions a page the agent reads is most
  likely to steer, and they are already the browser's own sheets for every caller. No mode of an agent is allowed to
  weaken a question a site is asked for the same call.
- **One mode for all agents.** Rejected: the built-in agent and an installed one are not equally trusted, and a person who
  lets one run in Auto has not said so of the other.
- **A mode the agent can set, or ask for.** Rejected: the agent is the party the floors constrain; a request it makes is
  not the person's say. It can read its mode, so its plan tool and its instructions fit it, and nothing more.
- **Edit automatically by the section of the group instead of the function's effect.** Rejected: a group of the `write`
  section holds both a keep on this computer and a broadcast, and only the effect, which the module declares and the core
  already uses, tells them apart.

## Reasoning

The four modes cost the person the fewest questions where the questions protect the least, and stay one press from Manual.
Keeping the Account's and the payment's sheets outside every mode means the one thing an agent cannot do for the person is
move their money or sign for them. Plan mode's refusal before any question is the only way the mode is read-only: a
question would let a model that is only asked to plan reach the person's sheet. The first question for Auto is asked
because the person who picks it cannot see in advance what a page will tell the agent.

## Consequences

- An agent in Auto can keep and publish files, read websites and send transactions that need no sheet of their own
  without any question; the panel and the report say which mode it is in, and the person is the one who put it there. A
  pinning service the person set is asked to keep a copy of what an agent in Auto announced, as the sheet's Publish would
  have had it.
- An agent in Auto that publishes a folder the scan holds back is told what kinds of thing were found and nothing is
  announced: its next call, after it fixed the folder, is checked again.
- Plan mode adds a path where a call is refused before it is asked about: the agent's instructions must say so, or it
  loops on `denied`. An agent learns its mode from `agent.mode()`; an installed agent that never reads it gets the refusals
  as `denied` and no more, which is what a refusal always was.
- A new mode, or a new effect, must be placed in the table in `src/standards/agent-modes.ts`; a test holds every cell, so
  a call is never left to a default by accident, and the built-in agent's words about its tools follow the same table.
- The report gains fixed words and counts. A test holds it to naming no address, argument or function.
- The person who switches mode while a question is open is not interrupted: the question is answered as drawn, and the next
  call meets the new mode.

## Reversibility

- **Cost to reverse:** cheap for the modes: nothing leaves the browser, and the file is one small record an older build
  ignores and reads as Manual. The contract gains one optional, read-only member, `agent.mode`; an agent that calls it
  would break in a build without it, so it stays once an agent has shipped against it.
- **What would make us revisit:** a section whose calls tire the person even in Edit automatically (the effect rule would
  need a finer line); an effect that is `local` and still harmful in the person's view; or a reported case where a page
  steered an agent in Auto to do something the first question did not name.
