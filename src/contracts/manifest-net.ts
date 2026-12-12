// manifest-net.ts - The network a manifest can ask for
//
// Split from manifest.ts, which re-exports every name here, so an import from
// ./manifest.js is unchanged. Transcribed from capability-api.md's "Manifest" section.

/**
 * A host:port pattern such as `"*:*"` or `"api.example.com:443"`, or a port
 * range such as `"6881-6889"`.
 *
 * Patterns are matched against RESOLVED ADDRESSES, never against the hostname
 * the app supplied (security-model.md T12 -- a correct glob matcher fed a
 * hostname is still fully defeated by DNS rebinding).
 */
export type Pattern = string

export interface NetCapability {
  readonly tcp?: TcpCapability
  readonly udp?: UdpCapability
  readonly https?: HttpsCapability
  /**
   * How many sockets this app may hold open at once -- TcpSocket, UdpSocket
   * and accepted connections combined, the same total `LIMITS.concurrentSockets`
   * bounds. A TLS-terminated socket from `net.connectSecure` counts here too:
   * it is the same handle shape, the same read/write credit windows, and the
   * same OS socket underneath -- ADR-0017 changes who does the handshake, not
   * what the socket costs.
   *
   * DECLARED BY THE APP, SHOWN AT GRANT TIME, ENFORCED BY THE BROKER, exactly
   * as `FsCapability.quotaBytes` already is (owner decision, 2026-09-06). The
   * number a person approves is the app's own stated need rather than a hidden
   * platform default, and it is the honest one to show, because this is also
   * what bounds the memory an app can pin: every open socket carries a read
   * and a write credit window (`readWindowBytes` + `writeWindowBytes`), so the
   * socket count IS the memory ceiling.
   *
   * Omitted means `LIMITS.defaultConcurrentSockets`, deliberately modest --
   * an ordinary app never reaches it, and anything that genuinely needs more
   * (a P2P app talking to many peers) has to say so, which is the point: the
   * heavy case is always a number the user was shown. Declaring MORE than
   * `LIMITS.concurrentSockets` is not a manifest error; the broker enforces
   * the lower of the two, so the platform ceiling always wins.
   */
  readonly concurrentSockets?: number
}

export interface TcpCapability {
  /**
   * host:port patterns. `"*:*"` is permitted and is what a P2P app genuinely
   * needs -- DHT and peer exchange reach arbitrary hosts. The grant prompt
   * must say so in plain words ("connect to any computer on the internet"),
   * not hide it behind a pattern string. Understating it would be exactly the
   * dishonesty ADR-0006 exists to prevent.
   *
   * Matched against the RESOLVED address, same as every pattern in this
   * interface (T12) -- unaffected by `HttpsCapability` below, which is a
   * separate grant with a different, and differently justified, matching
   * rule.
   */
  readonly connect?: readonly Pattern[]
  /**
   * `true`: an INTEGRATION that declares this may be asked, at the moment its page opens a connection with `orivonIntegration.net.connect`, for one
   * address `connect` does not cover (a computer on the home network, a port the declaration leaves out). The browser asks the person as it asks any
   * grant, names the address and what kind of place it is, and on a yes adds that one `host:port` pattern to what the integration holds for
   * `tcp.connect`, for that integration alone; switching the capability off in the integration's rows ends it with the rest. The pattern is the exact
   * host and port the page named, never a wildcard, and it is judged as every pattern is: against the resolved address (T12).
   *
   * Declaring it grants nothing and asks nothing at install. It reaches `net.connect` only (not `connectSecure`, UDP or a listener), and only an
   * integration's page: the same field in a site's manifest changes nothing, and `orivon.app.requestGrant` never offers a pattern outside `connect`.
   */
  readonly askConnect?: true
  /**
   * Port ranges to accept inbound connections on, split by who may reach
   * them (ADR-0034). See `BindScopes`.
   */
  readonly listen?: BindScopes
  /**
   * Port ranges on the person's home router the holder may have opened to the internet (`OrivonRouterPort`, ./integration-host.js), and the same
   * ports it may dial from (`ConnectOptions.localPort`, ./net-options.js), so a peer behind another router can meet it. The grammar is `listen`'s:
   * `"*"` is REJECTED, a declared range is required, and privileged ports below 1024 are denied at every tier. The prompt is the high-risk one
   * ("Open port N on your router to the internet"): the router forwards the port to this computer for as long as the holder asks, to whoever dials it.
   * It opens nothing by itself: a holder that listens on the port with `scope: 'network'` still needs `listen.network`, and one that
   * asks for no port opens none.
   *
   * An INTEGRATION's kind only, as its host has the door that opens the port: a site's manifest that declares it is refused when the manifest is read, and
   * `orivon.app.requestGrant` of `tcp.router` is refused to a site, so a site never holds it.
   */
  readonly router?: readonly Pattern[]
}

