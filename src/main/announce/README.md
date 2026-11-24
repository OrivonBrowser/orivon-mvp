# `src/main/announce/`: announcing a kept folder, and naming it

**What lives here.** `provide`, `unprovide`, `published`, `addresses`, `keyCreate` and `namePublish` of `IPFS_0_2`'s `publish` and `address` groups (groups
only the browser answers: `../standards/builtin-providers/ipfs-announce.ts` is a core provider, so no installed integration is asked for
them). A folder a site kept on this computer is announced to the IPFS network from this computer, and a name the site made points at it.
Announcing cannot be taken back, so the order of the checks is the design, and a step that says no ends the call with nothing announced.

| File | What it is |
|---|---|
| `announcer.ts` | `createAnnouncer`: the five calls, each as the ordered checks below over the node's requests, the check before publishing and the sheet |
| `yes-sheet.ts` | The sheet that asks for the person's yes: pure over the content id, the asker's origin and the ways to be reached (the router's port, a relay) |
| `reach-watch.ts` | `createReachWatch`: after an announce, looks every 15 seconds, up to ten minutes, at who can open the site, records it for the report and shows the notice once per reason; waits on the node and the clock, never on the call. When the node says punching cannot work, it has the node started again to listen and tells the person only once the node listens and is still not reached |
| `reach-source.ts` | `ReachSource`: what the announcer reads of the router and how the node started (where the router stands, a tunnel, the port, whether a hole is punched or a port mapped), filled by `index.ts` from the publish port |
| `reach-sheet.ts` | The notice that says visitors cannot open the site, why, and what the person can do, in order: pure over the reason and the port |
| `yes-book.ts` | The yes answers kept per (caller, content id, network), and the pinning services the sheet of each named; `clear()` forgets them all |
| `pin-after-announce.ts` | What the announcer asks of the person's pinning service: keep a folder once announced, let it go once withdrawn, and read what it holds of each |
| `pin-port.ts`, `release-hook.ts` | The service as announce asks of it (types), and the hook a Delete calls to let go; the IPFS package fills both |
| `stats.ts` | What the report and the log say of announcing |
| `publishing-hold.ts` | `createPublishingHold`: keeps the IPFS node running while something is published, from the node's own answer; serves the report's block |
| `publishing-record.ts` | The one-boolean record in the profile (`ipfs-publishing.json`) that says the node held something last time, and how an unreadable file is treated |
| `install-announcer.ts` | Builds the process's announcer over the verifier requests, the check, the question panel and the hold, and acts on what a Delete or a clear of cached data tells it; imports `electron` through `../publish-scan/ask-in-tab.ts` |

## The order

`provide(cid)` does these, in this order, and the call ends at the first that says no:

1. The text is a base32 CIDv1, there is a way to be reached and the person keeps published sites announced (`web3.ipfsKeepAnnounced`). A way is the
   router's port (`web3.ipfsOpenPort`, on by default) or a relay the person named (`web3.ipfsPublishRelay`, no default). With neither the call is
   `unavailable` and nothing is asked, counted as `no-way` in the report; with announcing switched off it is `unavailable` too, counted as `paused`
   instead, and announcing is checked first. Each says why in its own words (`NO_WAY_WORDS`, `PAUSED_WORDS`).
2. The content id is a root the caller keeps in its own space. One it never imported, one another site keeps and text that is no content id
   are all `invalid`, the answer for a folder never imported, so a site cannot probe another's space. A node that cannot say what the caller
   keeps is `unavailable`, never "not kept".
3. The check before publishing (`../publish-scan/`). Its verdict is the function's value, never an error that varies by reason: `ok`;
   `exclude` with the paths to leave out; `ask-agent` with the kinds of what was found; `dismissed`; `unscanned` with a fixed reason. Only
   `ok` goes on. A check that throws has not scanned the folder and reads as `unscanned`.
4. The person's yes, on a sheet the browser draws (`yes-sheet.ts`): the site in the panel's header, the folder in its short form, where it will
   be reachable, whose address visitors and the network will see (this computer's, when the router's port is a way, and the relay's, to the visitors who come through
   it; when the build can punch, the sheet adds that a hole is punched in a router that opens no port), that it cannot be taken back, a link to the sealed preview of exactly that folder, and the buttons Not now (in focus) and
   Publish. Not now is the verdict `declined`. The answer is kept for that caller and that content id, so the same bytes are not asked about
   twice; `unprovide` forgets it, so announcing again is a new question. The yes is also what opens the router's port: after it, and before the node announces, the router is asked for the port and the node is
   started with it (`onYes`; `../verifier/publish-port.ts`). A Not now, a folder the check holds back and a folder the site does not keep open nothing; a name of a folder
   not yet announced is asked the same way, so it opens the port too. Publish anyway on the check's own sheet is not that yes: the check's sheet
   serves every network and does not say what an announce does (the relay, the pinning service, that it cannot be taken back), so the announce sheet
   follows it, always, unless the person already said yes for that caller and folder; Publish anyway only settles the check, and Not now on the announce
   sheet announces nothing. With a service set the
   sheet names it, says it keeps a copy of everything in the folder and that the person pays it. A yes given on a sheet that named a service also
   covers announcing with none, and a yes given on one that named none does not cover a service. Two calls for one folder raise one sheet. `ASK_BEFORE_ANNOUNCE` is the named constant that turns the sheet off in a test;
   it is on.
5. The node announces. Its answer is read for its shape; a failure is `unavailable` and has announced nothing the caller was not told of.
6. Only after that, and only when the service set now is the one the sheet named, the pinning service is asked once to keep the folder, with the
   addresses the node says it can be fetched from. The page's call has already been answered: the ask is not waited for, and what it ends in (asked,
   already held, no funds, token refused, unreachable) is a state `published()` reads and a count the report keeps, never an error of the announce.
