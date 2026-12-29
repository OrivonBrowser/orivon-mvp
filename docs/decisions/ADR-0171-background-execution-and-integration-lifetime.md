# ADR-0171: An integration with Background execution runs while the browser runs; any other starts on a call and sleeps

- **Status:** accepted; amends [ADR-0046](ADR-0046-an-app-s-children-live-until-its-last-page-closes.md) for integration hosts (what happens to a host when the last window closes)
- **Date:** 2026-10-29
- **Type:** architecture
- **Decided by:** owner for the component's background instance and for quitting with the last window with no tray; AI recommendation for the strike rule, the retry wait and the card; the *provisional* parts are named below
- **Builds on:** [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (one sealed host and session for each declaration, a pool capped at four live hosts)

## Decision

How long a hosted integration's host lives, and when the browser stops asking it.

- **Background execution starts with the browser.** A hosted integration whose grant includes Background execution is started when
  the browser starts, once the standards' providers exist, with or without a tab of its site, one after the other. Its host is
  never the one the pool puts to sleep to make room; when the cap leaves no room the integration shows as needing setup, with that
  reason, and the browser goes on.
- **Any other integration starts on its first call and sleeps once it goes unused.** After one minute when a start has nothing to
  win back, which the declaration says and no id does: no `capabilities`, not a tunnel, no `runner`, no `panel`. After ten otherwise
  (*provisional*, both: a measured start time would settle them). The idle time counts from the last call, and from its answer: a
  host answering a call is never put to sleep for idleness, however long the call takes. The next call starts a fresh host; nothing
  about the first one is kept but what the integration stored in its own session.
- **The browser quits with its last window, as it does today.** A host is an offscreen view, not a window, so it never keeps the
  process alive; there is no tray icon and no resident process, and every host exits with the browser. On macOS the process stays
  resident when the last window closes outside a private session, as it already does for every other part of the browser, and a
  host stays up with it.
- **Switching Background execution off ends the host that runs under it**, and switching it on starts the host as a background one at
  once, so the Worker count follows the switch without a restart of the browser. A host is never kept alive by a grant that is gone.
- **The IPFS node is held like a background host while something is published from it.** Orivon's IPFS node is a local node, not a
  hosted integration, and like any local node it sleeps after ten minutes with no ask and with the verifier host. While the roots
  it announces or the names it keeps are more than none, it does neither: it runs for as long as the browser does, so a site announced
  from this computer stays reachable and its names are renewed. The node's own answer to the browser decides when it is held and when it is
  let go (a page's call is only the occasion to ask it), and a node that cannot answer changes nothing. The browser keeps the last answer in the profile folder as
  a hint and, at its next start, starts the node without a page asking when the hint says it held something and announcing is on. The
  hint never holds anything by itself; the node's answer does. Switching "Keep published sites announced" off ends the hold (the node
  stops announcing and renewing, and nothing it keeps is deleted), and a change of what decides the node's arguments (a setting, the
  tunnel) stops it even when held and starts it again with the new ones. Quitting the browser ends the node, as it ends every host; on
  macOS it stays up with the resident process, as above. A private session holds nothing and keeps no hint.
- **A host that stops is started again on the supervisor's backoff** (one second, doubling to a minute, back to one after a
  minute of running).
- **Three strikes inside ten minutes make an integration failing.** A strike is a call that missed its deadline (a deadline under
  a second says nothing against the provider, so it counts for nothing; neither does a refusal that came well before the deadline, even one
  coded `timeout`, and calls that were in flight together when the node stalled count as one miss), a reply that is not the shape the standard defines, or a
  stop that the supervisor had to undo. A call answered in the shape the standard defines clears every strike; strikes older than ten
  minutes are forgotten.
- **A failing integration is skipped, then tried.** The router leaves it out of the order for a minute after its last strike, and
  then lets one call through to find out, and leaves it out for every other call while that one is out: a clean answer recovers it without
  the person doing anything. A host that has struck out by crashing is put to sleep so the supervisor stops starting it. When the strikes
  age out, an integration with Background execution is started again by the browser; any other waits for its next call. A background
  host that did not start is tried again every minute and shows as needing setup meanwhile.
- **The fallback follows the group.** In an ordered group (network nodes, name resolution, data gathering, Web3 Score) the skipped row
  is simply not asked and the next row answers. In an exclusive group (crypto, tunnel, dashboard, link scheme) the built-in answers in its
  place; with no built-in the call ends as `unavailable`.
