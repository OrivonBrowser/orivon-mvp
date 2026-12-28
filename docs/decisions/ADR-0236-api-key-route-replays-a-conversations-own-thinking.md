# ADR-0236: The API-key route gives a conversation's own signed thinking back to the model that wrote it

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-17
- **Type:** architecture / security
- **Decided by:** AI recommendation, within the owner's ask (2026-11-16) that the built-in agent think the way a Claude Code
  session does. The bounds below are *provisional*
- **Builds on:** [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`, whose
  items carry no signature)

## Decision

On a connection made with an API key, spoken in Anthropic's Messages format, the browser keeps the thinking a model
signed in one call and gives it back to that model in the next call of the same conversation, so a task that works in
steps does not plan again at every step without the reasoning it already did.

- **What is kept.** After a call that ended normally (a stop or a tool call, never a cancelled, failed or cut-off one),
  the finished message of the model: its blocks in order, with the thinking, its signature, the words and the tool calls.
  A message that holds no thinking, or whose calls a caller would be handed cut short, is not kept: sending it as history
  loses nothing.
- **Where, and for how long.** In the memory of the models integration's page alone. It is never written to a file, never in a report
  or a record of calls, and never returned: no item and no final value of `LLM_0_1` carries a signature, and
  `stream-mapping.ts` has no way to make one. It is bounded (provisional: 128 turns of a conversation, 256 KiB a turn,
  16 MiB and 256 conversations in all with the least recently used conversation going first, and a conversation not
  used for an hour forgotten) and cleared when the connection is removed or its key is not the one the turns were kept
  under. A turn that is lost goes back as history, as every turn did before.
- **Keyed by** the connection, the model, and the key the provider already makes of the caller and the conversation id
  (an HMAC of the caller the router names and the id the caller wrote, under bytes made for the process). It rests on
  nothing a caller can write or guess: another site that writes the same id is a different caller and finds nothing.
  A call with no conversation id, or whose caller the router does not name, keeps and finds nothing.
- **Found by** a hash of the turn as the caller sends it back: its words with the spaces taken out, and its calls (id, name,
  arguments with keys in order). The caller is handed exactly those, so it can hold them whole, in the pieces they streamed in
  or trimmed, and a turn it changed is a different turn.
- **What is sent.** A turn that is found is given to the library as the model's own message, with the blocks it sent. Every
  other turn is history, as today. When any turn is given back, the request carries
  `thinking.block_binding: { prefix_mismatch_behavior: "drop_block" }` and the beta `thinking-binding-controls-2026-08-01`,
  so a history the caller cut or edited (the agent drops its early turns when its context is full) makes the service drop
  the blocks it can no longer bind, not refuse the request.
- **Which models.** Those the library's catalogue marks as thinking adaptively and as taking the binding controls
  (`supportsMidConvoEffort`), today `claude-fable-5-1`, `claude-haiku-5-5`, `claude-opus-5`, `claude-opus-5-5` and
  `claude-sonnet-5-5`. The mark is read, never copied into the model the library is given: it would add per-message effort
  markers and an effort of `low` to every request. Every other model, every other kind of connection and the person's own
  Claude Code are sent as before.

## Context

A Claude Code session hands the model its own earlier reasoning back at every step of a tool loop. `LLM_0_1` carries
no signature, so the API-key route relabelled every earlier turn as another model's, and the library drops the thinking blocks
of another model. At each step the model planned again from the words alone, and a service that bills thinking billed
it again. The owner asked that the agent think like a session does.

## Alternatives considered

- **Keep the blocks in the caller, by putting them in `LLM_0_1`.** A caller sends the conversation back, so the
  signature would travel with it. Rejected: it hands signed model output to every page and integration that asks, to read,
  replay or edit, and the contract is the durable asset: every app ever written for it would carry a field that one
  route can use.
- **Always send history.** The service's documentation says the model answers without the reasoning a stripped history
  carried, not that it refuses. Rejected: it is today's re-planning at every step of the longest task a person starts,
  and the reason the owner asked.
- **Keep the blocks in a file, to survive a restart.** Rejected: model output that was never shown would stay on the disk
  for no use, since a conversation that outlives the process has lost the service's own cache of it.
- **Send the binding in a `headers` option.** Rejected: a header the library is given for `anthropic-beta` replaces its own
  list of betas; the body hook adds one to it.

## Reasoning

The model's own blocks are the only thing that carries its reasoning to the next step, and only the model that made them,
for the call it was made in, can use them. Keeping them in the integration's page, under a key the caller cannot make, keeps
the contract free of them and the caller from them. `drop_block` makes the choice safe where it is weakest, a history the
caller edited, because the cost of a wrong guess becomes a block dropped and not a request refused. Reading the library's
mark means a new model starts to be given its thinking back when the library that knows it is updated, with no list of
ids here.

## Consequences

- The integration's page holds model output between calls: up to 16 MiB of it, for at most an hour after a conversation's last
  use, in memory. A bug report states counts of it and no content: for each way a call ended, the calls that gave thinking back and the turns
  they gave, and what is kept for a connection (conversations, turns, bytes), so a failed call can be told from one that carried thinking.
- A caller is the principal the router names for the call. An integration that asks the model for several sites is one caller and keeps their
  conversations apart by the ids it writes, as it already does for the key a service is given.
- The request of a step now depends on the steps before it: a turn that was lost (a restart, a bound, an hour) is sent as
  history, and the model's thinking for that step is not available to the next.
- The request carries a beta header the library names and the service documents; a service that stops accepting it makes
  the calls that carry it fail until the library is updated. *Provisional:* the service's answer to a run with a real key
  is the check that the blocks are accepted, kept in their place and not reported as transformed.
- The thinking given back is part of the input of each later step, so a long task sends more input than it did.

## Reversibility

- **Cost to reverse:** cheap. The store and the lookup are two files and one branch of `conversationOf`; removing them
  sends every turn as history again.
- **What would make us revisit:** the service answers a request that carries replayed blocks with `input_transformations`
  that drop them, or with a 400; or the library stops marking models with `supportsMidConvoEffort`; or a conversation's turns
  are found to outlive what a person expects to be kept in memory.
