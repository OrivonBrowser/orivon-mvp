# ADR-0215: Claude plans are answered by the person's own Claude Code

- **Status:** proposed (draft); accepted with the release of integrations; *provisional* until Anthropic says whether it
  approves or objects
- **Date:** 2026-11-05
- **Type:** product / security
- **Decided by:** owner (use the person's installed Claude Code for Claude plans, for the agent and for Web3sites
  alike, since every request goes through that program); AI recommendation for every bound below, which are
  *provisional*
- **Builds on:** [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`),
  [ADR-0284](ADR-0284-an-ai-model-integration-may-run-a-fixed-program.md) (running a program)

## Decision

A person with a Claude Pro, Max or Ultra plan connects it by adding the Claude Code integration (`src/packages/claude-code/`),
which runs the Claude Code they have installed and signed in. It never reads, copies or stores that program's
credentials, and the person adds it themselves: its page quotes Anthropic's terms before Add.

- **Which program.** The `claude` executable the integration declares, found and checked by the browser. The integration
  holds it to a version floor and refuses below it with words saying so.
- **Whose login.** `claude auth status --json` must report a personal plan login and no API-key source. An API key, a
  Team or Enterprise account, and managed policy settings are refused.
- **How it starts.** Three fixed commands (`--version`, `auth status --json`, and a session): the session is `-p` with
  stream-json in and out, its own tools, settings sources, slash commands and session persistence off, a strict MCP
  configuration with no server, and `--permission-mode dontAsk`, under a fixed short environment (`declaration.ts`).
- **How it is spoken to.** The caller's instructions and Orivon's tool server are given in the `initialize` message, the
  model and effort are set and read back, and tool calls travel as messages on the program's own lines (`wire.ts`). No
  file is written and no port is opened. A tool call becomes a `toolCall` item of `LLM_0_1`, and the next call with its
  result resumes the program.
- **Who may use it.** Every caller of `LLM_0_1` the person's grants allow, Web3sites included, inside the site's budget.
  Claude Code connects by itself, never through a tunnel, so a site on a tunnel gets no answer from it.
- **Paying.** A connection billed per request never takes over unless the person turns that on (it is off by default).
- **What it keeps.** The list of models, so a signed-out program answers calls with `limit` and not with a change of payer.

## Context

People ask to use the plan they already pay for. Anthropic's legal and compliance page says Anthropic "does not permit
third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro,
Max, or Ultra plan credentials on behalf of their users", and that this does not "prevent an end user from signing in
to the unmodified Claude Code binary with their own Claude subscription". Its Agent SDK documentation says: "Unless previously approved,
Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including
agents built on the Claude Agent SDK." Neither page addresses a browser that runs the person's own installed, unmodified and signed-in Claude Code. That use draws on the person's plan limits, under the person's own login. The person's account carries
the risk of a different reading. The connect flow says so, and quotes Anthropic's sentences on plan limits: Orivon uses your
own Claude Code, under your plan's terms.

## Alternatives considered

- **API keys only.** Safe, but it leaves out the plan the person already pays for.
- **Reading the program's stored OAuth token.** It copies a credential, breaks when the program rotates it, and is plainly
  outside what the documentation allows.
- **The Agent SDK inside Orivon.** Its documented authentication for third-party products is an API key.
- **Core runs the program.** Rejected: core would hold one vendor's flags, login rules and wire format.

## Consequences

- The program's flags and messages are an interface Orivon does not control. The version floor and the start checks catch
  a change before a session starts.
- It needs qualifying on Windows and macOS as well as Linux.
- Usage-limit errors are coarse, and the program's own loop compacts context.
- What the program sends and where is its own: Orivon cannot see it.

## Reversibility

- **Cost to reverse:** cheap. It is one integration, and removing it leaves the others.
- **What would make us revisit:** Anthropic objecting, or approving a sign-in route of its own, either of which settles
  *provisional*; or a change of the program that breaks the integration.