7. After a successful announce the node is watched for who can open the site (`reach-watch.ts`): every 15 seconds, up to ten minutes, the browser reads the router's
   answer and the node's (`reach.ts`), and once the node has run long enough (two minutes) and still no visitor can dial it, a sheet says so, why, and what can be
   done, in order (`reach-sheet.ts`). It is shown once per reason in a run, and it is a notice, never a question: nothing waits on it.
   A node that says punching cannot work (`symmetric-nat` or `no-public-relay`), whether the watch or a read of `published` hears it, is started again to listen on its
   port (`ReachSource.punchFailed`, answered by the publish port, once per run). The watch then waits for the node to run again (`settled` says false until it has) and
   reads it as any listening node: reached, it says nothing; still not, it shows the notice of the word the node said, now with the steps that need a port it listens
   on, after the relay: the router, a relay, the TCP port by hand, IPv6, a pinning service. The router's own two readings of a node that listens on a port nothing
   forwards (`no-port-mapping`, `router-not-public`) are not told again after it.

A call that ends while a step waits (the page closed, the deadline passed) is `unavailable`, and a step that ended after it does not go on.
`namePublish(label, cid)` runs the same refusal rules (the label is a key the caller made, the content id one it keeps), and, when the folder is
not yet announced, the same check and yes, because naming a folder is the first word of it on the network. `keyCreate(label)` makes a key in the
node under the caller's key scope, the same key every time for a label. `published()` lists what the caller keeps, where it is held, whether it
is announced or named, whether a relay is set, whether the node can be reached by peers, and who can open the sites (`reach`: `direct`, `punch`, `relay`, `checking`,
`unreachable` or `off`, with a `reason` for `unreachable`; `punch` is the node's word that a hole is punched in a router that maps no port, and `no-public-relay` and
`symmetric-nat` are its words for a hole that cannot be, read from `GET /orivon/provided` by [`reach.ts`](../../protocols/ipfs-node/reach.ts) each time and so following it with no
restart; [`reach-watch.ts`](reach-watch.ts) keeps looking while the node says `checking`), and for each folder it announced what the pinning service holds of it
(`pin`: none, queued, pinning, pinned, failed or unknown, with a reason in words), read at most once every few seconds per folder and never naming the
service. A folder the caller keeps without announcing reads `none` and the service is asked nothing about it, so a page cannot ask the person's service,
one content id at a time, what it holds; with announcing off or no way to be reached no folder is announced and every one reads `none`. `namePublish` does not ask the service and its sheet promises no copy. `unprovide` asks the service to let go of a folder only when the node
confirmed this caller announced it, so a page cannot make the service drop a content id it never announced. `addresses()` is for the browser's own
use, never a page's: the `ipns://` of each key the caller made and the `ipfs://` of each folder it announced, so a change of where a name
points can say whether the new value was published here (`../names/`); it is not counted in the report.

