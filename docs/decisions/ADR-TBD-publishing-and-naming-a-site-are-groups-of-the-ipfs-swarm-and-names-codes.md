# ADR-TBD: Publishing and naming a site are groups of the IPFS, Swarm and names codes

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-04
- **Type:** architecture / product
- **Decided by:** owner (publishing and pinning are not integrations; any Web3site can offer them; the Swarm node reads
  Gnosis through a light client; the announce is asked once for each site and folder, with a link to a preview of it); AI recommendation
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
| `IPFS_0_2` | `publish`: "Publish files from this computer to the IPFS network", risk 6 | `provide(cid)`, `unprovide(cid)`, `published()` (where each CID is held: this computer, a pinning service; whether a relay is set; and who can open the sites now, `reach`, with a `reason` when no one can) | network |
| `IPFS_0_2` | `address`: "Keep a lasting IPFS address for your site", risk 6 | `keyCreate(label)`, `namePublish(label, cid)`; keys stay in the node, in the caller's space, and are named by the label the caller gave them | network |
| `SWARM_0_2` | `publish`: "Publish files to Swarm", risk 7 (it spends storage the person paid for) | `upload(cid)`: a folder the caller keeps in its own space (`IPFS_0_2` `store`), uploaded as a collection, returns a reference; `feedCreate(label)`, `feedUpdate(label, reference)`: a feed under a key the browser holds for that caller and label; `batches()`: room and time left, never which batch. The decoder shows the folder, the batch's room and the days left | network |
| `NAMES_0_2` | `manage`: "Change where your names point", risk 8 | `setRecord(name, recordType, value)`. The namespace's resolver answers by building the transaction through `ETH_0_1`, and the person confirms it as an Account call. The decoder shows the name, the record, the old and new values, and the fee | account |

- **Answered by the browser alone, in a fixed order.** The `publish` and `address` groups are core-answered: no installed
  integration that declares `IPFS_0_2` is asked for them, because a provider that skipped a step would announce what the
  person never saw. `provide(cid)` does these in order and stops at the first that says no: there is a way to be reached (the router's port,
  which the person's yes opens, unless the person switched port opening off, or a relay the person names; Orivon names no relay, and with neither the call is
  `unavailable` and nothing is announced); the CID is a root the
  caller keeps in its own space (anything else is `invalid`, as for a folder never imported, with no sheet); the check
  before publishing passes; the person says yes on a sheet the browser draws, once for each site and folder, with a link to a sealed
  preview of exactly that folder; the node announces. The check's verdict is the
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
  only while Orivon runs, and the node is held running for as long as something is published (below), so a site stays
  reachable for as long as the browser runs and no longer. `published()` says the folder is held on this computer and
  who can open the sites now (`reach`, below); with announcing switched off it answers `reach: off` and a relay of `none`, and the
  settings and the publish sheet say what a visitor needs: a computer that is running Orivon. A person who needs a site
  reachable while this computer is off names a pinning service (below), and `published()` says, for each folder, what that service holds.
