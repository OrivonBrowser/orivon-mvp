# Design notes

**A tunnel is a Worker.** The client keeps its state in the module instance and allows one tunnel per instance. The page compiles the module once and hands it to each
Worker; ending the Worker gives the instance and its memory back, so nothing has to be restarted. A Worker that was ended settles nothing it handed over, so the page
ends the streams it carried and closes its relay.

**One Worker per isolation token, never shared.** Past six the new identity is refused (`limit`), and a tunnel nothing uses for ten minutes is closed. The token is a key
of the table and reaches no log, fact or error; a run of characters long enough to be a gateway's key is taken out of the client's words.

**The Worker asks the page for its connections.** The browser gives an integration's sockets to the page alone and refuses what a Worker asks for itself. The page's
connections go out through the broker under the `https.connect` grant, which refuses loopback, the local network and a name that leads there, on the address dialled.

**The page speaks HTTP and WebSocket itself.** The page's own WebSocket names the page's site in `Origin`, and both it and `fetch` name the browser. A gateway is told
nothing it was not told before, so `page-network.ts` writes the requests over `net.connectSecure` with the header lines the built-in tunnel's process sends, and no
`Origin`. The WebSocket extension that process offers (`permessage-deflate`) is offered too, and a server that takes it up fails the handshake; Nym's gateways do not. A
page that cannot decode brotli does not ask the directory for it.

**The relay's `Blob`.** The client wraps each packet in a `Blob` before it sends it. The relay's own keeps the bytes in the Worker: Chromium's is held by the browser's
process, and each packet would go there and back.

**Names are looked up in the Worker, not by the client.** The client resolves a name inside `connectTcp` under one lock it holds for the whole query, so every new name
would wait behind the one before it (about a second each through the mixnet) and a lost datagram would stall them all for 30 s. `dns.ts` asks `8.8.8.8` and, after three
quiet seconds, `1.1.1.1`, any number at once, over the tunnel's own datagram socket: the resolver sees the exit and nothing is looked up on this computer. Answers are
kept 30 seconds to five minutes. The cache belongs to one tunnel. A query says it takes 1232 bytes (EDNS0); an answer still cut short is used for the whole addresses it
holds, and one that holds none counts as that resolver failing the name.

**What counts against a tunnel.** A lookup no resolver answered, a datagram socket that cannot be bound, or a stream that does not open in 45 s is a stall. A name that
does not exist is `notFound`, and a name the resolvers fail for or a destination the client's own connect gave up on is `reset`: neither counts. A tunnel that has
opened nothing is closed at its second stall in a row, one that has at its third, at most once a minute for one identity. A gateway that does not answer in 30 s is
dropped for another, under a new identity, three times; a request waits 95 s.

**A client's end is not passed on.** The client cannot close one direction alone: closing its stream ends its reading too. So closing the writing side of a stream
passes nothing on, and the stream closes when the far end ends or after ten quiet seconds. Cancelling or aborting closes it at once.
A client of the browser's SOCKS server that ends before it is answered is closed at once and gives back its place and its tunnel.

**The level and private windows.** The page keeps the level in its storage and tells the browser, which keeps it in `package-preferences/nym-privacy.json`, copied into a
private window, whose storage starts empty. Balanced, the default, passes `disablePoissonTraffic`: the steady stream of packets is off and the loop cover traffic stays.
Strongest passes Nym's own defaults. A level applies to tunnels started after it: one nothing uses is closed at once, one in use when its last stream ends.

**What it costs.** Measured in a hosted page on one shared, loaded machine, two runs: a tunnel starts in 3 to 9 s. Resident memory: about 105 MB with nothing loaded,
140 MB with the module compiled, 180 to 190 MB with one tunnel, 300 to 310 MB with six, back to about 172 MB when every Worker has ended; three rounds of four tunnels
did not grow past 175 MB. Idle, percent of one core (page and main process): balanced, one tunnel 5 to 8 plus 1 to 2; balanced, six 27 to 37 plus 3 to 6; strongest,
one about 50 plus 6 to 8. Six tunnels take about 80 MB more than a utility process of the same client, and strongest more processor time than the 34 to 38% measured
there. Through the mixnet one connection carries 30 to 45 KB/s, four about 90 to 130, and the total stops near 120 KB/s, where the client's single thread is at a full
core; a round trip is 0.5 to 1 s. The relay is not timed by itself.

**What Nym sees.** Its gateways see this computer's address; the destinations see the exit. Under a system proxy the broker refuses the direct connections, and a tunnel that was up when the proxy came is ended (`stopTunnelsAroundProxy` in `main/route/route-service.ts`), since what it holds would go on around the proxy.