## Where the keys are

A site's IPNS keys are kept in the node under a scope of their own, not under the partition its folders are pinned in. Clearing cached data deletes the node's pins and
replaces the partition salt, and a Delete retires the partition, but a key is a site's lasting address and neither takes it: `verifierIpfsPublish` names the scope
from the caller's partition at generation 0, and the verifier host makes the node's header from it and a salt that nothing replaces
([`../../protocols/verifier-host/partition-key.ts`](../../protocols/verifier-host/partition-key.ts) `keyScopeOf`). The node keeps the keys sealed
([`../../protocols/ipfs-node/README.md`](../../protocols/ipfs-node/README.md)). What the node says of its keys and its republishing is asked by `verifierIpfsPublishing`, which
is not among the operations a page's call can reach (`IpfsPageOp` has no such operation).

## What clearing cached data reaches

Clearing cached files deletes the node's pins and the roots announced for them, so a site published from this computer is offline until it is published again;
the words of the Cached files option say so. The keys and the node's identity are kept, so publishing again gives the same address, and the record of which
sites made a key ([`../verifier/keyed-principals.ts`](../verifier/keyed-principals.ts)) is not emptied. What is forgotten with the cache is what was
answered about it: the yes answers (`yes-book.ts` `clear()`), so announcing the same folder is a new question, the scan's answers kept for a content id, and
the hold's record of what the node said last, which is read again from the node when it next answers. `install-announcer.ts` learns of the clear through
`ForgetNotices`, a structural type the process hands in, so this directory imports nothing from the verifier. The words of the option and their test are in
[`../../renderer/pages/settings/clear-data.ts`](../../renderer/pages/settings/clear-data.ts).

## What a Delete does to what was announced

A Delete of a site withdraws each root the site's code announced (`unprovide`), in every profile it ran in, before the pins under them are let go of
([`../verifier/withdraw-announces.ts`](../verifier/withdraw-announces.ts)); a node that cannot be asked, or a root it will not withdraw, makes the Delete
report that the files may still be held, and the hold asks the node again afterwards (`ForgetNotices.onChanged`). The site's lasting addresses are a
question of their own on the armed Delete, ticked unless the person unticks it, with a count and no name: ticked deletes every key the site's principals made,
in the shared scope and in each profile's; unticked keeps them, and the site can use them again. A Delete that cannot reach the node keeps the keys and the
record of who made them and writes the debt down (`keyed-principals.json`), and the next start that finds the node ready pays it
([`../verifier/key-forget.ts`](../verifier/key-forget.ts)). The yes answers and the scan's answers are kept with the number of times the site's partitions were retired, so after a Delete the same folder is asked about and checked again.

## Keeping the node running

A site announced from this computer is reachable only while the node runs, and a name lapses unless the node renews it (every 4 hours; a root is
announced again every 12). So the node is held while something is published ([`publishing-hold.ts`](publishing-hold.ts), and
[`../verifier/local-node-controller.ts`](../verifier/local-node-controller.ts) `hold`): the ten minutes with no ask and the verifier host's sleep do
not put it to sleep, and releasing it gives it the ten minutes again. Holding starts nothing.

- **Only the node's answer decides.** `refresh()` asks the node what it keeps (`verifierIpfsPublishing`: counts only) and holds it while the
  roots it announces plus the names it keeps are more than none. A page's call is only the occasion to ask: the announcer's `onChange` runs after
  an announce, a withdrawal, a key made and a name published, and the hold also asks when the node becomes ready and when the switch or the relay
  changes. A node that cannot answer, or is not running (asking would start it), changes nothing: a held node stays held.
