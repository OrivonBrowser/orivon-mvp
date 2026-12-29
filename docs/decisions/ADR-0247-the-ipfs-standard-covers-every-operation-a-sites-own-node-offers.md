# ADR-0247: The IPFS standard covers every operation a site's own node offers, answered by the browser's node

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-24
- **Type:** architecture / product
- **Decided by:** owner (a site that runs its own IPFS node and one that uses the browser's do the same things, and the
  person needs only one; the functions go into `IPFS_0_3`; the `address` grant is the yes to putting a record; a site keeps
  as much in the browser's node as in its own); AI recommendation for the functions, the groups and the bounds, which are
  *provisional*
- **Builds on:** [ADR-0206](ADR-0206-publishing-and-naming-a-site-are-groups-of-the-ipfs-swarm-and-names-codes.md) (the
  `publish` and `address` groups), [ADR-0153](ADR-0153-the-ipfs-node-keeps-what-a-site-asks-it-to-keep.md),
  [ADR-0079](ADR-0079-ipfs-content-is-read-from-orivons-own-node-by-default.md)

## Decision

`IPFS_0_3` answers every operation a site can ask of its own copy of Orivon's IPFS node, so a site that runs no node of
its own loses nothing. It gains, in `read`, `block(cid, options?)` (one raw block, checked), `providers(cid, options?)`
(who provides a content id) and `nameRecord(name)` (the signed record of a name); in `address`, `namePut(name, record,
options?)` (put a record its key holder signed, once or again every few hours), `nameKept()`, `nameUnkeep(name)` and
`keys()`; in `publish`, `peerAddresses()`. The browser answers them through the node it ships, and the browser and a
site's own node run the same build.

- **The browser never signs for `namePut`.** The page hands in a signed record; a key never crosses from the page.
- **A put asks the person nothing past the `address` grant.** The group's words say that it keeps names findable, and its
  `learns` and `privacy` say what that gives away: the records the site hands in, and that this computer puts them again
  and holds them. A site keeps at most 32 names, and the report counts puts, never a name. The one difference left between
  a site's own node and the browser's is that the browser's runs granted, where the site's own is granted by running within
  the site; a sheet before each first put would add a question the site's own node never asks.
- **A site keeps as much in the browser's node as in its own: up to 512 MiB.** One import still carries one CAR of at most
  32 MiB, and its CAR may leave out the blocks the site already keeps pinned, so a larger folder comes in parts. The
  browser's checks of a CAR stay: one root, every block against its content id, no block outside the root's.
- **`namePut` answers `ok` or `stale`**, with `checked` (whether the sequence was compared with the network's) and `put`
  (`done` with the peers that took it, or `pending` while the first put still runs). There is no `declined` or `dismissed`
  verdict, since nothing is asked.

## Context

A site may run its own copy of the node for what the browser's node could not do: count the providers of a content id,
read a name's signed record and put it again, write a CAR of a folder, keep a folder past 32 MiB. A person who chose the
browser's node met "needs the site's own node" in those places, and republishing a name worked only on the site's node.
The browser and the site also shipped two builds of the node. `IPFS_0_3` is not released, so widening it breaks no app.

## Alternatives considered

- **Keep the site's own node for the gaps.** Lost: the person runs two nodes, and every site author keeps two code paths
  for one operation.
- **Let a page reach the browser node's own HTTP port.** Lost: the port serves every site; the partition salt and the key
  scope that keep sites apart would be the page's to forge, and the browser's checks before an announce would be skipped.
- **A second code for node operations (`IPFS_NODE_0_1`).** Lost: a site would ask two codes for one node, and `IPFS_0_3` is
  not released, so widening it breaks no app.
- **The browser signs records with a key the page hands in.** Lost: the key would leave the page's sealed keyring; a signed
  record gives the same result with no key crossing.
- **A sheet before the first put of a name by a site.** Lost: a put makes this computer known to peers as a republisher of
  that name, which the `address` grant now says in its own words; a sheet would add a question to the browser's node that
  the site's own node never asks, and the person's yes to the group is already the yes to what it learns and gives away.
- **Keep 32 MiB for a site in the browser's node.** Lost: size is the one difference that could still make a person need
  both nodes.

## Reasoning

The capability API is the durable asset: a site written against `IPFS_0_3` should run the same whether the person lets the
browser's node do the work or the site brings its own. One build makes the two answer the same, and the functions are thin
over routes the node already has.

## Consequences

- The browser's node is held running while it keeps a record a site handed in, and the records are saved in the profile.
  They survive Clear cached data, as keys do, and a Delete of the site lets go of them.
- A site may make this computer put records of names it does not hold, within 32 names a site and 256 records in the node.
  *Provisional*: a measured run of 32 kept names (the traffic a day) settles the counts.
- A site learns the peers that provide a content id and, with `publish`, the addresses peers reach this computer at, which
  every announce already gives the network. *Provisional*: whether a page may learn those addresses is settled by the
  security review of the step that answers `peerAddresses`.
- A site's space grows from 32 MiB to 512 MiB in the browser's node, so one site may fill what every site's pins may take
  together; the node's budget is the bound, and a call past it is `limit`. *Provisional*: the budget the node is given for
  pins is chosen with the build that carries it.
- The browser and a site's own node move their node pins together; a node build that drops a route breaks both.
- Until a provider answers them, each new function is `unavailable`.

## Reversibility

- **Cost to reverse:** expensive once released: every app that calls these functions breaks.
- **What would make us revisit:** a function the node cannot keep answering with the browser's checks; a measured cost of
  kept records (traffic, running time) or of a site's space that the person does not accept.
