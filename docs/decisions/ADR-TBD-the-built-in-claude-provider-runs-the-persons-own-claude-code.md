# ADR-TBD: The built-in Claude provider runs the person's own Claude Code

- **Status:** proposed (draft); accepted with the release of integrations; *provisional* until Anthropic says whether it
  approves or objects
- **Date:** 2026-11-05
- **Type:** product / security
- **Decided by:** owner (use the person's installed Claude Code for Claude plans, for the agent and for Web3sites
  alike, since every request goes through that program); AI recommendation for every bound below, which are
  *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`),
  [ADR-0040](ADR-0040-native-shaped-node-features-run-as-webassembly.md) (apps never run machine code)

## Decision

A person with a Claude Pro or Max plan connects it by connecting the Claude Code they have already installed and
signed in. The built-in provider of `LLM_0_1` runs that program and never reads, copies or stores its credentials.

- **Which program.** A native Claude Code installation, judged by the file's magic bytes and never by its extension, so
  a script shim is refused, at or above a version floor checked at every start. Below the floor, the provider refuses
  with words saying so.
- **Whose login.** Before each session, `claude auth status --json` must report the plan login (`authMethod`
  `claude.ai`) and no API-key source; anything else stops the connection with words saying which.
- **How it starts.** No shell is used. The environment is allowlisted: no API keys, no authentication overrides
  (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and `CLAUDE_CODE_OAUTH_TOKEN` each replace the plan login), no
  provider-routing variables (`CLAUDE_CODE_USE_BEDROCK` and its kind), and no inherited Claude configuration paths.
  The flags are `-p` with stream-json in and out, `--system-prompt-file` (a file of the session's own folder that holds
  the caller's instructions, in place of the CLI's own), `--disable-slash-commands`, `--tools ''`, `--setting-sources ''`, `--strict-mcp-config` with Orivon's bridge, `--restricted`,
  `--permission-mode dontAsk` and `--no-session-persistence`. The CLI's own tools are off, it reads no
  settings sources, and its MCP configuration is strict and names only Orivon's bridge. Session persistence, hooks and
  memory are off.
- **What it refuses**, stopping the connection:
  - an API-key login, because the plan, not a key, pays;
  - Team and Enterprise accounts;
  - managed policy files, preferences or registry settings;
  - a startup tool list that differs from the bridge's.
- **The bridge.** A loopback MCP server (Streamable HTTP).
  - Each session gets a random bearer token, and any request carrying an `Origin` header is refused.
  - It offers exactly the tools of the current `respond` call.
  - A tool call from the CLI becomes a `toolCall` item on the `LLM_0_1` stream, and the CLI waits for it. The caller's
    next `respond` call, carrying that call's result, resumes the CLI.
  - The provider keeps one CLI session per conversation id, ends one that sits idle (*provisional*: 10 minutes), and on
    Stop sends `SIGTERM`, then `SIGKILL` after 2 seconds.
- **Scope.** This built-in is the only Orivon code that starts a program on the host, and only this program.
  Integrations, Web3sites and the agent reach it only through `LLM_0_1`. ADR-0040's rule, that an app's natives run as
  WebAssembly, is unchanged.
- **Who may use it.** Every caller of `LLM_0_1` the person's grants allow, Web3sites included: a site's call reaches
  the program as any other caller's does, inside the site's budget.
- **Durable or tied to Electron:** tied to Electron. It lives in the main process and starts a child process.
- **What the record says.** It names Claude Code as the transport, and says Orivon cannot see the program's own network
  use or retries.

## What the build changed in the bounds above

The flags are those measured on the program at version 2.1.296, and the build adds what that program needs to stream and to name the bridge's tools:
`--verbose` and `--include-partial-messages` (stream-json output of a print-mode run needs the first, the text arrives in pieces with the second),
`--model` (the alias the caller asked for) and `--allowedTools` naming each tool of the bridge (`mcp__orivon__<name>`), since `--permission-mode dontAsk` would
otherwise refuse a tool call the person was never in a position to approve. The bridge's address and token are given in a file of the session's private
folder (mode 0600, removed with the session) that `--mcp-config` names, never in the command line, where another user of this computer could read them.
The caller's instructions are in a file of that folder (mode 0600, removed with the session) that `--system-prompt-file` names, never in the command line; instructions longer than
24,000 characters are refused with words saying so, and that the real program answers under a file prompt is a check owed on a real program.

A turn of a caller that begins with a slash is one of the program's own commands, and `/config` rewrites the person's own settings, so no turn reaches the program as one: the flag
`--disable-slash-commands` is fixed, every turn is written through one function that puts `User: ` before it when its first character past white space is a slash, and a first event
that lists a slash command or a skill ends the session. The program is started only when it, and every folder above it, belongs to the person or root, the file is not writable by its
group or anyone, and no folder is writable by anyone unless sticky; a folder writable by its group passes, since Homebrew's are. Windows reports no owner to Node, so nothing of the kind
is checked there. Refused sessions are counted in the report by a fixed word.

The login check refuses a plan it cannot name: only the personal plans (Pro, Max and Ultra) pass, and a value it does not know is refused, not allowed.
The models are asked for by alias (`sonnet`, `opus`, `haiku`), are stated as reading pictures (a user's turn carries them as image blocks of the program's input, and a tool's result as image items of the bridge's reply), and the program has no flag that caps
an answer, so the provider cuts one itself: it ends the answer with the stop `length` once its output reaches the request's `maxOutputTokens` (else 8,192) and
ends the program, because a budget counts a call that nothing reports at that bound and the program could write more. Where to cut is decided by the bytes
streamed while a message is under way, at three bytes to a token, a provisional figure; what is reported is an upper bound, the larger of the program's latest count of the message and the bytes seen
of it, since a token is at least a byte. The call record names `https://api.anthropic.com` as the destination, a constant, since Orivon cannot see where the program sends its
requests. A conversation with no id is answered by a session that ends with its answer; a call that carries the session's earlier messages and only
tool results or new user messages after them continues the same program, and any other call ends the session and starts one from a transcript.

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
- **Reading the CLI's stored OAuth token.** It copies a credential, breaks when the CLI rotates it, and is plainly
  outside what the documentation allows.
- **The Agent SDK inside Orivon.** Its documented authentication for third-party products is an API key.

## Consequences

- The CLI's flags and its startup event are an interface Orivon does not control. The version floor and the startup
  check catch a change before a session starts.
- It needs qualifying on Windows and macOS as well as Linux.
- Usage-limit errors are coarse, and the CLI's own loop compacts context.

## Reversibility

- **Cost to reverse:** cheap. It is one provider, and removing it leaves the others.
- **What would make us revisit:** Anthropic objecting, or approving a sign-in route of its own, either of which settles
  *provisional*; or a CLI change that breaks the bridge.
