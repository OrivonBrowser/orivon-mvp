# ADR-0250: An accepted update removes the earlier build's service workers and Cache Storage

- **Status:** accepted. Extends [`ADR-0056`](ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md)
  (what a Yes does) and [`ADR-0113`](ADR-0113-a-page-an-allowed-sites-own-service-worker-answers-keeps-the-sites-grants-because-no-other-worker-script-can-be-registered-there.md)
  (when a worker's answer counts). The points marked *provisional* below stay so until what each names settles them.
- **Date:** 2026-11-29
- **Type:** architecture / product
- **Decided by:** owner (Cache Storage goes with the workers, 2026-11-30); AI recommendation accepted by default for the rest

## Decision

The service workers and Cache Storage at an installed site's origin are those of the build its pin names. When the pin
moves because the person accepted an update, Orivon removes both, in every session the site runs in, before the new
handler answers a request, so a page of the new build can never register a worker beside the earlier build's. Every open page
of the origin then shows the new build, the origin settles in the same session (ADR-0113's order, run again for the new build),
and the new build's own worker registers and installs as on a first load. What the site keeps elsewhere (cookies, local
storage, IndexedDB) is not touched.

The mark that says an origin's workers were removed names the build (the pin's `bundleHash`) it was removed for. A serving
from a pin whose build the mark does not name removes again; so a stop between the pin's move and the removal heals at the
next start, and a mark of the earlier shape, which names no build, is not read and is removed. Where websites run, a moved
pin leaves the mark on the earlier build until the removal that counts has run: the one after every page that showed a
document from before the move has loaded again, since such a page can still write to Cache Storage while the update's cover
holds it. A removal that fails stops the site with the `AppNotReady` page, and the report says so.

## Context

A site with a service worker kept showing the earlier build after the person said Yes to its update: a worker whose file is the
same in both builds answered from the cache it filled at install, and a worker that takes over at once held the page. The pin,
the question and the site's info already said the new version, and the new build's own worker installed only after a restart,
so its pages had no grants until then. The cause was that nothing removed the earlier build's workers and caches: the removal of
what a website left at an origin ran once, and an update restarted the origin's settling without finishing it.

## Alternatives considered

- **Remove the workers and leave Cache Storage.** Rejected: a worker file that is the same in both builds answers from its cache,
  so the earlier build still answers.
- **Remove nothing and let the new build's worker replace the old one.** Rejected: it depends on the site's worker code
  (`skipWaiting`, `clients.claim`, a versioned cache name), and a site that does none of it shows the earlier build for as long
  as a page of it stays open.
- **Remove at the next start only.** Rejected: the person has been told the new version is open, and it is not.
- **Reload each tab a second time after the removal.** Rejected: the update's cover already loads each tab once. The removal
  waits for that load, and itself loads a page no tab shows (a popup) and a tab nothing has loaded for as long as a page may
  take, which a pin moved by a path that moves no tab would leave.

## Reasoning

It is what Orivon does in the cases beside it: a website's workers and caches go when its origin is first served as an installed
site, they are not carried when a site moves to the session websites run in (the app makes them again), and they go when a site
moves back to a checked source. An update is the same move between two builds.

## Consequences

- **A site that keeps what a person saved for offline use in Cache Storage loses it at each update** and fetches it again.
  Keeping it was weighed and left: the removal would then drop the workers alone, and a site whose worker answers from an
  unchanged cache would serve the earlier build until it versions its own cache names.
