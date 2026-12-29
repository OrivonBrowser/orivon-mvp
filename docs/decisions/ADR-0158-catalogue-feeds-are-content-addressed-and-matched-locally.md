# ADR-0158: Catalogue feeds are content-addressed and matched locally, and nothing in them can be paid for

- **Status:** accepted
- **Date:** 2026-10-28
- **Type:** product / architecture
- **Decided by:** owner

## Decision

A catalogue is an integration of the type `catalogue` that suggests other integrations: when a site asks for a standard code that
nothing in the browser provides, or a record names a type nothing gathers, the browser offers the person the entries of their
catalogues that provide it. The format is `orivon-catalogue/1` ([catalogue-feed.md](../architecture/catalogue-feed.md)).

- **A feed is read by the identifier of its file.** A catalogue row names its feed as `ipfs://<cid>`. An IPNS key, a web address and
  an ENS name are refused when a site offers the catalogue and again when the row is read.
- **A feed is read before any need and matched on this computer.** The file is fetched through the verifier a while after start and
  when the rows change, and kept in the profile under its identifier. Nothing is sent to a catalogue or its publisher when a need
  arises, so a catalogue never learns what was needed or which site asked. A different identifier is a different file, fetched once.
- **Entries are untrusted text.** Only the fields the format defines are copied, each bounded; an entry that cannot be read is left
  out and the rest stay. A feed of more than 2000 entries or 1 MiB is refused whole.
- **Offered by the person's catalogue order, then by Web3 Score.** The order has no input a publisher can pay for: the format has no
  field for payment, rank or weight. A score orders entries within one catalogue and never moves one ahead of an earlier
  catalogue. The sheet lists at most five, each as 'Add <name> to the browser' with the catalogue's row name (not the feed's own
  name) and the score beneath, and Continue opens the install question of the site, which is where the person decides.
- **No sponsored placement anywhere.** Catalogues are additive: turning one on adds suggestions, and a catalogue is never the
  default of a trust type (a Web3 Score provider, a node, a tunnel) or a ranking input. A paid placement would have to be a field in
  the format or an input to the order, and the format has neither.
- **The browser ships one catalogue of its own,** Orivon Featured, whose entries are the apps of the new-tab page, listed from
  memory with no feed.
- **A private window reads no feed and offers no candidate.**

## Context

A person whose browser has no provider for a code they just allowed a site to use needs somewhere to look. Explore can be searched,
but a catalogue lets the browser itself suggest, inside the sheet that explains the gap, without the person leaving the page or
sending the store a description of the need. The risk of a suggestion list is that it becomes advertising: the order the person
sees is the product, and whoever pays for it decides what the browser recommends for the code a site needs.

## Alternatives considered

- **Ask a catalogue server what provides a code.** Rejected: the question is the need, and the answer tells the server which site
  wanted what.
- **Feeds at an IPNS key, an ENS name or a web address.** Rejected: each can change after the person added the catalogue, so the
  list they accepted is not the list they get, and a web address can answer differently to different visitors.
- **A signed feed.** Rejected as the only integrity: an identifier is its own integrity and needs no key to trust, revoke or rotate.
- **Rank by score alone across catalogues.** Rejected: it makes one provider's scoring the browser's choice of store, and the order
  of the catalogues is the one thing the person set themselves.
- **A `sponsored` field the browser ignores.** Rejected: a field that exists invites a client that honours it.

## Reasoning

Reading the feed ahead of time turns a lookup that would reveal the need into a read of a file everyone holds. The identifier makes
the file the same for every reader and for every day, so reviewing a catalogue means reviewing a file. Keeping money out of the format,
rather than out of the client, means no later change of heart in one client can turn the list into advertising.

## Consequences

- A publisher updates a catalogue by publishing a new file; people who want it add the new identifier, as a new catalogue row from a
  site that offers it. Nothing refreshes a feed in place.
- The first read of a feed needs the network; until it has been read, a need is answered with no candidates beyond Explore.
- Entries at `ipfs://<cid>` are matched but not offered in the sheet, because adding a site reads its manifest at an https origin.
- The Web3 Score of an entry that matched is looked up when the sheet is built, by the lookup every score is read by (at most twelve
  entries, and one that has not answered in 1.5 seconds is listed unrated). The lookup names the entry and never the site or the
  code, but the entries it names are the ones a public catalogue lists for that code, so a service that sees those lookups can infer
  that some site needed the code. This is the one thing a need reveals, it is stated in `docs/privacy/outbound-requests.md`, and it
  is the price of showing a score beside each suggestion. *Provisional:* this need-time lookup is the builder's call, not the
  owner's. The owner's choice between need-time lookups, scores fetched ahead of time at refresh, or no score beside a suggestion
  would settle it.

## Reversibility

The format version and the decision not to read a feed that is not at an identifier are cheap to change. A field for payment or rank,
once clients honour it, is not: it is why none exists.
