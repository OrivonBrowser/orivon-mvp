# ADR-0233: A build may carry the files of a site and add its integrations at a profile's first start, as an added copy

- **Status:** proposed; amended in the same proposal to cover the packages the build carries as packets
- **Date:** 2026-11-16
- **Type:** architecture
- **Decided by:** owner for the rule that built-in means only pre-installed, so that behaviour never changes between a built-in and an added copy, that a pre-installed integration is as removable as an added one and starts off in private windows as an added one does, and that the name of a package's site is the browser's own; AI recommendation for the shape
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (the registry, the grant and the one bundle pinned for each offering site), [ADR-0176](ADR-0176-integration-updates-and-publisher-change.md) (an added copy follows the site's name)

## Decision

The browser can carry a pinned snapshot of a site's files, and the ids of the integrations to add from it. At the first start of a profile it
runs the install's own runner for each listed site, with three things changed: the manifest and the files come from the
snapshot and not the network, the question is answered as pressing Add to browser answers it, and the publisher recorded is the one the build
read. Every other check of an install still runs. The profile writes each site down before adding it, with how the try ended and how many tries
there were. A site that was added, or whose integrations the profile already holds, is never tried again, so a removal stays removed; any other outcome (a refusal, a cancel, a try a crash left as
started) is tried at the next start, up to three tries in all, and then it stops. After the first start the row is an ordinary added copy: it follows the site's name, is judged under the identity of the
same files added over the network, and Remove removes it for good until "Add from a site..." adds it back. A build that lists no site embeds
nothing and starts as before.

**A build carries its own packages as packets.** Each package folder (`src/packages/<name>/`) is built into a site's files under a name of the browser's own site
(`https://<name>.orivon.eth`), listed with its bundle hash, and installed at a profile's first start through the install every added integration takes, with the question answered as
Add answers it, before the first web page: the first window does not wait, and the profile holds a packet's rows before any page of the web loads. Packets are listed in every build, test builds included, and are added
in the order the list names them; the sites a build vendors keep their background run, after the packets. A packet that is listed may hold its `orivon.` package name: a manifest `id` under that
prefix is accepted only from the origin the build's list pairs it with, and from no other, so no site can take the name of a built-in package. Once added, a packet is an added integration in every
respect: it follows its name and updates by the update path (asked only when it asks for more), a newer build's packet reaches an existing profile the same way, a name that leads to no site leaves
its copy as it is and notes nothing, it starts off in private windows until the person allows it there, and Remove removes it for good until "Add from a site..." adds it back. A package name
that a packet and the browser's own table of built-in rows both hold shows as one card, with the packet's title, summary and icon and the members of both. The AI agent is the one built-in still
served from an origin no site can hold.

## Context

An integration that should be present in a fresh browser, such as a name resolver for a namespace most people never add by hand, has no good
way in today. A built-in is a row the browser registers at every start and that cannot be removed. An install over the network at first start
needs the network and a name's record, and adds whatever the site serves at that moment.

## Alternatives considered

- **A built-in shipped as the web3:// integration is.** It would carry a second implementation in the browser's own code that drifts from the
  site's, and its pinned parts would move only with a browser release. Rejected because the behaviour of a built-in would differ from the
  copy a person adds, which the owner's rule rules out.
- **An install over the network at the first start, with no snapshot.** Rejected because the first start would need the network and the name's
  record, and would add bytes the build did not vouch for.
- **A re-seed at every start, as built-ins are, with a marker once removed.** Rejected because the removal would need a tombstone that
  serving, trust and Settings would have to know about, which makes a pre-installed row a special row.

## Reasoning

A snapshot the build hashes and embeds is the bytes the build vouches for, works offline at the first start, and goes through the loader's own
fetch, verification and pin, so the row is the row a network add writes with no special case left in serving, trust, Settings or updates.
Answering the question as drawn, and recording the publisher the build read, is what adding from the site would have recorded, without a sheet
the person did not ask for.

## Consequences

- A listed site is a statement by the build: its files, its bundle hash and its publisher. The build fails when the files do not hash to the
  hash listed or a listed id is not declared in the manifest, and the browser checks the same again before it adds.
- What a packet declares (the declarations of the ids its list names, and its `package` block) is the build's statement as well: the build reads them from the checked manifest and embeds them beside the hash, so a start reads
  no file of a packet for them. A packet whose files are damaged is refused where it is tried, and still declares what the build says.
- The first start adds with a few things left out that a person's install has: no offer to replace a provider of a code already held, no turn-on
  of the AI agents switch, and no update run. An extension a packet carries is added as an Add adds it, with the question answered as drawn and its toolbar button pinned; a profile
  that already holds the extension loaded in place from the build's unpacked folder has that copy taken over by the packet's, with its id, choices and data, and gets no second one.
  The first copy's pin holds no content root.
- A try that does not add the site is reported through diagnostics, not shown, and the site is tried again at the next start, so one failure
  under start load, on a disk write or at a shutdown does not leave it out of the profile for good. The report of the third try says it will not be
  tried again; the person adds the site from its address after that. A record this build cannot read tries no site.
- The path is reachable only from the subsystem that starts the browser: the install request has no field that selects it, and a unit test
  fails when a file of the request path names it.
- A test build adds the packets its list names, as an ordinary build does, so a spec starts from the profile a person's holds; it adds no vendored site unless a spec hands it a list through a variable that exists only in that build,
  which may also stand other packets in for the build's own. A packet's name is paired with its origin from the list the build is given.
- **Accepted risk: whoever controls `orivon.eth` can ship to every profile's built-in packages between browser releases.** A packet follows its name as any added integration does, so a new version published
  at the name reaches every profile that holds it, with the question asked only when the version asks for more than was accepted. Only a change of the account or key that publishes the name is stopped, by the
  update path's own check against the publisher the build read: the packet's rows stay off until the person accepts the new publisher.
- **A packet keeps the icon it carries (provisional, for the owner to confirm).** Icon vetting refuses an icon whose bytes equal a mark core bundles and an icon beside a name that holds a word core keeps, so a packet that
  stands in for a built-in would lose its mark. A package whose `orivon.` name the build's list pairs with the origin that offers it is exempt from those two refusals, at its first-start install and at every update
  from that origin, and is still vetted as an image (size, type, active content). The exemption reads the build's list and never a package name; any other integration, an added copy of the same manifest from another
  origin included, is vetted as before. It rests on the accepted risk above: the origin is the one the build was made with.
- A packet whose name leads to no site (its site is not yet published) keeps the copy it was added with and notes nothing at each look.
- A build whose list pairs fewer names than the profile's file of package names holds forgets the entries it no longer pairs, and names those origins as any other site is named.

## Reversibility

- **Cost to reverse:** cheap for the mechanism with an empty list; a listed site's row stays in the profiles that added it.
- **What would make us revisit:** a pre-installed integration that needs a thing the first start leaves out (a replace offer, an extension),
  or a profile type whose first start has no storage to record the site in.
