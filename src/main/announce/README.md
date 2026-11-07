# `src/main/announce/`: announcing a kept folder, and naming it

**What lives here.** `provide`, `unprovide`, `published`, `keyCreate` and `namePublish` of `IPFS_0_2`'s `publish` and `address` groups (groups
only the browser answers: `../standards/builtin-providers/ipfs-announce.ts` is a core provider, so no installed integration is asked for
them). A folder a site kept on this computer is announced to the IPFS network from this computer, and a name the site made points at it.
Announcing cannot be taken back, so the order of the checks is the design, and a step that says no ends the call with nothing announced.

| File | What it is |
|---|---|
| `announcer.ts` | `createAnnouncer`: the five calls, each as the ordered checks below over the node's requests, the check before publishing and the sheet |
| `yes-sheet.ts` | The sheet that asks the person for their yes: pure over the content id and the asker's origin |
| `yes-book.ts` | The yes answers kept per (caller, content id) |
| `stats.ts` | What the report and the log say of announcing |
| `install-announcer.ts` | Builds the process's announcer over the verifier requests, the check and the question panel; the one file here that imports `electron`, through `../publish-scan/ask-in-tab.ts` |

## The order

`provide(cid)` does these, in this order, and the call ends at the first that says no:

1. The text is a base32 CIDv1 and a relay is set (`web3.ipfsPublishRelay`). With no relay the call is `unavailable` and nothing is asked.
2. The content id is a root the caller keeps in its own space. One it never imported, one another site keeps and text that is no content id
   are all `invalid`, the answer for a folder never imported, so a site cannot probe another's space. A node that cannot say what the caller
   keeps is `unavailable`, never "not kept".
3. The check before publishing (`../publish-scan/`). Its verdict is the function's value, never an error that varies by reason: `ok`;
   `exclude` with the paths to leave out; `ask-agent` with the kinds of what was found; `dismissed`; `unscanned` with a fixed reason. Only
   `ok` goes on. A check that throws has not scanned the folder and reads as `unscanned`.
4. The person's yes, on a sheet the browser draws (`yes-sheet.ts`): the site in the panel's header, the folder in its short form, where it will
   be reachable, that it cannot be taken back, a link to the sealed preview of exactly that folder, and the buttons Not now (in focus) and
   Publish. Not now is the verdict `declined`. The answer is kept for that caller and that content id, so the same bytes are not asked about
   twice; `unprovide` forgets it, so announcing again is a new question. Publish anyway on the check's own sheet is that yes, and no second
   sheet follows. Two calls for one folder raise one sheet. `ASK_BEFORE_ANNOUNCE` is the named constant that turns the sheet off in a test;
   it is on.
5. The node announces. Its answer is read for its shape; a failure is `unavailable` and has announced nothing the caller was not told of.

A call that ends while a step waits (the page closed, the deadline passed) is `unavailable`, and a step that ended after it does not go on.
`namePublish(label, cid)` runs the same refusal rules (the label is a key the caller made, the content id one it keeps), and, when the folder is
not yet announced, the same check and yes, because naming a folder is the first word of it on the network. `keyCreate(label)` makes a key in the
node under the caller's key scope, the same key every time for a label. `published()` lists what the caller keeps, where it is held, whether it
is announced or named, whether a relay is set and whether the node can be reached by peers.

## Where the keys are

A site's IPNS keys are kept in the node under a scope of their own, not under the partition its folders are pinned in. Clearing cached data deletes the node's pins and
replaces the partition salt, and a Delete retires the partition, but a key is a site's lasting address and neither takes it: `verifierIpfsPublish` names the scope
from the caller's partition at generation 0, and the verifier host makes the node's header from it and a salt that nothing replaces
([`../../protocols/verifier-host/partition-key.ts`](../../protocols/verifier-host/partition-key.ts) `keyScopeOf`). The node keeps the keys sealed
([`../../protocols/ipfs-node/README.md`](../../protocols/ipfs-node/README.md)). What the node says of its keys and its republishing is asked by `verifierIpfsPublishing`, which
is not among the operations a page's call can reach (`IpfsPageOp` has no such operation).

## What a page can learn

The page is told `unavailable` when no relay is set; the router fixes the words of an error by its code, so `published().relay` is how a page
finds out why. A verdict carries paths and kinds, never a match, and the content id in the sheet is the short form.

## The report

`orivon://report` states the announces, withdrawals, key makings and name publishes by outcome, the verdicts by kind, the sheet's answers and
whether a relay is set: counts and fixed words. A content id, a key, a name and the relay's address are not in it, and not in the log line each
outcome writes (`[ipfs-announce] <kind>: <outcome>`). [`../diagnostics/publishing-hook.ts`](../diagnostics/publishing-hook.ts) is how the report
reads it.

**Tied to Electron?** Only `install-announcer.ts`. The rest is durable: it takes the node's requests, the check, the function that asks and
the log, so a test hands it fakes.

**What it depends on.** [`../publish-scan/`](../publish-scan/) (the check and the sheet's tab), [`../verifier/verifier-requests.ts`](../verifier/verifier-requests.ts)
(the types of the pins and publish requests), [`../preview/preview-ports.ts`](../preview/preview-ports.ts) (the opener a sheet's link uses),
[`../shell/question/`](../shell/question/) (the question's shape), [`../../protocols/ipfs/names.ts`](../../protocols/ipfs/names.ts) (the canonical
content id), [`../../protocols/verifier-host/keep-protocol.ts`](../../protocols/verifier-host/keep-protocol.ts) (the operations and their answers).

**What it must never import.** `electron` outside `install-announcer.ts`; the verifier subsystem (the requests are handed in); anything that
opens a connection of its own. Nothing here announces a content id the caller was not shown a sheet for, or one the check did not pass.

**Owner stream.** `broker`.
