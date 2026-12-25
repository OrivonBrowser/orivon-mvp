# `src/main/route/bridge/`: the loopback listener that carries every host where the computer's setting cannot be copied

**What lives here.** A third `front.ts` beside the name front and a tunnel profile's front. The sessions whose proxy setting the mirror
([`../proxy-mirror/`](../proxy-mirror/README.md)) cannot write as a script of its own, or whose copy Chromium's answers rejected, are set to it
(`fixed_servers` to its loopback port, bypassing `<-loopback>` and the names the launch's rules map to a non-public address), so that it decides every other host they ask for, as the computer's own setting
would. A host the name table puts on the integration path goes to the opener the name front uses (`createNameFrontOpen`), so the name chain is asked
on the route the bridge travels and the computer's proxy is never asked about it; a found name and every other name the verifier serves or is to
serve are refused before anything is asked; every other host is carried as the system says for its URL: through the proxy it names, handed the name as
Chromium would hand it, or straight to an address Chromium's resolver gave.

| File | Job | Durable or tied to Electron |
|---|---|---|
| `bridge-opener.ts` | The whole per-host decision, over the calls it is handed: found name refused, integration-path host to the chain's opener, held name refused, any other host to the computer's road; a 407 from the computer's proxy is counted, told to `onSignIn` (NTLM or Negotiate) and refused with its sentence | Tied to Electron: it reads the live record |
| `direct-addresses.ts` | Which addresses a straight connection may be made to: public ones, and for a host the computer itself treats as local, any | Durable: pure |
| `bridge-counts.ts` | What `orivon://report` says of the bridge: whether it listens, the name front's words for the integration-path hosts, the ordinary connections carried and made straight, each refusal word, the sign-ins met, and how many sessions were given the bridge's sign-in in advance and how many were not | Durable: pure |
| `bridge-sheet.ts` | What the sheet over a tab says when a load in a session on the bridge fails with Chromium's tunnel or proxy code: the word the bridge noted for the host and port, or `carry` when it noted none, as a fixed sentence; on a tunnel of its own, what its proxy answered for a site (`../site-refusals.ts`) | Durable: pure |
| `bridge-front.ts` | The listener assembled: `front.ts` with a secret of its own over the opener, the relay's carrier (`../name-relay/relay-opener.ts`, `createRelayCarrier`, `byName`) and the address rule | Tied to Node sockets, free of Electron |

[`../listening-front.ts`](../listening-front.ts) keeps it listening (a start that fails is tried again with longer waits), as it does the name front.

**What it depends on.** [`../front.ts`](../front.ts), [`../integration-opener.ts`](../integration-opener.ts), [`../../verifier/name-front.ts`](../../verifier/name-front.ts)
(`createNameFrontOpen`), [`../name-relay/`](../name-relay/README.md) (the carrier, the proxy answer, the failures' words),
[`../front-addresses.ts`](../front-addresses.ts) and [`../proxy-mirror/canaries.ts`](../proxy-mirror/canaries.ts) (the ordinary sites the system is asked about).

**What it must never import.** An `electron` value: the system's answer, Chromium's resolver and the name chain reach it as arguments, so a unit
test drives it against fakes and real loopback upstreams. Nothing here looks a name up by itself, signs in to a proxy, or logs or reports a host, an
address, a URL or a proxy entry: counts and fixed words only.

**Owner stream.** `broker`.

## Design notes

**A straight connection is made only to a public address, except for a host the computer treats as local.** Chromium, connecting itself, would reach
whatever a name resolves to. The bridge connects from main for a page that cannot see what it reaches, so a name on the internet that resolves to this
computer or its network (a rebinding) is not dialled: each address of the answer passes `isPublicAddress`. A host the computer itself treats as local is
reached, because Chromium would reach it and an office's internal sites would otherwise not open: a name of one label (`intranet`, `printer.`), an
address typed in full (an IP literal, which the person named and no resolver chose), and a name the system sends direct while it sends an ordinary
host of the same scheme to a proxy, which is an exception of its own list or script, and a host Chromium sends to no proxy whatever the setting says
(`localhost`, `*.localhost`, the loopback and link-local literals: `bypassesProxies`). Where the system sends ordinary hosts direct too, nothing marks a
name as local, and where it cannot be asked the answer is no: any doubt fails closed. So a name of several labels that only the computer's network knows
(`nas.local`, `fritz.box`, `router.home.arpa`), behind a setting that sends ordinary hosts direct, is refused with the sentence for it, though Chromium
would reach it; the bridge cannot tell it from a name rebound to this computer. *Provisional*: stricter than Chromium, until a measured need shows a
rule that tells the two apart. The rule is `createDirectAddresses`, with a test for each case.

**An address answer is reached over the computer's road, so the computer's proxy sees the name.** A name a resolver answers with an address is dialled
through the proxy the system names for that address, as `CONNECT <address>:<port>`, and the name is not in that line. It is in the TLS server name of an
https request and in the `Host` header of a plain one, which cross the proxy in the clear as they would from Chromium: a proxy that inspects or logs either
learns the name on every visit, and never resolves it. Refusing an address answer whose road is a proxy would close it at the cost of every such name
behind a proxy, so the bridge carries it and this is written down as a boundary of this build (`docs/known-limitations.md`, the security model's row for
the fronts). *Provisional*, until a person says they would rather have the refusal. What would settle it is the owner's call on how they would ask for it: a Settings switch, off by default,
that refuses an address answer whose road is a proxy, or the refusal for everyone, which closes every such name behind a proxy.

**What Chromium sends to no proxy, the bridge sends to none.** `<-loopback>` takes Chromium's own rule (`localhost`, `*.localhost`, the loopback and
link-local addresses never go to a proxy) from the sessions, so that the bridge sees those requests, and `bypassesProxies` gives them back: the
system is not asked about them and they are carried direct, as a page of the computer's own would have been, to the addresses Chromium's resolver gives
(for `*.localhost` too, which the address rule counts as local). Asking would also tie them to the system session's answer, which is the launch's dead
end for as long as a restarted network service has not been given its settings.

**A connection through the computer's proxy is made by name, and plain http is sent as Chromium sends it.** Chromium would hand the proxy the name, and the
proxy resolves it, so the bridge does the same (`byName`): it looks nothing up for a host a proxy carries, and a name that only the proxy can find, such as a
company's internal site, opens. An https request reaches an HTTP proxy as `CONNECT host:port`. A plain http request reaches it as `GET http://host/path`
(`../front.ts`, `forwardedStream`), never as `CONNECT host:80`, which a proxy that filters, caches or logs plain http refuses; a 407 in answer to it may be
the site's own, passed on, so it is the sign-in only when the same proxy answers a `CONNECT` to the host with a 407 too, and is passed on to the page otherwise (without its
challenge). A SOCKS proxy and a first `DIRECT` carry a plain request as they carry any other connection.
Two more roads of Chromium's are taken on this road alone (`ordinaryRoads`; the name chain never takes them): a SOCKS4 proxy, which has no name to be given, is
handed an address Chromium's resolver gave, as Chromium hands it (an address inside this computer, loopback or link-local, is refused, as no proxy is asked for one),
and a `DIRECT` that ends the system's answer, after its proxies, is taken once none of them can be reached. A proxy that answered, with any status, ends the attempt; the fallback is for one that cannot be reached.
What the bridge never does is ask the proxy, or the system's script, about a name on the integration path: that name is the chain's.

