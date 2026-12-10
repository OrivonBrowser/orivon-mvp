# `src/main/announce/`: what the browser keeps of publishing

**What lives here.** The IPFS node's page answers the `publish` and `address` groups of `IPFS_0_2` and `IPFS_0_3` ([`../../packages/ipfs/node/`](../../packages/ipfs/node/README.md)): it announces a folder a site kept, makes
and lists its keys, and keeps the names it puts again, all under the id the browser hands each call. The person's yes to such a call is the gate's (`../standards/confirm-each-call/`), and the check of what is published is
the answering integration's own. What is left here is the browser's part: the book of the yes answers the gate asks, what keeps the node running while something is published, and the readings the report states.

| File | What it is |
|---|---|
| `yes-book.ts` | The yes answers kept per (caller, content id, network); `clear()` forgets them all |
| `install-publishing.ts` | Builds the book, the hold and the reader the report states publishing from, and acts on what a Delete or a clear of cached data tells them |
| `publishing-hold.ts` | `createPublishingHold`: keeps the IPFS node running while something is published, from the node's own answer; serves the report's `keeping` block |
| `publishing-record.ts` | The one-boolean record in the profile (`ipfs-publishing.json`) that says the node held something last time, and how an unreadable file is treated |
| `node-settings-hook.ts` | The settings the person made on the package's page, as core reads them: the package fills it |
| `node-reach-hook.ts` | What the node's page said of its reach, and what the browser lends the page back (the yes count and whether the node holds something): the package fills it |
| `pin-port.ts`, `release-hook.ts` | The pinning service as core asks of it (types), and the hook a Delete calls to let go; the IPFS package fills both |

## The yes book

A yes is for one caller, one content id and one network (`ipfs`, `swarm`, `swarm-own`, or a standard's group), lasts for the run, and is forgotten when the caller stops announcing the folder, when a Delete retires the site's
partitions and when cached data is cleared. The gate keeps it; so does the Swarm publisher beside it.

## What clearing cached data reaches

Clearing cached files deletes the node's pins and the roots announced for them, so a site published from this computer is offline until it is published again. The keys and the node's identity are kept. What is forgotten
with the cache is what was answered about it: the yes answers, the scan's answers kept for a content id, and the hold's record of what the node said last. `install-publishing.ts` learns of the clear through `ForgetNotices`,
a structural type the process hands in, so this directory imports nothing from the verifier.

## Keeping the node running

A site announced from this computer is reachable only while the node runs, and a name lapses unless the node renews it. So the node is held while something is published ([`publishing-hold.ts`](publishing-hold.ts)).

- **Only the node's answer decides.** `refresh()` asks the node what it keeps (`verifierIpfsPublishing`: counts only) and holds it while the roots it announces plus the names it keeps are more than none. A node that cannot
  answer, or is not running (asking would start it), changes nothing: a held node stays held.
- **Resumed at launch.** `ipfs-publishing.json` in the profile folder holds `{ version: 1, held }`. At launch, when it says held, announcing is on and a way to be reached exists, the node is started after a quiet time and asked.
  A file that is not JSON is copied aside byte for byte and the record starts over; JSON of a shape or version this build does not know is read as not held and never written over.
- **The switch.** Off, nothing is held, announced or renewed, and nothing is forgotten: turning it on again resumes.
- **A private session** holds nothing and keeps no record.

## The report

`orivon://report` states whether a relay is set and the way to reach this computer (the port switch, where the router stands, how the node was started), a `keeping` block (whether announcing is on, where the secret that seals the
node's keys stands, how the node said it keeps them, whether the node is held, the counts of roots and names and the renewals by outcome, as of the node's last answer, without starting it) and a `delete` block (what the last
Deletes did, by outcome). Counts and fixed words only: a content id, a key, a name and the relay's address are not in the report or the log. What the node's page counted of its calls, whether the sites are reached and why
not, and how many names are kept is the IPFS package's section (`packages.ipfs`). [`../diagnostics/publishing-hook.ts`](../diagnostics/publishing-hook.ts) is how the report reads the reader this directory fills.

**Tied to Electron?** No. It takes the node to hold, the record, the log and what the process hands in.

**What it depends on.** `pin-port.ts` (the service's types), [`../publish-scan/`](../publish-scan/) (the scan answers a clear forgets), [`../diagnostics/`](../diagnostics/) (the report's readings),
[`../../protocols/verifier-host/keep-protocol.ts`](../../protocols/verifier-host/keep-protocol.ts) (the operations and their answers).

**What it must never import.** `electron`; the verifier subsystem (what it needs is handed in); anything that opens a connection of its own.

**Owner stream.** `broker`.
