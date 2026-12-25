# `src/main/verifier/`: design notes

## The host going away under a load

**A failed renewal restarts nothing.** A running host with no usable checkpoint is kept: the servers are asked from the
shell (`checkpoint-renewal.ts`'s `renewForHost`), a page of a name the light client proves waits for the answer at the
gate (an address does not), and the host is restarted only when that gave it a checkpoint to start from. Otherwise it is
sent the new reason and the time of the next attempt (`light-client-off`), which its error page reloads after. So the
servers are asked on their schedule while a tab shows that page, and not at all with no tab waiting. This also covers a
network that reaches nobody while the system says it is online, which raises no event to act on.

**The gate holds a request already waiting when a hold is taken.** A restarted host is configured only once the old one
has exited, so the renewal it waits on can begin after requests have started counting their bound. A host forked again
after a crash holds them too, for as long as the bound.

**A load the host's going away cut is made again** (`cut-loads.ts`). A tab left on Chromium's own error page, because
the host was put to sleep, restarted or crashed under its load, reloads once for that, and three times in a row at most
until a page loads. It acts only on a load that got no answer. A page of Orivon's own is an answer, and reloads by
its own meta refresh (`serve/reload-schedule.ts` bounds that for content that does not arrive), so one failure is never
reloaded by both; neither count restarts the other while one host stands. Only a `GET` is sent again. A subresource that was cut stays failed, as with any server.

**A beacon server that sends nothing is not waited out.** The bootstrap a checkpoint must have is asked of the next
server when the first has sent nothing for 2 s, and last of one that already gave no head. A first server found
unreachable while another answered is remembered for an hour (`verifier-store.ts`), by the renewal and by the light
client: the renewal then asks it last for a bootstrap, and the light client asks it after the others. The renewal still
waits the short time for what it says about a slot: it may be back, and its contradiction refuses the checkpoint
([`ADR-0121`](../../../docs/decisions/ADR-0121-a-run-time-checkpoint-needs-two-of-three-servers-to-name-it-and-none-to-say-otherwise.md)).

## Settings that apply at once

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

## A question over a tab that waits

**Which tabs wait is known here, because a question may be asked only over one.** A page of the verifier's asks the network for nothing
itself: the shell fetches the checkpoint, the host reads the chain and the files, a node dials. When one of them meets a proxy that asks
for a sign-in, the sheet goes over a tab that waits ([`waiting-pages.ts`](waiting-pages.ts)): one that asked for such a page and still
loads, or was left at the page that says it could not be checked now (502 and 503, the failures that may pass). A tab that shows
anything else waits for nothing, and a sheet over it is withdrawn. [`retry-now.ts`](retry-now.ts) is what the answer sets going, as the
network coming back does: the checkpoint, the light client and the nodes at once, then those tabs' reload. It also keeps the host told
that a proxy still asks, which its pages say in place of "syncing", with no reload of their own: each would fail as the last did, and
the person's press on the button, a load of the page, is what allows the next question. A node is given an answer only for a proxy this
process sent it through (`local-node-controller.ts`). Why: [`ADR-0128`](../../../docs/decisions/ADR-0128-a-proxy-that-asks-for-a-sign-in-is-answered-once-by-the-person-and-the-answer-goes-to-that-proxy-alone.md), security-model T95.

## No content site is sent the cookies of another

[`shared-cookies.ts`](shared-cookies.ts). Chromium reads `ipfs.orivon` as a site, so a cookie with `Domain=ipfs.orivon` would go with
every `<name>.ipfs.orivon` request, and more than the server's header limit of them would refuse each request before it is read.
Every website session, and every embed session, removes such a cookie as it is set (and those it already keeps), and the stamp
takes the `Cookie` header off every request to the verifier, which reads none. A page's own cookies stay in the browser, where
`document.cookie` reads them.

**The host is held while a request to it is being answered.** A download or a stream is read from the host long after it was asked for, and the idle wait counts only requests starting; [`open-requests.ts`](open-requests.ts) counts each from the first bytes of its answer to its end, so a host that nothing has asked anew does not sleep under it.

## The stamp's proof

**The stamp also carries the proof that the browser made the request** (`stampForVerifier`,
`loader/fetch/browser-proof.ts`): an HMAC of the host under this run's secret. Any program on this computer can connect to
the server's port and write the headers Chromium writes, so the server hands a request to the shell, and takes a yes to a
load through public gateways, only with this proof. A request without it is answered as for a site the shell does not keep.
