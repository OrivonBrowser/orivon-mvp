# ADR-TBD: The AI intent agent is an integration that reaches the world only through codes

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / security
- **Decided by:** owner (the agent acts on intentions through standard codes; consent where an Account is called);
  AI recommendation for the floors and bounds below, which are *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-integration-grant-and-per-profile-registry.md) (registry, exclusive groups),
  [ADR-TBD](ADR-TBD-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-TBD](ADR-TBD-four-risk-levels-and-softening-by-web3-score.md) (risk levels),
  [ADR-TBD](ADR-TBD-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (a language model is a standard code the person's providers answer: `LLM_0_1`)

## Decision

The agent is the integration type `ai-agent`. It sits in an exclusive group (one is active), is page-hosted, and
belongs to the logic reach class. It sees the person's data, so it has no network of its own. Everything it does
outside its own storage is a call to a standard code, made through `orivon.use` as its own principal and under grants
like a site's.

- **Tools are the granted codes.** Each function of a granted group becomes one tool:
  - its arguments become the tool's parameter schema;
  - the group's words and the module's description become the tool's description.

  The agent adds no tool that reaches the outside. Its own tools only touch its own storage: files, checkpoints and the
  build.
- **The core sets floors for an `ai-agent` caller**, and no module, provider or agent can lower them:
  1. A function with the `account` effect is confirmed per call. This floor already holds for every caller.
  2. A function in a group whose section writes or spends is also confirmed per call, and never "for this session".
     Section here means the boundary module's grouping of functions (read, write, spend), not a section of a
     document. The decoder's facts strip shows what will happen.
  3. The confirmation's facts come from the decoder. The agent's own explanation appears beside them, labelled as the
     agent's words.
  4. Before a task's first call with side effects, a plan card lists the intended calls in each group's own words. A
     plan that changes asks again.
  5. Only the person answers a confirmation. No model, classifier or provider can.
- **Content is marked untrusted.** Tool results and fetched pages reach the model wrapped as untrusted. A page is read
  through `WEB_FETCH_0_1`: the first fetch from each origin asks, and loopback and the local network are refused.
- **Budgets.** Each task has a step limit and a token limit, both *provisional*. A spending limit per task is a later
  decision.
- **Off by default.** Settings holds the switch, and switching it off ends work in flight.
- **The built-in agent is packaged like a third-party one.** A third-party agent replaces it only on the person's
  answer, and the built-in one then stays idle.

## Context

A person states an intention ("put my notes online at my name", "move half my ETH to Monero, privately"). The agent
plans it as calls to codes and payment routes. Prompt injection stays bounded to "the agent proposes something wrong,
and you see it before it happens" only while every effect is a code call the browser checks. An agent with tools,
network or approval logic of its own breaks that bound.

## Alternatives considered

- **An agent privileged in the shell, with hand-written tools and approvals.** It cannot be replaced. It must be
  extended for every new standard. It grows an approval layer beside the one the core already enforces.
- **An agent with its own network.** Injected instructions could then carry data to any address. The logic reach class
  exists to stop exactly that.
- **Model-judged approvals (a classifier that waves "ordinary" actions through).** The same kind of model that may be
  injected would judge its own actions.

## Consequences

- The agent does what codes define and nothing else. Driving third-party pages waits for the extension type's grant.
- Confirming every call can tire the person. The plan card, and grouping calls into one question where the floors
  allow it, are what keep that bearable.
- Every new integration widens what the agent can do, under that integration's own grants and decoder.

## Reversibility

- **Cost to reverse:** expensive. The type and its floors become part of the integration contract.
- **What would make us revisit:** an intention people need that no code can express, or confirmation fatigue measured in
  practice tests.
