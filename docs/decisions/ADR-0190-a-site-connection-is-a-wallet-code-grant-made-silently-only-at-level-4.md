# ADR-0190: A site connection is a wallet-code grant, made silently only at Level 4, with an address group and a list the person can change per site

- **Status:** proposed
- **Date:** 2026-10-31
- **Type:** product / security
- **Decided by:** AI recommendation accepted by default; the Level 4 rule itself is the owner's (ADR-0067)
- **Amends:** [ADR-0067](ADR-0067-wallet-accounts-and-named-identities-connect-automatically-only-on-a-level-4-site.md) (it says where the Level 4 rule is read and what it is allowed to do)

## Decision

Connecting a site to the built-in wallet is the grant of the wallet codes (`ETH_0_1`, `BTC_0_1`, `NOSTR_0_1`) through
`orivon.use`, the grant every other code goes through, and nothing else. There is no second store of "connected sites" that
can grant anything: the one record the wallet keeps (`connections.ts`) says how a grant came about (`level-4` or `asked`)
and whether the person switched it off, and it never decides what a site may use.

The silent case is one pure function, `connectDecision`, over three facts: the asker's Web3 Score unlocked
(`judged`, Level 4, no provider warning), the person's setting `wallet.connectAtLevel4` is on (default on), and the person
has not switched the code off for that site. All three, and only then, answer `silent`; a score that is pending, unreachable
or missing is never silent. A plan that also asks for a code that is not a wallet code is always asked, whole: a
Level 4 site does not get a wallet connection as a side effect of asking for a network.

A silent connection grants the groups the site asked for, for good, and records `level-4`. It does not touch
signing: every `signMessage`, `signTransaction`, `signEvent` and encryption is still asked every time on the tab that
asked, whatever the level (ADR-0067).

Each site is given the address of the main group of the Account unless the person says otherwise. The question that asks
for a wallet code names the address it would give and offers two things: "Use a separate address for this site" (a group of
its own, whose index no other group holds) and, when more than one Address list is on for the code, the list the address
comes from. The site info shows the address a connected site was given and a Change link to a page with the same two
choices; a choice applies to that site only. The page sends a word (`main` or `separate`) and a list id, never a group id or
an origin: main takes the origin from the popup and the group from the triage.

Forgetting is part of Delete and of Clear data. Delete of a site forgets its connection record, its switch-off marks and the
address choices kept for it and for the integrations it brought, in a step named after the grants. Clear data forgets the
same for every site principal with site settings, after the code grants were forgotten, and names the step in the failed
list when the grants could not be forgotten or the choices could not be written. Neither lowers the counter of indexes: an
address given to a forgotten site is not given to another.

## Context

ADR-0067 says wallet accounts connect automatically only on a Level 4 site and leaves "the exact source of the level the
connect path reads" to the build. The code-grant question already softens by the asker's Level 4 score and exposes
that read as `SofteningAnswer`; the wallet already answers the three codes. The triage (`src/wallet/triage.ts`) already
keeps an address group and a list per caller (T9: no two sites share an address; the main group is the Account's first).
What was missing was the place where the three meet.

## Alternatives considered

- **A connected-sites list that grants.** A store of "connected" origins read by the wallet, next to the code grants.
  Rejected: two stores that can grant disagree after a crash, Delete and Clear data would have to forget both in step, and
  the site info's switches would have to move both. The code grant is already the authority the broker enforces.
- **Silent at Level 3 and above, or on every site.** Rejected in ADR-0067.
- **Read the level in the wallet.** Rejected: the question's softening already reads the same score with the same
  warning rule, and two readings would drift. The prompt asks `SofteningAnswer` and hands the wallet two booleans.
- **A separate address by default for every site.** Rejected for now: it spends an index per site, and the Account's
  accounts and lists are not yet shown anywhere the person could tell which address belongs to which site. The choice is
  one tick in the question and a Change link afterwards.
- **A group id in the Change message.** Rejected: a page that could name a group could name another site's.

## Reasoning

One authority (the code grant) keeps Delete, Clear data, the site info switches and the broker consistent. The decision
stays a pure function so the rule that moves no value but reveals an address can be tested at its edges before any window
exists. The mixed-plan and switch-off rules close the two ways a Level 4 site could get more than the person was asked.

The switch-off mark names groups, not codes. A group is taken back when the person switches it off in the site info or drops it in
the question about a site that loads from a server Orivon cannot check, and the mark of that group ends only when the person
switches it on or allows it on the site again in an answer that remembers it. An answer for this time only, and an answer that
leaves the group off, end nothing: the next visit asks again.

No two sites that hold an address of their own share one. Sites on the main group share its address by design, so the rule
"no two connected origins share an address" holds for every origin except those on the main group. A change of account is
tested with the account views.

## Consequences

- A new setting `wallet.connectAtLevel4` (Settings, Web3). Off asks every site.
- `SofteningAnswer` carries `unlock` and `autoConnect`; the prompt calls the wallet before it draws.
- The site info gains an address row and a page; the Uses switch off leaves a mark that the next silent connect reads.
- A connection survives a restart for a site (`connections.json`), is memory only in a private window, and is never written
  for a loopback or other page whose grants are not written either.
- A Level 4 site whose score later turns out wrong has already been given an address. The address is public by nature; what
  it can sign is still asked. Treat this as the cost of ADR-0067's rule and revisit with it.

## Reversibility

- **Cost to reverse:** cheap for the silent case (turn the setting default off or delete one branch of the prompt); moderate
  for the stored address choices, which sites would have to be given again.
- **What would make us revisit:** a Level 4 site given an address that links the person to another site, or a score provider
  whose Level 4 the owner no longer trusts to decide this.