- An app in a partition of its own is cleared when its pin moves and settles by the same steps and the same code as where websites
  run, and there every page of the partition is the earlier build's until the settling has dealt with it, whatever moment its
  document committed (a document the earlier build answered during the first removal commits after the move).
  The settling ends the renderer of every page of the partition first, all of them in one turn of the main process, each marked as
  ended on purpose (no crash report, no problem note), so no page of the earlier build runs once the first page is loaded and none
  can script a document another load has brought. Before that it stops the scripts of every page from starting any more work and
  waits 250 ms (*provisional*) for what they have under way: pages ended while they wrote Cache Storage were seen to leave the
  removal of Cache Storage, and only that one, waiting for good, and the origin then stayed unsettled. It then waits until every renderer is gone, for at most 5 s (*provisional*),
  because a load asked for while a renderer goes is lost with it and leaves the tab at the sad-tab card, and a page of the earlier
  build still running could reach a page of the new one through a shared worker. A page at an `https:` address of the app is then
  loaded again by the settling itself, since no update cover loads a tab there; any other page (`about:blank`, a `blob:` address) is
  closed and never loaded, because a load of an initial empty document may load nothing and a load of a `blob:` address may bring
  the earlier build's bytes back. After the loads the partition is looked at once more, before the second removal: a page that has
  turned to such an address, or was made at one, is closed; a page made at an `https:` address of the app whose renderer was lost
  (a window the earlier build asked for as it was ended, hosted by the process that was) is loaded again; one whose renderer lives
  is left, since the shell made it (the view that takes a popup's place once its opener went) after every renderer was ended and
  the new build answered its document, and ending it would end nothing of the earlier build; a page with no document yet that is
  loading one is waited for first. The mark names the new build only after that. A person sees the tab's page go, the shell's page colour behind it for a moment,
  then the new document load; no crashed mark and no sad-tab card appear. A serving that finds no mark removes
  in the partition too. There is no host to wait for and no worker script to hold: the partition's handler answers every script
  from the pin, so a worker a stale page registers after the move is the new build's script. One thing stays open, *provisional*:
  the app's documents keep their grants while the origin is unsettled, because attribution there does not read the settling,
  which needs a hold on worker scripts there first.
- Where websites run, a pin that moved, and a first serving at an address a website answered, end every page of the earlier build or
  of the website by the same steps, in the turn before the app is served: the preparer runs them after the first removal and returns only when every renderer is gone. The install registers the
  new build only after the preparers, and the update's cover loads the tabs only after the install, so no page is loaded into a
  renderer that is still going, and no page of the earlier build or of the website runs once the app answers. A page that read the new build
  answer before its scripts were stopped (the pin's files answer from the moment they are installed) may open a window or write
  Cache Storage first; it is ended with the rest, and the second removal, which runs after every page has loaded again, removes
  what it wrote. The pages are those that show an address of the origin and every page whose main frame runs in a renderer
  process that is ended with them, since a process is locked to a site, not an origin: a page of a sibling subdomain, or an
  `about:blank` popup, can share one. Each is ended on purpose. A page at an `https:` address of the origin is loaded by the
  update's cover (a tab) or by the settling (any other page); one at an `https:` address of another origin is loaded again at
  once; any other (`about:blank`, a `blob:` address) is closed. The storage carry's hidden page is not ended, nor is the page a
  first visit is sending in: it is on screen and the visit loads it only after the grants are applied and the host is told, so a
  renderer ended first would leave it a crashed tab with the sad-tab card for that long. It runs the website's document until the
  visit's load commits, and the settling waits for that load. After the loads the origin's pages are looked at once more as in a
  partition of its own. A removal that fails ends nothing; a serving of the build already served, or the one from the pin after a
  live serving, ends nothing; an update that does not land loads again, with no cover, a
  tab whose renderer was ended. A person sees the page run while the new version is fetched and installed, its scripts stop for
  the last 250 ms, then the shell's page colour shows behind the update's cover for a moment before the new document loads: the
  cover stays up and no sad-tab card appears. At a first serving each tab it ends is covered with the first visit's "Opening this site"
  screen before its renderer is ended, and the cover goes once that tab's new document is ready, wherever the tab is loaded from (it
  follows the tab if its contents are replaced, and is bounded like the update's reload cover): a tab in front in another window
  shows the cover, never the sad-tab card, while it waits.
- A page restored from the back-forward cache is no case: Back made a new document each time (20 of 20 moves, with and without a
  worker), and the history spec fails if a later engine restores one.
- A report says whether the removal ran (`[workers] ... removed`, and the note `workers-not-removed` when it failed) and whether
  the origin settled (`[workers] ... settled`, and the note `origin-unsettled` while it has not).
- An update that leaves the build unchanged (the same bundle moved to another content address) removes nothing.

## Reversibility

- **Cost to reverse:** cheap. The rule is one mark and one removal call; dropping Cache Storage from the call is one line.
- **What would make us revisit:** a site reporting that an update cost it data it could not
  fetch again.
