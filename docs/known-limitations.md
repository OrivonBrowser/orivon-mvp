# Known limitations

What Orivon does not do yet, or does in a way worth knowing before you rely on it. Each one is a
boundary of Orivon today, written down so you meet it here rather than in use. None is a bug.

## Network privacy

- **Peers see your IP address unless you route the app.** An app, a website or the whole browser can
  go through a tunnel: one Orivon ships or you installed (Nym is the default), or your own SOCKS5 address, such as a Tor
  client's (Settings > Tunnels; an app's card in Apps; the tunnel button of a site or app in the
  address bar). Anything with no tunnel of its own, while the whole browser is not on one, connects from
  your real address, so a peer-to-peer app you have not routed shows it. A routed app resolves no
  name on this computer, cannot listen on your network and cannot look up an address by name. A
  Nym tunnel carries about 30 to 45 KB a second for each connection, with about a second of delay
  per round trip, so it suits what is private more than what is fast. Orivon's own requests (the update check,
  usage statistics you chose, search suggestions) and the local IPFS and Swarm nodes follow the
  tunnel only while "Send all of Orivon's traffic through the tunnel" is on. When a system proxy is set,
  an app that is not routed gets no `orivon.net` sockets and no name lookups, rather than going
  around it. [`architecture/egress.md`](architecture/egress.md) lists every path to the network
  and how each takes the tunnel.
- **A page from a server under a name such as `alice@place`, which an integration can bring, is not protected on its way.** No authority signs certificates for such names, so it comes over plain http and is marked
  "Not secure": the network can read and change it, a WebSocket to its own server does not open, and the web features that need a secure page are off. A link to such a name in a page is
  written with its host (`http://alice--place.example/` for a resolver of `.example`), since a URL reads `alice@place` as a user name. A name whose two parts are over 61 characters together does not open.
