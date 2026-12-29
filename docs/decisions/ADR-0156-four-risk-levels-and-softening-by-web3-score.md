# ADR-0156: Four risk levels, one risk table, and softening by Web3 Score

- **Status:** accepted. Supersedes [ADR-0037](ADR-0037-a-level-4-site-s-grants-are-shown-without-warnings.md), and the rule in [ADR-0054](ADR-0054-a-web3-score-provider-is-any-address-asked-by-hash-bucket.md) that a provider's Level 4 never silences a grant warning.
- **Date:** 2026-10-27
- **Type:** security
- **Decided by:** owner (the Web3 Score may soften how risky a request looks, never what the broker allows);
  AI recommendation for the scale, the table and the conditions below

## Decision

Every request a person is asked to allow has a **risk from 0 to 10**, read from one table
(`src/standards/risk-table.ts`): a capability kind with the patterns it names, and a group of a standard code raised to
its section's floor (`src/standards/floors.ts`). The re-ask of broad grants reads that table, and the wording's alarm marker is held to it by
`tests/risk-table-agreement.test.ts` until the prompts draw levels, so no two surfaces can disagree about which request is broad. A grant is
**broad** from risk 8: a connect kind that names any public address, an address that is not public (the name `localhost` included), or too many hosts to
weigh, a kind that listens or binds, runs code as another site, shows another site's page, or reaches a key, an
identity or a device.

The risk is shown at one of **four levels** (`src/main/consent/risk-scale.ts`): 0-3 low, 4-6 medium, 7-9 high, 10
severe. High is red and asks for a double press; severe is red with a stop icon and asks for one too; medium is amber;
low is plain. The score shield keeps its own red-to-green scale, a separate thing.

A **high level is shown as medium** (amber, no double press) only when all three hold:

1. the setting `consent.softenForLevel4` is on (default on, Settings > Web3);
2. the first Web3 Score provider in the person's order rates the site Level 4, and the shield shows that judgement (a
   lookup that is pending, failed or slow never softens);
3. no provider warns about the site.

The developer-only override of a site's Website level (`src/main/dev/score-levels.ts`) softens too, as it silenced the
warnings before. **Severe never softens.** The words of a row never change; only the colour and the press.

This is **presentation only**. The broker grants and refuses the same whatever colour a row is shown in, the floors of
`src/standards/floors.ts` do not move, a call that must be confirmed is confirmed whatever the score says, and nothing
a site can call depends on the softening. The unlock takes the first provider's Level 4 *and* nobody's warning, because
showing a score is cheap and unlocking is where a dishonest provider does damage.

## Context

The old rule (`ADR-0037`) dropped every warning of a Level 4 site on every surface, and `ADR-0054` narrowed it to the
developer override because one compromised provider could then remove every breadth warning from any site it named. The
new rule keeps the softening, as presentation only, shows a high-risk request in red with a double press, turns the
softening on by default and lets a person opt out, so the question became how a provider's score may soften without that danger.

There were also two answers to "is this grant broad": the wording of each row, which carries the alarm marker, and the
re-ask of broad grants, which needs the same answer in numbers. A third would have come with the prompts for code grants.

## Alternatives considered

- **Keep `ADR-0054`'s rule: a provider's Level 4 never softens.** Rejected: it makes a site every provider vouches for
  look as alarming as an unknown one, which teaches people to press through red.
- **Soften on any provider's Level 4.** Rejected: the one provider that is wrong, or bought, would decide.
- **Soften severe requests too.** Rejected: severe requests (an account, the list of integrations) are the ones a wrong
  score must never make look ordinary.
- **Soften by dropping the request from the prompt.** Rejected: the person decides about every request listed, and a
  request not shown is a request not decided.
- **A second table beside the wording for the re-ask.** Rejected: two tables drift, and a surface that disagrees with the
  re-ask asks the wrong question.

## Reasoning

A colour is advice and the broker is the decision. Softening changes the advice from red to amber for a site that the
person's own first provider has judged at the top level and nobody has warned about; it cannot grant anything the broker
would refuse, and the setting turns it off. What a wrong provider can do is make a high-risk request read as medium for
the sites it names; that is the residual risk, named in `T39`, and it is bounded by the three conditions, by severe
never softening, and by the words of the row staying as they were.

## Consequences

- Broad grants are red with a double press once the prompts use the four levels; this record fixes the scale and the
  table, and the surfaces that draw them follow.
- A real provider's Level 4 now softens a high row; `T39` in `docs/architecture/security-model.md` states the risk, and
  `docs/architecture/web3-score-provider.md` no longer says a judged Level 4 leaves every warning in place.
- Only one provider exists in this build, so "first in the person's order" is that provider, and no provider yet
  publishes a warning, so the third condition holds until one does. The mixing of several providers settles both.
- The ordering and the thresholds of the table are *provisional* until a real prompt has shown them to people: a
  connect grant to a few named hosts reads as medium or low, and what reads as medium may move.
- The risk of a grant is a number everywhere it is decided; a surface that needs a level asks `risk-scale.ts`, and
  one that decides something other than a colour reads the number.

## Reversibility

- **Cost to reverse:** cheap. Turning the setting's default off ends the softening for everyone; the table is one
  file.
- **What would make us revisit:** a provider found publishing Level 4 for a site that exploited a softened prompt, or
  a person's report that amber on a high request led them to allow something they would have refused.
