# ADR-0240: The model and the effort are the person's choice, per connection

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-18
- **Type:** product / architecture
- **Decided by:** owner (the person chooses the model and the reasoning effort of each connection, from the models the
  connection itself lists, the person's Claude Code included); AI recommendation for the rules below, which are
  *provisional* where they say so
- **Builds on:** [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`),
  [ADR-0215](ADR-0215-the-built-in-claude-provider-runs-the-persons-own-claude-code.md) (the person's Claude Code),
  [ADR-0236](ADR-0236-api-key-route-replays-a-conversations-own-thinking.md) (thinking on the API-key route)

## Decision

The person may choose, for each connection that answers `LLM_0_1`, one model from the list that connection gives now and
one reasoning effort. Both are optional and independent: a connection with neither chosen runs as it always did.

- **`LLM_0_1` carries neither.** Its `models()` entries and the `respond` request gain no field for an effort or for
  "the person's model", so no app learns what the person chose or has to ask. A call that names a model (`request.model`)
  still gets that model.
- **The model chosen applies only when a caller names none.** A call that names no model runs the chosen model while the
  connection still lists it. With none chosen it runs what it ran before: the first model an API-key connection lists,
  and for the person's Claude Code the model the program itself calls `default`.
- **The effort chosen applies to whichever model runs**, the chosen one or one a caller named, when that model takes the
  level. A model that does not take it runs with its own effort and the call is counted as having dropped the choice. An
  effort is judged on the model that will run, so one choice of effort is not lost when a caller names another model.
- **What a model takes is read, never typed.** For the person's Claude Code, the levels the program lists for that model
  (`supportedEffortLevels`). For an API-key connection spoken through the Messages route, every level from `low` to
  `max` for a model the library's catalogue marks as thinking adaptively (`compat.forceAdaptiveThinking`, the test the
  thinking replay already uses), and `xhigh` only where the catalogue maps it natively; no model of another route and no
  model without that mark offers an effort. *Provisional*: a model that thinks with a token budget, and the other
  services' own settings, are not offered an effort until a mapping is proven against each service.
- **A change is checked when it is made.** The request names a model the connection lists and an effort the model that
  will run takes, or the connection says why not (`unknown-model`, `no-effort`, `unknown-connection`, `not-saved`) and
  nothing changes. `null` returns a field to the connection's default. A model change leaves out an effort the new
  model does not take, with no error, unless the same request names one.
- **A choice the connection no longer lists is not an error.** It is kept, calls run as if it were not chosen, and the
  page is told the model is not listed. A person who connects again starts with no choice.
- **Where it is kept.** An API-key connection keeps it in its own record, so removing the connection removes the choice;
  the person's Claude Code keeps it in the file that says the connection exists. A private session keeps it in memory.
- **What the integration's page draws.** On each connected row that lists models: a Model select (Default first, named for the
  model it stands for, then the models the connection lists, with the program's own description under the one shown) and,
  while the model that runs takes any, an Effort select ("Model's default" and the levels in order). A Claude Code row also
  has Detect again. A change sends the field that changed and the row is drawn again from what main holds, so a refusal
  puts the select back and says main's words beside it. A choice the connection no longer offers is shown as such in the
  select, with one line that says calls use the default; choosing Default (or an effort, or any model) clears it.
- **What a report says (`orivon://report`).** Per connection, whether a model is chosen (`none`), and if so whether it is
  still listed (`listed` or `not-listed`), never which one, and the effort chosen as a level or `model-default`; with
  the calls counted by the effort they ran with (a level, or `none`) and how many dropped the chosen effort. A model
  id is a caller's or a service's choice of words, so no report names one.

## Context

Choosing nothing was the only possibility: the Claude Code route ran the program's default and an effort the browser
fixed in code, and an API-key route ran whichever model a caller named or the first of the list. The Models settings page
could not offer a choice, and a person on a Claude subscription saw no change from anything they set. The Claude Code
route lists the models the program offers; this decision lets the person pick among them and the efforts they take, on
both routes, and gives that page everything it needs from main: the list per connection with each
model's name, description and efforts, the choice, and whether it is still listed.

## Alternatives considered

- **A model and an effort in the `LLM_0_1` request.** Rejected: every app written for Orivon would carry a provider's
  vocabulary (an effort name means different things on different services) and the type is the most expensive thing here to change. The person's
  choice stays the person's.
- **One choice for the whole browser.** Rejected: the ids and the levels differ per connection, and a choice for a
  model one connection does not list would be silently wrong for it.
- **An effort for budgeted-thinking models, as a thinking budget.** Rejected for now: it changes what a request costs and
  how much thinking is shown, with no per-level contract from the service. It can be added per model once measured.
- **Applying the chosen model to a call that names another.** Rejected: an app that names a model asked for it, and the
  agent's own choices must not be overridden by a setting the person made elsewhere.
- **Storing the choice in the settings file, by connection id.** Rejected: it would outlive the connection and need its
  own cleanup; kept with the connection, it goes with it.

## Reasoning

The choice belongs to the person, the capability surface stays as small as it is, and the browser already knows what each
connection lists, so it can refuse what cannot run instead of failing a call later. On the API-key route the library
sends the effort as the service's own `output_config.effort`
(`node_modules/@earendil-works/pi-ai/dist/api/anthropic-messages.js:981-986`: for a model marked `forceAdaptiveThinking`,
`options.effort` is `output_config.effort` beside `thinking: { type: 'adaptive', display }`). The per-message effort markers
and the binding controls (`:900`, `:975`, `:1241-1245`) are reached only for a model with `supportsMidConvoEffort`, which
the browser never gives the library, so the request, the thinking replay and the summaries are unchanged.

## Consequences

- A stored choice can name a model that has gone: the page and the report say so, the calls fall back, and nothing is
  repaired for the person. The person's Claude Code is asked for its list when the page opens, so a model the program
  stopped offering shows as not listed there.
- Two more fields in each connection's record and in the Claude connection's file, and a page-facing request to choose
  and one to detect the program's models again. The Models page draws both.
- The report gains fixed words and counts per connection; a spec holds it to naming no model.
- An effort that is not taken by the model that runs is dropped quietly (and counted), which a person may read as the
  setting not working: the page says which model runs and whether the effort applies to it (`effortListed`).

## Reversibility

- **Cost to reverse:** cheap. Nothing leaves the browser: the choice is two optional fields that an older build ignores
  and the contract is untouched.
- **What would make us revisit:** a service that takes an effort on a model the catalogue does not mark; an app that must
  know the person's model (it would need its own capability and its own grant, not a field here); or a mapping from the
  levels to a thinking budget proven per model.
