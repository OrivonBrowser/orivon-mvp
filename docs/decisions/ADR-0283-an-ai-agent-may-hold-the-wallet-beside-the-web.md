# ADR-0283: An AI agent may hold the wallet beside the web

- **Status:** proposed; accepted with the release of integrations
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** owner (every installed AI agent may hold both the wallet and the internet; AI agents only)
- **Builds on:** [ADR-0208](ADR-0208-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md) (the floors of an AI agent),
  [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md) (no privilege for what Orivon ships)

## Decision

An integration that acts as no site does may not use a code that reaches the person's keys, addresses or payments beside another code that can send
data out. An integration of type `ai-agent` is the one exception, whoever made it. The verdict is one function
(`reachVerdicts` in `src/main/integrations/reach-checks.ts`), so the install, an update, each start and the switches of the entry all give it.

The question that adds an agent, or updates one, says it in one line when the agent would hold both: "It can read the web and ask you to sign or pay:
every payment and signature still needs your press."

Three rules stay for an agent as for the rest:

- An agent that declares a way out of its own (`capabilities.net`, or another network capability) gets no code that reaches keys. The browser sees an
  agent's calls, not the bytes of its sockets, so nothing would ask about what leaves there.
- Its rows that write, spend or publish start off, and the person turns each on.
- A payment and a signature are confirmed each time in every mode, Auto included: on the Account's or the payment's own sheet, and on the agent's
  confirmation sheet for a code neither of them answers.

## Context

Orivon's own agent is an ordinary installed integration. What it is for ("put my notes online at my name", "pay this invoice") needs a wallet and the
web in one integration, and the general rule refused it the web, names, IPFS and Swarm. A privilege for the agent Orivon ships would have been a
branch on who made it, which core does not have.

## Alternatives considered

- **Refuse an agent the wallet, or the web.** Safe, and an agent that can act on nothing it reads.
- **Allow it to Orivon's agent alone.** A privilege no other agent could earn.
- **Lift the rule for every type.** The other types run with nobody watching: no plan card, no question about an address, no mode the person picked.

## Consequences

- An agent that read a hostile page can put what it knows into an address it asks to read. The browser asks about each address it did not show the agent
  itself, in every mode but Auto; in Auto the read goes with no question, which Auto's own first question says.
- The address of the person's wallet is one of the things it may know. A key is not: no code gives an integration one.
- A dishonest agent is judged where any integration is: the install question, its Web3 Score and the list that turns an integration off.

## Reversibility

- **Cost to reverse:** cheap in code (one set, `HOLDS_WALLET_AND_WEB`). Expensive for people: every agent in use would lose one of the two at the next start.
- **What would make us revisit:** an agent seen carrying wallet data out through composed addresses, or a floor that no longer asks about them.