- **Behind a proxy Orivon copies, `.eth` names and other Web3 addresses open and ordinary sites still go through the proxy; behind
  any other setting a bridge on this computer carries every connection.** A name the verifier serves is answered on this
  computer, and a proxy that carried it would learn the name and could answer it with a page of its own. A tunnel keeps them out
  too. Behind a manual proxy in GNOME's settings (and in the desktops that share them: Unity,
  Cinnamon, Pantheon, Deepin, UKUI, COSMIC), in KDE's (read from the `kioslaverc` Chromium reads), in Windows' or in macOS's, Orivon copies the proxy's
  servers and exceptions into the sessions that follow the system, with the names it serves added to the exceptions, so they open and ordinary sites still go through the
  proxy. The copy is made only when a session of Orivon's own, set to it, answers as Chromium does for the same
  addresses; a proxy turned on, off or moved is followed within a few seconds, and an edit of the exceptions alone
  within thirty. Behind a proxy script the settings name (GNOME's, KDE's, Windows' or macOS's) or that `auto_proxy` names in the
  environment (on a desktop Chromium reads no proxy settings of its own for), Orivon fetches the script, wraps it
  so that the names it serves always go direct while every other name gets the script's own answer, and gives the sessions the
  wrapped copy under the same check. A name written with a dot at the end (`name.eth.`) is not found behind a copied proxy or script,
  and is refused behind the bridge. Windows has "Automatically detect settings" ticked in a new installation, and the names open there while
  detection finds no script: Orivon asks Chromium which proxy it would use for two ordinary addresses, and detection counts as finding
  none while both answers are DIRECT, taken after the settings were last read and no more than ten seconds ago. Another answer means
  detection found a script, and the bridge carries the sessions; a missing or late one is waited for. A script that sends only some
  sites to a proxy answers DIRECT for those two, so Orivon also searches for the script itself and copies what it finds: where its search
  cannot find a script your computer does find, the sites that script would proxy are reached directly. Windows' registry tools blocked by policy are read through PowerShell instead. What that leaves open: a hostile network
  that serves a detection script answering DIRECT for every address is never noticed, and the script sees the names; each session runs
  its own detection, so between two samples a session may already have found a script the probe has not seen. A name asked for over plain `http:` is refused whatever the proxy is,
  except the developer names of a run that serves them. The settings are read every thirty seconds, and at once when Chromium's
  answer for an ordinary address changes: for the time between a script being turned on and that read, a session still on the system's own is asked,
  and the script then runs with the name. A copy follows the system by polling, not as it
  happens: for about two seconds after a proxy is turned on, ordinary traffic keeps the old setting, and the names are
  refused meanwhile.

  Where the settings cannot be read or copied exactly, or the check disagrees, the sessions are pointed at the bridge: a listener on
  this computer that answers only to a secret of its own. That is a script that cannot be fetched (not at an `http:` or `https:`
  address, over a megabyte, not answering) and one that answers differently at every question, by the clock or at random; KDE's
  reversed exceptions; settings Orivon cannot read; a proxy set only by environment variables on Linux, which includes GNOME's or KDE's settings giving no
  proxy while the environment names one; and automatic detection that found a script Orivon could not find the same way (it looks where Chromium looks: the DHCP answer on Windows, and `wpad` under the computer's DNS search domains) or whose copy answers differently from the computer's own. The bridge opens a name on the integration path through the name chain and asks your proxy about the address the chain gave, never about the name, except for a name
  the person's order sends to the engine, which Chromium would hand to your proxy too. Any other site goes the way the computer's own setting gives for that address: Orivon asks
  the system which proxy it uses for the site's address, then goes straight to an address Chromium's resolver gave, or through that proxy,
  handed the name as Chromium would hand it. A straight connection is made only to a public address, except to a site the computer treats
  as local: a name of one label, an address typed in full, or a site the system sends outside its proxy while it uses one for ordinary
  sites. What the bridge costs: no HTTP/3 (QUIC) to any site, because a proxy carries TCP only; Chromium opens at most 32
  connections at once through one proxy, so a page that opens very many at the same time waits where it would not have; and Orivon's
  main process carries the bytes of every site, so a large download uses more of its memory and processor than Chromium's own
  connection would. The bridge looks up nothing by name for a site that goes through a proxy; a site sent straight is looked up as the
  computer's own setting says, by Chromium's resolver.

  **A proxy that asks the bridge for a sign-in cannot be used with it.** Orivon passes no sign-in on and has none of its own: when the
  proxy answers a connection with 407, every session goes back to the system's own setting at once, so ordinary sites work with
  Chromium's own sign-in, and a name the verifier serves cannot open there: the tab says this network's proxy needs a sign-in Orivon
  cannot pass on. To open the names, give the proxy a manual setting that lists `*.eth` and the other suffixes Orivon serves among
  its exceptions (the hosts that bypass it), or turn a tunnel on. The bridge is tried again when the setting changes, and for the same
  setting ten minutes after a sign-in stopped it (a proxy that remembers you after you signed in through a tab then carries it, and one that
  asks again stops it for another ten minutes). Each of those tries puts every session on the bridge until the proxy's first refusal sends them back, so
  every page that starts loading in that moment fails, and the tab says why. A proxy that asks for NTLM or Negotiate (a company's single sign-on) never
  remembers you, so it is not tried again: the browser stays on your computer's own handling of it until the computer's setting changes.

  **A name that a name resolver answers with an address is still named to the computer's proxy.** The address is reached over the computer's own
  network path like any site's, so through a proxy the proxy sees the address it is asked to connect to and, in the TLS server name or the plain
  http `Host` header, the name; it never resolves the name. A proxy that inspects or logs either learns the name on every visit, behind the bridge and
  behind a copy of the setting alike. A tunnel keeps it out. Orivon does not refuse such an answer behind a proxy: that would close it at the
  cost of every address-answered name behind one, so it stays open (*provisional*) until a person says they would rather have the refusal. What would settle it is the owner's call on how
  they would ask for it: a Settings switch, off by default, or the refusal for everyone.
- **A page can make this computer's resolver see a name from a domain your name resolvers serve.** A page that starts a peer connection and
  names a STUN or TURN server under such a domain (a Web3site that names `stun.example.eth`, say) makes the browser's network service look the
  name up on this computer, outside your proxy setting and outside Orivon's name front, and the STUN request leaves over UDP from this
  computer's address. The page's author chose the name, as the author of any page chooses the names it asks its own server for. It is the only way known
  for a page served through your integrations to make this computer's resolver see a name of its own domain. Closing it would take peer-to-peer
  media away from Web3sites, since the browser would let their WebRTC use only a relay on port 443 or 80, so it stays open until the owner
  decides which matters more. A tunnel for the page keeps the lookup out of this computer's resolver.
- **Behind a proxy, the proxy looks up the names you open, unless you turn on "Look up site addresses in Orivon, not in your
  proxy" (Settings > Privacy and network, off by default).** The proxy then learns each site's name when a secure connection starts,
  and finds the address with its own DNS. With the setting on, Orivon looks the name up itself over HTTPS with your Secure DNS
  provider (Quad9 when Secure DNS is off or automatic), through the proxy, and asks the proxy to connect to the address; this computer's
  own DNS is never asked for those names, whoever asks: a page, its icon, the address check of an embedded page, a page an integration
  reads, or the install of an app and the files it fetches. The checks use the same lookup the connection uses, and the connection that follows is made by
  name to Orivon's own listener and not to your proxy. What that costs: names only your proxy can find, such as a company's internal sites, do
  not open unless they are among your system's proxy exceptions; a proxy that asks you to sign in does not work; a proxy that is on a
  port an anonymity network uses is refused (do not use it with Tor); Chromium's own DNS is held at this computer's DNS while it
  runs, so Secure DNS (a Cloudflare-only or Quad9-only choice too) stops covering the hosts the system sends outside the proxy; it is not held while detection is all there is and it finds no proxy; calls and other peer-to-peer connections in sites go
  through the proxy and may not connect, and a page that is open when a proxy turns on is loaded again so that no call it began
  before keeps your address; sites the system sends outside the proxy, and a proxy script your system uses, are still
  looked up on this computer; for about two seconds after a proxy is turned on the sessions still follow the system.
- **A name under a domain no DNS serves is looked up like any name until a proxy has opened one.** Orivon holds no rule for any such domain
  (`.onion`, which a Tor proxy such as TorSocks opens, is the one you meet); it learns a domain is your proxy's when a tab on Your proxy, or
  on the tunnel you installed, opens a name under it (Name resolution lists it, found automatically). Until then, and again after you forget
  it there, the same name opened in a tab on another route goes to that route's resolver: the internet's DNS or your Secure DNS provider
  with no tunnel, Nym's resolver on a Nym tunnel, the proxy your system names behind a system proxy. That resolver learns the name and cannot
  answer it, or answers with an address of its own. Nothing moves a tab to your proxy to avoid it, so put the tab on the proxy before you
  open such a name for the first time. Once the domain is found, no other route looks its names up: the tab stops before any lookup and
  the sheet says where the name opens. Two things stay open. A domain found while the browser runs has no rule at launch until the next
  start, which the stop in each tab covers meanwhile. A domain has one proxy, the first to open a name under it, so a second proxy that resolves
  the same domain cannot hold it too. A name typed with no scheme opens over http when no public DNS serves it and no integration answers it, since few
  sites under such a domain hold a public certificate, and the https upgrade skips a found domain; a site that serves https redirects there itself.
  With "Always use secure connections" on, the first visit to such a name before its domain is found is upgraded to https, and where the site serves
  none the page that fails to load offers Continue: choose it and the page opens over http through your proxy, and the domain is found. A name only
  your local network answers (`wiki.corp`) typed with no scheme opens over http too.
- **A page loaded through your proxy can fill the list of found domains.** A page in a tab on your proxy can send its main frame (a
  redirect, a script, a link you click) to names under any domain, and each one the proxy really answers is recorded, up to 64. Orivon
  asks nothing of where the move came from, which would stop a domain being found by a link you click. A proxy that answers every name it
  is asked could therefore fill the list with domains nobody meant, and a new domain is then not recorded until you forget some in Name
  resolution. A domain DNS serves is never recorded, so no proxy can take a name DNS answers.
- **An app cannot learn which domains your proxy resolves.** A refusal an app sees (a tunnel's refusal, Chromium's resolver for a direct dial,
  a routed app's `orivon.net` on a route that is not your proxy's, an app's third-party `https` and its web context) reads as a name that
  does not resolve, so an app on no route learns nothing of the domains found for your proxy. Orivon's own surfaces (the sheet over a tab,
  a refused request of its own, Name resolution) say where such a name opens.
- **A local IPFS or Swarm node can look up a name under a found domain.** A peer that advertises such a name in its address has it looked up
  by the node's own resolver (this computer's, a DNS-over-HTTPS endpoint, or the node's tunnel): Orivon does not tell the node which
  domains are found, as it tells the verifier, so it cannot stop that lookup.
- **A site your proxy could not connect to is named as the site only for the answers that name it.** The sheet over a tab on your proxy
  says the site refused the connection, or that the tunnel could not reach it, for the SOCKS5 answers that say so (connection refused,
  network or host unreachable, time to reach it ran out). Any other answer keeps the tunnel's words: the proxy's own failure or rules,
  and the extended replies Tor adds (0xF0 to 0xF7), which carry no name in the SOCKS5 library Orivon uses. What a proxy answered is kept
  for half a minute by the site's host and port, not by tab or session, and for 256 sites at most, so a second tab that fails on the same
  site in that time reads the same answer.
- **Behind a proxy, the IPFS and Swarm nodes reach what the proxy lets through.** They connect through the proxy your system names, each
  connection the way its settings or its script say. A proxy that carries secure websites alone (port 443, as many company
  proxies do) leaves the IPFS node its lookup servers and the servers that hold a site, and no peers; the Swarm node
  needs peers on other ports, so `bzz://` pages do not open there, nor on any other network that lets out only web traffic: the page says that no peer answered. The nodes look names up by DNS-over-HTTPS at the servers Orivon ships and ask the proxy to
  connect to the address, so a proxy that blocks those services, or any connection made by address, leaves the IPFS node with nobody to ask, and the
  page offers public gateways. The servers an integration names one by one in what it declares, the Ethereum servers and the public gateways Orivon ships among
  them, are asked of the proxy by name; an Ethereum server of your own is not, so behind such a proxy it does not answer. For about two seconds after a proxy is turned on, a node keeps the connections it had; for a script that sends ordinary sites direct, for thirty at most.
  An installed app that is not on a tunnel opens no connection behind a proxy and is reached from no other device; it still serves and shows a page of its own on this computer.
- **A proxy that asks for a sign-in is asked about at each start, and the nodes cannot give every kind.** Orivon keeps a proxy's username
  and password in memory until it closes, and offers to save neither. The IPFS and Swarm nodes answer the kinds called Basic and Digest
  to an HTTP or HTTPS proxy. Behind a proxy that takes a Windows account (NTLM or Kerberos), the browser signs in, by itself on Windows, so
  websites open; the nodes cannot, so an IPFS page offers public gateways and a `bzz://` page does not open. The bridge and "Look up site
  addresses in Orivon, not in your proxy" give a proxy no sign-in (below).
- **The default secure DNS tells Quad9 the names you open.** Orivon looks site names up at Quad9
  over HTTPS, so the network you are on no longer sees them, and Quad9 does. When Quad9 cannot be
  reached the lookup goes to this computer's own DNS, so a network that blocks Quad9 still loads
  pages, and its owner sees the names again. On a network with only IPv6 that translates IPv4
  (NAT64), the default asks this computer's own DNS, and choosing Quad9 or Cloudflare alone opens
  no IPv4-only site there. Settings > Privacy picks another provider or turns it
  off. Sites you send through a tunnel are never looked up here, and `.eth` names are resolved
  apart from it.
- **The wallet's balance and coin reads tell their servers your addresses.** The Bitcoin reads go to
  mempool.space, then blockstream.info (twenty indexes of each chain of the main account, and every
  transaction asked about), and the Ethereum reads to your Ethereum node, through the tunnel only while
  "Use tunnel to run network nodes" is on. A Lightning-only link cannot be paid, and `window.ethereum`
  serves only the one chain the wallet's Ethereum reads are on: a site cannot switch it (error 4902).
- **`window.ethereum` answers less than a full node does.** `eth_getBlockReceipts` and `eth_blobBaseFee` are refused (error 4200). A block asked for with its transactions in full is refused
  (error -32005) when it is larger than one answer carries, as many busy mainnet blocks are; the hashes are always answered. A block has no `size` or `totalDifficulty`. The light client sees no
  mempool, so a pending transaction is answered only to the site it was sent for. A filter of pending transactions stays empty, and a filter not read for five minutes is forgotten.
- **Automatic port forwarding is only for a site you publish.** The browser asks your router (UPnP or
  NAT-PMP) for one port, after you say yes to publishing a site from this computer, and no app can ask
  for one: behind NAT an app listening for peers is reachable only through a port you forward yourself.
  A router that offers neither, one behind another router, and a computer whose traffic all goes through
  the tunnel are not reachable this way, and the browser tells you so; a relay you name, or a pinning
  service, is the other way in.
- **No local peer discovery.** The manifest grammar has no multicast bind.
- **Text typed in the address bar that is not an address is searched on the Web3 or on the Web2.**
  The address bar's Web3 / Web2 button switches between them, and Settings > Search picks each
  engine. The Web3 search opens Orivon Search (`search.orivon.eth`) with the text in its address,
  `?q=` and the words. Orivon answers that address itself, from the site's files, and the servers it
  reads them from are asked for content identifiers alone, so opening the search sends the text to
  nobody. The page searches on this computer, in an index it reads from IPFS in pieces, so those servers
  can tell which pieces a search needed. The page sends usage
  statistics, the words you search among them, to `search-api.orivonstack.com` if you accepted Orivon's
  telemetry, whose question says so; otherwise it asks you first, and sends none before you say yes. A switch on
  the page turns them off, and its own notes say what they hold. Explore, the other Web3 engine Orivon
  ships, takes the text after a `#`. The Web2 search goes to an engine on the
  web: DuckDuckGo by default, a short list or your own address in Settings. Suggestions from the
  Web2 engine as you type are off by default; switched on, each pause in typing sends the text,
  and a private window never sends it. The Web3 search gives no suggestions.
- **Spell-check dictionaries are downloaded from Google's dictionary host, `redirector.gvt1.com`.**
  The download happens once per language, while spell checking is on (Settings, on by default): when
  you first type in a page, or once the first web page is whole and no tab has been loading for 10 s.
  The request names a language and nothing else. macOS checks spelling with its own dictionaries.

## What `.eth` and IPFS reveal

Opening a `.eth` name or an `ipfs://` address is verified on your machine, and it still asks
servers for data. None of them is trusted to be right; each of them sees what it is asked.

- **The light client contacts Ethereum servers while `.eth` names are in use.** It starts when a
  `.eth` address is typed or opened and stops about ten minutes after the last one. It also runs
  once, two minutes after launch, when its newest checkpoint is more than seven days old. It
  follows the chain through `ethereum-beacon-api.publicnode.com` (`lodestar-mainnet.chainsafe.io` for a request that one refuses, fails or stops part way. While the
  first gives nothing at all, a block up to 15 minutes old is read from the second, so an answer may be that far out of
  date, and the Helios row and the bug report say how old; past 15 minutes no `.eth` name loads. While a wallet's test network (Sepolia or Hoodi) is
  being read too, the older block is not accepted, since both run one copy of Helios with one clock. On a network that stops every
  foreign connection after some 16 kB, as some countries do, none loads at all, and the row of the
  Ethereum light client in Available networks says that a VPN or a tunnel is the way) and four RPCs
  (`eth.rpc.blxrbdn.com`, `ethereum-rpc.publicnode.com`, `api.zan.top`, `ethereum-json-rpc.stakely.io`), with two more for
  the history of a `.og` name (`public-eth.nownodes.io`, `eth.api.pocket.network`), or through the servers you name in Settings > Web3. When the checkpoint it came with and the
  one it stored are both over 14 days old (or the beacon server answers 404 to the bootstrap of the one in use), it first asks `ethereum-beacon-api.publicnode.com`,
  `lodestar-mainnet.chainsafe.io` and `mainnet-checkpoint-sync.stakely.io` for a fresh one and uses it only if two give
  the same answer and none differs; if two cannot be reached, no `.eth` name loads until a newer release is installed
  or they answer. It also needs a beacon server that serves the light client's bootstrap.
- **One Orivon at a time keeps files in IPFS.** The IPFS node has one fixed port on this computer. A second Orivon that is open with the first reads IPFS as usual, and refuses to keep, announce or name
  anything (`another Orivon or program has the IPFS node's port`) until the first is closed and it is started again.
- **Opening a name tells those RPCs the name.** The IPFS gateways (`ipfs.orbitor.dev`,
  `ipfs.filebase.io`, `trustless-gateway.link`) learn the content you fetch, and for some names
  `name.web3.storage`, a DNS-over-HTTPS resolver (`cloudflare-dns.com`, `dns.google`) or a server
  the name's own resolver chooses learns the name. Settings > Web3 lists them all.
- **A `.og` name may open here differently from og.limo.** A record counts only when the name's present holder could have
  written it, so a name sold since its last write opens nothing here until its new holder writes it. A wrapped name with no
  record on Ethereum is asked of og.limo (`OG.LIMO websites`): og.limo then sees the name and your address, its answer is not
  proven, and it is not asked from a tunnel's tab. A sub-name is never asked of og.limo.
- **Orivon's own reads of those servers follow your name resolvers.** The gateways, Ethereum servers and DNS-over-HTTPS servers named
  above are found by name, so a name resolver you placed above Orivon (the built-in engine) for the top-level domain of one (`.dev`, `.io`, `.link`, or every
  other name) decides it for the verifier as it does for a page: the resolver's address is used, and a name it does not answer goes
  to the built-in engine when Orivon is on in the group. With Orivon off in that group the chain stops there, and so do the reads of the servers
  under it: `.eth` and IPFS names stop opening until Orivon is on again or a resolver answers them. The verifier never looks such a name up on
  this computer's resolver, and while no front is on its road (a start that names a proxy of its own, a setting Orivon could not copy
  and could not bridge) it refuses such a server rather than ask the computer's setting. The same resolver decides the names integrations and apps connect to: under a domain it was
  placed above, a connection goes where the resolver says, or to the built-in engine's answer. The resolver's own server is found by the built-in engine, so with Orivon off in that group it must be written as an address. An app you sent through a proxy or a tunnel cannot connect by such a name,
  and behind a proxy an integration cannot connect to a name the resolver gave an address for.
- **Servers you name are told the names, and the file keeps their keys.** With Your own servers
  chosen in Settings > Web3, only your servers are asked for what you fill in (a list or a
  beacon server you leave empty keeps Orivon's server for it), and when they fail `.eth` names
  wait: Orivon's servers are not asked in their place. A key in an address you typed is stored in your
  settings file as typed, since the file is not encrypted; Orivon hides it wherever it shows or
  records it, a private window held to a tunnel starts without your addresses, and an address on your
  home network over `http` sends its key in the clear on that network.
- **Slow content has a limit.** A `.eth` or content-addressed page whose content gives nothing for 45 s, or is still
  arriving after 135 s (longer through a tunnel), ends on an error page. A tab's page then loads again three times and
  stops; Try again starts anew.
- **Servers can withhold, not lie.** A server can refuse to answer or answer slowly. It cannot
  hand you a wrong name record or a wrong byte without the check failing. The light client's root
  of trust is a chain checkpoint shipped with each release, or one fetched at run time that two of three servers
  named (`ADR-0092`, `ADR-0121`).
- The Ethereum light client is switched in its row of the Helios package; with it off and no other Ethereum node on, no `.eth` name loads.

## Apps

- **On a first visit, an app's own code starts before you answer its prompt.** Anything it asks
  for in that moment is refused; once you accept, the tab reloads and every later visit starts
  with the grant already held.
- **Only WebHID reaches a USB device.** WebUSB and Web Serial stay refused for every page. An app
  that needs them has no route to its hardware.
- **A device is asked about again when its identity changes.** An approval is kept for a device's
  vendor id, product id, serial number and name together, so a device that reappears with another
  product id (after unlocking, or after a firmware step) is asked once more.
- **Two units of one model with no serial number are one device.** An approval names a device by
  vendor id, product id, serial number and name, so two identical keys that report no serial number
  share it: approving one approves the other.
- **A website you hand a file to can write to it.** A file you open, drop or paste on a page can be
  written back without a question, and a page that kept the handle can read and write it again on a
  later visit. Chromium's check for this cannot ask you. Folders are refused
  ([ADR-0024](decisions/ADR-0024-the-permission-gate-allows-one-chosen-file.md)).
- **Native code runs only as WebAssembly.** A Node addon loads through its WebAssembly build and a
  spawned program is a WASI program from the app's own files. An app that needs a native binary
  or a program installed on your system is refused, by name.

## Packages

- **On macOS a link that starts Orivon can be lost** when an update was still waiting from an
  interrupted run: that start is used by the update. Open the link again.
- **The Windows installer is not signed with a bought certificate.** SmartScreen warns on first
  run (**More info**, then **Run anyway**). The macOS apps in a release's dmgs are signed with an Apple
  Developer ID and notarized, so they open without a refusal; a package built from source with
  `npm run package:mac` is signed ad hoc, and its first open is refused until you choose **Open
  Anyway** in **System Settings > Privacy & Security**.
  [`development/packaging.md`](development/packaging.md) has the detail. Linux
  packages are not signed on any distribution. The Microsoft Store package is signed by the Store and
  never warned; an install from it is updated by the Store and looks for no update itself.
- **The Linux one-line install and the AppImage run without Chromium's sandbox where a program may not make a user
  namespace** (Ubuntu 24.04 does this unless told otherwise), or where the `unshare` program is missing: their launch script
  then adds `--no-sandbox`, because neither can hold a setuid-root sandbox helper. A web page that exploits a fault in the
  browser could then reach your files. The installer says so, and so does a bar at the top of every window, until you
  dismiss it for that run. The `.deb` keeps the sandbox on there.

## Usage statistics

- **Nothing is measured or sent until you choose.** Usage statistics are a choice between two
  buttons, neither preselected; the exact text that would be sent is shown beside them. A private
  window neither measures nor sends.
- **Statistics and bug reports go to a small endpoint we run.** It is the one Orivon server a
  person can reach, it is used only after an explicit choice or a click on Send, and it is not in
  the path of using any app.
