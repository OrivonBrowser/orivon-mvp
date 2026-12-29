# ADR-0204: A language model is a standard code the person's providers answer

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / product
- **Decided by:** owner (the code's name; Web3sites use the person's model from the first release, through any provider
  the person connected, subscriptions included; an ordinary website is asked for it as a Web3site is, with a stronger
  warning on the code that sends the conversation out); AI recommendation for the rest. Its groups, its risk and every bound
  below are *provisional*
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (codes and their modules),
  [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (reach classes),
  [ADR-0203](ADR-0203-a-code-function-may-stream-its-result.md) (streamed results)

## Decision

Access to a language model is the standard code `LLM_0_1`, of kind `network-node`, answered by the providers the person
connected, in the order the person set. Neither a Web3site nor an integration ever names a provider, holds a credential,
or learns which provider answered.

- **Group `respond`**: "Use your AI model". Risk 5. What a provider learns: everything sent to it, which means the
  person's messages, what the caller adds, and attached files.
- **`models()`** returns at most 64 entries: `id`, `name`, `contextTokens`, `outputTokens`, `tools` (whether it can call
  tools) and `images` (whether it reads them).
- **`respond(request)`** streams its result. The request:
  - `model?` (an id from `models()`);
  - `instructions?` (at most 64 KiB);
  - `input`: the whole conversation, as messages from the user, the assistant or a tool. A user message holds text and
    image parts; an assistant message holds text parts and the tool calls it made (an id, a name and the arguments); a
    tool message holds the text or image parts of one result and the id of the call it answers. An image is its bytes
    and a media type (PNG, JPEG, WebP or GIF), not text, so it costs what it weighs;
  - `tools?`: at most 128, each a name of letters, digits, `_` and `-`, a description and its parameters as a JSON
    Schema written as text, since the type language has no schema of its own;
  - `maxOutputTokens?`;
  - `conversationId?`, which only lets a provider reuse a cache (see Stateless).

  The stream's items are `text`, `reasoning`, `toolCall` (a whole call: an id, a name and the arguments as JSON text,
  at most 65,000 characters, so the item stays within the 64 KiB an item of a stream may carry beside its id and name)
  and `usage` (the tokens used so far). The final result is a `stopReason` (`end`, `tool`, `length`, `refused`,
  `cancelled`) with the total usage. The type language has no union, so an item is one object with a `type` and the
  fields of its type; a consumer treats a `text` item with no text, or a `toolCall` with no id, as a fault of the
  provider.
- **One call carries 1 MiB in all** (`USE_LIMITS.callPayloadBytes`), the images included. That holds a conversation of
  about a quarter million tokens of text, and five or six screenshots of 128 to 150 KiB beside the largest
  instructions and a full list of tools, so a caller that holds more keeps the latest pictures. The bound is not
  raised for this code: it is every call's, and a larger one would be a per-function bound in the module format.
- **The group is `read`, and the function `respond` sends out.** The conversation is all the caller holds and goes to a
  third party, so the reach tables class `respond` as a function that sends: a type that holds keys or addresses is
  refused the code, and another logic type's install prompt names the channel. It is not a `write` function, because
  a failure before the first item must let the router ask the next provider.
- **Stateless.** Every call carries the whole conversation. A provider may keep a cache keyed by the caller's
  `conversationId`, and may never require one.
- **Fallback happens only before the first item.** A stream that fails part-way fails, and is never resumed elsewhere.
  A provider that cannot answer now, because it is not connected, is out of plan usage or does not serve the model
  asked for, answers `unavailable`, which is what makes the router ask the next one. A request that breaks the rules
  of the code is refused by the provider before it connects anywhere, with `invalid`; the browser tells the router
  `unavailable` for it, as for every failure of an integration. A model that cannot do what is asked is passed over for
  the next one, and a provider left with none answers `unavailable`, so the router asks the next provider (one whose
  model can do more may take it) and an asker that no provider can take reads `unavailable`. `invalid` reaches an asker
  only from the browser's own checks.
- **No silent change of who pays.** A connection billed per request answers after a plan's limit only when the person
  turned that on. With it off, a plan out of usage ends the call with `limit` before any item, so the router asks no
  other. One case is outside the rule: when the plan cannot be asked at all (the Claude Code integration has crashed or
  been set aside, the call serves a website on a tunnel, or Claude Code has never listed its models), a connection billed
  per request can answer.
- **Credentials stay inside the provider.** Callers and the agent never see them.
- **What is kept of a call.** The models integration keeps each connection's use per day, with no caller and no content;
  the report states facts about the connections and no model id. The browser keeps no record of calls.
- **Who may call it.** Integrations that declare `LLM_0_1` in `uses`, and Web3sites, from the first release.
  - A site's grant carries a daily budget the person sets (ADR-0205, a metered group's grant carries a daily budget the
    person sets).
  - A site's call is answered by the same providers, in the same order, as any other caller's, subscriptions included.
    A site never learns how its call was answered, so it has nothing to choose between. The grant and its budget are the
    person's controls.
  - `respond` carries that meter (the tokens its final value reports, else the request's output limit, else a stated
    default), so it is offered to every holder alike: a site, an installed integration and an extension each hold a grant
    with a budget. `models` is listed in the group and is not counted.
