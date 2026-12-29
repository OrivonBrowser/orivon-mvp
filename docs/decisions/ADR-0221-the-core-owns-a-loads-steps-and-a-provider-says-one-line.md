# ADR-0221: The core owns a load's steps, and a provider says one line of its own step

- **Status:** accepted. The length of the window in which a page load takes an unclaimed mount is *provisional*; it is named below with what would settle it
- **Date:** 2026-11-07
- **Type:** architecture / security
- **Decided by:** owner (the request that the loading screen say, at every second, what is happening and what takes the time, in one standard way every integration plugs into; and the layout: a ruler of the stages plus the current step, with the elapsed time and a thin bar toward the step's limit); AI recommendation for the shape below
- **Builds on:** [ADR-0030](ADR-0030-a-eth-name-is-an-origin-served-by-a-verifier.md) (the verifier host serves a name and reports to main), [ADR-0038](ADR-0038-an-address-scheme-is-shown-as-itself-and-served-over-https.md) (a name is served at its own origin, so the request's host names the load), [ADR-0146](ADR-0146-a-name-loads-from-several-records-in-the-order-the-person-sets.md) (the walk the content steps follow), [ADR-0175](ADR-0175-data-sources-report-what-they-loaded.md) (a source says what it loaded and the core decides what that is worth), [ADR-0159](ADR-0159-integration-hosting-and-reach-classes.md) (an integration runs in a sealed host of its own), [ADR-0164](ADR-0164-the-browser-calls-integrations-over-a-port.md) (who speaks is the port, and the integration is told what its call carries and nothing more)

## Decision

The core opens, orders and ends every step of a load. A resolver or a source, built in or installed, is handed one function
for the step the core opened for it and says one line through it.

- **Four fixed stages, in this order.** `route` (Connection: a tunnel coming up), `name` (one step per resolver tried), `content`
  (one step per row and record tried, plus the row the walk stops at to ask the person) and `page` (the document's own file,
  then the page's files and its code). A step of an earlier stage is listed before every step of a later one. `ProtocolRegistry.resolve`
  and `walk` (`src/protocols/registry.ts`) open the name and content steps; the host's `Sites` and server open the connection step
  and the document's file (`src/protocols/verifier-host/serve/page-load-steps.ts`, `serve/server.ts`); main lists what
  only the shell sees: the page being opened before the host has said anything, and its files and code once the load ended well
  (`src/main/loading-screen/screen-steps.ts`).
- **The core names the step; the provider names nothing.** Who does it is a resolver's `title` or a row's `rowNameOf`, what it does
  is the core's label, and how it ended is the core's word (the number of records found, the check words of a source, the walk's
  failure message). A provider is handed a `StepReport`, `(detail, fraction?) => void`, which replaces the step's last line and
  does nothing else: `NameResolver.resolve`'s third argument, `MountHints.report`, and the fourth argument of
  `MountedSite.open` for the document's own read. It cannot open, reorder, hide, end or rename a step, or speak as another. A
  report after its step ended, or after its load did, changes nothing. A future integration therefore appears in the right place,
  under its own row or resolver name, with no code of the shell knowing it exists. An installed resolver's title is qualified when it
  would read as a built-in's, with look-alike letters of another script or width read as the letters they draw (`installedResolverTitle` in `src/protocols/resolution/records.ts`).
- **The types are one pure file.** `src/protocols/resolution/progress.ts` holds `LoadProgress` (one load's steps, with an injected
  clock), `openStep` (opens a step as a handle none of whose calls can throw, and opens none for a load nobody watches),
  `NO_PROGRESS` (the load nobody watches: it takes every call and keeps nothing), `lineOf` and `fractionOf` (the text rules), and the
  limits (`MAX_LOAD_STEPS` 24, `by` 48 characters, `label` 80, `detail` 100). It is durable: it imports nothing, so the verifier host, main and the preload all use it.
- **One text rule, applied at every hop.** `lineOf` makes a line one line of plain text: control, format (which includes the
  direction overrides) and unpaired surrogate characters removed, whitespace collapsed, at most 3 combining marks after a
  character, the whole cut to the limit with an ellipsis, and nothing at all when the text is empty once cleaned. A `fraction` is
  kept only when it is a finite number from 0 to 1. A step that ended keeps no fraction. A snapshot lists at most 24 steps: past
  that the oldest ended steps, content steps first, are folded into a count.
- **The contract member.** `IntegrationCallContext.progress(detail, fraction?)` in `src/contracts/integration-host.ts`, and the
  WIT import `orivon:integration/progress` (`report: func(serving: u64, detail: string, fraction: option<f64>)`) in
  `resources/wit/orivon-integration.wit` for a component. It binds every browser that hands out a context:
  - it is always present, returns nothing and never throws, whatever it is given;
  - an integration cannot learn whether, or which, load a call serves: the call message has no field that says so, and the page's
    bridge (`src/preload/integration-host-surface.ts`) does the same work for every call in flight, whether anyone watches or not.
    Main drops the lines of a call with no sink without a word, so nothing comes back either;
  - a line is cleaned at the bridge, checked at main (`parseFromIntegration` in `src/integrations/host-protocol.ts` refuses, and
    the channel strikes, a line the cleaning would change or a fraction outside 0 to 1), and cleaned again by the host's
    `LoadProgress`; it is shown as characters, never as markup, under the integration's own row or resolver name and never as the
    browser's own words;
  - lines are paced to 4 a second per call at the bridge (`PROGRESS_LINES_PER_SECOND` in `src/integrations/progress-line.ts`; a line
    held back is replaced by the next), and main drops past 8 a second per call
    (`LINES_PER_SECOND` in `src/main/integration-host/channel-progress.ts`), so a flood costs the integration its own lines and no one else
    anything;
  - where several installed resolvers answer one namespace, the core writes "Asking <name>" before each ask and heads every line
    with "<name>: " (`headedBy` in `src/protocols/verifier-host/integration-resolver.ts`), so one resolver cannot word a line as
    another's, and a line it says after the next was asked still reads as its own.
- **How a line travels.** Main's answerers (`code-call-answerer.ts`, `gather-answerer.ts` in `src/main/verifier/`) give the router a
  sink only for a call the host asked the lines of (`progress: true` on `code-call` and `gather-call`), and tell the host
  (`call-progress`, `src/protocols/verifier-host/call-progress-protocol.ts`) only while the call is open. The host's askers hand the
  line to the `StepReport` of the step they hold beside the pending call.
- **From the host to main.** One message, `load-progress { host, partition, route, steps }`, with the whole `LoadSteps` each time,
  at most one every 250 ms for a load (`LOAD_PROGRESS_INTERVAL_MS`; the first change at once, the changes of an interval as one
  message when it ends) and always the one that ends the load (`serve/load-progress-post.ts`). Main validates it whole
  (`src/main/verifier/load-steps-check.ts`): the keys it names and no other, a served host in lowercase, a partition that is an
  origin, a known route, and the steps within every limit above with the stages in order. A message that fails is dropped and the
  log says so once, without what a step said. What main keeps is a copy rebuilt from the checked fields, never the object the
  host's message was cloned into.
- **The page's own files** (`LoadSteps.files`, `LoadProgress.file`). Most of a load's time is spent after the document is sent, on the
  scripts, styles, modules and fonts the page asks for. The host counts them on the load of the document that asked
  (asked, served, failed, bytes, and the path of the latest one still being sent) while the load goes and for 45 s after it ended
  well, never after it failed; the steps themselves never change after the end. A file is attributed to the load the latest
  document of its host and partition was served under, not to the load its own record names, since a subresource's record can
  carry the mount's load; only a request the page made in its own origin counts (no document load, no prefetch, no read of the
  shell's). The message that ends the load goes at once and the counts after it are sent at the same interval as the changes before it.
  Main validates `files` whole, and keeps a message after the end only for its `files`: counts that went down are dropped. A report
  carries the counts and the time of the last file, never a path.
- **Retention in main** (`src/main/loading-screen/load-progress-store.ts`; in memory, never written to disk). The latest steps
  of each (host, partition, route) are kept while the load goes and for 60 s after it ended (`KEPT_AFTER_END_MS`, more than the
  45 s the host counts a page's files for), and at most 64 loads are kept, the one told of longest ago dropped first. A message
  of an earlier load, or one that follows the end of its own, is dropped, so the screen never goes back; so is a message of a
  load the store saw end and has forgotten since, so a report never lists a load twice. A verifier host that goes down or to sleep ends the loads it was running as
  failed, since nothing else would. The route is part of the key so that a name opened direct in one tab and through a tunnel in
  another are two loads.
- **What orivon://report keeps** (`loads`, `LoadReading` in `src/main/diagnostics/diagnostics-facts.ts`): the last 20 loads that
  ended, newest first, made when the end arrives and kept apart from the screen's store. Each holds the kind of name (the namespace of a
  protocol every Orivon has built in, else `installed`), the outcome, the total time, and for each step its stage, its state and its
  time, with `by` only when it is the title of a built-in resolver or the name of a built-in row (else `installed`). It holds no
  host, partition, route, path, label or line text, and no time of day. For a load the loading screen covered and that ended well,
  it also holds `shownMs`: the milliseconds from the load's start to when the screen went away because the page's document was
  ready (absent when the screen went for any other reason, or never showed). Nothing a provider said reaches it: a line lives in the
  step it replaces, and in main's store for as long as the store keeps that load.
- **Which loads are shown** (`src/protocols/verifier-host/serve/page-load-steps.ts`, `serve/sites.ts`).
  - Every mount `Sites` keeps in a partition records its steps in a `LoadProgress` and posts nothing.
  - A page load (a tab's document navigation) **claims** the steps of the mount it starts or joins. The first claim posts the
    snapshot so far and attaches the poster; a second page load that joins the same running mount shares the one list.
  - A page load served from a mount whose load already ended, or one nobody claimed that has been over for longer than
    `JUST_OVER_MS` (3 s), starts a load of its own with its page step only, which begins with the document.
  - A re-prove (which is how an update check of a kept site runs), a cross-check, a mount kept in no partition, a load of records
    the caller fixed and the reads of a principal's code are handed no progress and record nothing. `openStep` opens no step for
    them, so their resolver or source is handed no report and an installed one is asked for no lines. An update check with no
    record kept, or one too old to serve, is an ordinary mount: it records and is never claimed.
- **The screen.** The overlay follows the load of the address it shows, by host, the partition of the page and the route of the tab,
  and ignores steps of a load that ended before the navigation began; a load still going is followed whenever it began, and a screen already up keeps the steps it draws when it is asked for the same address again (a reload), until the new navigation's load reports; a cover that closed keeps them for 5 s for its tab, so one shown again for the same site and route in that time starts from them; so do the steps of a cover that words replaced while it was up (a first visit's sheet), kept with no clock while the words are up and for 5 s from their close. It draws a ruler of the stages the load has, the current step with
  who does it and its elapsed time, a thin bar (the fraction a source reported, else the share of the step's limit gone by, else a
  sliding hairline) and one line of what failed before. It draws every string as text. This is the shell's choice of presentation,
  not the contract's: a provider's line reaches it only as a step's detail.
  Before the host's first report, once the load ended well, and all of the load of an app (whose files the shell's own handler
  answers, unseen by the host), main adds the one step only the shell knows and words it from what the tab's page has asked for: how
  many of its files are in and which one it waits for ("5 of 7 files in (117 KB); fetching <path>", by the row that serves them), which
  did not come, that its code runs, or that it waits for a call or for the person. The screen never stands on words that say nothing of
  what goes on now. The step has no fraction, because the total grows as files are found and a bar would go back.

Scope. The intervals, caps and the 3 s window are this build's. The rules of the contract member bind every browser that hands out
a context. The types and the contract are durable, and so is the store (plain TypeScript); the watcher and the overlay are tied to Electron
(`webContents` events and the overlay surface); the posting and the claim live in the verifier host, a utility process.

## Context

A person waiting on a name needs to know at every second what is going on and what is taking the time, in the same order and place
whoever does the work: the name being resolved, the data being gathered, then anything else. Orivon's providers are not a
closed set: a name resolver or a source of content may be an integration the person installed, running in a sealed host the
browser does not control and whose words it does not trust. The screen therefore cannot be written against the providers it
knows; and an integration that could draw its own part of it would be handed a surface on the page that shows the name and the
address.

## Alternatives considered

- **Providers open their own steps.** Rejected: a provider that opens, orders and ends steps can reorder them, hide a slow one,
  end another's, or open a step named like a built-in's. The order and the words of the ending (done, failed, asking) are what
  the person reads as the truth about the wait, and only the code that walks the rows knows them.
- **A free-form panel per provider** (a region of the screen a provider fills with its own text or markup). Rejected: there is
  no standard order, the screen cannot say in one glance what is taking the time, a hostile provider gets a surface that looks
  like the browser's own, and markup in it has to be sanitised by a parser where one cleaned line needs a short function.
- **Post every mount to main.** Rejected: a mount no page load ever ends (a shell read of a name, such as an install plan's read of
  a manifest or a score lookup) would be an open load that main keeps until the cap of 64 drops it, and a screen could be shown the
  steps of a load the person is not waiting on. Claiming a mount when a document asks for it keeps what main holds equal to what
  someone can watch.
- **The bridge skips the work for a call nobody watches.** Rejected: it is a timing channel. An integration that sees a call
  answered faster, or a line cost nothing, learns that the call is watched, and so which of its calls serve a page the person
  is loading. The bridge does the same work for every call, and the cost is bounded by the pace.
- **Main tells the host when the navigation began, for an exact rule on which load a document takes.** Rejected for now: it needs
  a new field on the protocol between main and the verifier host to settle a case the 3 s window handles with a degraded, never a
  wrong, screen. Revisited if the window turns out to miss often (Provisional, below).

## Reasoning

A fact the core already knows and a fact a provider says are two facts, and one standard screen needs the first to be
the core's. The registry knows which resolvers and rows it tries, in which order, and how each ended; it does not know what a
source is doing now, and that is the one line the provider owns. Handing the provider a function for exactly that, instead of a
way to write to the list, makes the standard automatic for a future integration and makes the impersonation, reordering and
hiding a provider could attempt impossible by construction instead of by review. Making the member of the context
indistinguishable between watched and unwatched calls keeps what the person browses out of the integration, which is the rule the
whole channel keeps (the integration is told what its own call carries and nothing more).

## Consequences

- **A tunnel's first-connection step is listed on the load whose request waits on it.** A mount's proof of the name and its walk, and
  the read of the document the server makes after it, run as that load's work (one `AsyncLocalStorage`, entered by `Sites` and by
  `serve/server.ts`), so a request that goes out through a tunnel that has answered nothing yet is the load's, and the step
  ("Connecting through <tunnel>") is listed on that load alone. It ends at the first response any request through the tunnel brings,
  or with the load. A request sent outside any load tells none: a light client's own sync loop, and a refresh several loads share. A
  load that waits on the tunnel only through such work lists no Connecting step, and its name step words the wait (`TunnelLatch`,
  `src/protocols/verifier-host/tunnel-latch.ts`).
- **The 3 s window can miss.** A page load takes a mount nobody claimed while it goes and for `JUST_OVER_MS` after it is over,
  because the first visit's read of the manifest, started by the same navigation, can be over before the document's request
  reaches the host. When the document arrives later than that, its load lists the page step only and the earlier steps are not
  shown. When a shell read that came before the navigation ended less than 3 s before the document arrives, the document takes it,
  its steps began before the navigation, and the screen stays plain. A miss either way leaves the screen plain or with the page
  step only, never with another load's steps.
- **A page step keeps the source's last line after it ends.** The core ends a content step with its own words and replaces the last
  line; the page step ends with no line of the core's, so what the source last said ("a.gateway: 1.2 KB, 5 blocks checked") stays.
- A report cannot say which name was slow or which installed integration was: it tells the kind of name, the stage and the time. A
  bug report about a slow load is read by the stage and the step's time, not by the page.
- The member of the context is part of the product surface every integration is written against. A browser that hands out a
  context and does not keep its rules breaks the promise that an integration never learns whether it is watched.
- Past 24 steps the oldest ended steps are folded into a count, so a name with many records shows the latest and counts the rest.

## Provisional

- **The 3 s window.** The value is a measurement of one case (the first visit's manifest read against the document's TLS
  request), not a bound. It is settled by how often a first visit's load lists the page step only, which a report's `loads` shows
  by its stages, or by a navigation start main tells the host, which makes the rule exact.

## Reversibility

- **Cost to reverse:** expensive for the contract member; moderate for the rest. `IntegrationCallContext.progress` and the WIT
  import are read by every integration that says a line and by every component built against the world, so they change only by
  addition. The steps, the store, the report group and the screen are internal to this repository and can be redrawn without a
  provider noticing.
- **What would make us revisit:** a provider whose state a single replaced line cannot carry (a second kind of statement the
  screen should draw differently), a browser engine beneath Orivon that hands out the context differently, or a measured miss rate
  of the 3 s window high enough that people read plain screens for loads that had steps.
