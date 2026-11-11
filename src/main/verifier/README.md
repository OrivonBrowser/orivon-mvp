# `src/main/verifier/`: the shell's side of the verifier

**What lives here.** What the main process does for every host a protocol serves (`.eth` names,
`ipfs://` addresses): the resolver rules that send them to the verifier's loopback port, the
certificate check each session applies, starting and restarting the verifier host (and what a request waits for until it listens)
([`../../protocols/verifier-host/`](../../protocols/verifier-host/)), the light client's
checkpoint ([`ADR-0031`](../../../docs/decisions/ADR-0031-helios-is-the-light-client.md)) and its renewal at run time from two beacon servers that agree ([`ADR-0092`](../../../docs/decisions/ADR-0092-when-no-checkpoint-is-recent-enough-two-beacon-servers-that-agree-supply-one.md)), what the
host verified between runs (IPNS sequences, Swarm feed indexes, and the address scheme each `.eth` name's content was last found under), the per-site partition stamp and the person's choice of where each site loads from (and the hold on a site that holds a broad grant, below), the partitions a site's code reads and keeps in ([`code-partitions.ts`](code-partitions.ts)), the gateway proxy check, and the
wording of the status and a name's evidence for Settings and the site-info popover, and the light client's failures and syncs as lines of the main process's log, where a bug report finds them. Every line a host prints (the verifier host, a local node's host) reaches that log too: the hosts are forked through [`../diagnostics/host-fork.ts`](../diagnostics/host-fork.ts).
Which Ethereum servers the light client asks is decided here: Orivon's ([`endpoints.ts`](endpoints.ts)), or the ones the person named in Settings > Web3 ([`eth-servers.ts`](eth-servers.ts) reads the three settings; [`eth-servers-source.ts`](eth-servers-source.ts) remembers what the running host was started with, so only a change to the servers restarts it; [`light-client-config.ts`](light-client-config.ts) builds the light client's part of the host's configuration from them, and the one log line that says the person's servers are asked).
Sepolia and Hoodi are added to the host's config only while Settings > Developer > "Ethereum test networks in the wallet" (`developer.ethTestnets`, off as it starts) is on: [`testnet-config.ts`](testnet-config.ts) builds each network's light client config from `TESTNET_ENDPOINTS` in `endpoints.ts` and the checkpoint the release ships (`sepolia-checkpoint.json`, `hoodi-checkpoint.json`, made by `scripts/refresh-eth-checkpoint.mjs --network <name> --write`), and leaves a network off, with the reason, when its checkpoint is past fourteen days, the clock is behind it or the light client is switched off. A test network's consensus server bootstraps only the checkpoint finalized last, so the checkpoint in the config goes stale within an epoch: each time a test network's light client starts, and each time it starts again after a failure, the host posts `checkpoint-wanted` and [`testnet-checkpoints.ts`](testnet-checkpoints.ts) answers (through `host-asks.ts`) with a new one fetched by the same rule as the config's (`fetchAgreedCheckpoint` over that network's two beacon servers, the release's checkpoint as the age bound), within moments of a fetch it gives that one again, and after a failed fetch it waits before asking the servers again. It answers with none, and the client starts from the config's checkpoint, when the setting is off, the light client is off, this is a test build that did not set `ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS=1`, or the servers cannot be asked. A test network's client on a tunnel route is given no way to ask: the ask carries no route, and the shell's fetch is the tunnel's only while the whole browser is on it, so that client keeps its config's checkpoint. A change of the setting restarts the host (`lightClientSettingChanged` in `verifier-subsystem.ts`). `test-seam.ts` can point a network at a loopback endpoint in a test build (`ORIVON_TEST_ETH_RPC=<mainnet>,sepolia=<origin>`) and exposes `ethRpc(network, method, params)` for a spec to ask the host as a wallet will.
The sources that integrations the person installed brought, and that load a name by asking a server, are held by [`installed-sources.ts`](installed-sources.ts): it reads them from the registry when a host is built, and remembers which set that host was built with, so that only a source added, taken away or pointed elsewhere restarts it.
The person can switch the light client off in Settings or from the Available networks popup (`web3.lightClient`, read at each
start of the host through `configureVerifier` and applied at once: see below); the environment switch still forces it off
(`lightClientForcedOff`, the one place that reads it, made by [`light-client-switches.ts`](light-client-switches.ts) with the rules for which change of the person's puts the host to sleep), and
[`web3-domain.ts`](web3-domain.ts) is what the Settings page reads.

**Tied to Electron.** [`verifier-subsystem.ts`](verifier-subsystem.ts),
[`local-node-launch.ts`](local-node-launch.ts), [`gnosis-client.ts`](gnosis-client.ts), [`checkpoint-fetch-net.ts`](checkpoint-fetch-net.ts), [`partition-stamp.ts`](partition-stamp.ts),
[`session-hooks.ts`](session-hooks.ts), [`host-proxy.ts`](host-proxy.ts),
[`first-contact-sessions.ts`](first-contact-sessions.ts), [`failed-files-store.ts`](failed-files-store.ts), [`document-loads-store.ts`](document-loads-store.ts) and [`loaded-under-origin.ts`](loaded-under-origin.ts) are the files that
import `electron`; the rest are `<name>.ts` decisions ([`../README.md`](../README.md)), and
[`unchecked-source.ts`](unchecked-source.ts) among them is handed the broker, the tabs and the way a question is put in a tab.

**What it depends on.** [`../diagnostics/host-fork.ts`](../diagnostics/host-fork.ts) (how a utility process is forked, with its output piped to the log), [`../diagnostics/load-hook.ts`](../diagnostics/load-hook.ts) and [`../loading-screen/load-progress-store.ts`](../loading-screen/load-progress-store.ts) (where the steps of a load go, `load-progress-events.ts`), [`../diagnostics/problem-hook.ts`](../diagnostics/problem-hook.ts) (how `load-choices.ts` and `code-partitions.ts` tell orivon://report what they keep unread, in a count and never a site), [`../../protocols/`](../../protocols/) (`verifier-host/protocol.ts`,
`verifier-host/swarm-chunk-files.ts`, `verifier-host/swarm-chunk-sites.ts`, `builtin.ts`, `resolution/`, `ens/record-keys.ts`), [`../dev/eth-resolver.ts`](../dev/eth-resolver.ts),
[`../../broker/`](../../broker/) (`grants/node-ledger-storage.ts`'s atomic write,
`policy/pin.ts`, `policy/principal.ts`), [`../../loader/fetch/`](../../loader/fetch/) (`verifier-origin.ts`,
`content-root.ts`), [`../../trust/website-level.ts`](../../trust/website-level.ts),
[`../../standards/`](../../standards/) (`record-identity.ts`, which checks a source's report against its record again after the host did; `risk-table.ts`, the risk a grant is held at; `registry.ts`, type only),
[`../../broker/use-contracts.ts`](../../broker/use-contracts.ts) and [`../../broker/grants/code-grant-storage.ts`](../../broker/grants/code-grant-storage.ts) (type only, `GivenUnder`),
[`../standards/standards-service.ts`](../standards/standards-service.ts) (type only) and [`../browsing/site-trust.ts`](../browsing/site-trust.ts) (type only, the evidence a page's trust is built from),
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), [`../sessions/network-service-runner.ts`](../sessions/network-service-runner.ts) (`network-service-reapply.ts` registers the certificate check and the host's sleep there, to be sent again when Chromium's network service restarts), [`../route/site-partition.ts`](../route/site-partition.ts) (the profile names, and `PROFILES` for the partitions a forget walks), [`../route/tab-tunnel.ts`](../route/tab-tunnel.ts) (the profile a tab's tunnel choice puts a website in, and the choice of the tab that shows it), [`../auth/note-certificate.ts`](../auth/note-certificate.ts) (told which certificate each connection presented, from the verify proc), [`../consent/`](../consent/) (`broad-grants.ts`, `unchecked-source-prompt.ts` and `request-grant.ts`'s `DialogCaller`, for the question a held load asks), [`../install/dialog-caller.ts`](../install/dialog-caller.ts) (handed in through `index.ts`, never imported here), the broker's types ([`../../broker/broker-contracts.ts`](../../broker/broker-contracts.ts), `policy/request-grant.ts`'s `isCapabilityKind`), the top-level
`registry.ts`, `node:fs`, `node:fs/promises`, `node:net`, `node:path`, and `multiformats` (`cid`,
`bases/base36`) for the same IPNS-key shape check `ipfs/ipns.ts` applies, never that file itself
(this directory's own boundary, below).

**What it must never import.** The verifier host's code, as opposed to its protocol types: it
runs in another process, and only [`host-supervisor.ts`](host-supervisor.ts) talks to it. Some files of the host are
the exception, because main and the host must apply one rule: `chain-params.ts` (the numbers of each chain a light client follows, which
the checkpoint here and the chain check there both read; it imports only the types of `protocol.ts`), `light-client/endpoint-mask.ts` (the mask every shown address goes
through), `light-client/server-address.ts` (what a server address may be), `local-rpc-fetch.ts` (how a server on this
computer is reached, which `checkpoint-fetch-net.ts` uses for a beacon server of the person's that is local) and
`swarm-chunk-files.ts` (which files in the verifier's directory hold kept Swarm chunks, so that main deletes, when data is
cleared, exactly the files the host names and sweeps; it imports only `node:crypto`) and `swarm-chunk-sites.ts` (the keys a partition's
chunk rows are stored under, one for each route, so that main can queue a deletion without naming a site; it imports `partition-key.ts`, which imports
only `node:crypto`, and the types of `protocol.ts`). The three after `chain-params.ts` import
nothing else of the host but each other, `direct-fetch.ts` (the Node sockets and pinned lookup that `local-rpc-fetch.ts` is built
on, which imports only Node and the broker's address policy) and the types of `egress.ts`.

**Owner stream.** `ens-ipfs`.

## Design notes

**A slot's time, an epoch's length and how old a checkpoint may be are a chain's, and Gnosis Chain's differ from Ethereum's.** [`../../protocols/verifier-host/chain-params.ts`](../../protocols/verifier-host/chain-params.ts) holds them for each chain
a light client follows: Ethereum mainnet, Sepolia and Hoodi (12 s slots, 32 to an epoch, fourteen days, the values the constants in `checkpoint.ts` and `checkpoint-fetch.ts` still name for mainnet) and Gnosis Chain (5 s slots, 16 to an epoch, ten hours).
`slotTimestamp` and `fetchAgreedCheckpoint`'s `chain` option read them, so an epoch's first slot and the age bound follow the chain. Ten hours is *provisional*: it is the weak-subjectivity period the specification's formula gives for Gnosis's
validators and churn, not a figure a client publishes, and a measured one settles it.  A computer that slept overnight therefore needs a fresh one.
Gnosis ships no checkpoint, because any would be past that age at install: [`gnosis-checkpoint.ts`](gnosis-checkpoint.ts) fetches one at each ask by the rule below, and which servers it asks depends on whether the person named a consensus server. None named: Orivon's two beacon servers
(`GNOSIS_ENDPOINTS` in `endpoints.ts`) must give the same finalized head, and the first serves the bootstrap. One named: that server alone is asked, for the finalized head, the block's root and the bootstrap, by the same walk with `minServers: 1`, and no request goes to Orivon's servers, so
one that cannot be reached or fails a check gives no checkpoint, never Orivon's in its place (the light client then fails and says the consensus server named for Gnosis Chain could not give one). Either way a checkpoint is taken only within ten hours (`chooseRunTimeCheckpoint`, which has no release's
checkpoint to fall back on), the same root is given to asks within moments, a failure is waited out as a test network's is, and naming another server, or none, asks again at once. The person's own Gnosis servers
are three settings of the Ethereum ones' shape (`web3.gnosisServers`, `web3.gnosisRpcs`, `web3.gnosisBeacon`, read by `effectiveGnosisServers` in [`eth-servers.ts`](eth-servers.ts)), checked by the same `server-address.ts`, held to Orivon's in a private window held to Nym, and noted for the log scrub at launch and on a change. Settings > Web3 shows them as three rows under the light client's state (the choice, up to four execution addresses and one beacon address, the lists only for Your own servers); `gnosisServersLine` is the one masked line the log gets when the client starts with the person's servers, and the state's sentence names whose servers the client asks and, when the client says theirs are why it failed, that Orivon's are not asked instead.
Gnosis Chain's light client is Orivon's own build of Helios ([`gnosis-client.ts`](gnosis-client.ts) says where its files are and checks them against the manifest in `resources/gnosis-light-client/`, which the host hashes again as it loads each), run in the verifier host only while something reads the chain: the first read of a page or of the Swarm node starts it, it waits for the sync within that read's deadline, and it stops after `GNOSIS_IDLE_MS` without a read. [`gnosis-config.ts`](gnosis-config.ts) builds its part of the host's config (the servers, the files, and no checkpoint, or the reason there is no client), and the client asks for a checkpoint each time it starts, which `host-asks.ts` answers from `gnosis-checkpoint.ts` ([`gnosis-wiring.ts`](gnosis-wiring.ts) holds its servers, its checkpoints and what the host last said of it, for the subsystem) (none in a test build, which asks no beacon server). Its state reaches the host's own line in the Settings page and the log through [`gnosis-view.ts`](gnosis-view.ts), and a bug report's networks list as one more reading with no card; a reason names no address. When the build's files cannot be found no client runs to report it, so `gnosis-wiring.ts` logs the reason once itself (and again when it changes, or after the files were found in between). A website in a tunnel's profile cannot read Gnosis Chain: the client could not fetch its checkpoint through the tunnel.

**The steps of a load arrive as `load-progress` and are checked whole.** [`load-steps-check.ts`](load-steps-check.ts) (called by `isFromHost`) takes the message only when it holds the keys it names and no other (and its lists hold their items and nothing parked beside them, which structured cloning would carry), a host the verifier serves in its lowercase spelling (any character the server reads in a host, as long as an address's name), a partition that is an origin, a route the host knows (`direct`, `nym`, `socks5` or `integration`: how the load's fetches leave), and `LoadSteps` within every limit `LoadProgress` keeps (at most `MAX_LOAD_STEPS` steps, `by`, `label` and `detail` within their lengths and free of control and bidi characters, the stages in their fixed order, a fraction from 0 to 1, an end time only on a step that ended); it checks them against the constants of `progress.ts` itself, and a snapshot the core made always passes (an empty name or label is filled, text is cleaned and cut). A message that fails is dropped and the log says so once, without the host or what a step said (`HostSupervisor.dropped`): the host sends one at every change of a load, so a host that got it wrong would otherwise fill the log. The accepted steps go to the store [`../loading-screen/load-progress-store.ts`](../loading-screen/load-progress-store.ts) through `loadProgressEvents`, which also fills the reader a bug report tells the loads that ended by: as a copy rebuilt from the checked fields (`copyOfLoadSteps`), never the object the message was cloned into. `stoppingLoads` wraps the supervisor's events so that a host that goes down or to sleep ends the loads it was running as failed.

**The checkpoint rule is written twice, on purpose.** [`checkpoint-fetch.ts`](checkpoint-fetch.ts) decides, from the
servers' answers, whether a fresh checkpoint may be used (every server answers, all give the same finalized head, the
checkpoint is the block at the first slot of the head's epoch, or of one of the seven before it, that the consensus
server serves a bootstrap for with a header at that slot (the others are asked for the root meanwhile and must name the
same one), the whole attempt takes at most 20 s, and the time
is within the clock's tolerance and the age limit); `scripts/refresh-eth-checkpoint.mjs`
applies the same rule when a release's checkpoint is chosen. A script cannot import the TypeScript, so
`scripts/tests/refresh-eth-checkpoint.test.ts` feeds both the same answers and compares the verdicts and the server
lists. A change to either rule is a change to both. The renewal starts as the host's configuration is built
([`host-config.ts`](host-config.ts)'s `buildHostConfig`, which `verifier-subsystem.ts` calls with the state it owns), and requests held for the host count their time to start from its end
(`listening-gate.ts`'s `hold`), so the servers' time limits are not taken out of the host's.

**A source that runs as a page is asked for the host, by name** ([`gather-answerer.ts`](gather-answerer.ts)). The host posts `gather-call` (the row, the party it is for, the key of the profile space, the deadline and
one of `mount`, `read` and `report`), and `createGatherAnswerer` answers it through `StandardRouter.callInternal` as `internal:verifier`, on behalf of that party, to the provider of that row alone. The party is `load of <name>` for a load, or `fetch for <host>` for a page's fetch of a record (`verifierRecordFetch`, answered by the core provider `builtin-providers/data-fetch.ts`): the router meters the calls of each party in a bucket of its own, so one page cannot spend what another's fetch needs. It answers only
while `gatherSourceFacts` (`../integrations/builtins/loading.ts`) still finds the row as an installed data-gathering entry that runs as a page, for the record type asked, and the person has not set it Off; an Ask row the person said yes
to for this load is on the list. A mount id is the source's own choice, so it is remembered with the provider, the host generation and the key it was minted under (at most `MAX_BOUND_MOUNTS`, the oldest forgotten first), and a
read or report under any other of the three is `denied` with nobody asked; a source that hands one id to a mount in two spaces is refused for the second. A router failure maps through `GATHER_FAILURES` and anything else
reaches the host as `unavailable`, with none of its words. The router's budget for the code is sized to a load (`BURST_BY_CODE` in `standards/standard-router.ts`): a site of 150 files and a file of 80 MiB in ranges of 1 MiB both
fit before it refills.

**A checkpoint the beacon server answers 404 to is given up at once, not when it ages out.** The light client fails with
"could not fetch bootstrap ... status: 404" when the consensus server serves no bootstrap for the root it was given, and
retries the same root for ever. The host classifies that failure where it happens (`helios-errors.ts`'s
`bootstrapMissing`) and sends it as the `bootstrapMissing` field of its failed status; `CheckpointRenewal`'s
`recoverUnserved` then holds the root `chooseForStart` recorded as not to be chosen again in this run, renews with the rule
above (within the wait after a failed attempt, that failure stands; an attempt that leaves no usable checkpoint is a failed
one) and, if the host is running and was started with another root, puts it to sleep and starts it again, so its
configuration is built with the new checkpoint. The stored checkpoint outranks the release's from then on, so the next
run starts from it.

**A `.eth` name is shown by the scheme of the protocol the host chose to load it, and as its plain origin
until then.** The host posts `name-scheme` as soon as a name's records are resolved and a gatherer is chosen
for them, before any content is fetched, and again if a fallback gatherer of another protocol takes over;
a name whose records no gatherer loads posts nothing. `VerifierStore` keeps the answer (`name-schemes.json`,
4096 names, a new answer replacing the old; an empty answer removes the name (`forgetNameScheme`), so a name loaded from a server record is shown as its plain origin, least recently touched dropped first), `verifier-subsystem.ts`
hands the lookup to `BUILTIN_ADDRESSES.learnSchemes` once at launch, and a changed answer is announced
(`onNameSchemeChange`, in [`name-scheme-events.ts`](name-scheme-events.ts), apart from the subsystem so a
screen can listen without importing Electron). Every window pushes its state again, and the loading screen
words itself again, so an address follows a name learned mid-load or moved to another network. The Settings and
permissions pages run their own copy of the address module, which learns nothing, so they show a `.eth` name as its plain origin. The verifier host runs its own copy as well: its config carries the kept schemes at start, it adds each scheme it chooses, and a `name-schemes` message replaces them when "Clear browsing data" empties the list, so the pages it serves ("Nothing here") spell a name as the address bar does. The list is a record of the names visited, so "Clear browsing data" empties it (`forgetNameSchemes`) with the cache and with all history.

[`verifier-requests.ts`](verifier-requests.ts) is how the loader and the shell ask the host: `requestHost` starts it,
waits on the listening gate and sends the request; `verifierContentAddress` and `verifierEthContentCid` are built on it,
and `verifier-subsystem.ts` re-exports all three. The reads and keeps for a principal's code (`verifierIpfsGet` and its
siblings), `verifierEthRpc` and `verifierNameRecords` (a name's records for a page's `NAMES_0_1` call, on the route of the page's origin) take the signal of the call that asked: when it fires, or the request's deadline passes,
`host-supervisor.ts` sends the host a `cancel` for that request. The request stays open until the host answers that the work has stopped, or until its deadline, when a reply that comes later is dropped.

[`launch-rules.ts`](launch-rules.ts) is what the verifier fixes before ready: it maps into the address table, once
(`mapNamespaces`), the release's known namespaces (`../../protocols/known-namespaces.ts`: `.orv`, the namespace of the Orivon ID
site's resolver, is the one entry), the ones a test build names ([`namespace-test-seam.ts`](namespace-test-seam.ts):
`ORIVON_TEST_KNOWN_NAMESPACES`, compiled out of an ordinary build and listed in `check:dev-grant-absent`) and the namespaces of
the profile's installed resolvers (`registry-store.ts`'s `readInstalledNamespacesBeforeReady`), then sets
`--host-resolver-rules` from the table's routed suffixes. An installed row is mapped in any state, off included, and dropped only
when `routableResolverRow` refuses it (revoked, reserved, not routable): Chromium reads the rules once, so a resolver added or
switched on for a mapped namespace works at once and one for any other waits for the next start. The host config hands the host
the same list. The table keeps a second set for what Chromium cannot be told later:
[`namespace-claims.ts`](namespace-claims.ts) claims, at start and at every change of the registry (`claimNamespacesFrom`, which `index.ts`
calls once `ctx.integrations` exists), the namespaces of the rows that pass the same `routableResolverRow` (`claimedNamespacesOf`).
`claimedByVerifier(host)`, true for a mapped host and for one under a claimed namespace, is what `session-hooks.ts`'s certificate check
reads: a name under a namespace installed since launch, which Chromium does not send to the verifier, is accepted only with this run's
certificate. Chromium keeps the verdict it reached for a pending host (under a namespace outside the launch map) before the claim for as long as its
network service caches one (up to 30 minutes), because Electron has no call that forgets it; a host under a mapped namespace has none, since
Chromium has sent it to the verifier since the start. [`../route/pending-namespace-guard.ts`](../route/pending-namespace-guard.ts)
cancels a new request to a pending name that Chromium's web-request events see, on every session, before the cache, the pool and this check are consulted, so that verdict is never used for
one; a connection already open when a claim is made, a page restored from the back-forward cache and a tab already open are not touched. `claimedByVerifier` ignores one
trailing dot, which Chromium's rules do not map (`vitalik.eth.` reaches DNS), so that spelling is held to the run's certificate too.
`routesToVerifier` stays the mapped set, and `pendingNamespaces()` lists the claimed ones that were not mapped: they open
after the next start (`docs/decisions/ADR-TBD-live-namespaces.md`). The install's offer to restart
(`../integrations/restart-offer.ts`) is asked only for a namespace outside the mapped set.

Each file's own header covers its rule (one owner of `--host-resolver-rules`, the synchronous
port probe, `.localhost` names to IPv4 loopback so a local-pattern page cannot reach a server on `[::1]`, fingerprint-only certificates, request deadlines and backoff, the checkpoint's age).
What is here has no other home.

**The names the verifier serves are added to `no_proxy` before Chromium starts.** On Linux with no desktop proxy setting Chromium takes its proxy from `http_proxy`, `https_proxy`, `all_proxy` and `auto_proxy`, and an entry in `no_proxy` makes a host direct for the first three (a PAC address in `auto_proxy` is not measured: the guard in `../route/` cancels a name it sends to a proxy all the same). `verifier-subsystem.ts`'s `beforeReady` appends `.suffix` for every routed suffix to both spellings ([`no-proxy.ts`](no-proxy.ts)): the person's own entries stay first and untouched, a suffix already exempted is not added twice, and a spelling that is unset starts from the other's value so a program that reads only that one keeps the person's list. The leading dot is the form Chromium, curl, Go and Python all read as a suffix, where `*.suffix` is Chromium's own. Children Orivon forks, and what `shell.openExternal` and `openPath` start, inherit the variable; no child process is known to request these names. A desktop, Windows or macOS proxy ignores the environment, and `../route/verifier-name-guard.ts` keeps the names from it ([`egress.md`](../../../docs/architecture/egress.md) section Names the verifier serves, behind a proxy the system sets, says how).

**The partition stamp is on every session that can reach the verifier over Chromium's own
networking, never on one an installed app's own content intercepts.** On the default session it
is `installPartitionStamp`, registered through
[`../sessions/web-request-owner.ts`](../sessions/web-request-owner.ts), LAST among that session's
`onBeforeSendHeaders` handlers so nothing earlier, an extension rule included, can set or remove
the header underneath it. A `webRequest` listener sends its session's requests through Electron's
proxy, and then a redirect a `protocol.handle` handler returns reaches the page with the
redirect's status (`test/app-loading/e2e-served-csp.test.ts` measures it): a cache-served app's own partition
serves its `https` through such a handler (`src/loader/electron/serve.ts`'s `registerAppOrigin`,
for the WHOLE scheme, not only the app's own host), and so does a web context, so a listener there
would break every routed redirect; a request that handler does not itself serve, a third-party
fetch a page inside it makes, is dialled by `src/loader/reach/reach.ts`'s own Node-level `https`,
which cannot resolve a `.eth` name either, so that partition never needs the stamp. An embed guest
(`<webview>`, `persist:embed-` sessions) has no such handler: it shows another site's real
document over Chromium's ordinary networking, so it reaches the verifier exactly as a tab does,
and `src/main/embed/embed-host.ts`'s `configureEmbedSession` installs the identical stamp there,
reusing `partition.ts` rather than copying it.

**What the person chose for a site about where it loads from is read synchronously, and stamped like the route.** [`load-choices.ts`](load-choices.ts) keeps one row of the load order and one cross-check switch per origin (`verifier/load-choices.json`, at most 5000 origins, a row that is not one of the table refused, a private session in memory only; an entry this build cannot read, and the keys of one it reads that it does not know, stay in the file as written and load nothing, as [the small stores' section of the registry's README](../integrations/README.md) says; a choice the person makes for a site drops the unknown members of that site's entry, a cross-check this build cannot read counts as on, and a forget of a site takes everything under it, readable or not; a file this build cannot use as a whole is left as it is unless its bytes are not JSON and a copy of them was read back, and then no choice is changed: the site-info popover tells the person with a notice; a forget of only the confirmations takes the confirmations of an entry past the room by splitting them from its source and cross-check, and keeps whole, with a `grants-kept` note, an entry it cannot read). It is read with no wait for the same reason `site-settings-store.ts` is: the stamp is a request handler and cannot wait on disk. The same handler that sets the partition and the route sets `x-orivon-load-from` and `x-orivon-cross-check` from the origin of the request's own URL (`withLoadChoice` in [`partition.ts`](partition.ts)) and strips what a page set, so the verifier takes the choice only from the shell. An embed guest's stamp strips both and sets neither. The host takes the choice, and the hold, only in the site's own partition (`partitionOf` in [`serve/server.ts`](../../protocols/verifier-host/serve/server.ts)): the shell's own loader fetch for an app it serves live is a request no page started, which Chromium marks `Sec-Fetch-Site: none`, and a site's own worker is marked `same-origin`, so both are in it, while a frame or a worker of another site (`cross-site`, or a stamped partition that is not the site's) is served by the person's order. The loader's request needs no mark of its own for this; it marks only a page load, with the secret the stamp trades for `1`. The shell's own requests carry the choice too (`verifierContentAddress`, and the provenance request of the site-info popover), so an install and an update check read the source the tab does. The subsystem owns the store and exports `loadChoices()`; a change of a site's choice, from wherever it is stored, takes the site's service workers and their caches off every website session ([`choice-workers.ts`](choice-workers.ts)), since a worker registered under the old source would answer the reload from its own cache, and `siteWorkersDropped(origin)` resolves once that is done: the popover reloads every tab of the site only then. The site-info popover stores a choice through the controller, and Delete in Settings > Web3sites and Clear browsing data (with site settings, or all history) forget it, since the choices name sites visited. The same file keeps, per origin, the names of the broad grants the person confirmed the site may keep when it loads from a server, each with the transport it was confirmed over, https or http, so a confirmation for a server's https files never covers a load over plain http (`confirmGrants`, at most 256 per origin, the oldest forgotten past that, in memory only in a private session). They are not a choice of source: `forget` leaves them, a listener is not told of them, and Delete forgets them in a step of its own (`forgetConfirmedGrants`) so that a failure of either is named. A confirmation ends with its grant: `unchecked-source.ts` calls `retainConfirmedGrants` with the broad grants the site still holds on every change to them, so a grant revoked, taken away or ended with its visit, then given again, is asked about again. Clear browsing data's `forgetAll` clears both.

**A site that holds a broad grant is held back from a source nothing can check, and asked first.** A grant given while a site's files were checked (IPFS, Swarm) covers whatever the same origin later loads, and a `content.https` or `content.http` server can send any script under the name. [`unchecked-source.ts`](unchecked-source.ts) keeps, per origin, the grants the risk table calls broad (`../consent/broad-grants.ts`), from the grants on disk at start, and from the live grants as the broker announces a change (`onGrantsChanged`, a standard-code change ignored), because the stamp is synchronous and cannot ask the broker; the names the person confirmed are read afresh from [`load-choices.ts`](load-choices.ts). `holds(origin)` returns the transports, `https`, `http` and/or `node`, that still have an unconfirmed broad grant; `node` is a load whose first pointer an Ethereum node or an installed name resolver, neither of which proves its answers, gave, over whatever row, and its question names the node or says it is a name resolver (`SourceHeldNotice.resolver`). `stamped-choice.ts`'s `choiceOf` adds `holdUnchecked` to the person's choice for such an origin, and one value reaches the host three ways: the partition stamp (`x-orivon-hold-unchecked`, stripped from every request that has no hold, so a page cannot set it), the shell's own host requests, and the Sites cache key. The host then refuses the first step of the walk that is not checked (`isHeldStep` in `protocols/resolution/walk.ts`, the one place that decides it, stops only at an unchecked step of a listed transport: a web server's row nothing can check, or any row's record an unproven node or resolver gave) before any byte of it is fetched, serves the `held` page (503, not cached) and posts `source-held` with the row and the shown server, a navigation flag set by the request's own fetch metadata (a navigation of the document, not of a frame, which a page can open as often as it likes) or by the shell's loader, which marks its page request with a per-run secret the stamp trades for `1` (any other value of that header is stripped, so a page cannot claim its request is a page load). The loader marks a request only when the shell saw the tab start that load: [`../../loader/electron/page-load-marks.ts`](../../loader/electron/page-load-marks.ts) notes each main-frame navigation and server redirect from the tab's own events, except one a frame of the same origin started (Electron reports the start of a navigation the page then stops, which sends no request), and the live handler claims a noted load once, for the first request that reaches the verifier at that address within a few seconds. Headers cannot tell a page load from a `fetch()` the page makes with the same headers, so none is read. `host-messages.ts` validates the notice, `HostSupervisor` hands it on, and `held` asks in a tab showing the site (`ctx.openTabs`, handed in by `index.ts` through `configureUncheckedSource`, because the broker does not exist yet when the subsystem's `afterReady` runs): one switch per grant. Load from the server revokes the grants whose switch is off (`revokePersisted`), confirms the rest and reloads every tab on the origin; Not now changes nothing and is not asked again for that site until the person navigates to it. The question holds the tab where it is, is withdrawn when the tab leaves the origin, and a press of Load from the server counts only while the tab is still on it. An answer already being waited for is not asked twice; a page load that starts under an open question aborts it (the question closes as Not now) and the site is asked about once more. The grants it holds are a list of kinds, `deps.heldKinds`, each with `held(origin)` and `revoke(origin, key)`: the capability grants above are one, and [`held-code-grants.ts`](held-code-grants.ts) is another, the groups of standard codes at a broad risk (the same risk table, from `use.granted` and the standards view) that the person gave while the site's files were checked (`givenUnder` is `checked`, or a grant with no record counts as checked; one given on a page that was already unchecked is asked about again only over a weaker transport than it was given under, so a group given over HTTPS is asked about when the site next loads over plain HTTP, and `held(origin, transport)` is why that is a question per transport). The question lists the capability grants and then the rest; a switch off revokes through its kind, and a confirmation is kept by key, so a code group is asked about once like a capability grant. The same question is put again when a page whose document came over plain HTTP uses such a group: `heldAtUse(origin, wanted)` lists the rows of the codes asked for that no plain HTTP confirmation covers, `askAtUse(origin, caller, wanted, signal)` asks it in the tab, on a turn of its own that two uses of the site share (the load-time question keeps its own), and answers `kept` (a yes, the rows kept as given under plain HTTP through the kind's `seen`), `refused` (Not now or any way out: every row asked about is revoked) or `withdrawn` (the page left or the request stopped waiting: nothing is changed). The consent directory's `held-use.ts` and the Account (specific) door's `confirmAccountUse` are what put it to the person when a code is used (`../consent/README.md`, `../wallet/README.md`). What a load is counted as is decided by `loadedUnder` in [`name-evidence.ts`](name-evidence.ts), and the load a grant is recorded under is read first from the document the asking tab shows ([`loaded-under-origin.ts`](loaded-under-origin.ts), below): unchecked when its files are checked against nothing or its first pointer was answered by a node that proves nothing, and `unchecked-http` when the source was a plain HTTP server, `unchecked-https` for every other (a row stored before the transport was recorded reads as `unchecked-https`).

**A site that keeps data is offered the plain http row, not loaded from it.** The origin's cookies, local storage, IndexedDB and caches are the same whichever record loaded the name, and a `content.http` page can be rewritten by anyone on the path, so it would read what the site stored while its files were checked. While the `http` row is On (with it Off or Ask nothing is read), the stamp ([`stamped-choice.ts`](stamped-choice.ts)) waits for [`site-data-hold.ts`](site-data-hold.ts) to say what the origin keeps and adds `x-orivon-site-data: 1` (`LoadChoice.holdsSiteData`, stripped from every request that has none). The read is `siteKeepsData` in [`../site-storage/storage-kept-runner.ts`](../site-storage/storage-kept-runner.ts), handed in through `configureVerifier`; an answer stands for 15 s, requests share one read, a request waits for it at most 3 s, and a site that cannot be read in time or at all counts as keeping data. The walk (`isDataStep`) then raises the offer of the http row, as for a row set to Ask, unless the person chose the row for the site (`from`) or said yes on the offer page; the offer page is the one a failed Ask row shows, so no new question exists. A site that starts keeping data during a visit is mounted again, under the key that names the mark, at the next read. An `https` row is not held for stored data, and a site with an unconfirmed broad grant is asked about that first.

**An installed app is mounted again from the record it was installed from.** The pin of an app installed at a name records the text record its bundle came from (`ContentAddress.record`, set by [`content-address.ts`](content-address.ts) from the first pointer step), and none for the owner's contenthash. `verifierContentAddress` asks the loader's pins through `configurePinnedRecord` ([`pinned-record.ts`](pinned-record.ts), set by the loader's subsystem, which owns the pins) and mounts an origin that has a pin of that kind with `only` set to that record, `contenthash` when the pin names none, (only for the loader's own calls, which pass no partition: a caller's lookup, such as a website's score, never follows the person's pin) so an update check compares like with like: another record of the name moving, or the person's choice of source for the site changing, offers nothing. The loader's update check also passes `latest`, so the host proves the name again (`Sites.proveNow`) instead of answering from what it keeps for page loads. A name that no longer has the record is not found, and the installed version keeps running.

**The same handler marks the requests of a website in a tunnel's profile.** `installPartitionStamp` is told by `website-sessions.ts` which tunnel a session is the profile of, if any, and sets `x-orivon-route: nym` or `socks5` on every request that session makes to the verifier, or strips the header on every other session (the embed's included), so a page cannot choose a route. The host serves a marked request from protocols that fetch only through that tunnel's profile front (`protocols/verifier-host/README.md`). Main asks the host about a website in a profile with the same mark in its mount and provenance requests (`routeOf`, in [`site-evidence.ts`](site-evidence.ts), which also builds the site-info popover's provenance and name evidence), and hands it the front of each tunnel's profile when it starts (`host-proxy.ts`). The profile is the one the page's own session runs in: the tunnel choice of a tab that shows or is loading the website comes first, then the website's own entry (`profileOf` in the same file, which asks `profileForTab` in [`route/tab-tunnel.ts`](../route/tab-tunnel.ts)), so a page in a tab set to Nym is read for, and keeps its files, under `code:nym:<principal>` and through Nym even when its entry is `off` or the other tunnel, a `direct` choice yields to a tunnel the website has, and an installed app keeps its own route. `verifier-requests.ts` reads that profile once, before it waits for the host, and derives the route from it, so a read never leaves by a route its partition is not the profile of; a tab with a tunnel choice that shows a page no tunnel can carry (this computer's own) fails the reads made for it, and nothing is sent direct. A read made for a page follows the tab of the page that asked (its web contents, carried from the call by `CallContext.sender`), so two tabs showing one website with different choices each read in their own profile; only the loader's mount and the site-info popover, which have no page that asked, are answered by the first tab with a tunnel choice that shows the website.

**The host runs only while `.eth` or an address is in use.** [`host-lifecycle.ts`](host-lifecycle.ts) starts it on the
first request to a host the verifier serves, or when the address bar's text names one
([`verifier-access.ts`](verifier-access.ts)'s `prewarmVerifier`, called from the omnibox), and puts it to sleep through
`HostSupervisor.idle()` once no tab shows a verifier-served origin
([`tab-on-verified-origin.ts`](tab-on-verified-origin.ts); an installed app served from its pin does not count) and nothing has asked for it for ten minutes. `idle()` is not
`stop()`: it counts as no crash, shows no failure, restarts nothing, and a later `start()` forks a fresh process after the
old one has exited. The light client refreshes the stored checkpoint only while it runs, and refuses one older than
fourteen days, so two minutes after launch a newest checkpoint older than seven days starts the host once; the idle wait
ends that run. With the light client switched off, or in a private session, whose checkpoint is thrown away at its
end, nothing starts at launch. The partition stamp and the listening gate
stay registered on the default session whatever the host is doing: they are also what keeps `net.fetch` from crashing a
session that holds an extension's network permission ([`../extensions/README.md`](../extensions/README.md)).

**A request to a host the verifier serves waits until the host listens.** The host forks, reads its config and binds, so a
request that finds it asleep would reach a closed port and leave the tab on the connection-refused page, for good.
[`listening-gate.ts`](listening-gate.ts) is the wait, installed on each session by [`session-hooks.ts`](session-hooks.ts) (which also installs the certificate check): an `onBeforeRequest` handler on the default
session starts the host at once if it is not running, then holds the request until the host
listens, reports it cannot serve, or `LISTEN_WAIT_MS` passes. The bound is about three times the
slowest start measured, so a host that never answers still ends in the ordinary error. A restart
and a wake after sleep hold requests again. `verifierContentAddress` waits the same way for a cache-served origin. An
embed guest's session starts the host and waits for it from its own handler
([`../embed/embed-host.ts`](../embed/embed-host.ts)).

**The first request to a host connects alone, and the rest wait for its TLS session.** Chromium verifies the run's
self-signed certificate on every full handshake. Of several connections opened at once to a host with no TLS session
yet, a handshake that starts after the first one's verification job ended and before the shell's verify proc answered
for it is refused with `ERR_CERT_AUTHORITY_INVALID`, and the proc is never asked about that socket (a net log shows
the refused socket bound to no verification job, its siblings accepted). A page that pulls a stylesheet, images and
fetches from a `.eth` name no tab has opened therefore loses some of them, at random. A resumed handshake is not
verified, so [`first-contact.ts`](first-contact.ts) (wired to each session by [`first-contact-sessions.ts`](first-contact-sessions.ts)) lets the first request to each host go on and holds the others,
in the listening gate's handler, until the certificate has been accepted (plus `SESSION_KEPT_MS`, for the server's
session ticket to arrive), the first response begins, or three seconds pass. After that the host goes unheld for two
minutes, less than the verifier's 300 s session lifetime. The state is per session, because Chromium keeps TLS
sessions per session, and each start of the host process forgets it, because the new certificate invalidates every
kept session. An embed guest's session is not covered. Making Chromium accept the certificate itself (an
`--ignore-certificate-errors-spki-list` entry for the run's key, which main would have to generate and hand to the
host) would end the race for good, and is a change to the certificate check.

**The certificate check goes on every session, through `session-created`.** A partition without
it cannot load any host the verifier serves. A network service that restarts starts without it, so the check goes on each
session again when that session's own context answers, and the host is put to sleep, so its next request starts one (its own `net`
context ended with the old service; the IPFS and Swarm nodes stop with it and start again at their next ask); requests wait meanwhile ([`../sessions/README.md`](../sessions/README.md), the network service's design note).

**The proxy check runs in main, not in the host** ([`proxy-check.ts`](proxy-check.ts), asked by [`host-proxy.ts`](host-proxy.ts), which also hands the host the tunnel's front while the whole browser is on the tunnel, and the tunnel profile's front for the fetches of a website in that profile). It needs
`app.resolveProxy`, and a `utilityProcess` has no `session` to ask. It runs once per host start,
per gateway, since a PAC script can answer differently per URL.

**`verifierServesName` says whether a `.eth` name would load in this run.** [`verifier-access.ts`](verifier-access.ts) answers it
from what `verifier-subsystem.ts` provides: true for a developer-mode name, a test-build fixture, or while the light client can
start from a usable checkpoint; false with the light client off or unable to start, and before anything has provided it. A
feature that sends a person to a `.eth` name, such as [`../shell/eth-gateway-rule.ts`](../shell/eth-gateway-rule.ts), asks it
first, so it never replaces an address that works with one that cannot load.

**A local node runs on demand, beside the verifier host and under the same idle rule.** There are two kinds, the
Swarm node and the IPFS node: [`local-node-controller.ts`](local-node-controller.ts) starts one when a mount asks
for it (`node-wanted`, by the node's name; [`local-node-subsystem.ts`](local-node-subsystem.ts) is the shared
asking, state and endpoint, and [`swarm-node-subsystem.ts`](swarm-node-subsystem.ts) and
[`ipfs-node-subsystem.ts`](ipfs-node-subsystem.ts) say which kind each is and when a test build serves its content
otherwise; [`local-node-launch.ts`](local-node-launch.ts) holds what every node needs of Electron, and is the file there that
imports `electron`), waits at most twenty seconds for the node to be ready (the Swarm node: eight peers; the IPFS node: its health answers), and answers `ready`, `starting`,
`failed` or `off` with the reason in words. It sleeps when the verifier host does and after ten
minutes with no call, so a call must be made for every mount, not only one that finds no node ready, unless something holds it:
`hold(true)` (the IPFS node, while it keeps a published root or name; [`../announce/`](../announce/README.md)) keeps it running through both, starts nothing,
and gives it the ten minutes again when released. A held node is still stopped by `forget`, by quitting, by `reconsider` when it must not run and by
`restart`, and by `recycle`, which `ipfsSettingsChanged` and `tunnelDefaultChanged` call so that a node whose arguments or route changed never keeps the old ones:
it stops, and while held it is started again. It does
not start when a proxy the system itself sets is configured (the node's sockets would go around it, T20); with the whole
browser on the tunnel AND "Use tunnel to run network nodes" (`network.tunnel.nodes`, default off) on it
starts through the tunnel instead (`NodeRoute`: the controller asks the tunnel for the node's address before it forks, hands it
over on the node's `route-ask`, and tells the node when the address stops being right), is switched to the other path by
`tunnelDefaultChanged` the moment either setting flips, and is off with the tunnel's reason when the
tunnel cannot carry it
([`ADR-0086`](../../../docs/decisions/ADR-0086-the-local-nodes-run-through-the-tunnel-while-the-whole-browser-does.md),
[`ADR-0087`](../../../docs/decisions/ADR-0087-the-nodes-follow-the-tunnel-only-when-the-person-asks-and-no-gateway-is-read-without-the-persons-yes.md)).
The Swarm node asks for the chain through `chain-call` messages, which [`node-chain-answerer.ts`](node-chain-answerer.ts)
answers: nine named functions of `GNOSIS_NET_0_1`, at most eight at a time, each stopped after twenty seconds or when the
process goes, none with arguments over the size bound (`local-node-supervisor.ts` drops one that is, unread, and the answerer counts it as `oversized`;
[`../../protocols/local-node/README.md`](../../protocols/local-node/README.md) says why the bound is applied in the node's process first), made through the standards' router as the browser itself, and `unavailable` while the built-in provider of the code has no light client to answer it
([`ADR-TBD`](../../../docs/decisions/ADR-TBD-the-swarm-node-reaches-the-chain-through-one-import-of-the-browser.md)).
The Swarm node's key password is [`swarm-node-key.ts`](swarm-node-key.ts)'s: it generates the password, seals it with the
credential vault (so with Electron's `safeStorage` and the system's keyring), hands it to each start in the start message
(`secret`), notes it for the log scrub, and moves a plain password file (`swarm-node.password`) into the vault once, deleting the file after reading the
sealed one back. Where no real keyring is behind the vault, in a private session and when the vault cannot read what it
holds, the password lives for the run and so does the node's key
([`../../protocols/swarm-node/README.md`](../../protocols/swarm-node/README.md)). [`swarm-node-key-launch.ts`](swarm-node-key-launch.ts) is the part
that imports `electron`, and `node-chain-answerer.ts` counts its answers by function and outcome for `orivon://report`.
While a site is published the IPFS node is also handed a port to dial from, beside the port it listens on: [`punch-port.ts`](punch-port.ts) chooses it (random from 49152 to 65535, free by a trial
bind of every interface that is let go at once, never the listen port), `publish-port.ts` holds it from the first start of a publishing session and lets it go when the switch, announcing or what is held ends the session, and it
travels in the start's options as `punchPort` under the same conditions as `publishPort`. The node's net reads it ([`../../protocols/local-node/README.md`](../../protocols/local-node/README.md)); nothing listens on it. The node's
arguments name it (`--punch-port`) only for a start that follows the router's answer that it maps no port: `publish-port.ts` marks that start with the option `publishPunch`, and `config.ts` in
[`../../protocols/ipfs-node/`](../../protocols/ipfs-node/README.md) turns it into the flag only when the pinned build declares `punch`.
The IPFS node's keys are sealed the same way by a secret of their own: `createNodeKeySeal` takes the vault name (`ipfs-node-keys`), no plain file and the shape the node takes,
`ipfs-node-subsystem.ts` asks it only for a start that publishes and says where the keys stand (`ipfsNodeKeyStorage`), and [`ipfs-node-key-launch.ts`](ipfs-node-key-launch.ts)
is the part that imports `electron` (the vault file is `ipfs-node-key.json` in the profile). The scope those keys are kept under comes from `VerifierStore.keyScopeSalt`
(`key-scope-salt` in the verifier folder), a salt that nothing replaces, so it survives `rotatePartitionSalt` and every clear; `buildHostConfig` hands it to the host beside the partition salt, and a profile
whose file cannot be read starts the host without it (no key is then made or used).

The port the IPFS node publishes through is [`publish-port.ts`](publish-port.ts)'s: it decides when the node listens for peers and the router is asked to forward that one
port (never before the person's yes, and not while the node follows a tunnel), over the mapper in [`../network/`](../network/README.md), the node and the clock, and hands
`ipfs-node-subsystem.ts` the option each start reads. The router is asked first and the start waits for its answer (`ANSWER_WAIT_MS`): a mapped port is listened on, and an answer of none is
remembered for the session and starts the node to punch a hole instead (never both, and neither under a tunnel). A later answer that changes which of the two applies restarts the node once.
The order is the router's mapping, then punching, then listening again when punching cannot work: the announcer tells `punchFailed` each time the node says `symmetric-nat` or
`no-public-relay` (it is the one that reads the node's answers), and a node that was started to punch is started again to listen on the port, once, whatever the router then
answers (a mapped port still means listening, as ever). The word is remembered for the run, so the node is never sent back to punching and never started again for it a second time, and `settled`
says false until the node has read its options again. `fellBack` names the word for the report, `via` says which way the last start was, and `punchable` whether the build can punch, no tunnel is followed
and no node has fallen back, for the sheet. [`publish-port-store.ts`](publish-port-store.ts) keeps the port chosen for the profile in `ipfs-publish-port.json`, so a
router the person forwards by hand keeps pointing at it; a private session keeps none.

Every `sendRawTransaction` the node makes passes [`node-broadcast-gate.ts`](node-broadcast-gate.ts) first, which lets through
only the approval and the creation of a purchase the person confirmed, signed by the node's own wallet, while that purchase's window is open
([`../../protocols/swarm-node/README.md`](../../protocols/swarm-node/README.md)); [`swarm-storage.ts`](swarm-storage.ts) is the purchase
(the wallet read by [`swarm-storage-chain.ts`](swarm-storage-chain.ts), the node's quote, the question, the gate's window, the node's
purchase and the batch it follows), and [`swarm-storage-domain.ts`](swarm-storage-domain.ts) is what Settings asks of it, with the
question drawn by the browser.
With the setting off a node runs direct beside the whole-browser tunnel, and the proxy question goes to the session that follows the system
alone (`systemProxyFor`), because the default session answers with the tunnel's own front. [`node-route.ts`](node-route.ts) holds the
three answers the rest asks (`nodesRunThroughTunnel`, `nodesMayServeTunnelSites`, `nodesFollowTunnel`); `buildHostConfig` hands the host
`tunnelSitesReadNodes` and `ethereumOutside` from them. The Ethereum light client follows the same setting: outside the tunnel when it
is off, unless the system sets a proxy of its own. It does not start either when its files are
missing or are not the ones the build pins ([`local-node-artifact.ts`](local-node-artifact.ts), checked once for
each start, a restart included, with the proxy looked at first so nothing is read while one is set; the process
then hashes the bytes it runs itself), or in a build that serves its content from its own endpoints. Both processes are
kept by [`process-supervisor.ts`](process-supervisor.ts): forking, the config handed over, backoff, sleep.
[`host-supervisor.ts`](host-supervisor.ts) adds the verifier host's requests and replies,
[`local-node-supervisor.ts`](local-node-supervisor.ts) a node's reports.

**Where IPFS is read from applies at once.** `ipfsSettingsChanged` stops the IPFS node when the node's row of the load order (the registry's data-gathering rows) flips to or from Off, or
`web3.ipfsLookupService` changes, and its next start reads the routing mode again (the controller's `options`).
`loadOrderChanged` is the order's one entry: a flip of that row is the source change, and any other change reaches a
running host as a `load-order` message (the host keeps mounts per generation of the order, so the next load follows it). Only a change of the source also puts the verifier host to sleep, whose next wake builds `HostConfig` from it (the
lookup service touches only the node's arguments, so the light client, the mounted sites and the Swarm node are
left alone): `ipfsNode` (the node's endpoint) is present only while the node's row is not Off, and never in a test
build with no node fixture (`effectiveLoadOrder` gives such a build the gateways order). The node's reason for being off
names the gateways while their row is On, and the table (`LOAD_ORDER_PLACE`) otherwise. The host reads from the node; when the node cannot serve a page it fails with the reason and an offer of public gateways, which
the person accepts for one load, and the page then says which served it; Settings'
`ipfsNode` view and the site-info popover's "Loaded from" row repeat it. With the person's standing choice of gateways, no node
is built at all. The lookup service does not restart the
host: the running host is sent `ipfs-lookup` and asks a name service for an IPNS record only while it is allowed.
`forgetNodeData` (clearing cached data or all history) stops the node, deletes its database once the process has
exited, replaces the partition salt (`verifier-store.ts`), puts the verifier host to sleep and, once its process has exited (ten
seconds at most), deletes the Swarm chunk files the host keeps (`forget-node-data.ts`) except those of the salt in force then, which a host
started meanwhile may hold open. Every step is tried even when an earlier one failed, and the first failure is reported at the end. It then tells `forgetEvents` that cached
data was cleared, which the announcer side answers by forgetting the answers it kept.

**A principal's code reads and keeps in a partition named with its profile and a generation.** `codePartition(principal,
generation, profile)` (`verifier-requests.ts`) names it for every request of `verifierIpfsGet`, `verifierSwarmGet`, `verifierRecordFetch`,
`verifierIpfsAdd`, `verifierIpfsPin` and `verifierIpfsPins`. The profile is the one `RouteHub.profileFor` gives the origin the code runs for:
`code:<principal>` for a website that follows the default session, and `code:<profile>:<principal>` for one in the profile `nym`,
`socks5` or `direct`, so a site the person moves into a profile with storage of its own finds none of what the same principal kept
outside it, and none of what it keeps there is found outside. Generation 0 is that name and a later one appends `#<generation>`. A
site principal holds no `#` and an integration's declaration id cannot, so no name is another principal's. Delete raises a site's
generation (`CodePartitions.retire`, kept in `verifier/code-partitions.json`, keyed by a salted hash of the profile and the principal so the file names no site),
which belongs to the principal and the profile: a Delete retires the shared partition and each profile's, and what the IPFS node cached for the code under
the old names can no longer be asked for; the node has no call that drops a partition, and an unpin leaves its blocks as cache. The same
file records each principal that asked the node to keep something, before the ask is sent (an ask that times out can still land),
because those are the only ones whose pins Delete has to let go of, and the node is not started for any other.
The functions that let go of a site's pins and partitions are in [`code-files-forget.ts`](code-files-forget.ts), apart from the store, which refuses to write, never to
answer: while the file is of another version, unreadable, too large or not usable as a whole, `CodePartitions.stopped()` is set, `hasKept` and `hasRead` answer true and
`principalsOf` lists the origin for every principal, and so does any item of the `kept` or `read` list this build cannot read for the principal it names or for all when it names none, so a
removal of a profile's storage and a Delete ask the node and end in an error that says code storage stopped, never in success. A Delete that could not retire writes the principal in
`verifier/code-forgets-owed.json` (the list the registry keeps its releases owed in, `../integrations/releases-owed.ts`), and `createForgetsPayer` makes those forgets once, at the first start of the host
that can name partitions again, for every principal of the site, before any request goes through (`afterOwed` of [`kept-in-the-node.ts`](kept-in-the-node.ts) lifts the gate afterwards, and the
payer asks the node without the wait, `beforeSettled`, and gives up after `OWED_PAY_MS` with a log line, so the gate is not held past a request's own wait: what is left stays owed); it keeps the debt while the file is still unusable. Only a stopped store owes: a generation this build cannot read for one partition
fails that principal's Delete (`PartitionUnnamed`) and owes nothing. Clear data deletes both files. While the file of the load choices is left as it is, `get` answers with the check across sources on, and `forget`, `forgetConfirmedGrants` and `forgetAll`
refuse with an error and owe the forget (`../integrations/choices-owed.ts`, `load-choices-owed.json`), made at the first load that reads the file; a load that starts over bytes that are not JSON drops the debt, since the choice it was to take out is not there, and a load that finds no file keeps it for a file put back (`unfinishedFor` makes it again before a choice for its site is kept). A choice for a site whose forget a load made and could not take off the list is refused (`refusalOf`) until the forget is made once more and taken off, and every choice is refused while the list cannot be read.
`createCodeFilesForgetter` is the per-principal forget (unpin every pin, then retire), called by the Delete of a site for each
principal of it. It does not follow the site's profile, because a site may have kept in a profile it has left: it lists and
unpins the principal's partition outside any profile and in every profile in `PROFILES` (`route/site-partition.ts`), by
`verifierIpfsPinsIn` and `verifierIpfsUnpinIn`, at the generation the principal holds. A partition the host refuses holds nothing;
a node that answers it is unavailable ends the walk, since it is the same for all, and any other failure is kept while the walk goes on. Every partition is then retired,
the shared one last, so a pin kept inside a profile is let go of with the rest and none is left counting against the pin budget
under a retired name unless the node could not be asked. `createOriginProfileForgetter` is the function the route subsystem wires in
(`forgetKeptFiles`, called by the removal of a website's separate storage in `route/route-switch.ts`): it runs
`createProfileFilesForgetter` for the site and for each integration of it that kept something. That unpins in one profile's
partition and retires that partition alone, so the blocks the node cached for the principal there can no longer be read while its
other partitions keep their pins; the principal stays recorded, and a removal that could not let go of a pin leaves the profile
listed. Both records are emptied with the salt. The name is built in main, so the host
needs no restart. The partition of the website itself (its mounts, `<origin>`) is named in five places, one of them in the host,
and is not retired.

**A Delete withdraws what a principal announced, and may delete its lasting addresses.** `createCodeFilesForgetter` takes a `withdraw` step
([`withdraw-announces.ts`](withdraw-announces.ts)) that runs before it lets go of any pin: for a principal that asked the node to announce a root
(`CodePartitions.noteAnnounced`, written before the ask, like the record of who kept something), while announcing is on, it lists the roots the node
announces in each partition of the principal and `unprovide`s each, so a site that is deleted is not left announcing files it no longer keeps. A root the
node does not announce counts as withdrawn; a node that cannot be asked ends the walk and the Delete says the node may still hold the files. The lasting
addresses (IPNS keys) are a person's, not a partition's, so they live under the scope at generation 0 and a Delete or a clear does not take them. The
principals that made one are kept in `keyed-principals.json` ([`keyed-principals.ts`](keyed-principals.ts), which a clear leaves, unlike
`code-partitions.json`): written atomically before the node is asked for the key, at most 4096 principals with the newest kept, a principal leaving only
when its keys were deleted, and a file that cannot be read set aside as a copy and then blocking the making of a key until it is mended. [`key-forget.ts`](key-forget.ts)
is what the Delete question uses: `count` (the keys over the shared scope and each profile's, never starting the node), `forget` (a `key-delete` in every
scope, an operation only main can send and a page's call is refused) and the debt. A node that cannot be asked keeps the principal recorded as owed, and
`payKeyDebtsWhenReady` deletes the keys the next time the node is ready, or starts it once after a delay at launch when something is owed.
**A copy at the pinning service is let go of only when no other site relies on it.** One content id is one copy at the person's service, however many sites published the
folder, so the Delete of a site (and the withdrawal of one that stopped announcing) asks [`copy-holders.ts`](copy-holders.ts) which of the folders it is about to
release some other caller still keeps or announces, and the service is asked to let go of the rest. The walk lists the pins of each partition of each principal
that asked the node to keep something (`CodePartitions.keepers`), and the roots it announces while the node announces; the asking principal's own partitions are
not another caller when they are going together (a site deleted whole), and are when only one profile's storage goes. It stops as soon as every folder is found held,
asks nothing when no other principal ever kept anything, and answers that it cannot tell, which leaves every copy where it is, when a partition would not answer
or a minute ran out. [`forgotten-stats.ts`](forgotten-stats.ts) counts the outcomes in fixed words for `orivon://report` and the log; [`forget-events.ts`](forget-events.ts) tells the
announcer side that something changed or that cached data was cleared, so the hold asks the node again and the answers kept for a caller are forgotten, without
the announcer importing this directory. [`published-folders.ts`](published-folders.ts) lists, for the Web3sites panel, the folders a site keeps and announces in each
profile, asking the node only while it already runs; the pinning service is read for those folders in `web3site-data/published-status.ts`.

**The Swarm chunks the host kept for a partition go with the partition.** The host keeps verified chunks on disk under the partition they were
fetched for (`protocols/verifier-host/README.md`), so giving a partition up leaves its rows. `CodePartitions.retire` queues the keys of the
rows of the name it gives up (`chunkStoreKeys`: one for the direct route and one for each tunnel) before it raises the generation, and a Delete
queues the keys of the site's own page partition, which a retirement does not rename. The queue is the `chunks` list of
`verifier/code-partitions.json`: keys only, salted hashes, so the file names no site, and emptied with the salt. A record of the file that this build cannot read, one past a limit, and a key of the file it does not know stay in it as written through every save and count for nothing, until the clear. A generation it cannot read for a principal's key stops code storage for that principal, and a file of a version other than 1 (none reads as 1) or that cannot be used as a whole stops it for every principal, so no partition is named from 0 again and a Delete never writes a lower generation over a kept one; a file that can be neither read nor copied beside itself is not written over, so a keep or a retirement throws instead. The clear (`rotatePartitionSalt`) is what starts it again. Nothing is queued when the
profile has no chunk file, which is what a profile that never read Swarm content has. `createChunkDelivery` (`swarm-chunk-forgets.ts`) hands
the queue to the host as `swarm-forget` requests of at most 256 keys, after each retirement and whenever the host starts listening, and
drops a batch from the queue only once the host has answered it. The principals whose code read Swarm content (`CodePartitions.noteRead`, recorded before each `swarm.get`, kept in the `read` list of the same file) count with those that kept pins: Delete walks their partitions, and the removal of a profile's separate storage retires theirs even when they never asked the node to keep anything. A host that is not listening is not woken for this: the keys stay on disk and the
rows go at its next start, which a visit to any verified site brings, so until then the rows are still in the file (under a partition the site's
code can no longer ask for, except its page's own). A request that fails is logged and sent again; Delete does not fail for it. The queue holds 8192 keys, the oldest dropped first, and a row it no longer names is aged out by the store's cap.
The removal of a website's separate storage queues the code partition of that profile alone: what the site's page kept under a tunnel's name
stays until Delete.

**The light client, the Swarm node and the process facts apply at once or are read live.** `lightClientSettingChanged` puts the
verifier host to sleep when `web3.lightClient` changes, so its next start builds the config from the new choice; the person's
setting is read at each start (`configureVerifier`), and the environment's force-off still wins. A host that sleeps stops the IPFS
and Swarm nodes with it, as it does after ten idle minutes, and each starts again at the next ask. `swarmSettingChanged` makes the
Swarm node's controller read its `disabled` hook again (`LocalNodeController.reconsider`, which also drops a check under way and
reads the switch again once one ends) and puts the host to sleep too, so nothing mounted from Swarm outlives a switch-off: a node
that must not run is stopped and says why (`SWARM_SWITCHED_OFF`, which also names where to switch it on, and which a bzz:// page
repeats), and one that may run again is asked for as usual, with no refusal remembered. Every supervisor can say its running process (`processInfo`: the
process id and when it was forked), which `../networks/` matches to Electron's metrics. The verifier host counts what it reads from
each node (`node-traffic.ts` in `protocols/verifier-host/`) and posts it at most once a second while the node is read; main keeps
the last figures and folds a host's bytes into the session's total when the host sleeps (`nodeTraffic`).

**[`kept-provenance.ts`](kept-provenance.ts) keeps what the verifier last proved about a site, so a failure to look is not read as evidence.**
`verifierNameEvidence` asks the host for the site's mount; the host forgets a mount ten minutes after it was proved,
whenever it sleeps or restarts (an idle host, a tunnel or IPFS-source change, a light-client or Swarm switch, a crash), and a failed re-proof (offline, a
tunnel down) does not renew it. Without a mount the evidence has no content and the Website level reads 1, so a site that
was Level 2 or judged 4 would turn red and Web2 for being offline. The last provenance per site and route is shown instead,
with the age of that check and a row saying it could not be repeated. Evidence against a site always arrives as a fresh
provenance (a file that failed its check, another content root), which replaces the kept one. Clearing site data, the
cache or all history forgets them (`forgetKeptProvenance`).

**A page that is not whole says so** ([`failed-files.ts`](failed-files.ts), [`failed-files-store.ts`](failed-files-store.ts), `partition-stamp.ts`'s `installFileFailureWatch`, [`ADR-0088`](../../../docs/decisions/ADR-0088-every-wait-on-the-load-path-comes-from-the-route-it-travels.md)). Chromium stops a tab's loading indicator when every request has ended, whether or not each was answered, so a stylesheet the verifier could not read (a `5xx`) leaves a page with text and no colours that looks finished. Each website session notes, per tab, the files (not a document or a frame; a `404` is a file the site lacks) answered with a failure, forgets one when the same address later arrives and all of them when the tab loads another document, and the shell state's `filesFailed` count shows the address bar's mark. Only pages the verifier serves are watched.

**How the document a tab shows was served is recorded per tab, from the verifier's own word** ([`document-loads.ts`](document-loads.ts), [`document-loads-store.ts`](document-loads-store.ts), `partition-stamp.ts`'s `installDocumentLoadWatch`). The mount a site holds is made again as other tabs and pages ask (a second tab, the table's 64-site cap, the person's load order changing), so it cannot say how a document already running was loaded. The verifier labels every answer that serves a file (`x-orivon-loaded-under`, see [`../../protocols/verifier-host/serve/README.md`](../../protocols/verifier-host/serve/README.md)), and the first handler of each website session reads it as the network delivered it. The answer to the main frame waits as pending for the navigation under way; only a main-frame commit (`did-navigate`) replaces the tab's record, with the pending answer for the address that committed, or with nothing when none matches. A navigation that starts and never commits (a link to `bitcoin:` or `mailto:`, a download, an empty answer, a stopped or held load) and a same-document navigation leave the record as it was. An answer to any other request of the tab for the origin it shows (a frame, a script, a fetch) whose word is `unchecked-http` turns the record into `unchecked-http` until the next commit, since the document then ran a file nothing checked. Per session, `uncheckedHttpIn` says whether any live tab shows a document of an origin as `unchecked-http`: tabs of a session share the storage and the grants of an origin, so one tab that ran unchecked files is a reason for every other tab of that session to mark a payment in that origin's name Unprotected. The payment gate (`../permissions/site-trust-reader.ts`'s `servedUnprotectedFor`) and the toolbar shield and site-info popover (`trustFor`) read it: a record of `unchecked-http` for the origin, in the asking tab or in any tab of its session, opens the payment sheet marked Unprotected, with two presses to confirm, and shows the Unprotected mark on the shield whatever the mount the site holds says by now, naming the server the mount names when it still names one. The load a code grant or the Account (specific) grant is recorded under (`loadedUnderOrigin(origin, tab)`, [`loaded-under-origin.ts`](loaded-under-origin.ts)) is read the same way: given the web contents id of the tab that asked, it answers how that tab's own document was served, whatever the mount says by now, and a document another tab of the session shows decides nothing there; without a tab it is the mount's read. A document a web server over HTTPS sent that nothing checked (the record is `unchecked-https`, also a node's word that nothing proved) is read for the tab that shows it alone (`uncheckedHttpsIn`, `document-loads-store.ts`): when the mount the site holds says its files were checked, the shield and the site-info popover read the evidence as that server's, Level 1 with the Web2 mark and never the Unprotected one, and a tab whose document was checked keeps the checked level. `onPlainHttp(origin, tab)` (`loaded-under-origin.ts`) is the plain HTTP rule as a question, the one the payment gate and the use of a code share. The shell's softening reads the shield for a tab showing the site, the strictest one across sessions (`../shell/shell-softening.ts`), so a document a plain HTTP server served, or a web server over HTTPS sent, decides it. A tab with no record, or a record of another origin, is read by the mount, as it is for a page the verifier did not label. That is safe because a document a plain-HTTP mount serves is always a network answer, so it always carries the word; a tab with no record shows a document from a service worker or the cache, an app session, or a commit no answer matches. *Provisional*: with a service worker's navigation preload the record is the word of the preload request's answer, not of the response the worker built; the host refuses a worker script that an unchecked page asks for, so the worker is of a checked page, and measuring which answers `onHeadersReceived` reports for a preloaded navigation would settle whether that is enough.

**The host's waits on a code are recorded as calls** ([`code-waits.ts`](code-waits.ts)). A resolution's reads of Ethereum happen in the host (the router never sees them), so the host posts `code-wait` messages and this side records each start in the standards call tracker as an `internal:verifier` call on behalf of "load of <name>", with the module's wait words, and ends it at the matching end. Main takes only the code `ETH_NET_0_1_READONLY` and a party of that form (`isFromHost`), keeps at most 64 open waits, and ends every one when the host goes down or sleeps, so a crashed host leaves nothing waiting in the toolbar ([`ADR-TBD`](../../../docs/decisions/ADR-TBD-integrations-use-each-other-through-codes.md)).

**The Ethereum nodes the person ordered reach the host as a list, and the host asks a node main reaches through main** ([`ethereum-nodes.ts`](ethereum-nodes.ts), [`code-call-answerer.ts`](code-call-answerer.ts)); a mount's need of a local node is answered by [`node-asks.ts`](node-asks.ts). The list is the standards' own order for `ETH_NET_0_1` (the providers that answer the read-only profile), Helios among them as `{ kind: 'helios' }` and each other node as a short handle (a hash of its id, mapped back only for the list last sent) and the name the person sees. It is the host's config at start (`ethProviders`) and an `eth-providers` message when the registry changes (`ctx.integrations.onChange`), which the host answers by ending every mount made under the old order. The host asks a node with `code-call` (the read-only code, the function and its arguments, a deadline, and "load of <name>"); `code-call-answerer.ts` accepts it only for that code, a party that is a load, a handle from the list last sent and at most 64 open calls, asks that provider alone through the router as `internal:verifier` and never lets the router walk on, answers a call that names Helios or an unknown handle `invalid`, and drops every reply and stops every call when the host process is gone or the host sends `code-cancel`. The answer is `code-reply`. [`host-asks.ts`](host-asks.ts) holds the list and the answerer beside the code waits and the calls to a source, and forgets the calls with the host. A record that a node other than Helios answered says so and is never proven (`isAnsweredBy`, `policy/pin.ts`). A node whose name would read as one of Orivon's own sources ("Helios", "ENS") is listed under that name with " (installed node)" after it (`installedNodeName`), and `isAnsweredBy` refuses such a name for any node but the light client, so no node is worded as the light client.

**The host's calls to an installed name resolver are answered here, as the verifier** ([`name-resolvers.ts`](name-resolvers.ts), [`code-call-answerer.ts`](code-call-answerer.ts)), through the same `code-call` that carries a call to an Ethereum node. The list handed to the host is the integrations' rows of `NAMES_0_1` in the person's order, one entry for each namespace a row serves, under a handle made from the provider's id and the namespace; it is the host's config at start (`nameResolvers`) and a `name-resolvers` message when the registry changes (`ctx.integrations.onChange`). A call names a handle, and only a handle of the list last sent maps back. The host may be compromised, so a `NAMES_0_1` call is refused unless it is `resolve` of one name for the load of that very name, within the longest deadline, for a name inside the handle's namespace (a handle of an Ethereum node is `invalid` for it, and the other way round), and no more than 64 calls are open. The call is made with `callInternal` pinned to the one provider: a walk of the router's whole order for `.eth` would reach the built-in names provider, which asks the host for the same name again. A name that an installed resolver said is never kept: `contentAddressOf` refuses an integration's provenance, so a pin or a score is not made for it.

**A name is worded by the node that said it** ([`name-evidence.ts`](name-evidence.ts)). "Proven by Helios at block N" for a node that proves its answers, "As <node> said at block N, not proven" for one that does not, and a pin that records no node reads as Helios. A name from an unproven node leaves the Website level alone (it describes the files) and keeps the Delivery level at 1.

**What a source reports is checked a second time, and caps the level.** The host judges a source's report with `checkReport` when the source has mounted ([`../../standards/record-identity.ts`](../../standards/record-identity.ts)); [`name-evidence.ts`](name-evidence.ts) runs the same check on the provenance the host returned, since the host is a separate process, and a report it refuses gives no content to look a score up for and shows a *Report refused* row. The provenance names the source (`source`: its row, whether Orivon ships it, the name the person reads it under), and [`source-level.ts`](source-level.ts) asks the Web3 Score providers how well the integration behind an installed row is rated, as for any connection; `../browsing/site-trust.ts` turns that into the cap on the level shown (an installed source nobody rated lends Level 2, a built-in row no cap).

**A page's source is worded once, from the row that served it.** [`name-evidence.ts`](name-evidence.ts)'s
`loadedFrom` is built from `ServedFrom` and the per-row words (`ROW_WORDS` in
[`../../protocols/resolution/load-order.ts`](../../protocols/resolution/load-order.ts)): the source and what
stands behind its bytes (`checks`) become the line and its tone, the record becomes "Site Owner Default record" or
"its content.bzz record", and each source tried before it becomes a failure line, named a data fault when it sent
bytes that failed their check. The content evidence follows the root: a CID, a DDOC tree, or (with no root) the
web server the record named. While the person has the cross-check on for the site, the mount's provenance carries its
report (`CrossCheckReport`, which `host-messages.ts` checks against the caps in `protocol.ts`), and `loadedFrom.crossCheck`
words it: the files that were the same, the second source and the first path that differed, why nothing could be compared,
or that the site has no second source. Each is also a `Cross-check` row of the evidence.

**The person's servers replace Orivon's field by field, and nothing falls back.** A custom choice with an empty field keeps
Orivon's for that field (`eth-servers.ts`'s `effectiveEthServers`). The checkpoint renewal still asks Orivon's two beacon
servers for the finalized head and for each block root, so a block that only the person's server vouches for is never used;
the person's beacon server is asked for the block root at the slot and for the bootstrap (`CheckpointRenewal`'s
`consensusRpc`), and the roots recorded as unserved are forgotten when that server changes. The status page says what to
do about a failure (`status-view.ts`'s `OWN_FAILED`, never an address) only when the host puts the failure on the
person's servers (the `ownServersFailed` field of its failed status: every execution server they named is in trouble or
none is mainnet, or their beacon server did not give the bootstrap). A clock that is behind, one of Orivon's servers
failing beside a server of theirs, and a failure the host cannot place get the reason alone. A change to the servers
puts a running host to sleep only while the light client is on, since a host started without one holds no servers
(`verifier-subsystem.ts`'s `ethServersChanged`).

**A line from an installed resolver or source is forwarded only while the call that asked for it is open.** The code-call and gather
answerers give the call a place for its lines only when the host said it has a step to put them on (`progress: true`), and send each
as a `call-progress` while the call is still in their table of open calls; the integration says its lines of every call alike, and
main drops those of a call with no such place. A gather call is also tied to the host generation that asked: a
line that arrives after the host restarted is dropped, so it cannot land on a step of the new host's call that reuses the id.
