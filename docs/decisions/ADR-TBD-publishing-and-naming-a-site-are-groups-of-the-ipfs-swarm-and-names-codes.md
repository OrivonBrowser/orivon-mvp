# ADR-TBD: Publishing and naming a site are groups of the IPFS, Swarm and names codes

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / product
- **Decided by:** owner (publishing and pinning are not integrations; any Web3site can offer them; the Swarm node reads
  Gnosis through a light client); AI recommendation
  for the groups, risks and bounds below, which are *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-standard-codes-and-the-standard-boundary-module.md) (minor versions add functions),
  [ADR-TBD](ADR-TBD-background-execution-and-integration-lifetime.md) (a node kept running),
  [ADR-0079](ADR-0079-ipfs-content-is-read-from-orivons-own-node-by-default.md) (Orivon's IPFS node)

## Decision

Putting a site on the network, and pointing a name at it, are new groups of existing codes, under a new minor version.
Under major 0 a minor version is its own code: `_0_2` carries every function of `_0_1`, and a built-in provider answers
both codes. The agent, the Site Launcher and any Web3site call the same functions under the same grants.

| Code | Group (words, risk) | Functions | Effect |
|---|---|---|---|
| `IPFS_0_2` | `store`, as in `_0_1`, widened | `importBegin`, `importChunk`, `importEnd`: a folder as a CAR, in chunks within the call payload limit, kept locally and unannounced; returns the CID | local |
| `IPFS_0_2` | `publish`: "Publish files from this computer to the IPFS network", risk 6 | `provide(cid)`, `unprovide(cid)`, `published()` (where each CID is held: this computer, a pinning service, and whether a relay is set) | network |
| `IPFS_0_2` | `address`: "Keep a lasting IPFS address for your site", risk 6 | `keyCreate(label)`, `namePublish(label, cid)`; keys stay in the node, in the caller's space, and are named by the label the caller gave them | network |
| `SWARM_0_2` | `publish`: "Publish files to Swarm", risk 7 (it spends storage the person paid for) | `upload(cid)`: a folder the caller keeps in its own space (`IPFS_0_2` `store`), uploaded as a collection, returns a reference; `feedCreate(label)`, `feedUpdate(label, reference)`: a feed under a key the browser holds for that caller and label; `batches()`: room and time left, never which batch. The decoder shows the folder, the batch's room and the days left | network |
| `NAMES_0_2` | `manage`: "Change where your names point", risk 8 | `setRecord(name, recordType, value)`. The namespace's resolver answers by building the transaction through `ETH_0_1`, and the person confirms it as an Account call. The decoder shows the name, the record, the old and new values, and the fee | account |

- **Answered by the browser alone, in a fixed order.** The `publish` and `address` groups are core-answered: no installed
  integration that declares `IPFS_0_2` is asked for them, because a provider that skipped a step would announce what the
  person never saw. `provide(cid)` does these in order and stops at the first that says no: a relay is set (the person
  sets one; Orivon names none, and with none the call is `unavailable` and nothing is announced); the CID is a root the
  caller keeps in its own space (anything else is `invalid`, as for a folder never imported, with no sheet); the check
  before publishing passes; the person says yes on a sheet the browser draws; the node announces. The check's verdict is the
  function's value, never an error that varies by reason: `ok`, `exclude` with the paths to leave out, `ask-agent` with the
  kinds found, `dismissed`, `declined` for a Not now, `unscanned` with a reason, which never announces. `namePublish` runs the
  same rules over the caller's own key and a folder it keeps.
- **Swarm is answered the same way, and takes a folder the page already keeps.** `upload(cid)` replaces a call that would send
  the folder again through the page (`uploadBegin`, `uploadChunk`, `uploadEnd`). The folder is already in the caller's space
  from `importBegin`/`importChunk`/`importEnd`, and the check before publishing has already read those exact files. A page that
  sent bytes a second time could send ones the check never saw, and would pay for its call limit twice. So the browser reads
  the kept files back itself, after the person's yes, and sends those: what is checked is what is uploaded, and a page has no
  way to hand the node a byte of its own. In order, and stopping at the first that says no: the content id is a root the
  caller keeps (anything else is `invalid`, with no sheet); the person has storage with room for it (no batch is
  `unavailable` in words that send the person to Settings, Swarm storage); the check passes; the person says Publish; the
  files are read and sent under that batch alone. The yes is kept per caller, folder, retirement and network, so a yes to
  announce on IPFS is not one to upload to Swarm. An upload that outlasts a call is kept going apart from it: the call
  answers `uploading` and the same call again joins it. It fails only at a ceiling of 15 minutes, which is
  *provisional* and is settled by measuring uploads of 7, 50 and 100 MB against the real network.
- **Honest reach.** `published()` and the UI say where a site lives. Content held only on this computer is reachable
  while the node runs. The node stays running for published content through background execution.
- **One transaction for a lasting address.** The name points at an IPNS key or a Swarm feed, so updates need no new
  transaction.
- **Swarm from Orivon's own node.** The built-in node answers `SWARM_0_2`.
  - It runs as a light node. Its chain reads and its transactions go through a transport the host provides, which
    answers each one from the code `GNOSIS_NET_0_1`, so the node reaches Gnosis only through a code, as any integration
    does. A built-in Gnosis light client answers that code, proving each read against a block header the chain's sync
    committee signed; the person may add their own servers or another provider.
  - It pays for storage with a postage batch bought in xDAI, swapped to xBZZ in the same flow.
  - It pushes chunks on the free time-based settlement, with no chequebook. A site of a few megabytes is within that credit; a
    much larger upload may pause until the credit returns, which Settings says. Whether sites need a chequebook is left to
    the owner, with the measurements.
  - It signs feed updates in the host, under a key per caller and label made by the host and sealed by the secret store.
    The node is handed a signed chunk and never holds a key. Each update goes to the next index the host kept; a feed whose
    last update ended in doubt asks the network where it ends before it signs again. Delete of a site removes its feed
    keys only after a question that says the feed's address then stops being updated; Clear cached data never does.

  A network-node provider at a Bee API URL the person gives is a second provider, with their own batch.

## Context

A site built in the browser has to reach the network and a name. Integrations decided that publishing and pinning are
offered by sites, not by an integration type, and that local hosting is the network node's job. Until now, the IPFS
store group keeps files only in the caller's own space and never announces them. Swarm is read-only, and names only
resolve.

## Alternatives considered

- **Publishing as an integration type.** Contrary to that decision, and it would duplicate the node's work.
- **Publish functions inside the agent.** The Site Launcher and other Web3sites could not use them.
- **A publishing service run by Orivon.** It puts an Orivon server in the path, a non-goal.

## Consequences

- The IPFS node component needs `provide` and IPNS publish.
- A Gnosis network code and its light client are new.
- The Swarm node needs:
  - a chain transport from the host, with a timeout, because its single thread waits on each request;
  - the node key held by the host rather than in a plaintext file;
  - the upload path proven under WebAssembly.

  A sustained upload past about 80 MB stalls without a chequebook, so site-sized uploads are what is offered.
- Persistence beyond this computer needs a pinning provider, settled by a spike: the Pinning Service API with
  `origins`, or a CAR-upload provider.

## What the build of these groups changed

The groups were built after this draft. These are the places the build showed the draft's wording was short, and what it says now:

- `namePublish` takes the label of a key the caller made, not a key: a page never holds a key, and a label is how the caller
  names one of its own.
- `published()` also says whether a relay is set, because the words of an error are fixed by its code and `unavailable` alone
  cannot tell a page why nothing is announced.
- The groups are core-answered (above), and the verdict of the check is a value of the function, with `declined` added for a
  person who said Not now.
- A standard module's behaviour text may hold 4000 characters, not 2000: the order of the checks above is what a provider
  of these groups is held to, and it did not fit.
- The relay is a setting with no default. The node is started with `--publish --relay <address>` only when it advertises
  `publish` and the setting holds a valid address; the pinned build does not advertise it yet, so until a node that does is
  pinned an announce is answered `unavailable`.
- An announce cannot be proven against a real relay or a real second node from this repository's test suite, which publishes
  to no network; a fixture node and a shared fixture network stand in, and the live path is a practice test.
- `setRecord` moves the `contenthash` record only, to an `ipfs://`, `ipns://` or `bzz://` address; a text record, another
  namespace's resolver, a registration and a renewal are not in this group. Its answer is a value for every ending that is not
  a failure of the browser's: `sent`, `seen`, `declined`, `not-manager`, `no-resolver` and `failed`.
- The browser judges a name before it asks the wallet: the resolver from the registry, and whether the main address may
  change the record by the resolver's own `isAuthorised` (an owner, a wrapped owner or an approved account), told from a
  stranger by the call simulated from the account. A name it cannot judge is `unavailable` in one of three fixed sentences,
  which the router passes on as a closed set, since it fixes one wording per code. A name owned by an address other than the
  main one is `not-manager`: the change is signed as the main address, with no chooser.
- The wallet draws its own sheet for the transaction. The browser holds the change it built, keyed by the site, the resolver
  and the exact data, and the decoder reads the name, the value held and the new value from the transaction's own bytes, using
  the held context only when the bytes prove it fits. The caller is an internal one, `internal:names`, which the wallet answers
  for `getAddresses` and for a held change alone. A confirmation chip is cut at 60 characters, so the warning for an address
  this browser did not publish for the site is short: "Not published here for this site: make sure you control it".
- After the send the answer waits, for the time the call has, for a receipt in a block the light client verified and for the
  name to read the new value from a block at or after it, drops the cached resolution of the name, and then says `seen` with
  the block and whether it was proven. A fixture chain is never proven, so the end-to-end tests cannot show `proven: true`; a
  change of a real name is a practice test.
- The addresses published here for a caller are the IPNS keys it made, the folders it announced and the manifests of the Swarm
  feeds the browser made for it, each a `bzz://` address; a `bzz://` value that is none of these shows the warning.

## Reversibility

- **Cost to reverse:** moderate. Minor versions can be withdrawn while `MAJOR` is 0.
- **What would make us revisit:** a pinning or upload route that fits no group here, or the risk numbers proving wrong in
  practice tests.
