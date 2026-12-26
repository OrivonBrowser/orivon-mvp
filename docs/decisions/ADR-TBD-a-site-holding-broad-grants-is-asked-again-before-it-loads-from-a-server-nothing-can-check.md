# ADR-TBD: A site holding broad grants is asked again before it loads from a server nothing can check

- **Status:** accepted
- **Date:** 2026-10-27
- **Type:** security / architecture
- **Decided by:** AI recommendation accepted by default; the wording of the question and the choice to hold rather than load and warn are the owner's to confirm

## Decision

A name's origin keeps its storage and its grants whichever record loaded it. A `content.https` or `content.http` record
loads the name from a web server, so a grant the person gave while the site's files were checked (from IPFS or Swarm) would
cover scripts that only a server vouches for, and the server can change them at any time.

- **What is held.** A load of a site from a source nothing can check (a walk step with no `content.ddoc` anchor to check it
  against) is held when the site holds a **broad grant** that has not been confirmed. A broad grant is one the risk table
  calls broad (`src/standards/risk-table.ts`, risk 8 and above; its thresholds are *provisional* until a real prompt has
  shown them to people, [the risk-levels ADR](ADR-TBD-four-risk-levels-and-softening-by-web3-score.md)); a narrow grant (a
  named host, a private folder, a camera asked for each time) never holds anything. The table is the one the prompts read, so
  the question and the colour of a row cannot disagree.
- **Held before anything is fetched.** The host stops at the first step it cannot check, before it asks the server for a
  byte, and serves a page that says Orivon is asking. No page script, no record byte and no request to the record's server
  comes before the person's answer.
- **The shell decides, the host obeys.** The shell stamps the hold on the requests of the origin and on its own requests
  to the host, as it stamps the route and the person's choice of source, and strips what a page set. The host takes the hold
  from the shell only, and the Sites cache is kept per hold, so a held load never serves bytes another load fetched.
- **The question.** One panel of [ADR-0052](ADR-0052-orivon-asks-every-question-in-a-panel-of-the-tab-it-is-about.md)
  names the site, the server and each broad grant, with a switch per grant, every one on.
  **Load from the server** revokes the grants whose switch is off, confirms the others for good (the per-origin set kept
  next to the person's choice of source) and loads the tab again; **Not now** changes nothing, is the focused button, and
  is not asked again for that site until the person opens it again. A closed tab, Escape and a page load starting under the question are Not now.
- **Once per grant.** A grant the person confirmed is not asked about again, however often the site loads from a server.
  A confirmation names a grant by its kind and patterns and lasts until Delete or Clear browsing data, even across a
  revoke: a grant given since with other patterns or of another kind is new and is asked about when it is held, and one
  revoked and given again with the same patterns is still confirmed. On a page of a claimed scheme, whose origin another
  integration can come to serve, a confirmation also names the integration that served it and holds only while that one does.
- **When it asks.** Only in a tab showing the site. A background check of a site with no tab asks nothing and changes no
  grant, and is asked when the site is opened. A question being answered is not asked twice; a page load that starts under
  an open question closes it as Not now and is asked about once that is done.
- **After a restart.** The grants a site holds are known from disk before anything registers it, so a site that was told
  Not now is held after a restart, and one that was told Load is not.

## Context

Broad grants are asked once, at the first visit, while the bytes are the ones the person saw on IPFS or Swarm and every
file is checked against its address. A name can also carry a server record, and a person can move a site to it (Load from)
or the walk can fall to it. Nothing in the grant ledger knows which record the bytes came from, so the grant would follow
the site to a source whose bytes anyone on the path, or the server's owner, could change after the person agreed.

## Alternatives considered

- **Load, then warn.** Rejected: the server's script has run, with the grant, by the time the person reads the warning.
- **Drop broad grants whenever a site loads from a server.** Rejected: it deletes what the person chose without asking,
  and a site moved to its own server by its owner would lose its permissions with no way to keep them.
- **Hold every load from a server, whatever the site holds.** Rejected: a site with no broad grant has nothing to lose,
  and the hold would stop every plain Web2 record the Web2 mark already labels.
- **Ask in the host.** Rejected: the host is a utility process with no window; the shell owns the tabs and the panel.
- **Read the grants from the broker on each request.** Rejected: the stamp is a synchronous request handler and the
  broker's reads are asynchronous, so the shell keeps the broad grants of each site in memory and updates them as the broker
  announces a change.
- **Keep the confirmation in the grant ledger.** Rejected for now: it sits with the choice of source, where Delete and
  Clear browsing data already forget it.

## Reasoning

The question is the same one the first visit asked, put again at the one moment the answer can change: when the bytes stop
being checked. Asking before the first byte means the safe answer, Not now, costs the person a holding page and nothing
else, and the grants stay exactly as they were.

## Consequences

- A site that holds a broad grant and loads from a server record shows the holding page until the person answers, and its
  Sites entry is kept apart from the unheld one, so a site first loaded from IPFS and then granted something broad loads
  its files again from the verifier.
- A new broad grant given later (another kind, or other patterns) holds the site again.
- A service worker the site registered earlier answers a navigation or a file from its own cache without the request
  reaching the verifier, so the hold cannot stop what the worker already stores. That cache holds only bytes that were
  checked, because the verifier refuses a worker's script from a load it did not check (an unchecked or unprotected
  mount, or a name a node or resolver did not prove), and takes a
  site's workers and their caches off whenever the person's choice of where it loads from changes. What the worker does
  not have goes through the verifier and is held, so the first file it lacks shows the holding page and asks.
- An installed app is served through the verifier until its own files are saved, and the loader passes the host's
  holding page through instead of failing the load, so the tab shows the page that says Orivon is asking. The loader
  serves an installed app from the verifier only against the content root it was installed from; a server record has
  none, so a site installed from IPFS or Swarm cannot be moved to its server by this answer alone.
- Grants given while the site was loading from a server are asked about once more at the next such load, since nothing
  records which source a grant was given under. One extra question per grant is the price of not having to.
- A `content.http` record gives bytes anyone on the path can change a secure origin that holds the name's grants. This
  hold and the red Unprotected mark are what stand against that; the hold runs the same for both rows.
- The hold is a property of the load, not of the page: it holds the first step of the walk that cannot be checked, so a
  source added later that cannot be checked is held without a change here. Whether a step can be checked is not always
  known before it is mounted (a source that reports no identity, a record that names a key): such a mount is held when it
  comes back unchecked, after its source was asked and before a file of it is served.

## Reversibility

- **Cost to reverse:** low. The hold is a flag on a load and one decision in the walk; the confirmation is a list a store
  keeps and can drop.
- **What would make us revisit:** a source that is neither checked nor a server (a tunnel's own record), or a better way for
  the person to see what a grant covers than a switch per grant.
