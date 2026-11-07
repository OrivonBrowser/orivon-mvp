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
| `SWARM_0_2` | `publish`: "Publish files to Swarm", risk 7 (it spends storage the person paid for) | `uploadBegin`, `uploadChunk`, `uploadEnd`, returning a reference; `feedUpdate(topic, reference)`; `batches()`. The decoder shows the batch, the capacity used and the days left | network |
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
  - It pushes chunks on the free time-based settlement, with no chequebook.
  - It signs feed updates in the host, under a key per site.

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

## Keys at rest

The IPNS keys a site's names are made of, and the node's own identity (its peer id), are not cache: a key is a person's lasting address, and the
cache holds nothing that cannot be fetched again. The node keeps them in `keys.db` in its data directory, beside `blocks.db` and apart from it, so that
clearing cached data, which deletes the cache's files and no other, leaves them.

- **Sealed by a secret the system's secret store holds.** Each key is encrypted in `keys.db`. The secret is 24 random bytes in hex, made by the browser
  and kept by the credential vault, which is Electron's `safeStorage` and so the system's keyring (the Credential Manager, the macOS Keychain, libsecret).
  The browser hands it to the node at each start that publishes, as an argument (`--key-secret`) that lives in the node's process only: it is in no option,
  file, log line or report, and the log scrub is told it. The vault entry is its own (`ipfs-node-keys`), apart from the Swarm node's.
- **A scope of their own.** A key is kept under a scope the browser names, not under the site's cache partition. Clearing cached data replaces the
  partition salt, and a Delete retires the partition, so a key kept under either would be out of reach afterwards. The scope is
  `base64url(sha256(salt || "keys:" || <the partition name at generation 0>))`, with a salt made once per profile in a file of its own
  (`key-scope-salt` in the verifier folder), which nothing replaces and clearing data does not delete. It differs for each site and each profile the site runs in,
  and it is the same after a clear. The verifier host makes it from the unhashed name and the salt; the main process never sends the hash.
- **With no secret store the keys live in memory.** Where the system has no secret store that can keep a secret (a Linux session without a keyring, a
  private window), the node is started with its keys and identity in memory for the run (`--keys-in-memory`). Nothing is written, so a name made in such a
  run lasts until Orivon quits, and the report and the settings say so rather than promise a lasting address. A key an earlier node left in plain in
  `blocks.db` is not touched in such a run: it may be the only copy of a name. The first start with a secret store seals it into `keys.db`, reads it back,
  and only then removes the plain copy. It is sealed under the scope the earlier node kept it in, which is the site's
  cache partition, and the browser names a key's scope by another rule (above), so no site reaches a moved key: it is sealed and unused, and the same
  label gives a new name.
- **A secret store that was replaced leaves the file locked.** When the secret the browser holds does not open `keys.db` (the keyring was reset, or the file came
  from another profile) the node leaves the file exactly as it is, answers every key route `503 keys-locked`, and keeps serving and announcing. The browser does not
  make another secret in its place, so starting again with the right one finds every key as it was. A page is told `unavailable` and nothing more.
- **A build that does not seal never publishes.** The node is started with `--publish` only when its manifest names both `publish` and `sealed-keys`, and the host
  uses a key route only on a node whose `/health` advertises `ipns` and `sealed-keys`.
- **What clearing cached data reaches.** The block store and the pins. The announced roots go with the pins they refer to. The keys and the node's identity do not,
  so the same label gives the same name afterwards and the next record continues the sequence once the folder is kept and named again. A record that no one
  republishes ends 48 hours after its last send.

## Reversibility

- **Cost to reverse:** moderate. Minor versions can be withdrawn while `MAJOR` is 0.
- **What would make us revisit:** a pinning or upload route that fits no group here, or the risk numbers proving wrong in
  practice tests.
