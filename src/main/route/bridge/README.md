# `src/main/route/bridge/`: the loopback listener that carries every host where the computer's setting cannot be copied

**What lives here.** A third `front.ts` beside the name front and a tunnel profile's front. The sessions whose proxy setting the mirror
([`../proxy-mirror/`](../proxy-mirror/README.md)) cannot write as a script of its own, or whose copy Chromium's answers rejected, are set to it
(`fixed_servers` to its loopback port, bypassing `<-loopback>` and the names of a developer run, which the launch's own rules carry to loopback), so that it decides every other host they ask for, as the computer's own setting
would. A host the name table puts on the integration path goes to the opener the name front uses (`createNameFrontOpen`), so the name chain is asked
on the route the bridge travels and the computer's proxy is never asked about it; an onion name and every other name the verifier serves or is to
serve are refused before anything is asked; every other host is carried as the system says for its URL: through the proxy it names, handed the name as
Chromium would hand it, or straight to an address Chromium's resolver gave.

| File | Job | Durable or tied to Electron |
|---|---|---|
| `bridge-opener.ts` | The whole per-host decision, over the calls it is handed: onion refused, integration-path host to the chain's opener, held name refused, any other host to the computer's road; a 407 from the computer's proxy is counted, told to `onSignIn` and refused with the sentence for it | Durable: pure |
| `direct-addresses.ts` | Which addresses a straight connection may be made to: public ones, and for a host the computer itself treats as local, any | Durable: pure |
| `bridge-counts.ts` | What `orivon://report` says of the bridge: whether it listens, the name front's words for the integration-path hosts, the ordinary connections carried and made straight, each refusal word, the sign-ins met | Durable: pure |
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

**What Chromium sends to no proxy, the bridge sends to none.** `<-loopback>` takes Chromium's own rule (`localhost`, `*.localhost`, the loopback and
link-local addresses never go to a proxy) from the sessions, so that the bridge sees those requests, and `bypassesProxies` gives them back: the
system is not asked about them and they are carried direct, as a page of the computer's own would have been, to the addresses Chromium's resolver gives
(for `*.localhost` too, which the address rule counts as local). Asking would also tie them to the system session's answer, which is the launch's dead
end for as long as a restarted network service has not been given its settings.

**A connection through the computer's proxy is made by name, and plain http is sent as Chromium sends it.** Chromium would hand the proxy the name, and the
proxy resolves it, so the bridge does the same (`byName`): it looks nothing up for a host a proxy carries, and a name that only the proxy can find, such as a
company's internal site, opens. An https request reaches an HTTP proxy as `CONNECT host:port`. A plain http request reaches it as `GET http://host/path`
(`../front.ts`, `forwardedStream`), never as `CONNECT host:80`, which a proxy that filters, caches or logs plain http refuses; a 407 in answer to it is the
same sign-in as one in answer to a `CONNECT`. A SOCKS proxy and a first `DIRECT` carry a plain request as they carry any other connection.
Two more roads of Chromium's are taken on this road alone (`ordinaryRoads`; the name chain never takes them): a SOCKS4 proxy, which has no name to be given, is
handed an address Chromium's resolver gave, as Chromium hands it (an address inside this computer, loopback or link-local, is refused, as no proxy is asked for one),
and a `DIRECT` that ends the system's answer, after its proxies, is taken once none of them can be reached. A proxy that answered, with any status, ends the attempt:
the fallback is for a proxy that cannot be reached.
What the bridge never does is ask the proxy, or the system's script, about a name on the integration path: that name is the chain's.

**A proxy that asks for a sign-in ends the bridge for that setting.** Orivon has no sign-in of its own to pass on. The 407 the computer's proxy
answers a bridged `CONNECT` with is turned into a refusal in a fixed word, the counts record a sign-in, and `onSignIn` tells the mirror, which
puts every session back on `{ mode: 'system' }` at once, so ordinary sites get Chromium's own sign-in prompt. A name on the integration path is
then held, in the pending guard and the verifier name guard, with the page that says this network's proxy needs a sign-in
(`../sign-in-hold.ts`). The mirror tries the bridge again at the next pass whose inputs differ from the ones it was carrying.

**A request of main's own has its sign-in given in advance.** A page signs in to the bridge through the application's `login` event; `net.fetch`
and `Session.fetch` raise none, so the bridge's 407 would end every request Orivon makes from main (an update check, a report, a score file)
in a session set to it. Chromium keeps a proxy's credentials once it has them and sends them with every later request, so
[`../bridge-priming.ts`](../bridge-priming.ts) makes one request in each session as it is set to the bridge, to a host the bridge refuses itself
(`BRIDGE_PRIMING_HOST`: it asks no road, counts nothing, and no site has the name), and answers its challenge as a page's is answered. A request
of main's own made in a session before that ends still meets the 407.

**The bridge costs what any local proxy costs.** Chromium sends no HTTP/3 through a proxy that carries TCP only; it opens at most 32 connections at
once to one proxy, where it would open up to 6 for each site and 256 in all; and Orivon's main process carries every byte of every site on it
(`RELAY_MAX_OPEN` bounds the connections it carries at once). `docs/known-limitations.md` says this to a person.