export interface UdpCapability {
  /**
   * Port ranges to receive datagrams on, split by who may reach them
   * (ADR-0034). Same rules as `TcpCapability.listen`.
   */
  readonly bind?: BindScopes
  /** host:port patterns, same rules as tcp.connect. */
  readonly send?: readonly Pattern[]
}

/**
 * ADR-0034. Two separately declared and granted ways to accept inbound
 * traffic on a port, because the two claims are materially different: one
 * program on this device asking to be reachable by other programs on this
 * SAME device reads nothing like a program asking to be reachable by every
 * device on the network, and the internet if the port is forwarded. A
 * manifest declaring `network` also covers `local` -- the broader grant
 * subsumes the narrower one, so an app never needs both to get the wider
 * reach.
 *
 * At least one of the two must be present; an empty `BindScopes` is
 * rejected as the same ambiguity every other optional list in this file
 * rejects it as. Each list follows `TcpCapability.connect`'s existing port
 * rules: `"*"` is REJECTED, a declared range is required, and privileged
 * ports below 1024 are denied outright at every tier.
 */
export interface BindScopes {
  /**
   * Reachable only by other programs on this same computer -- other
   * Orivon apps included, since nothing here is scoped to one app's own
   * processes. Never reachable from the local network or the internet,
   * whatever the port is forwarded to.
   */
  readonly local?: readonly Pattern[]
  /**
   * Reachable from every device on the local network, and from the
   * internet if the port is forwarded. The distinct, more serious prompt
   * (capability-api.md's open item A9, point 1) names this reach in
   * plain words, the same way `tcp.connect: ["*:*"]` must.
   */
  readonly network?: readonly Pattern[]
}

/**
 * TLS terminated on the trusted side (ADR-0017): the broker performs the
 * handshake, certificate chain validation and hostname verification, using
 * the encryption stack already in the shipped runtime -- no new dependency
 * (Rule 8 unaffected). `net.connectSecure` hands the app back a
 * `SecureTcpSocket`: `net.connect`'s `TcpSocket` shape, carrying plaintext
 * bytes, plus what the handshake established (./handles.js).
 *
 * A SEPARATE GRANT FROM `TcpCapability`, deliberately -- `net.tcp.connect`'s
 * raw path is unaffected by this capability's existence. Two apps that both
 * declare network access can present very differently to the person
 * granting it: "connect to any computer on the internet" (raw TCP) reads as
 * a materially different, scarier claim than "reach any HTTPS website"
 * (this capability), and collapsing them into one grant would either
 * understate the first or overstate the second.
 */
export interface HttpsCapability {
  /**
   * host:port patterns, same syntax as `TcpCapability.connect` -- including
   * `"*:*"` for unlimited HTTPS, which a manifest may legitimately declare
   * (ADR-0017). **The prompt must render this breadth as visibly as
   * `tcp.connect: ["*:*"]` already must** (`open-questions.md` A100): the
   * widest permission in the system must not look identical to a narrow
   * one just because its name sounds tamer.
   *
   * MATCHED AGAINST THE HOSTNAME THE APP ASKED FOR, not the resolved
   * address -- the one deliberate departure from every other pattern list
   * in this file, and it is safe rather than a regression of T12.
   * `tcp.connect` matches on the resolved address because nothing else ties
   * a hostname to who actually answered; here, the broker's own certificate
   * and hostname verification already does that binding cryptographically
   * -- an attacker who controls DNS still cannot present a certificate a
   * trusted root signed for that hostname. Matching on the verified
   * hostname is what lets the grant prompt name the real site the app is
   * talking to (ADR-0017's "the trusted side sees the real hostname, so a
   * grant can name it directly").
   */
  readonly connect?: readonly Pattern[]
}
