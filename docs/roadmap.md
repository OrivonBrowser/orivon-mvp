# Roadmap

Where Orivon is and where it is going. Nothing under "Expected next" or "Later" is a promise or has
a date. A feature is built when a real app, a person, a roadmap item or the success metric calls for
it: the ambition is large and the team is small, so the need is named before anything is built. Its
line moves to [`features.md`](features.md) when it lands.

## Now

What works today is in [`features.md`](features.md), one line per feature, and in
[`planning/compatibility-matrix.md`](planning/compatibility-matrix.md), which says what a ported
app can rely on. [`known-limitations.md`](known-limitations.md) says what each feature does not do.

Orivon is a product in early access. It is a browser to live in and a platform that runs
applications a web page cannot be, and both are in use now.

In progress: links from other programs that open in Orivon. An `orivon:open?u=...` link names a
`.eth` name or an IPFS address and opens it, on Linux, Windows and macOS.

## Expected next

- Integrations. Sites use IPFS, Swarm, Ethereum, names and Web3 Score by standard code (`orivon.use`), the person chooses the providers in `orivon://settings/integrations`, and a site can offer providers of its own, among them network nodes, name resolvers, tunnels, extensions, a dashboard for the new tab, sources that load content Orivon has no code for and, for the wallet, Accounts (a hardware wallet over USB), Cryptos and Address lists, that the person adds with one question. The built-in wallet is built on these codes, and so are payments: a site asks to be paid with `orivon.pay` and the browser shows the routes that can pay it, from a direct transfer to swaps through Uniswap, THORChain and Boltz and the facilitators a site brings.
- Every built-in service leaves core and runs as an integration, so that core holds only the machinery that makes integrations work together: the registry and the person's order, the codes and their routing, the integration host, the name router and the load walk, and the pages that draw what integrations declare. Today the `web3://` protocol and the AI agent run as integrations, the IPFS and Swarm packages (`src/packages/`) hold their pages, and the rest is core code: the IPFS, Swarm, ENS, `.og` and EthFS protocols, the verifier with the Ethereum and Gnosis Chain light clients, the nodes Orivon runs on this computer, the built-in rows of "Load sites from" and the server lists, the Bitcoin, THORChain, Boltz and price nodes, the payment facilitators, the Nym tunnel, the AI model services, the built-in link schemes, search engines, catalogue, Web3 Score provider and extension, and the wallet's built-in Account, Cryptos and Address lists. Next, each moves into its package and runs through the integration host with no privilege an installed integration of its type lacks; a capability one of them needs is added to the host for every integration of that type.
- Signed self-update: the check runs by default, installing always waits for the person's
  "Yes, install", and a manual download path is always offered.
- Orivon Explore as a directory of apps.
- More ported apps.

## Later

- Mobile.
- Cross-device sync.
- Stronger sandboxing of untrusted apps. Today's model is authorisation, not containment.
- Native desktop apps rendered in a tab, such as Bisq (compatibility tier 3).
- Deeper WASI and WebAssembly support inside the layer that runs apps today.
- A library a component links, shared between sites. A library a page loads is kept once on this computer; the one a component links runs from the files of its own site, because the module's hash does not cover the glue that links it.
- Spell-check dictionaries served from `.eth` names.
- Orivon as the system's handler for a file type, so a `.torrent` file opens in an app.
- Windows and macOS code signing with bought certificates.
- Web3 search.
- An agent that acts on what a person asks for, such as "move half my ETH to Monero, privately": it would plan the request as calls to standard codes and payment routes, hold no keys and no network of its own, and show every step where an Account is asked. Nothing of it is built in this build.
- Proxy chains: one tunnel behind another. One tunnel for an installed app, for any website and for the whole browser is built, Nym or your own SOCKS5 address.
- Wallet integrations beyond what this build checks. An installed Account signs every payload type the Wallet System checks, a Bitcoin payment and a message included, and a Crypto can be installed for Ethereum and Nostr only. A coin a site defines is signed on a severe sheet that says Orivon cannot read the request, until the browser can run the site's decoder where the person cannot be told something else. A connected site keeps the Account it was connected with; to change it, the person switches the site off under Connections and picks another the next time it asks, and a site that asks for two codes at once is answered by the default Account; a row on the site's wallet page for the change and a choice of Account for each code wait for a person who needs them.
- Loading from Arweave, torrents and other content-addressed stores than IPFS, Swarm and EthFS by a source Orivon ships. A name already carries an Arweave or magnet record, and it loads when the person has added a source for it in Integrations under Loading; this build ships none.
- DDOC anchored in DNS. A `DDOC=` record on a domain is read as the domain's anchor, and an `ipns://` page is not yet checked against it.
- A reading list, address autofill, and a device chooser for WebUSB.
- Identity export and backup.
- Ideas, not scheduled: a BitTorrent streaming app ([`planning/torrent-app.md`](planning/torrent-app.md)).
- Full nodes such as Bitcoin Core running as sites.

## Non-goals

- No Orivon server in the path of using it. Infrastructure is limited to the endpoint for opt-in statistics and bug reports, and static hosting of first-party app bundles or other helpers to make Web3 easier to be accessible.
- No judged score passed off as a machine-verified one. The indicator keeps what the machine observed apart from what a provider attests, and names the provider behind every judged level.
- No native machine code run for an app. Native modules and child processes run as WebAssembly.
