# ADR-0173: A data-gathering integration that runs as a page answers a gather protocol the verifier host asks, and holds nothing the host does not check

- **Status:** proposed; accepted with the release of integrations
- **Date:** 2026-10-29
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default; the bounds below are *provisional*
- **Builds on:** [ADR-0175](ADR-0175-data-sources-report-what-they-loaded.md) (a source reports what it loaded and the core checks the report), [ADR-0174](ADR-0174-data-gathering-is-a-registry-type.md) (the registry owns the load order), [ADR-0144](ADR-0144-sites-reach-integrations-through-standard-codes.md) (integrations answer standard codes)

## Decision

A data-gathering integration whose declaration names an `entry` and no `endpoint` is a page the browser hosts, and it
answers the **gather group** of the official code `DATA_GATHERING_0_1`: `mount`, `read` and `report`, keyed by the record
type it loads. The group is browser-only: only the verifier host asks it, and no site reaches it. The verifier host loads a
name's record through the source by calling it over main, and trusts nothing the source answers beyond what it checks.

- **A page gathers only what the host cannot hash.** The record types a source that runs as a page may declare are Arweave
  (`arw`) and torrent (`magnet`). The host checks no IPFS or Swarm block itself: only a reader whose protocol declares the
  record type its identity is believed on such content, block by block and chunk by chunk, and up to its own level. A page's
  word that it checked those bytes would be taken in place of the check, so a source of either is an endpoint source, and
  whatever a page reports for an IPFS or Swarm record, the registry never counts it as verified.
- **The host builds, the source reports.** The first step of the pointer chain is built by the host from the record, never
  taken from the source. A hop the source says it followed is dropped, because the record of each type it gathers names its
  content by hash, which already fixes the identity, and a hop would only let the source choose. The identity the source says it loaded is a claim on which the core's
  existing check (`checkReport`) decides. A source's root is always an identity, never a content root, because a content root
  would count as proved.
- **A report only lowers.** When a site anchors a DDOC tree, the host checks each file against it itself; what the source
  reports of its own checks can lower the result and never raise it. A name with no DDOC record carries on unchecked; a source that says it has no tree for a record that names one is refused as a source fault, so it cannot strip the check by saying the tree is absent.
- **Each range is checked.** A read is bounded (at most 1 MiB), must come back within the bytes asked and the size claimed,
  under a canonical served path, and a file may not change its size or served path between reads.
- **Main binds, per call.** Main answers a call as the verifier, on behalf of the load, to the provider of the row alone, and
  only while that row is an installed data-gathering entry of the record type and not Off (an Ask row answered yes for the load
  is asked). A mount id belongs to the provider, host generation and profile space it was minted for; a source that hands one
  id to two spaces is refused.
- **An opaque key for the profile space.** Every call carries a key made from the space and the profile's salt (the way the
  partition keys of the IPFS node are made), so a source can file what it keeps per space and cannot read a name or an origin
  from it. A load with no profile space gets a new key each time.
- **A load is sized as a load.** A site of 150 files and a file of 80 MiB in 1 MiB ranges both load: the internal call budget
  for the code is sized to one load, and the host keeps eight calls in flight to one source.
- **A tunnel never lends its name to a page outside it.** A website in a tunnel's profile is not read through such a source
  unless the whole browser is on that tunnel, because the page's own connection is not that tunnel otherwise. The load fails
  with a message that says so.
- **The install gate.** The install plan accepts a data-gathering entry hosted as a page. Such an entry provides the code, so
  its install runs the module's behaviour vectors against it, the conformance every integration that provides a code passes.
  The page is started in the host an install starts for a page network node, over the files just pinned and with no network and
  no grant; mount, read and report go to it through its channel, and the host is ended before the question whatever the answer
  was. A page that answers any of them otherwise than the module says is refused, with nothing written. An entry that names no
  page is refused, and a component-hosted entry is refused in this build, until a component can be run for the type.

The same module declares a **fetch group** the browser answers itself: a page asks for the bytes of one record and gets them
with the identity checked, and never learns which source answered. Nothing in this decision depends on it.

## Context

A source of content that is not the person's own node or a public gateway has to be code, because the way to read a
transaction from a network is the integration's own knowledge. Running it as a page gives it a connection under its own name
and a hidden origin, but a page is third-party code. The host must therefore treat each answer as a statement from a
stranger, and treat each limit (bytes, time, calls, mounts) as a way a stranger could spend the browser's resources.

## Alternatives considered

- **A source that serves the whole site as a stream or a tar.** Rejected: the host could not check a file or stop a download
  early, and a site of one large file would be held whole.
- **The source names the first step and every hop.** Rejected: a source then chooses where a load started, and the identity
  of a record that names its content by hash would be the source's word.
- **The source's report of its checks replaces the host's.** Rejected: a source that lies would raise the result. The report
  lowers it only.
- **The profile space as the key.** Rejected: it is the site's name.
- **A source that runs inside the tunnel's profile.** Rejected: the page's connection is the integration's own, outside the
  tunnel's route unless the whole browser is on it. Refusing, with the reason, keeps a tunnelled load from reaching a party
  it chose not to.
- **A call budget of the code's default.** Rejected: 64 calls refilling at 8 a second would stop a site of 150 files part
  way, and an 80 MiB file in 1 MiB ranges has 80 calls on its own. A file is held to 512 MiB, so one file never uses more than
  half a load's bucket.

## Reasoning

The browser already decides what a source's statement is worth (the report check, the pointer chain and the Level 2 cap). The
gather protocol gives it nothing new to decide: it gives a source a way to be asked for bytes and a way to say what it
loaded, and holds every limit on the host's side of the wire. A source that lies is refused by the same check as a source
built into the browser, and a source that does nothing wrong costs the person nothing beyond the request it makes.

## Consequences

- A third party can bring a content network the browser has no code for, and the person's load order, Ask rows and kill
  switch apply to it as to a built-in row.
- A source sees the identifier of every record loaded through it and every path asked, and files them under the key; what it
  passes on is its own doing. The outbound-requests inventory lists it (row 26) and the notice says so.
- A page-hosted source's own connection is outside a tunnel unless the whole browser is on it, so a website in a tunnel's
  profile cannot use one in the ordinary case. This is a limit of this build.
- The module's behaviour vectors are error vectors (a good answer depends on a network): an install proves the page answers a
  bad call with the code the module names, not that it fetches a real transaction.

## Reversibility

- **Cost to reverse:** moderate. The module is a code apps and sources are written against once published; the host's
  limits are provisional and cheap to change.
- **What would make us revisit:** a source whose reads need a larger range than 1 MiB to be usable, a network whose content
  cannot be mounted by one value, or a tunnel that can carry a page's own connection.