- **A failing or waiting integration is shown, never announced.** The Health view lists it, and the Available networks popup gains an
  Integrations group with a card for each: its name, what it is, and a state such as `Failing: did not answer 3 times` or
  `Needs setup: no Bitcoin node`, with a button that opens the Integrations page at its Health view. The toolbar dot goes red while a card says
  `Failing` and amber while any other card shows. There is no toast, no notification and no sound.
- **A component node may keep running between calls** through a second, background instance (owner decision). The WIT world gains an
  optional `background.run` export; the browser starts it once, only under the Background execution grant, in a second instance that
  shares only the host's files with the instance serving calls. The host's document starts it when the host is up and starts it again
  each time it ends, waiting one second, then doubling up to a minute, and starting over after a run that lasted a minute. Every ending
  is reported to the browser, which counts it like a host that stopped: three in ten minutes make the integration failing and put its
  host to sleep, which ends both instances. A component without the export runs only inside calls. The two instances are Workers of
  one host document, so they are one host to the pool's cap and share its process.
- **Not met yet: the memory budget for the two instances.** The owner required that both instances count against the host's memory
  budget. The browser keeps no memory budget for a host, so nothing here limits either instance beyond the renderer process's own
  limits. *Provisional:* a per-host budget from the process metrics (a host over it strikes and sleeps) is the call that settles it, and
  it waits for the owner's word on the figure.

## Context

[ADR-0046](ADR-0046-an-app-s-children-live-until-its-last-page-closes.md) settled that a hidden host never keeps the process alive and
that closing the last window ends it. An integration's host is the same kind of view, but a node that syncs, a tunnel that holds a
circuit and a score provider that watches the sites a person opens are useful only while they run, so the browser needs a way to say
"this one runs for as long as I do" without a window, a tray or a second process that outlives the browser.

A host that fails is a different problem. Its answers feed decisions the person never sees (which node proved a name, which tunnel
carried a request), so the router must stop relying on it without waiting for a person to notice, and the person must be able to find
out why without a message that interrupts what they are doing.

## Alternatives considered

- **A tray icon, or a process that outlives the last window.** Rejected: it contradicts the rule that closing the last window quits,
  puts a program on the person's computer they did not start, and gives a background integration a reach the person cannot see.
- **Every integration runs from the start.** Rejected: a dozen installed integrations would hold a dozen renderers for calls most
  sessions never make.
- **Never sleep an integration.** Rejected: an idle host holds a renderer's memory for nothing, and the pool's cap would then be
  reached by integrations nobody uses.
- **A toast, a notification or a dialog when an integration fails.** Rejected: it interrupts, it cannot be revisited, and a flapping node
  would raise one for every strike.
- **A fixed restart wait.** Rejected: a host that crashes at start would be restarted every second for as long as the browser runs.
- **A strike for every error.** Rejected: a node that refuses a bad request is answering well; only a missed deadline, a reply that
  is not the standard's shape and a stop count.
- **A trial call only on demand of the person.** Rejected: a node that recovers would stay skipped until the person found the card.

## Reasoning

A grant the person gave is the right place to say "runs while the browser runs": it is already a switch they can read and refuse, and
the browser can say what it will do with it. Three strikes in ten minutes tolerate one slow answer and one crash while still acting
within minutes of a node that has gone; the minute's wait before a trial call bounds the cost of asking a node that is down, and the
clean answer that recovers it means nobody has to do anything.

## Consequences

- A person who closes the last window ends every host; nothing remains in the process list. A reader can check it with the process
  list on Linux and Windows.
- The pool's cap counts background hosts first, so a person who installs many background integrations is told which did not start and
  why, in the Health view and on the card.
- Every part that learns how a call went (the router, the channel, the supervisor) reports to one record per integration, so the
  card, the Health view and the router agree.
- A failing integration in an exclusive group can leave a code with no provider: the call ends `unavailable`, and the Health view
  lists the code as needing setup.
- A test build can shorten the ten idle minutes (`ORIVON_TEST_INTEGRATION_IDLE_MS`); an ordinary build has no such switch, and
  `scripts/guards/dev-grant-absent.mjs` proves it.

## Reversibility

- **Cost to reverse:** low for the numbers (the window, the wait, the idle time are constants in `src/integrations/`), moderate for
  the grant (an app that depends on a background node would stop working).
- **What would make us revisit:** a measured case where the minute's wait skips a node that recovered sooner, a macOS release that
  stops an offscreen view from keeping a resident process quiet, or the per-host memory budget above being asked for by a
  measured case.
