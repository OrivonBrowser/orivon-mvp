# ADR-0259: An optional use a rule refuses is left off, never the whole integration

- **Status:** proposed; *provisional* until the owner confirms (it narrows what an integration gets and loosens no rule)
- **Date:** 2026-12-05
- **Type:** security
- **Decided by:** AI recommendation, built as a provisional call
- **Builds on:** [ADR-0253](ADR-0253-an-integration-holds-the-grants-a-site-holds.md) (an integration holds the grants a site holds), the reach checks of an install (`src/main/integrations/reach-checks.ts`)

## Decision

When a reach rule refuses a use that the declaration marks `optional`, the install adds the integration without that use. The use is not offered as a row, not granted, and not a switch in the integration's
entry. The install question, the log and the report say it in one line: "A rule of this version refuses <code> to <type>." A use the integration cannot do without is never left off: a refusal that remains
once the optional uses it names are gone refuses the whole integration, with every refusal it had before.

A refusal is about the uses without which it would not be made. A pair that is refused together (a use that reaches the person's keys beside one that can send data out) goes together when both are optional, and
only the optional one goes when the other is required. The integration gets strictly less than it declared, and no rule refuses less than it did.

## Where it holds

| Path | Where |
|---|---|
| A site, a catalogue, a store, an `orivon://` or `orvint://` link | `buildInstallPlan` reads each declaration through `itemOf` (`src/main/integrations/install-plan.ts`), which judges the uses with `judgedUses`; the install runner (`install-runner.ts`) offers and grants only `item.uses` |
| An update | the update plan reads the offered declaration through the same `itemOf` (`update-plan.ts`), so `next.uses` and `next.leftOff` are the install's; `update-apply.ts` grants only what the question showed, and takes from the record and the broker every use the new declaration leaves off that an earlier version had been granted, so a use the question says is left off is not held |
| A folder loaded for testing | `unpacked-install.ts` plans through `buildInstallPlan` and installs through the same runner |
| A pinned site and a packet the build ships | `src/main/preinstalled/run.ts` installs through the same runner |
| The entry's switches | `groupRowsOf` (`use-groups.ts`) marks a left-off use of an installed integration as no switch, whatever its record holds: the person can take a group of it away and never give one, so a record an earlier version left holding a refused half of a pair cannot turn it on. A built-in came in through no install (the built-in agent's uses are the answer to its first question, so a use it declined is not in its record), and its uses are judged one at a time |
| A site's own copy of an integration, run on the fly | not left off: `checkDeclaration` refuses the whole declaration, since a run with no install has no question to say what was left out. This is the stricter side |

## Context

The ENS resolver answers every site's `.eth` lookups, so a rule refuses it the use of the person's keys. A third-party resolver that declares those uses as optional, to serve a record change when it can, was refused
whole. The rule is right and stays; refusing the integration for a use it can do without is more than the rule is for. Chromium does the same for an extension that a new policy forbids: the extension stays, the
forbidden permission goes.

## Alternatives considered

- **Refuse the whole integration, as before.** A resolver that can do without signing could not be added at all, and one dropped use took every `.eth` name with it.
- **Loosen the rule for optional uses.** This reopens what the rule closes: an optional use the person switches on is still a use the rule refuses.
- **Leave the use off silently.** The person could not tell why a row is missing, and an integration page and a report would disagree with what the integration declares.

## Reasoning

The smallest change that keeps every rule in force is to take away what a rule refuses and nothing more. Reading the refusals by what they are about (the uses whose removal ends them) means the rules stay
the one place where "refused" is decided, and a new rule is covered with no change here.

## Consequences

- An integration can declare a use the person will never get. Its page says so, in the words a start says of a rule of a later version.
- A required use a rule refuses still refuses the whole integration.
- An integration that was refused before may now be added; what it can do is less than it declared.

## Reversibility

- **Cost to reverse:** cheap. The judgement is one function (`judgeUses`) and its callers; removing it restores the refusal of the whole integration.
- **What would make us revisit:** an optional use that a rule refuses and that an integration cannot honestly do without.