**A proxy that asks for a sign-in ends the bridge for that setting.** The 407 the computer's proxy
answers a bridged `CONNECT` with is turned into a refusal in a fixed word, the counts record a sign-in, and `onSignIn` tells the mirror, which
puts every session back on `{ mode: 'system' }` at once, so ordinary sites get Chromium's own sign-in prompt. A name on the integration path is
then held, in the hold guard and the verifier name guard, with the page that says this network's proxy needs a sign-in
(`../sign-in-hold.ts`). The bridge stays off for that setting of the computer for ten minutes (`proxy-mirror/sign-in-blocks.ts`): the proxy that asked once asks again, and a
bridge tried each time a pass differs would send a name on the integration path through a proxy that cannot pass. After that the next pass tries it once more, because a
proxy that remembers its client after the person signed in through a tab's prompt then carries it, and one that asks again blocks the setting for another ten minutes. The
retry puts every session on the bridge until the first 407 sends them back, so every load that starts on the bridge in that window fails. A proxy whose challenge is NTLM
or Negotiate (read from its `Proxy-Authenticate` headers, with a `CONNECT` or a plain request alike) remembers no client, so it is never tried again: the setting stays on
the system's handling until the computer's setting changes. A
setting of the computer that is another one (its proxy or its script changed) is tried at once, and the sheet over a bridged tab says so in the same words (`BRIDGE_SIGN_IN`).

**A load that fails in a session on the bridge is explained by the bridge, not by a tunnel.** A `CONNECT` the bridge answers with a refusal loses its
body in Chromium, and the load ends with the code for a tunnel or a proxy that did not connect, so the sheet's usual words ("the tunnel did not carry
this page") are false in a session that has none. The bridge notes the fixed word of each refusal for its host and port for half a minute (`RelayFailures`, kept across a restart of the listener), and the sheet for a session last set to the bridge (`bridge-sheet.ts`) says that word's
sentence, or a plain one when none was noted. A word that names a setting is not offered for a report; the plain one is.

**A request of main's own has its sign-in given in advance, and waits for it.** A page signs in to the bridge through the application's `login` event;
`net.fetch` and `Session.fetch` raise none, so the bridge's 407 would end every request Orivon makes from main (an update check, a report, a score file)
in a session set to it. Chromium keeps a proxy's credentials once it has them and sends them with every later request, so
[`../bridge-priming.ts`](../bridge-priming.ts) makes one request in a session whenever its setting is sent to it as the bridge's: a new session, a session
that moves to the bridge, and the re-send after Chromium's network service restarted and forgot the credentials. The request goes to a host the bridge
refuses itself (`BRIDGE_PRIMING_HOST`: it asks no road, counts nothing, and no site has the name), and its challenge is answered as a page's is answered.
Requests of main's own made in the session meanwhile wait in [`../priming-gate.ts`](../priming-gate.ts), from before the setting is sent until the
priming ends (at most 15 s, then they go on as they would have); a page's request does not wait, since it signs in itself, and neither does the priming
request. The hold of a new session and of a network service restart ask the gate when they let a request go (their handlers were composed before the
gate was on the session); the restart's re-send exempts the priming request, which would otherwise wait for the re-send it is part of. A priming that fails (the request errors or is answered 407) is counted in `BridgeReading` and leaves the
session as it was: a tab still signs in for itself, and a request of main's own in that session meets the 407.

**The bridge costs what any local proxy costs.** Chromium sends no HTTP/3 through a proxy that carries TCP only; it opens at most 32 connections at
once to one proxy, where it would open up to 6 for each site and 256 in all; and Orivon's main process carries every byte of every site on it
(`RELAY_MAX_OPEN` bounds the connections it carries at once). `docs/known-limitations.md` says this to a person.