- **Resumed at launch.** `ipfs-publishing.json` in the profile folder holds `{ version: 1, held }`: what the node said last time. At launch, when
  it says held, announcing is on and a relay is set, the node is started after a quiet time, the verifier host is started if it is not running (the
  node's answer travels through it, and `verifierIpfsPublishing` starts none), and the node is asked. The record never holds anything by
  itself. A file that is not JSON is copied aside byte for byte and the record starts over; JSON of a shape or version this build does not know,
  a file past 4 KiB and one that cannot be read are copied where they can be, read as not held, and never written over. Unknown members of a
  readable file are carried by a write.
- **The switch.** Off, nothing is held, announced or renewed, the node is started again without `--publish`, and nothing is forgotten: the keys,
  the pins and the announce records stay, and the record keeps what it said, so turning it on again resumes. `published().relay` reads `none` and
  the pins read as not announced, as with no relay; a page is told `unavailable`.
- **A private session** holds nothing and keeps no record.

## What a page can learn

The page is told `unavailable` when there is no way to be reached (the port switched off and no relay named), announcing is switched off, or the node cannot do what was asked.
The router fixes the words of an error by its code, except the closed set of [`keep-words.ts`](../../protocols/verifier-host/keep-words.ts) (`../standards/page-words.ts`):
the two switches above, no IPFS node to read from, a node that is not running, the shared space full, and content the node could not fetch in time to keep.
The host gives each as the reason of its failure and the announcer passes a reason on only when it is exactly one of them, or begins with the words of a node that is
down, so the node's own detail, a path, an address or a content id never reaches a page. `published().relay` and `published().reach` say the rest.

`published()` is never `unavailable` for a node that runs. Until the person's first yes the node is started to add and keep content and not to announce (it advertises
no `provide` in `x-orivon-node-features`; `../verifier/publish-port.ts` starts it to publish at the yes), so it has nothing announced to list and no keys: every folder the
caller keeps is `held: 'this-computer'`, `announced: 'no'`, and the report counts the list as `idle`, with no reach recorded for it. A node that does not answer is still
`unavailable`. A verdict carries paths and kinds, never a match, and the content id in the sheet is the short form.

## The report

`orivon://report` states the announces, withdrawals, key makings and name publishes by outcome (`paused` is announcing switched off), the lists by outcome (`idle` is a list answered while the node was not started to announce), the verdicts by
kind, the sheet's answers, whether a relay is set and who can open the sites (whether the port switch is on, where the router stands, `reach`, and its reason): counts and fixed words. A `keeping` block says whether announcing is on, where the secret that
seals the node's keys stands, how the node said it keeps them, whether a plain key is left, whether the node is held, the counts of roots and names
and the renewals by outcome, as of the node's last answer, without starting it. Only the fixed words and whole counts of an answer are carried
into it, so a content id, a key name or a label in any field of an answer reaches neither the report nor the log. A `delete` block counts what the last Deletes did
by outcome (`unprovided`, `unprovide-failed`, `dropped`, `kept-by-choice`, `not-reachable`, `failed`), how many principals have a lasting address, how many are owed for
removal and whether the record of them is unreadable ([`../verifier/forgotten-stats.ts`](../verifier/forgotten-stats.ts)). A content id, a key, a name and the
relay's address are not in the report, and not in the log line each outcome writes (`[ipfs-announce] <kind>: <outcome>`, `[ipfs-announce] hold:
held|released|record-not-kept`). [`../diagnostics/publishing-hook.ts`](../diagnostics/publishing-hook.ts) is how the report reads it.

**Tied to Electron?** Only `install-announcer.ts`. The rest is durable: it takes the node's requests, the check, the function that asks, the node
to hold, the record and the log, so a test hands it fakes.

**What it depends on.** `pin-port.ts` (the types of the service it asks, nothing of how it is reached), [`../publish-scan/`](../publish-scan/) (the check and the sheet's tab), [`../verifier/verifier-requests.ts`](../verifier/verifier-requests.ts)
(the types of the pins and publish requests), [`../preview/preview-ports.ts`](../preview/preview-ports.ts) (the opener a sheet's link uses),
[`../shell/question/`](../shell/question/) (the question's shape), [`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts) (the canonical
content id), [`../../protocols/verifier-host/keep-protocol.ts`](../../protocols/verifier-host/keep-protocol.ts) (the operations and their answers).

**What it must never import.** `electron` outside `install-announcer.ts`; the verifier subsystem (the requests are handed in); anything that
opens a connection of its own. Nothing here announces a content id the caller was not shown a sheet for, or one the check did not pass.

**Owner stream.** `broker`.
