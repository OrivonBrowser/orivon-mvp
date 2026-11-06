# ADR-TBD: A metered group's grant carries a daily budget the person sets

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture (contracts) / product
- **Decided by:** owner (Web3sites use the person's AI model from the first release); AI recommendation for the
  mechanism and every bound below, which are *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-standard-codes-and-the-standard-boundary-module.md) (module format, floors),
  [ADR-TBD](ADR-TBD-a-code-function-may-stream-its-result.md) (streamed results),
  [ADR-TBD](ADR-TBD-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`)

## Decision

A group in a standard module may declare a meter: a unit, the fields of a function's final result that hold how
much a call used, and the field of the request that bounds what a call may use. `LLM_0_1`'s `respond` group meters
tokens. A grant of a metered group carries a daily budget in that unit. The browser counts against it and refuses
past it.

- **Whose grants.** Every grant of a metered group carries a budget, whoever holds it: a Web3site, an installed
  integration or an extension, each counted against the principal that holds the grant. A grant written at install
  gets the default. The browser's own principals are not budgeted. A budget that only sites carry is bypassed through a
  site's own integration, which is granted the codes it uses when it is installed.
- **Where the count comes from.** The browser reads the provider's reported usage from the final result and adds it to
  the (holder, code, group) total for the day. Two cases are counted in full, at the call's own bound:
  - a final result with no usage, or a malformed one;
  - a stream that is cut off or cancelled.

  A provider cannot under-report its way past a budget by omitting usage.
- **The budget.**
  - It is set in the grant prompt, with a default (*provisional*: 200,000 tokens a day).
  - It can be changed on the site's row on the Web3sites page, which shows today's use.
  - It resets at local midnight.
- **Past the budget**, a call fails with `limit` and the reason `budget` before it reaches a provider, until the reset
  or until the person raises the budget. A call under way when the budget is crossed finishes; the next is refused.
- **The agent's own use** is bounded per task (steps and tokens) and is not a site budget; its grants carry the budget
  of any other holder, and the per-task bounds are on top of it.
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
- **A budget for sites alone.** An integration a site offers is installed with the codes it uses already granted, so
  the site would spend through it without a budget.

## Consequences

- The module format gains `meter`, and the grant record gains a budget: a contracts change, alone and first.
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
- **Past the budget a call under way finishes.** The router counts when a call settles and never ahead of it, so the
  most a budget can be overshot by is the calls in flight at the time, at most `USE_LIMITS.inFlightPerCode` for each
  code of a holder.
- **The budget is held by integrations and extensions too** (the first paragraph of the decision).
- **The count is of the module's code.** A profile of a module, or a lower minor of its code, is the same spend, so asking
  under another name cannot multiply a budget.
- **A failure after the provider began counts the bound**, as a cut-off stream does: a deadline, an error that is not
  `unavailable`, and an asker who leaves a call the provider is working on. A call that no provider took up counts nothing.
- **Refusals are counted for the report in memory only.** The use of the day survives a restart; the number of refusals
  does not.
- **A call under way when the browser stops is not counted.** The count is written when a call ends.
