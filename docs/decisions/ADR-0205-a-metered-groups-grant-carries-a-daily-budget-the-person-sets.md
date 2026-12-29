# ADR-0205: A metered group's grant carries a daily budget the person sets

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture (contracts) / product
- **Decided by:** owner (Web3sites use the person's AI model from the first release; the count for a call that ends with no
  report, with 50,000 tokens for an image and 1,000 added for a hosted service's own prompt, kept as it is); AI recommendation
  for the mechanism and the other bounds below, which are *provisional*
- **Amended by:** [ADR-0243](ADR-0243-an-integration-has-no-daily-model-limit-unless-the-person-sets-one.md) (an integration has no
  limit unless the person sets one; the agent has no per-task bounds)
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (module format, floors),
  [ADR-0203](ADR-0203-a-code-function-may-stream-its-result.md) (streamed results),
  [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`)

## Decision

A group in a standard module may declare a meter: a unit, the fields of a function's final result that hold how
much a call used, and the field of the request that bounds what a call may use. `LLM_0_1`'s `respond` group meters
tokens. A grant of a metered group carries a daily budget in that unit, or no limit. The browser counts against it and
refuses past it, and counts every call of a grant that has none.

- **Whose grants.** Every grant of a metered group is counted against the principal that holds it: a Web3site, an installed
  integration or an extension. A site's and an extension's carries a budget, the default when the person set none; an integration's
  carries one only when the person set it, and has no limit before (amended by the ADR above). The browser's own principals are not budgeted. A budget that only sites carry is bypassed through a
  site's own integration, which is granted the codes it uses when it is installed.
- **One site's use of an integration has a budget of its own.** A site that calls an installed integration holds no budget of its own for what the
  integration then asks on its behalf: the call is the integration's, counted against the integration's budget as above. The total of
  the integration is the bound, but alone it lets one site spend the integration's whole day and leave every other site, and the person,
  refused until midnight. So a call made inside another origin's chain is also held to a figure for that origin: the most it may use of that
  metered group through the integration in a day. The person sets the figure in the site's grant question, on the row of a group that is not
  metered itself but is answered by an integration that spends a metered group ("Up to 100,000 tokens a day through <the integration's name>"),
  and it is kept on the site's own grant row, so revoking the grant or forgetting the site takes it along. A row asked without one, and a root
  that is not a site (an integration, an extension), is held to half of the integration's budget rounded down and at least one unit, which is
  also what the box starts from, so allowing without touching it changes nothing and no row written before figures were asked may spend more. A
  holder with no limit has no budget to halve, so such a site is held to half of the default, and a figure caps it all the same. A call past the
  figure fails as one past the budget does, `limit` with the reason `budget` and the same words, and is counted under the integration's total and
  under the origin's count. The integration's own calls, and those of a site that holds the grant itself, have no figure. The total is checked
  on every call, figure or none, so what is spent through an integration never passes its budget however many sites use it; two sites can still
  spend the day between them, and the figure only keeps one from doing it alone. A page can never send a figure: it comes from main's
  question, is bounded there (a whole daily budget, never no limit) and again by the broker, and only a site's grant keeps it.
- **Where the count comes from.** The browser reads the provider's reported usage from the final result and adds it to
  the (holder, code, group) total for the day. Two cases are counted in full, at the most the call could have used (the
  call's bound and its input, below):
  - a final result with no usage, or a malformed one;
  - a stream that is cut off or cancelled.

  A provider cannot under-report its way past a budget by omitting usage.
- **The budget.**
  - It is set in the grant prompt, with a default (*provisional*: 200,000 tokens a day) for a site and an extension; an integration,
    the AI agent that comes with the browser included, has no limit until the person sets one.
  - It can be changed on the site's row on the Web3sites page, which shows today's use.
  - It resets at local midnight.
- **No limit is a value.** A grant's budget is a whole number or the value `no limit`, written to the file as those words. A grant
  that says it is never read as the default, as zero or as a large number, and a stored value that is neither a budget nor those
  words is dropped with the row kept, which then gets the default. The browser still counts every call of such a grant, so the day's use,
  the report and the person's page show it; only the refusal at the limit is gone, and the sites that reach such a holder are held to their
  figures all the same. Of a holder's grants of one module, no limit is the largest budget.
- **Past the budget**, a call fails with `limit` and the reason `budget` before it reaches a provider, until the reset
  or until the person raises the budget. A call under way when the budget is crossed finishes; the next is refused.
- **The agent's own use** is not a site budget and has no bound of its own per task: the AI agent that comes with the browser, and
  an agent a site offers, are integrations like any other and have no daily limit until the person sets one (empty means no limit, in
  the question at install and on the entry in Integrations).
- **Any code can meter.** Bytes uploaded to Swarm and calls to a paid node are among the later users.

## Context

Web3sites use the person's model from the first release. A provider billed per request spends the person's money, and
a subscription spends the person's plan limits. A grant that says only "yes" would let one site drain either. The
grants table has no notion of quantity.

## Alternatives considered

- **A per-call confirmation for each model call.** Unusable for chat or summaries, and it trains people to click yes.
- **A budget in money.** Prices differ per provider and per model and change without notice. Tokens are what every
  provider reports.
- **A budget per provider rather than per site.** It does not stop one site from spending the whole allowance.
- **Only a count per site through an integration.** The total spent through an integration would then grow with the number of sites
  that use it, and the budget the person set would bound nothing.
- **A fixed share of the integration's budget for every site.** A guess the person cannot see or change: half stops a site that uses the
  integration as intended and lets one that does not spend half of a large budget. It remains only as what a row asked without a figure is held to.
- **A budget for sites alone.** An integration a site offers is installed with the codes it uses already granted, so
  the site would spend through it without a budget. What holds that path is the site's own figure through the integration, which
  stays when the integration has no limit.

## Consequences

- The module format gains `meter`, and the grant record gains a budget: a contracts change, alone and first.
- A site's grant row gains the figures of its use of integrations, in the broker's own record; nothing in the contracts changes. The broker's
  main-only `budgets` door gains `through` and `changeThrough`, which no transport calls.
- The router counts on every metered call, including cancelled ones.
- A failure reason `budget` joins `limit`.
- The count is kept in a file of its own beside the grants, so a call's count never rewrites a grant or wakes the
  listeners of a grant change.
- A report names the metered group, who holds it as a kind and the numbers, and never the holder or what a call asked.

## Reversibility

- **Cost to reverse:** moderate. Grants recorded with a budget would need migrating.
- **What would make us revisit:** practice tests showing that the defaults stop real sites too early, or that tokens
  mislead people about cost.

## What building it changed

Where the build proved a bound of the draft wrong or too thin:

- **The meter names paths, not one field.** A model reports input and output tokens apart, so `used` is a list of one
  to four paths whose values add up. The request may leave out the field that bounds a call (a model's output limit is
  optional), so the meter also states `boundDefault`, which a call with no such field counts at.
- **A function can be unmetered.** A group may list what it offers without spending (the names of the models), so a
  function says `unmetered` and the group needs at least one that counts.
- **Past the budget a call under way finishes.** The router counts when a call settles. While it runs, the most it may
  use (its bound and what the provider adds) is held against the budget in memory, and a further call is refused once the
  day's total and the held amounts reach it, so calls made side by side cannot overshoot a budget by more than the last
  one admitted.
- **The budget is held by integrations and extensions too** (the first paragraph of the decision).
- **The count is of the module's code.** A profile of a module, or a lower minor of its code, is the same spend, so asking
  under another name cannot multiply a budget.
- **A failure after the provider began counts the bound**, as a cut-off stream does: a deadline, an error that is not
  `unavailable`, and an asker who leaves a call the provider is working on. A call that no provider took up counts nothing.
- **Refusals are counted for the report in memory only.** The use of the day survives a restart; the number of refusals
  does not.
- **A call under way when the browser stops is not counted.** The count is written when a call ends.
- **The question carries a number, and main bounds it.** A row of a metered group in the question a site's `orivon.use`
  raises, in a first visit's declared codes, and in an installation, says the budget in the meter's unit ("Up to
  200,000 tokens a day") with a box. The panel reports the number to main, which holds the row's bounds itself and
  refuses an answer that names a number outside them or no row; a page is never asked and cannot send one. A budget is a
  whole number from 1 (none at all is what switching the group off says) to 1,000,000,000 (a typing slip is not a budget
  no day reaches), checked again by the broker when it records the grant.
- **A site's count through an integration is a part of a day's count, kept apart from it.** The rows of the origins that spent through an integration are in the
  integration's own count file, after its totals, each under the hash of the origin and never the origin itself; they hold at most 256
  (the newest), so a site that comes and goes cannot grow the file or push a total out of it. They are in memory only in a private
  window, and go with the integration's counts when it is forgotten. The integration's page and `orivon://report` read the totals and
  never a row of an origin.
- **The figure is read where it is kept.** The largest figure among the site's rows for that metered group applies. The row keeps at most four
  entries, one for each metered (code, group), the newest; a stored entry that cannot be read is dropped and the row kept, so the site then reads
  as one never asked.
- **The person sees the figure and changes it in the site's panel.** Under "Daily limits" in the site's row in Settings, a line for each integration
  that answers a group the site holds and each metered group that integration holds reads "AI model (respond) through <the integration's name>", the
  day's use the site made through it against the figure it is held to, and a box with Set. A site that was never asked is shown the share it is held
  to, and the line says that the person set none; the share and a figure are told apart, so the line never claims a number the person did not set. A
  change is a whole daily budget and never no limit (the box cannot be emptied), is checked in main and again by the broker, and is put on every row of
  the site that is not metered itself, because the largest figure applies and a lower one on a single row would change nothing while a larger one stayed
  on another. It applies from the next call and keeps the day's use. One figure serves every integration that spends the group for the site, each held
  to it separately. The line names the integration by the name it is installed under, cut as the question cuts it, never by its principal, and a
  page's request names the site, the metered group and the number, never the integration. The report states a site's use through an integration
  against its figure as a kind of its own, with whether the figure was set, and names neither.
- **The default is a constant for each kind of holder** (`DEFAULT_BUDGET_BY_HOLDER`), built on the broker's one default
  (`DEFAULT_DAILY_BUDGET`, 200,000 tokens) for a site, an integration, an extension and an agent a site offers. The AI agent that
  comes with the browser is the one kind with no limit: its box in the first question starts empty and says an empty box is no
  limit, and the row it records says `no limit`. A panel that names no number for it records the same. An empty box is an answer
  only on a row that was asked with one; everywhere else it is refused as any number outside the bounds is.
- **The person sets it, clears it and sets it again where the agent is held.** The agent's entry in Integrations shows the day's use
  with "(no limit)" and an empty box whose words say empty means no limit; a number caps it from the next call, and a cleared box
  takes the cap off with the day's use kept. Only the browser's own agent is offered the empty box, and main refuses a request to clear
  the budget of any other holder. Setting no limit through the question is not counted as a budget the person set; clearing it on the
  entry is. The report states `no limit` where it states the budget.
- **A budget is read and set where it is held.** The Web3sites section of Settings and an integration's page on
  `orivon://integrations` list each metered group the holder has with the day's use against the budget and the calls
  refused, and a box that sets it. The budget of a group is the largest of the budgets of the holder's grants of the
  module's code, and a change reaches all of them, so the count the group shares has one budget. Both pages ask main over
  the channels they already use, which answers the page named by the sender and the holder named by the page, never a
  holder the request names for another page.
- **A site that holds only a metered group is listed in Settings,** although it holds no capability, so its budget can
  always be reached.
- **The report counts budget changes by kind of holder** (site, integration, extension), for this run, and never a
  holder or a number.
- **A call with no report counts an upper bound, input included.** The bound of the request alone let a site that sets
  `maxOutputTokens: 1`, sends up to 1 MiB and cancels after the first item spend the person's provider for the whole
  input and count one token. The count is now the most the call could have used:
  - **the output bound**, as before, and a provider answers no more than it: a request that names no limit is answered
    with at most the meter's `boundDefault` (8,192), where it was answered up to the model's own limit and counted 8,192;
  - **the input**, which the meter names (`input: { arg, perBlob }`): a token for each byte of the argument written as
    JSON, since a token of any model covers at least one byte of text and the names and separators stand for the framing a
    provider writes around each message, and `perBlob` for each run of bytes in it, an image, whatever its length;
  - **what the provider adds**, which it declares (`meterOverhead` on the provider, in the meter's unit), added while that
    provider is the one asked;
  - **never less than the last running total the stream delivered**: a stream item that holds the `used` fields is the
    provider speaking, so it is a floor. A call with a final report still counts the report, unchanged.
- **The ceiling for one image, 50,000, is the largest figure any documented provider charges**, and a hosted service's own
  prompt adds 1,000 (`ADDED_TOKENS`, the largest documented prompt for tools being 804). A call with images that ends with no
  report is therefore counted generously (three images are 150,000 of the default 200,000 a day); a person who sees that
  raises the budget. A known limit, not a promise: the pixel dimensions read from the image's header would give the cost
  of each image tightly, and a provider could declare its own ceiling; either would narrow the count without letting it
  fall below what a provider could bill.
- **Figures behind the image ceiling and the overhead**, read from each vendor's documentation:

  | Provider | Charged for one image | Source |
  |---|---|---|
  | Anthropic, Claude 4.7 and later | at most 4,784 visual tokens (long edge 2,576 px, 28 px patches); all other models 1,568 | platform.claude.com, Vision, "Resolution and token cost" |
  | OpenAI, tile-based models | `gpt-4o`, `gpt-4.1`: 85 + 170 per 512 px tile, at most 8 tiles, 1,445; `gpt-5` and `gpt-5.1`: 70 + 140 per tile, 1,190; `o1`, `o3`: 1,275; `gpt-4o-mini`: 2,833 + 5,667 per tile, **48,169** | developers.openai.com, Images and vision, "Calculating costs" (the maxima follow from the sizing rules) |
  | OpenAI, patch-based models | 32 px patches times a multiplier (1.2 for `gpt-5.2` to `gpt-5.5`, 1.62 for `gpt-4.1-mini`): 2,500 patches at `high`, 10,000 at `original`, 12,000 tokens at most; an image over 30,000 patches is rejected, so 36,000 | same page |
  | Google Gemini | 258 for an image of 384 px or less, 258 per 768 px tile above; Gemini 3 and later 1,120 at `high` and 2,240 at `ultra_high` | ai.google.dev, Image understanding and Media resolution |
  | xAI | not stated (images of up to 20 MiB, no limit on their number) | docs.x.ai, Image understanding |
  | OpenRouter, Ollama, other servers | whatever the model behind them charges | no figure of its own |

  | Added to every call | Tokens | Source |
  |---|---|---|
  | Anthropic's prompt for tools | 286 to 675 with `tool_choice` auto or none, up to 804 with `any` or `tool` (Claude Opus 4.7) | platform.claude.com, Tool use, "Pricing" |
  | A program's own system prompt | 609 with a minimal prompt and no tools, about 3,500 with its default | measured on the program the Claude provider runs |
  | The framing of a message or a part | a few tokens each | covered by the weight of the request |

  The figures were read on 2026-11-06. The overhead of the hosted services is 1,000; a provider that runs a program
  declares what it measured.
