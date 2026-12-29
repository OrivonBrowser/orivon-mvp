# ADR-0175: A data source reports what it loaded, the core checks the report, and a page shows no more trust than its source has

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default; the Level 2 cap of a source no provider has rated, and asking about a broad code grant again on the first load from a source nothing can check, are the owner's to confirm

## Decision

An installed source of content (an integration that brings a row to the load order) checks its own bytes and says what it
loaded. The core does not know the protocol; it decides one thing about that statement, so that no source can lend a site
another site's judgement.

- **The report.** What a source loaded is a content root (a CID of an IPFS or Swarm tree, a DDOC bundle) or an identity,
  `<prefix>:<value>`. `src/standards/record-identity.ts` (`checkReport`) is the whole of the core's rule:
  1. A record that names content by its hash (a CID, an Arweave transaction id, an infohash) **fixes** the identity: the
     report must be that identity, in its canonical spelling. Under a pointer record (an IPNS key, a DNSLink, a Swarm feed,
     an ArNS name) the source chooses, and only rule 2 holds.
  2. The identity must have one of the forms the record type lists (`identifierForms`,
     [standard-boundary-module.md](../architecture/standard-boundary-module.md)). An identity of another type, a
     CID of the wrong kind of tree, or a DDOC bundle from a source whose files no DDOC record could check is refused.
- **Checked twice.** The registry checks the report as soon as the source has mounted, in the verifier host: a refused
  report is a fault of the source and the walk moves on to the next row, as for a file that fails its check. The shell checks
  it again from the provenance the host returns, because the host is a separate process. A report the shell refuses is not
  used as the site's content: no score is looked up for it and the evidence page shows *Report refused* with the reason.
- **Verified means fixed.** The registry counts an identity root as verified only when the record fixed it. A source that
  chose its own identity under a pointer record is reported as such and is not verified by the record.
- **The score lookup uses the identity the record fixed** when there is one, and the source's report otherwise.
- **A page shows no more than its source.** `displayedLevel` is the least of the site's level (observed, or judged) and the
  level of the source that loaded it. A source installed from an integration is rated like any other connection, by the
  Web3 Score providers the person has on, and a row Orivon ships (the IPFS and Swarm nodes, the gateways, web servers) is
  rated by the same providers under its registry row; one nobody has rated lends **Level 2**, what Orivon itself observes
  and no judged Level 3 or 4, and one rated Level 4 lends the page all of its level. The Web3 Score page says *Capped at Level N: loaded through <source>, which is rated Level N.* (or *which is not
  rated by any Web3 Score provider*) and the shield's tooltip says *capped by its source*.
- **A broad code grant is asked again once.** A grant to a group of a standard code at risk 8 and above, given while the
  page's files were checked, is put to the person again with the site's broad capability grants the first time the site loads
  from a source nothing can check, as [the earlier decision](ADR-0155-a-site-holding-broad-grants-is-asked-again-before-it-loads-from-a-server-nothing-can-check.md)
  does for capabilities. The code-grant ledger now records, for each grant, whether the page was loaded from a checked source
  when it was given (`givenUnder`); a grant given while the page was already unchecked is not asked again over the transport it was given under or a stronger one (it is when the site next loads over plain HTTP, having been given over HTTPS), and one with no
  record is treated as given under a checked source. A load counts as unchecked when its first pointer was answered by a node
  that proves nothing, or its files are checked against nothing.

## Context

A data source is code the person installed. Before this, a source's statement of what it loaded decided which score a page
got and whether the page counted as verified, and nothing compared the statement with the record the walk had followed. A
source could answer a request for site A with site B's files and the identity of site B, and the page would be shown with B's
Web3 Score. A third-party source also got the level of what it served, however little anyone knew about the source.

## Alternatives considered

- **Trust the source's report.** Rejected: it lets any installed source borrow a score.
- **Ask the source to prove the identity.** Rejected: a proof of an identity is a protocol, and the core knows none. The core
  can check that the report is of the right kind and equal to what the record fixes, and that is all it can decide.
- **Refuse a source nobody has rated.** Rejected: a new source would then be unusable until a provider rated it; capping the
  level keeps it usable and says why the level is low.
- **Cap at the source's level only in the score lookup.** Rejected: the shield, the page and `orivon.trust` would then
  disagree about the level, so the cap is applied where the displayed level is computed.
- **Record the load a grant was given under in the prompt only.** Rejected: the next load has to know it without asking.

## Reasoning

The checks sit where the information is. The record is known to the walk, so the report is judged there and the walk can try
another row; the shell holds what the person sees, so it does not take the host's word. A cap is the least a page can show,
so an unrated source cannot make a page look better than the source deserves, and a rated one is as good as its rating.

## Consequences

- A source that reports an identity the record does not fix is refused, with a reason, and the walk moves on; a source that
  only ever reports what it loaded is unaffected.
- The IPFS gatherer reports the CID in version 1, the only form the record type allows, whatever form a DNSLink or IPNS pointer
  gave.
- A site loaded through a source shows at most Level 2 until a provider rates the source, whether the source is installed or
  one Orivon ships; the Web3 Score page says so. A source rated Level 4 puts no cap on the site.
- A person who gave a broad code grant while the files were checked sees it once more on the first load from a source
  nothing can check, and can switch it off there.
- A grant written by the site info page's switches and a grant to an integration records no `givenUnder`, so it is asked about
  again on the next such load; the safe side is the one that asks.

## Reversibility

- **Cost to reverse:** low for the cap and the question; they read the displayed level and one list. Medium for the ledger field,
  which is stored with every code grant but optional.
- **What would make us revisit:** a source that can prove what it loaded without a protocol the core knows; an unrated source
  that a Level 2 cap protects too little or too much.
