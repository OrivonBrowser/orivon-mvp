# ADR-0243: An integration has no daily model limit unless the person sets one

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-19
- **Type:** product / architecture (the broker's default budget, the built-in agent's loop)
- **Decided by:** owner ("It also has some unnecessary Token Usage limit that has blocked my works, remove it completely on the
  integrated agent unless user asks. It applies only to Web3sites"); AI recommendation for the reading of rows already stored and for the
  rule that keeps a site held to a figure of its own
- **Amends:** [ADR-0205](ADR-0205-a-metered-groups-grant-carries-a-daily-budget-the-person-sets.md) (who gets the default, and the agent's
  per-task bounds)

## Decision

A grant of a metered group (a model's tokens, today) held by an **integration** has no daily limit unless the person set one: the built-in
AI agent, an AI agent the person installed, and every other integration. A **site** and an **extension** keep the default budget of
200,000 tokens a day (*provisional*, as before). A site that reaches a model through an integration with no limit is still held to a figure
of its own: the one the person gave it, else half of the default. The built-in agent no longer stops a task at a step count or a token count:
a task ends when the model is done, when the person presses Stop, or when the router refuses a call.

- **The person sets a limit when they want one.** On the integration's entry under Integrations the model row reads "No limit" and has a box
  for a number and a way back to no limit. A task the router stops for a limit the person set ends with the words for a spent budget and
  says where to change it.
- **A figure in an integration's manifest is its ask, not the person's.** No manifest figure becomes the budget of a grant by itself; the
  install question shows an empty box for an integration, and an empty box records no figure.
- **Rows stored before this.** Storage cannot tell a figure the person chose from the default the browser once wrote for every holder. A
  file of grants without the mark `chosenBudgets` is read once as: an integration's row holding exactly the old default (200,000) has no
  figure; every other figure is kept. The browser writes the mark with the next write of the file, and from then on every figure an
  integration's row holds is the person's, 200,000 included. The owner changes no setting. A person who had chosen exactly 200,000 for an
  integration, and never changed the file since, finds it at no limit and can set it again.
- **What a limit-free integration still shows.** The router counts every call of a holder with no limit, and the report states, for each
  holder, its budget as a number or "no limit" and whether the person set it or it is the default.
- **The task's own counts stay.** A task keeps counting its steps and tokens for its record and the report. A stored task that ended at the
  old limits reads and draws as before.

## Context

A long request to a large model spends 200,000 tokens in a few steps, and a site build carries the whole transcript with each step, so the
built-in agent's own bounds (100 steps, 3,000,000 tokens a task) and the daily budget stopped work the person had asked for and paid for
with their own model. Both bounds protect the person from a program they did not choose and do not watch; an integration the person installed
to work for them is not that program. A Web3site is: the person only visited it, and a page that spends the person's model without a figure is
the case the budget exists for.

## Alternatives considered

- **Raise the numbers.** A larger default stops the same work later, and a figure that the person cannot see the reason for is one they
  cannot reason about. The bound that fires is the wrong kind: it is a guess about the person's day.
- **No default for anyone.** A site then spends the person's model with nothing between the visit and the bill. The default stays for
  sites and extensions.
- **A permanent rule that an integration row at 200,000 is unchosen.** It would also read a figure the person chose later at exactly that
  number as no limit, for ever. The file's mark settles it once and costs one field.
- **Keep the step and token limits per task and exempt the person's own tasks.** Every task of the agent is the person's: the exemption has
  no case left to cover, and the limit that remains (the router's) is the one the person can see and set.
- **Let a manifest declare the figure.** It would be the integration's choice of how much of the person's model it may spend.

## Reasoning

The person owns the model and the day. An integration works for them, so the limit is theirs to set, and nothing is set until they ask. A
site works for someone else, so the default stays. The router is the one place that already counts every call, and the person-set budget it
refuses at is the stop the person can understand and change from where the agent lives. A site that goes through an integration is the one
way a limit-free integration could be used to spend without a limit, so that path keeps its own figure.

## Consequences

- The default budget depends on who holds the grant: a function of the principal's kind, in one place, read by the broker, the install
  question and the integration's page.
- The built-in agent's loop has no limit state: the parts that decided one are removed; a task that nothing stops runs as long as the model
  keeps asking for tools and the router answers. A task the person stops, or a call the router refuses, is its end. A step's record is no
  longer bounded by a step count, so the record's size follows the task's length (its words are compacted as before); a very long task
  makes a large record.
- The contract text on budgets says it in words (`src/contracts/standards.ts`, `src/contracts/errors.ts`): comment text only, no shape
  changes.
- Rows stored by the build before this are read once by the rule above, and the file carries a mark afterwards; the version of the file
  does not change.
- The report's own readings state whether a holder's figure was set by the person.

## Reversibility

- **Cost to reverse:** cheap for the default and the loop (one function and the removed limit state); moderate once many profiles hold the
  mark, because rows then hold figures the person chose.
- **What would make us revisit:** a report showing runs of an agent that spent a person's whole plan with nothing to stop it and the
  person unaware, or practice tests where a task that never ended cost more than the person expected.
