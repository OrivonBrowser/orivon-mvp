# ADR-0208: The AI intent agent is an integration that reaches the world only through codes

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / security
- **Decided by:** owner (the agent acts on intentions through standard codes; consent where an Account is called);
  AI recommendation for the floors and bounds below, which are *provisional*
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (registry, exclusive groups),
  [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-0156](ADR-0156-four-risk-levels-and-softening-by-web3-score.md) (risk levels),
  [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (a language model is a standard code the person's providers answer: `LLM_0_1`)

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
- **A name the agent looks up is answered from the chain alone.** `NAMES_0_1` and `NAMES_0_2` are `free` for the agent, and a name is
  the model's choice, so its lookup follows no offchain (EIP-3668) gateway: a name whose records one answers is `unavailable`, in words
  that say so (an integration is handed the code alone, so the agent's model reads the ordinary `unavailable`), and no request goes to the
  server the name's owner picked. The name reaches only the Ethereum nodes and name resolvers
  the person ordered. A site's lookup and the browser's own loads follow gateways as before.
- **Content is marked untrusted.** Tool results and fetched pages reach the model wrapped as untrusted. A page is read
  through `WEB_FETCH_0_1`: the first fetch from each origin asks, and loopback and the local network are refused.
- **Budgets.** A task has no step or token limit of its own; the person's daily limit on the AI model, when they set one, is the
  one stop ([ADR-0243](ADR-0243-an-integration-has-no-daily-model-limit-unless-the-person-sets-one.md)).
- **Off by default.** Settings holds the switch, and switching it off ends work in flight.
- **The agent declares a panel, and the browser frames it.** The declaration names a page of the agent's own bundle. That
  page is shown in the side panel of every window, in a view of the agent's host session (so with the same seal, and no
  second host), and reaches the agent's hidden page only over a channel of that session. The frame around it (the
  agent's name and site, a full view, Stop) is drawn by the browser, outside the page, so the page cannot pass for the
  browser's controls or hide Stop. A declaration without a panel, or with one outside its bundle, is refused when it is
  read and when it is installed.
- **Stop and the switch end the same things.** Each answers every code call of the agent's principal `closed` at the
  router, streams included, closes its panels and ends its host; the agent starts fresh the next time it is opened. The
  bug report states the switch, the agent in use (the declaration id only), whether a panel is open and how the work last
  ended. The full view widens the panel across the page area rather than opening a tab: *provisional*, settled by use.
- **The agent Orivon ships is an ordinary package.** Orivon pre-installs it (`agent.orivon.eth`) as it does its other packages: it runs in a
  host as any installed agent does, its row can be removed, and nothing in the browser names it. Another agent takes its place only on the
  person's answer, and it then stays idle.
- **An agent starts with the reads.** A row of an AI agent starts on only for a group that only reads, and a read that can send what it saw
  out still only reads. A group that writes, spends, changes a name, keeps files or publishes starts off, and the person turns on each one
  they want; so does a group the browser has no verdict on. Whether a group only reads is the floor of its section for an AI agent (`free`,
  as above) and the reach table's verdict that it puts nothing on a network; the reach table alone would leave a change of a name on, because
  the wallet's own sheet asks for it on every call. The question that adds an agent a site offers starts the same way, and so does the one
  that updates it: an update asks only about what is new, so a group the person allowed before stays as they left it. The agent Orivon
  pre-installs is given the rows as drawn with no question, so it can read from its first start, and AI agents are off until the person
  turns them on. Every other type of integration starts every optional row on. A group is turned on or off later in the entry of the agent on
  the Integrations page, as in the entry of any integration, with a switch for each group of each code it uses that is not required. The
  question of an agent says so in fixed words, and the model is told, in fixed words, that a group that is off is turned on there.
- **An agent may hold the wallet beside the web**, which no other type that acts as no site does may:
  [ADR-0283](ADR-0283-an-ai-agent-may-hold-the-wallet-beside-the-web.md).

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