- **A hole-punch dial leaves from one port the browser chose, and the node's net honours that port alone.** A computer behind a router that maps no port is
  reached by a visitor who dials it at the same moment it dials the visitor, and the router keeps the port the dial leaves from. The node's network is Orivon's
  host, so the port is the host's to give. For each publishing session the browser chooses one TCP port (random from 49152 to 65535, free by a trial bind, held until
  publishing stops) and hands it to the node's start beside the port it listens on. The WASI host already receives the port a program binds before it connects; the host asks the
  node's net about that bind and passes the port to the net on the connect, as a field of the shim's own `SocketNet` (the contracts' `ConnectOptions` is not edited), so an
  app's net has no such rule, never reads it, and an app's bind-then-connect still gets a port the system picks. The node's net accepts the chosen port at the bind on the IPv4
  wildcard address, and refuses it there on IPv6 or to a single address, because a transport that tries a port first goes on without it when the bind fails and a refusal at the
  connect would end the dial; it honours the port at the connect only while the start publishes through a port it listens on, for destinations that pass the public-address check,
  within the same socket budget, to IPv4 addresses, from the wildcard address and with no source address named, and anything else there is refused, never ignored. **Nothing is opened inbound:** the port is never listened on and a listen on it is refused
  in every scope, the system answers a stranger's first packet to it with a reset, and a packet reaches the node only after the node itself sent to that peer from it, which leaves an
  ordinary outbound connection. What leaks is what hole punching is: the visitor learns this computer's address and that port. A node that follows a tunnel cannot
  choose a source port and gets none. A listener on the port was rejected: it would open an inbound port for nothing. *Provisional:* whether a second socket may be
  bound to the port while one is open is a property of the system; it holds on Linux and is not measured on Windows or macOS. If a practice test refuses it there, the
  answer is a pool of ports and one punch at a time.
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
- **An identity per profile.** The recommendation is not to build one now. The node is one process with one libp2p identity, so a
  second identity needs a second swarm: a second node process that finds its peers, refreshes its routing table (about 170 MiB a
  day, as the first does) and holds a relay reservation of its own. A profile in Orivon is a tunnel route and a storage
  partition, not a publisher, and nothing in it says which sites a person means to keep apart. Sites that must not be linkable
  should not be published from one browser. A private window's keys and identity live in memory for the run, so nothing
  published there is linked to a later run. Revisit if people publish from separate profiles in practice and ask for the
  sites of one not to be linked to those of another.

## Consequences

- A published site is reachable only while Orivon runs, and a name made with no secret store lasts only until Orivon quits.
- The IPFS node component needs `provide` and IPNS publish.
- A Gnosis network code and its light client are new.
- The Swarm node needs:
  - a chain transport from the host, with a timeout, because its single thread waits on each request;
  - the node key held by the host rather than in a plaintext file;
  - the upload path proven under WebAssembly.

  A sustained upload past about 80 MB stalls without a chequebook, so site-sized uploads are what is offered.
- A site can be kept reachable while this computer is off by a pinning service the person chooses and pays, over the Pinning Service API (below).
- A Delete of a site withdraws each root its code announced, in every profile it ran in, before it lets go of the pins under them. The keys stay unless the
  person ticks them on the Delete question, and a node that cannot be asked keeps them until it can.

## What the build of these groups changed

The groups were built after this draft. These are the places the build showed the draft's wording was short, and what it says now:

- `namePublish` takes the label of a key the caller made, not a key: a page never holds a key, and a label is how the caller
  names one of its own.
- `published()` also says whether a relay is set, and who can open the sites with the reason when no one can, because the words of an error
  are fixed by its code and `unavailable` alone cannot tell a page why nothing is announced or why nobody comes.
- The groups are core-answered (above), and the verdict of the check is a value of the function, with `declined` added for a
  person who said Not now.
- A standard module's behaviour text may hold 4000 characters, not 2000: the order of the checks above is what a provider
  of these groups is held to, and it did not fit.
- The relay is a setting with no default, and it is optional. The node is started with `--publish`, with `--relay <address>` when the setting holds a
  valid address and with `--p2p-port <port>` when the router's port is a way, and only when it advertises
  `publish` and the setting holds a valid address; the pinned build does not advertise it yet, so until a node that does is
  pinned an announce is answered `unavailable`.
- An announce cannot be proven against a real relay or a real second node from this repository's test suite, which publishes
  to no network; a fixture node and a shared fixture network stand in, and the live path is a practice test.
- `setRecord` moves the `contenthash` record only, to an `ipfs://`, `ipns://` or `bzz://` address; a text record, another
  namespace's resolver, a registration and a renewal are not in this group. Its answer is a value for every ending that is not
  a failure of the browser's: `sent`, `seen`, `declined`, `not-manager`, `no-resolver` and `failed`.
- The browser judges a name before it asks the wallet: the resolver from the registry, and whether the main address may
  change the record by the resolver's own `isAuthorised` (an owner, a wrapped owner or an approved account), told from a
  stranger by the call simulated from the account. A name it cannot judge is `unavailable` in one of five fixed sentences,
  which the router passes on as a closed set, since it fixes one wording per code. A name owned by an address other than the
  main one is `not-manager`: the change is signed as the main address, with no chooser.
- A name on ENSv2 is judged by the registry that holds it and by the resolver that resolution reads, not by the ENSv1 registry. The
  owner is the one the ENSv2 registries name, and a name still held in ENSv1 is judged by ENSv1's owner and by the resolver
  ENSv1 names, reached through the mirror resolver. The resolver is the one the Universal Resolver finds for the name, followed through a
  composite resolver to the one it hands the name to, so the judgement and the resolution cannot name different resolvers; an
  ENSv1 resolver under a name ENSv2 holds never counts. The way a manager is told from a stranger does not change: the resolver is asked
  by running the very change as the account. The change is signed in the form the resolver takes: `setContenthash(bytes32,bytes)`
  by the node, or, for a resolver that supports it, `setContenthash(bytes,bytes)` with the name in the DNS wire format, which ENSv2's
  permissioned resolver takes. The call that was tried is the call that is sent, and the signed bytes are compared with it.
- The wallet's decoder reads the name form as a signing boundary: it compares the name's bytes with the context's name written in
  the DNS wire format, byte for byte, and never reads the bytes back into a name. A name that is not a whole DNS name (a label of
  nothing or over 63 bytes, no terminating zero, bytes after it, more than 255 bytes in all) is not a name change.
- A write to a name that has no record of its own on a resolver that serves a default record (the permissioned resolver of ENSv2 keeps
  one for names without their own) gives the name a record of its own that holds the contenthash alone, so its inherited address
  and other records stop applying. The browser asks the resolver whether the name has a record of its own and the sheet warns, in fixed
  words, when it has none and a default exists, and in other fixed words when the resolver does not say. A name whose resolver does not
  accept its owner (an ENSv2 public resolver that has never seen the name, or a permissioned resolver that lists no role for the
  account) is `unavailable`, in a sentence that says the resolver does not accept the change from this account.
- The wallet draws its own sheet for the transaction. The decoder reads the name and the new value from the transaction's own
  bytes, as the call the resolver's declaration lists (`contracts`: the code at the address is compared with its hash at install
  and at every sheet), and reads the value held now with the read that declaration names. It does the same for whoever asks: the
  record page asks as a site does, and the wallet answers it as it answers a site, except that the word about the name's other records (`otherRecords`) is taken only from a call the answering
  integration made itself, so the page's word is dropped and the sheet draws the cautious words as the browser's own. A confirmation chip is cut at 60 characters, so the warning for an address
  this browser did not publish for the site is short: "Not published here for this site: make sure you control it", and so are the two
  that say a name's inherited records stop applying.