- **Pages also reach it through the Prompt API.** `LanguageModel` is a compatibility layer over `LLM_0_1`, injected
  in the top frame of a page in a secure context, a registered Web3site's or an ordinary website's, and nowhere else (not
  in a subframe, not on a page that is not a secure context, not on an extension's own page):
  - `availability()` answers `downloadable` before a grant whatever is connected and whatever options are given, so a
    page never learns whether the person connected a model, and a page that then calls `create()` gets the question
    the specification expects of a model that must first be fetched; a kind of input no model here takes (audio) is
    `unavailable` alike, because that does not depend on what the person connected;
  - `create()` asks for the grant, through the question `orivon.use` asks, only with the page's transient user
    activation, and rejects with `NotAllowedError` otherwise;
  - the session's input quota is the chosen model's context from `models()`. The daily budget is the person's to
    set and to see and is never told to a page: a spent budget rejects with `NotAllowedError` and words that say the
    site's daily limit for the AI model is spent, with no number;
  - the conversation is held by the session in the page and sent whole with each prompt; a refusal reaches the page
    as `orivon.use` would give it, and names no provider or plan.
  - **An ordinary website asking for the model is asked more strongly.** A website is any origin no manifest is
    registered for (the registration is the person's own install decision). The question for `respond` of `LLM_0_1`,
    whether `create()` or `orivon.use` raises it, is drawn in the warning style, says that the page is an ordinary
    website and what a Web3site's code is held to (fixed by its address and checked against it when it loads) while
    this page's is whatever its server sends, and offers Not now, Only this time and Allow on this site with a second
    press on the two that accept. The words claim no more than the loader guarantees and say nothing about what a
    Web3site does with its code. A registered Web3site's question, and a website's question for any other code, are
    asked as before. Registration needs no change to the broker: `use.request` never required it.
  - **Why the warning is on the question and not on the interface.** A website can already call `orivon.use` for the
    code and receive the same question, so a warning only on `LanguageModel` would leave that door bare. The code is
    the one that sends the person's conversation out, which is why no other code gets it.
  - **What the person is told is bounded by what can be said.** A Claude Code connection runs with no tools and no
    settings, so a hostile page's prompt reaches a model that has no file or network reach of its own; what the page
    does gain is the person's usage, bounded by the daily budget, and the words the model produces, which it reads.

The providers are integrations: `orivon.models` (API keys, ChatGPT plans and local models) and Claude Code
(`claude-code`, added by the person). Core holds the code, the router and the budget, and no provider
([ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md)).

## Context

People already pay for a model: a ChatGPT or Claude plan, an API key, or a model on their own machine. The browser's
own agent needs one, and so does any Web3site that wants AI features without running a backend or putting a key in its
code. The spec already gives the browser's agent the type `AI intent agent`, which reaches the world only through codes.
A model is therefore one more code.

## Alternatives considered

- **A per-provider switch for Web3sites.** It makes a site's feature depend on how the person pays for a model, which
  the site cannot see and should not have to. The budget already bounds what a site spends, whatever the provider.

- **A model API inside the agent only.** It loses Web3sites and third-party agents, and ties every provider to one agent.
- **A `CapabilityKind`.** Integrations moved resource access to codes. A kind has no provider order, no module and no
  decoder.
- **The Prompt API (`LanguageModel`) as the contract.** It faces pages, has no provider choice, and lists tool use as
  later work. It becomes a compatibility layer over `LLM_0_1`, as `window.ethereum` is over the ETH codes.
- **One vendor's wire format (chat completions) as the code.** It ties the code to that vendor's changes. The code
  stays neutral, and each provider translates.

- **A website offered Only this time and Not now alone.** Rejected: a website is asked as a Web3site is, with the same three answers.
  The risk it answered (a held grant lets a page whose code the server chooses open sessions on later visits with no
  click) is met by the stronger warning, the second press and the daily budget.
- **The warning on every code a website asks.** Rejected: only this code sends the person's conversation out, and a
  warning on a read of a public address would teach the person to press through it.
- **A lower default budget for a website.** Rejected: one default for every holder, and the amount box is in every
  question.

## Consequences

- Streamed results become part of the code machinery.
- A provider is held to what any provider can do with no network and no model: refuse a request that is wrong, and
  answer `unavailable` for a model it does not serve. With a model behind it, it is held to the shape of a plain
  answer, of one that uses a tool and of a short one. No one can ask a model for an exact stream, so the exact items,
  the tool call, `length` and `refused` are checked in the scripted model every later test uses, not in the module.
- Every provider maps its vendor's events onto the code's items.
- Budgets per grant ship with the code, because a provider billed per request spends the person's money and a
  subscription spends the person's plan.
- What a vendor's terms say about a subscription used by other software is shown to the person when they connect that
  provider, so the choice is theirs and made knowingly.
- The day's use against a website's daily budget is shown nowhere yet: Settings lists registered Web3sites only, so the
  budget a website's question sets is enforced and its use is not drawn until a listing for websites exists.
- Model providers are integrations the Web3 Score can judge, so privacy claims about a provider come from a score,
  not from its own description.

## Reversibility

- **Cost to reverse:** moderate. `MAJOR` 0 is provisional, so the shape may still change.
- **What would make us revisit:** a second, independent agent or provider that cannot use this shape, or the Prompt API
  becoming a cross-browser standard with tool use, which would favour aligning the code with it.
