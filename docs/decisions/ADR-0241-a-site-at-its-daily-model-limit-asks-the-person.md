# ADR-0241: A site at its daily model limit asks the person

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-19
- **Type:** product / architecture
- **Decided by:** owner (a Web3site that reaches its daily limit of the AI model warns the person, who may change the limit right there; the agent
  half, no default limit for an integration, is a separate change); AI recommendation for the mechanism and the bounds below, which are
  *provisional*
- **Builds on:** [ADR-0205](ADR-0205-a-metered-groups-grant-carries-a-daily-budget-the-person-sets.md) (the daily budget and the reason `budget`),
  [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (`LLM_0_1`)
- **Amends:** the budget ADR's clause "Past the budget": a site's call that meets its spent budget may now wait for the person before it fails

## Decision

When a call of a metered group made by a **site** meets the site's spent daily budget, its own or the figure it is held to through an integration, the
browser asks the person over the tab the call came from, before it fails the call. The call waits for the answer. If the person raises the limit, the call
goes on to the provider as if it had never been refused. Otherwise, and when the wait ends first, a quarter of a second before the call's own deadline, it
fails with `limit` and the reason `budget`, as it did before: never `timeout`, which the transport answers at the deadline itself and which pages do not
expect from a spent limit.

- **The question** is the shell's question panel, never a page of the site. It says which site, that it used today's limit of N tokens of the person's AI
  model (the unit and the group's words are the module's), and that it can do no more of this today unless the limit is raised. A site that is not a
  Web3site, an ordinary website that holds the grant, is drawn in the website warning style, and raising the limit takes a second press.
- **Two answers and a link.** *Keep the limit* is first and is what Escape answers. *Raise the limit* applies the number in the box, which starts at twice
  what the site used and cannot be put at or under it nor over the largest daily budget. A link opens the Web3sites section of Settings, for any other
  figure, and leaves the question open.
- **The change goes through the setter the Settings page uses**, `budgetSettings.set` for a site's own limit and `throughSettings.set` for its figure
  through an integration. Nothing else writes a budget, so the checks of those setters (a whole number inside the bounds, the grant that exists, the report
  count) apply unchanged.
- **One question for the calls that wait for the same thing.** Calls of the same site, code and group that arrive while it is open wait for its answer. If
  the last call that waited is withdrawn (its page left, its deadline passed) the question is withdrawn with it.
- **Keeping the limit holds for the day.** The site is not asked again for that group until the next local day or until its figure changes; later calls are
  refused at once, as before. Only the person's own answers hold: Keep the limit, and Escape, which answers the same. A closed tab, a new page in it, and
  calls that went away answer nothing: the waiting call is refused as above and the next call of the site asks again.
- **A call with no tab to draw over** (no sender) is refused as before, with no question.
- **Only a site is asked.** An integration's own budget is never put to the person this way, and an extension is not asked. A call a site makes through an
  integration is asked for the site's figure when that figure is what was reached; when it is the integration's own total that was reached, the budget is
  the integration's and nothing is asked.
- **The report counts**: questions shown, how each ended (kept, raised, settings link, closed without an answer), raises the setter refused, and calls that went on after a
  raise. It names no site, code or number.

## Context

A site that spends its day's limit of the person's model is refused with `limit`, and the person is told nothing: the page shows an error, the Settings
page and the site's info popup hold the figure, and the person only learns of the limit by looking for it. For a person who allowed the site because they
want it to work, the refusal is the worst moment to be silent, and the moment they can best decide.

## Alternatives considered

- **A notification instead of a question.** The call would still fail, and the person would raise the limit and try again by hand. A waiting call turns
  the answer into the work continuing.
- **A fixed raise ("twice the figure") with no number box.** Simpler, but it teaches one figure. The number box is safe because main checks the number
  (the same bounds as Settings, and above what was used); the question starts at twice the figure, which is what a fixed raise would have done.
- **A "No limit" answer.** The owner's brief listed it. It is not built, because the budget ADR says a site's budget is a whole daily budget and never
  no limit: main bounds every figure a page's grant can carry, `budgetSettings` for a site does not take the empty value, and main refuses a request to
  clear the budget of any other holder. A site with no limit has nothing between it and the person's plan. The largest daily budget (1,000,000,000
  tokens) is one answer away in the box, and the Settings page is the one place that decides whether sites may ever be unlimited.
- **A second question for every call.** A chat that makes several calls at once would stack questions; one question per site and group is what the person
  can answer.
- **Asking on the first spent call and never again.** A site that is kept at its limit and loops would ask all day. Keeping holds for the day.

## Reasoning

The limit exists to protect the person's plan, and the person is the one who knows whether this site deserves more. Asking at the moment of refusal puts
the decision where the cost shows, and waiting on the call keeps the work that triggered it. The route through the existing setters means a question
cannot grant more than Settings could.

## Consequences

- A site's metered call may now wait, up to its own deadline, for the person. A site that is not in a tab has no one to ask and fails as before.
- The router's admission has an asynchronous step on one path, a call refused for a spent site budget. The synchronous admission every other call takes is
  unchanged.
- `UseBudgets` gains `spent`, read right after a refusal, which says which figure a refused call met; it is undefined for an integration's own budget, for
  an extension and for a root that is not a site.
- The contract's comments on `limit` and `BUDGET_REASON` say the call may be asked about first. No type changes.
- A raise made in the question is a budget change like any other: it is counted in the report's budget changes and shown in Settings and in the site's
  info popup.
- The Settings link opens the Web3sites section, not the one site's panel. A late raise gives the waiting call only what remains of its deadline.

## Reversibility

- **Cost to reverse:** cheap
- **What would make us revisit:** a site whose call usually waits out its deadline because the person is not at the screen (a long task started and left),
  which would call for a way to say in advance how much more a site may spend, in the grant question, not for a question at the limit.