- After the send the answer asks the person's nodes for the receipt every few seconds, for the time the call has and at most a
  minute, and once the receipt reports a success reads the name again. When the name reads the new value it says `seen`, with
  the block the read carried (the receipt's when the read carried none) and whether every answer was proven. The record page
  asks as a site does, so its answers are never proven and carry no block: a read is not ordered after the block that holds the
  transaction, and a node that lags answers the old value and the wait goes on. A read that carries a block is held to the
  receipt's. The page's answers are never proven on any chain, so the words it shows never say "checked on this computer".
- The addresses published here for a caller are the IPNS keys it made, the folders it announced and the manifests of the Swarm
  feeds the browser made for it, each a `bzz://` address; a `bzz://` value that is none of these shows the warning.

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
- **What clearing cached data reaches.** The block store and the pins. The announced roots go with the pins they refer to, so a site published from this
  computer is offline until it is published again, which the Cached files option says. The keys and the node's identity do not,
  so the same label gives the same name afterwards and the next record continues the sequence once the folder is kept and named again. A record that no one
  republishes ends 48 hours after its last send.

## Keeping a site reachable

A folder announced from this computer is a provider record, and a name is an IPNS record; both are held by other peers for a limited time and are
renewed only by the node that made them.

| Record | Lives | Sent again |
|---|---|---|
| Provider record of a root | 48 hours at a DHT server | every 12 hours, and every provided root is announced again at each start |
| IPNS record of a name | at most 48 hours, and its own validity is 48 hours | every 4 hours, as a new record with the next sequence number |

The node sends only while it runs. A computer that is off for more than 48 hours loses both records until the node starts again, and both come back
within a minute of starting. So the node is held running, like a background host
([ADR-TBD](ADR-TBD-background-execution-and-integration-lifetime.md)), for as long as the roots it announces or the names it keeps are more than none,
and the browser starts it at launch, without a page asking, when it held something the last time it was asked.

- **What it costs.** About 180 MiB received a day for one published site: one walk of the DHT (about 1.4 MiB) per root every 12 hours, one record
  (about 1 MiB) per key every 4 hours, and the hourly refresh of the node's routing table (about 7 MiB an hour), which is nearly all of it. Each more site adds a few
  MiB a day. The node holds at most 16 roots and 8 keys, which bounds the rest.
- **A switch.** The setting `web3.ipfsKeepAnnounced` (on by default, applied at once) stops all of it. Off, the node is started without
  `--publish`, nothing is announced or renewed, nothing is held, and a call that would announce is answered `unavailable` and counted as paused. Published
  sites become unreachable and their names lapse within about two days. Nothing is forgotten: the keys, the pins and the announce records stay, so
  turning it on again resumes. `published()` answers `reach: off`.
- **The words the person reads.** The setting's help says what it does, what it costs, what off does, and that a site is reachable only while Orivon runs. It says that
  with no secret store on the computer a name lasts only until Orivon quits.
- **What a report says.** Whether announcing is on, where the secret that seals the keys stands, how the node says it keeps its keys, whether a plain key is left,
  whether the node is held, the counts of roots and names, and the renewals by outcome; whether the node was started on a mapped port or to punch a hole, what it
  says of punching (the state and the counts of relays known, held, punched and failed): counts and fixed words only, never an address or a relay's identity.

## Being reached

A site published from this computer is dialled at this computer. The IPFS node therefore needs a port open to the internet, and opening one is something the person
agrees to by saying yes to publishing, never before.

- **One port, only while publishing is wanted.** The node listens for peers on one TCP port, chosen once per profile from the private range and kept in the
  profile folder, so a router the person forwards by hand keeps pointing at it. It is handed to the node only while the setting `web3.ipfsOpenPort` is on, announcing
  is on, and the node holds something published or a yes was given in the last ten minutes. The local-node listen boundary binds the network on that port and no other,
  and only then (`src/protocols/local-node/node-net.ts`); everything else stays on loopback.
- **The router is asked after the yes, and let go of when publishing stops.** UPnP and NAT-PMP, through the pinned library `@achingbrain/nat-port-mapper`, for that
  one port, with a lease of an hour that the library renews; the mapping is removed when nothing needs the port and when Orivon quits. Nothing is asked while all of
  the nodes' traffic goes through the tunnel. The router is distrusted: only a private gateway address is asked, a description whose control URL names another host is
  refused, the router's own address must be public, and the external port must be the one asked for (`src/main/network/README.md`).
- **Consent is the yes.** The sheet that asks for it says that visitors and the network will see this computer's public internet address, and that a relay the person
  names hides it from visitors and sees it itself. The setting only lets a person refuse. A person who refuses, or whose router offers nothing, is told what else
  can be done, and a relay is another way in, never a requirement.
- **What `published()` reads.** `reach` is `direct` (visitors dial this computer, which is reachable), `punch` (visitors reach it through a helper that sets up a
  direct connection), `relay` (visitors come through a relay the person named) or `unreachable`, and `unreachable` carries a `reason`: `no-port-mapping` (the
  router offers none), `router-not-public` (another router or the provider sits in front of it), `blocked` (a port was opened and visitors still cannot dial it),
  `tunnel` (all traffic goes through a tunnel), `no-public-relay` or `symmetric-nat`. The reading is a state while the node has not yet run long enough for its
  peers' answers to count (`checking`) and while announcing is off (`off`). The reading follows the node's word for hole punching with no restart:
  `no-public-relay` can become `punch` again as relays turn up, while the node punches.
- **When the router maps no port, a hole is punched.** The router is asked first. A port it maps is the way, the node listens on it, and it never punches.
  Only when the router maps none is the node started to dial from the one port the host chose and to listen nowhere (`--punch-port`, never together with
  `--p2p-port`), and only when the pinned build declares `punch`, so an older build is started as it always was. A node that follows a tunnel does neither.
  The node finds the introducers it needs among the public relays it meets on the network: the browser names none, nobody is chosen or paid for it, and a
  relay the person names is one of the places the node holds, counted with the rest. It keeps the agent string it has always sent. It says `ready` once a
  hole is punched, `symmetric-nat` when the router gives each peer a different port so no hole can be, and `no-public-relay` when no relay answered.
- **When no hole can be punched, the node listens again.** Punching adds a way and takes none: a person behind a router that maps no port could always forward
  the node's port by hand, and a punching node listens nowhere. So the order is the router's mapping, then punching, then listening. A node that says
  `symmetric-nat` or `no-public-relay` is started again, once, to listen on the port, and is never sent back to punching in that run, whatever word it says
  or the router then answers (a router that maps the port still wins, as it always did). A relay that turns up later therefore changes nothing until Orivon
  is started again. The reach that follows is read as any listening node's is: `checking` for the settle, then what visitors find.
- **What the person is told.** Once the node has run long enough and visitors still cannot open the site, a sheet says so in words and lists what can be done, in
  the order that costs least: switch on UPnP or NAT-PMP in the router, forward the port by hand, use IPv6, name a relay, keep a copy at a pinning service. It
  appears once per reason in a run. For the two reasons of a hole that could not be punched the sheet says what each means in fixed words and is shown only
  once the node listens again and is still not reached (a person who had forwarded the port by hand is told nothing): it offers the router, a relay the person
  names, the port by hand (naming it), IPv6 and a pinning service. The sheet that asks for the yes says that, when the router opens no port, a hole is punched in
  it, until the node has fallen back to listening; the line about whose address visitors see is the same.
- **Provisional.** How long a node runs before "not reachable" counts (two minutes) and the reading of `direct` against `relay` come from what the node reports,
  one answer that does not say which path was used. Both are settled by measuring routers that map and routers that do not.

## Keeping a copy at a pinning service

A folder announced from this computer is reachable while Orivon runs. A person who needs it reachable while this computer is off names a pinning
service in Settings, under Pinning service, by its API address and a token made at the service, and the browser asks that service to keep a copy.

- **One protocol and one opaque token.** The Pinning Service API is a published OpenAPI document that more than one service serves, and a bearer token fits the
  credential vault as it is. A CAR upload is a different protocol at each service (a multipart form, a signed S3 request, a UCAN invocation), so building one would
  mean choosing a service for the person. Orivon names no service and has no default; the setting's help names two as examples.
- **After the announce, and only then.** Once `provide` has succeeded, the browser asks the service once to keep the folder: the content identifier, and the
  addresses to fetch it from when the node gives them. A folder the person said Not now to, an announce that failed, and a person with no service are asked of
  nothing. The person's yes covers it: the publish sheet names the service, says it keeps everything in the folder and that the person pays it. A yes given on a
  sheet that named no service does not cover one, so the person is asked again, on the sheet that names it.
- **The service fetches from this computer.** It finds the folder through the provider record the announce made, and reaches this computer through the router's port or the relay
  the person named; a relay must send no limit while it does. So this computer stays on until the site shows `pinned`. Whether a given service's own nodes can dial a circuit address is
  only learned with a real service, which is a practice test and never the gate.
- **The token** is sealed in the credential vault in one record with the service's address and gateway address, so it cannot be sent to an address it was not saved
  with. It goes in the `Authorization` header of the requests to the API address, to no other address (the gateway never receives it), through a fetch that follows no
  redirect. The settings page is told the host and whether the connection outlives this run, never the token, and the page that typed it is not handed it back. A leaked
  token lets its holder list, add and remove pins in that account and use its quota, so the help tells the person to make one for this use.
- **The states are the browser's reading.** `published()` and the site's row say, for each folder, `none` (not asked), `queued`, `pinning`, `pinned`, `failed` or
  `unknown`, with a reason in words from a fixed set. `pinned` is said only when the service lists a pin of exactly that folder's content identifier as pinned and,
  when the person gave the service's gateway, the first block the gateway serves for the folder hashes to that identifier. A service that answers about another
  content identifier reads `unknown` and says so; a gateway that answers other bytes reads `failed`; a service that refused the request reads `failed` with its
  reason as a plain code. Nothing else of the service's text is shown, and the page is never told which service it is.
- **Letting go.** Stopping an announce (`unprovide`) and deleting a site ask the service to remove its requests for those folders, by content identifier, and only
  for folders the node confirmed this site announced; a pin of another folder, made by hand, stays. A service that cannot be reached then keeps its copy, and the
  Delete says so. A folder two sites announce under one identifier is let go when either stops.
- **What a report says.** Whether a service is set, and the requests to it by outcome (asked, already held, refused, no funds, token refused, unreachable), the
  readings by state, the checks of a gateway by outcome and the releases by outcome: counts only, never an identifier, the service's address or the token.

## What publishing reveals

- **Every site published from one browser is announced under one identity.** The node has one libp2p identity, the same for every site and every
  partition, so the provider records of different sites name the same peer and anyone who reads the DHT can link them. A name's key is separate for each label,
  but its record is sent by that same peer.
- **Through the router's port, every visitor and the network learn this computer's public internet address**, which is how they dial it. The publish sheet
  says so before the person says yes.
- **A relay the person names sees every visitor.** Visits that come through it pass through it, so it sees this computer's address, that it publishes, and
  which peers reach it, and it hides the address from those visitors only.
- **A visitor learns the node's identity**, and the address or the relay it dials it by.
- **Sealing the keys does not change any of this.** It protects the keys at rest, not what the network sees.
- **A private window** keeps its keys and identity in memory for the run, so nothing published from one is linked to a later run, and the node there is not held.
- **Where the person is told:** the publish sheet carries the lines "Reachable" and "Linkable" and one that says whose address visitors see, and the help of the relay setting and of the switches say the facts.

## Reversibility

- **Cost to reverse:** moderate. Minor versions can be withdrawn while `MAJOR` is 0.
- **What would make us revisit:** a pinning or upload route that fits no group here, or the risk numbers proving wrong in
  practice tests.
