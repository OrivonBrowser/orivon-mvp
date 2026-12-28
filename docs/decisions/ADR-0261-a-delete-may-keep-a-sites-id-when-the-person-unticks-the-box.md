# ADR-0261: A Delete may keep a site's id when the person unticks the box

- **Status:** proposed (draft); accepted with the change that builds the box
- **Date:** 2026-12-10
- **Type:** architecture (contracts), security
- **Decided by:** owner (answer of 2026-12-10)
- **Builds on:** [ADR-0265](ADR-0265-every-integration-call-for-a-site-carries-an-id-that-survives-a-clear.md) (the per-site id and the `siteIds` an integration is told)

## Decision

The armed Delete of a site in Settings, Web3sites, holds one more box when an integration was handed the site's id: ticked unless
the person unticks it. Ticked, the Delete is what it was: it ends the site's id, every integration that was handed it is told in
`onForget`'s `siteIds`, and the site added again is handed a new id. Unticked, the Delete removes everything else it removes
(files, storage, permissions, the stamps every integration is told to drop) and ends no id: no integration is told to let go of
it, and the site added again is handed the id it had, so what an integration kept for the site under that id is still the
site's.

A Clear is unchanged: it never ends the id.

The panel says plainly, beside the box, what each state means: ticked, every integration that was handed the id is asked to let go
of what it kept under it, and the site added again is handed a new id; unticked, every integration the site used can recognise it again. The box and its
words are the browser's own and name no integration, address or service. The contract's text for `IntegrationCallContext.siteId`
and for the `siteIds` argument of `OrivonIntegrationHost.onForget` says an unticked Delete ends no id; no member is added, and an
integration that already reads both reads this the same way.

## Context

An earlier build asked, on the Delete question, whether the lasting IPFS addresses the site made went with it, ticked by default;
unticking it kept the keys in the node. The per-site id moved those keys, and the Swarm feeds, into the integrations' own
pages under the id, and a Delete ended the id on every press, so unticking had nothing left to keep: a site added again was handed
a new id and could not use what it made before. The owner answered that the box comes back, ticked by default, and that unticking
it keeps the id across the Delete.

## Alternatives considered

- **No choice: every Delete ends the id.** It is the simplest rule and what the browser did meanwhile. It makes the person's
  only way to keep a site's lasting data across a Delete an Export and Import, which carry no integration's data. The owner turned
  it down.
- **A box for each integration that holds something.** The browser would need to know what each integration keeps and show a
  row for it, which puts a notion of what integrations keep into core. The one box is generic.
- **Keep the id in place of the box when a site is added again.** The browser cannot tell the same site from another that is
  added under the same address, and the person gets no say.

## Reasoning

The id is the one handle every integration keeps a site's lasting data under, so keeping the id keeps all of it with one choice
and without the browser knowing any of it. The default stays the private one: ticked, the Delete ends the id as before, and a
request the page cannot read is read as ticked. The cost is the one the id already carries, that integrations can recognise a site
they have met, and the words beside the box say so at the moment the person chooses.

## Consequences

- **An unticked Delete keeps the site recognisable.** Every integration the site used can tell it has met the site before when it is
  added again, and integrations that compare notes can tell they served one site. The words beside the box say so; the
  security model's threat for the id records it.
- The box is shown only when the browser has handed the site's id to an integration (a site no integration was handed an id
  for has nothing to keep), and is not shown in a private window, whose Delete always ends the id.
- A Delete that could not finish naming the site's partitions anew while the file that names them could not be used writes the
  forget down for the first start that can use it, and that later forget ends the id, as a ticked Delete does: the
  safe end of the doubt. An unticked choice is not remembered across that wait.
- A public contract's text changes: the SDK copies of `src/contracts/` (`@orivon/contracts`) take the new lines at the next sync.

## Reversibility

- **Cost to reverse:** cheap before an integration relies on an id outliving a Delete; moderate after, since removing the box
  ends the id on every Delete and an integration that kept lasting data for a deleted site can no longer be handed it again.
- **What would make us revisit:** a finding that an integration used an id kept across a Delete to follow a person after they
  meant to forget a site, or a request to choose per integration which ids end.
