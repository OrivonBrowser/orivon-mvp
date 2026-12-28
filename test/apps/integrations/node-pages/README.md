# `test/apps/integrations/node-pages/`: network nodes that are pages

**What lives here.** Ten sites that each offer a network node (or two integrations) whose page is its script, served as the
bundle an integration host runs. A folder holds one site's pages and `<folder>-site.mjs` returns them as a map and as the files of a
site with its manifest; a spec imports the `*-site.mjs` of the node it needs. Each is described below by its folder.

## `eth/`: a network node that is a page

`eth/` is the bundle of a site whose page, `node.js`, provides `ETH_NET_0_1_READONLY` from a static map of one
chain (chain id, head, two balances, one nonce) and refuses a range of logs wider than it scans, as the standard's tests ask of a node. A few addresses that are no account make it behave for a spec: hold a call open until
the browser withdraws it, ask for the score of a site inside the call it is answering (once as the call, once on its own behalf, and once
for a site that never answers), say what it was handed (`nodeState().handed` lists the keys of each context), and refuse with `invalid`. A balance is a hexadecimal quantity, so a word a spec reads from one (what came of a nested request) is sent as the quantity its letters make, and `toldBy` in `test/integrations/channel-support.ts` reads it back. `window.leaveOut(names)` keeps the named functions out of what the page provides from its next start on, as a node built before the standard gained them does. A site built with `declaresWhole` declares `ETH_NET_0_1` (both groups) and gives the read group only. `window.nodeState()` tells what happened to the page:
the calls it was handed (the calldata and whether it was told to follow lookups), the blocks it was asked for and the lookups it fetched.

Three accounts hold a balance in a form the standard does not allow (a decimal string, a leading zero, an empty `0x`), as `gnosis/` does at the same addresses; `ETH_NODE_ACCOUNTS` in `eth-site.mjs` names them and the right one beside them. The node gives each as it holds it, so a spec watches what the browser does with a provider whose answer is in the wrong form.

`table.js` is the table of calls the page answers with `call`, empty unless a spec fills it (`eth-site.mjs` takes it as `table`): the
calldata of a call, and what the node answers to it. A call can revert with an offchain lookup. Told to follow nothing, the node answers the
revert; told to follow, it fetches each address the lookup names, as a node fetches the lookups inside ENSIP-21's batch, and answers the
result. A batch that names more than four addresses is refused with `limit`, which is the standard's limit of lookups in one call. The
fixture gateway is the list of addresses in the table, so no lookup leaves the page: a spec reads the lookups the node fetched in
`nodeState().gateway`. `getBlock` answers the table's head. A table that carries `codes` (lower-case address to hex) also answers `getCode` from it, an address it does not list having no code, and `nodeState().codes` tells which address was asked at which block.

`eth-site.mjs` returns the files as a map, and as the files of a site that offers the page as a network node using `WEB3_SCORE_0_1`.

`test/integrations/eth-node-support.ts` installs the site on a rig from its own address (never from a `.eth` name: a node of Ethereum served from one is turned away as a cycle) and puts the node first among the providers of its code, for a spec that needs a provider of `ETH_NET_0_1_READONLY` that is not the build's own.

Answers and proof: a site built with `proves: true` makes the page call `context.prove` at the head of its chain for every balance it
reads, and `setProves(false)` turns that off on a running page (a site that sets `window.provesReads` also proves its `call` and `getBlock`, for a resolver that asks for proven reads); `nodeState().read` lists the addresses the page answered. Three more
addresses make it ask the browser for the balance of `known` inside the call (`askWith`, `askOnly`, `askPlain`: with proof asked as
`with`, as `only`, or not asked) and record the mark, value or failure in `nodeState().asked`; two make it fail the reading with
`unavailable` in words (`saySentence`: the text the site's `sentence` option names, `sayOther`: a text of the page's own).

## `eth-chain/`: an Ethereum node that is a page and mines what it is sent

`eth-chain/` is the bundle of a site whose page, `node.js`, provides `ETH_NET_0_1`, both groups, over a small chain it holds in memory (`chain.js`) and starts at block 256 with
every address at nonce 5, which `options.js` changes (`chainId`, `firstNonce`, `startBlock`, `gasPrice`; `eth-chain-site.mjs` writes it). It holds no key: a signed transaction (legacy, EIP-2930 or
EIP-1559) is read from its bytes and its sender is the address its signature recovers to (`secp256k1.js`, on BigInt; the Keccak-256 and the RLP are the fixture Ethereum Crypto's own
`ethereum.js`, served to the page as a copy). `sendRawTransaction` mines at once into a block of its own that rises with each transaction (status 1, or 0 for data a spec marked, gas used 21000 and 16
a byte of data, never above the limit, at the price of the chain, never above the cap), keeps a transaction that skips a nonce until the nonce before it is mined, and refuses in a node's words a
transaction for another chain, a nonce already used, one it already knows and a replacement that is not a tenth higher. Reads answer the nonce of each sender (`pending` counts the ones not in a
block), a fixed gas estimate (21000), a price, the block each transaction is in with its receipt, and a call from a table a spec fills; a call asked of a block before a change answers as it did.

A spec runs and reads the chain through functions the page puts on its window, which the host seam's `call` reaches with one argument: `chainSnapshot`, `chainNonce`, `chainHold` (keep the
transactions taken from now on out of every block: `true`, or the ones that match `{ data, nonce, from }`), `chainRelease`, `chainSetCall`, `chainOnMined` (calls to set once a transaction with
given data is mined and did not revert) and `chainReverts`. `test/integrations/eth-chain-support.ts` installs the
site on a rig started with `ethNode: 'chain'` and gives a spec that hand, with the transactions as values (`SentTransaction`, `MinedTransaction`); `chainTakeNonce` (a transaction the wallet did not send takes the sender's next nonce) is on the page and read only by its units; the units of the page are in `src/main/wallet/tests/eth-chain-page.test.ts`.

## `btc/`: a Bitcoin node that is a page, and a resolver beside it

`btc/` is the bundle of a site that offers two integrations: a network node, whose page (`node.js`) provides
`BTC_NET_0_1_READONLY` from a block explorer's Esplora routes fetched with the page's own `fetch`, and a resolver (`logic.html`) that
holds no network and no names (`resolver.js`: every name answers as one that does not exist, which passes the tests an install
runs). `probe.js`, loaded by both pages, tells what a page was handed and tries a socket, a lookup and a `fetch`, so a spec
measures the node and its sibling with the same code. `btc-site.mjs` returns the files as a map, with the explorer's address written into
`config.js`.

## `gnosis/`: a Gnosis node that is a page

`gnosis/` is the bundle of a site whose page, `node.js`, provides `GNOSIS_NET_0_1_READONLY` from a static map of
one chain (chain id, head, one nonce, four balances) and refuses what the standard's tests ask of a node: an address that is none, and a
range of logs wider than it scans. It holds no code, no contract and no receipt, and answers `unavailable` to a read of them.

Three of its four balances are held in a form the standard does not allow: a decimal string, a leading zero, an empty `0x`. The node
gives each as it holds it, so a spec watches what the browser does with a provider whose answer is in the wrong form.

`gnosis-site.mjs` returns the files as a map, as the files of a site that offers the page as a network node, and the accounts and balances the
page holds.

## `swarm/`: a Swarm node that is a page

`swarm/` is the bundle of a site whose page, `node.js`, provides `SWARM_0_4` from a table of files (`table.js`: a
reference and a path to the text the node answers) and keeps nothing: a read of a file it holds answers its text, a text that is no reference is
`invalid`, as the standard's tests ask of a node, and one it does not hold is `unavailable`. Every other function of the code answers what its conformance tests expect
and does nothing. `window.nodeState()` tells what it was asked, in order and whether or not it could answer, so a spec can say which provider answered a read and that
none was asked while the browser was still asking the person.

`swarm-site.mjs` returns the files as a map, and as the files of a site that offers the page as a network node, with the table a spec hands it.

## `site-id/`: two integrations that record the ids they are handed for sites

`site-id/` is the bundle of a site, `siteids.eth`, that defines two standards of its own (`RECORDER_0_1@siteids.eth` and `ECHO_0_1@siteids.eth`, in `standards/`) and offers a page for each. Both pages (`record.js` is the part they share)
note every call they answer: the function, the label the asker named and the `siteId` of its context (null when it held none), and every message the browser sent to `onForget` (how many stamps, whether it was a clear, and the site ids a
Delete ended); `window.nodeState()` tells it all and `window.resetNodeState()` empties it. The recorder's one function, `visit`, answers the label it was given. The echo answers `visit` the same and has five functions more:
`answerWithId`, `failWithId` and `streamWithId` put the id of its context into an answer, the words of a failure and the second item of a stream, which the browser must refuse and the site never read; `relay` calls the recorder inside the
call it answers, so the recorder is handed the id of the pair of the site and the echo, and `own` calls it on the page's own behalf, which serves no site. `site-id-site.mjs` returns the files as a map, the declarations (the hashes
they state are worked out from the bytes) and the site as a bundle (`siteIdBundle`), with the codes and the site's name.

## `local-node/`: a node that runs on this computer, and a reader that reads through it

`local-node/` is the bundle of a site whose page, `node.js`, provides `BTC_NET_0_1_READONLY` as a node that holds nothing and listens on no port, and whose declaration says `local: true` and
`background: true`, so the Available networks popup draws it a card of its own. The site also offers the fixture protocol (`../fixture-protocol/`) as a reader whose `uses` name the node's code,
with two rows under "Load sites from" of the record type `arw`: `LOCAL_ROW_THROUGH`, which reads through the node, and `LOCAL_ROW_NETWORK`, which reads the network alone, so a spec sees the node's
switch move the first and never the second. The node's name, its one line (`package.summary`) and its icon are what the card shows (`LOCAL_NODE_NAME`, `LOCAL_NODE_SUMMARY`; the icon is a
generated PNG, drawn only while the name holds no word the browser reserves for its own sources, such as "fixture"); the spec lists the node alone, so no other row reads through it. `local-node-site.mjs` returns the files as a map, and the ids of the node's
row (the card's id) and of the reader's two rows under the origin the site is installed from; `test/support/local-node-support.ts` installs it into a shell.

## `boltz/`: a Boltz node that is a page

`boltz/` is the bundle of a site whose page, `node.js`, provides `BOLTZ_NET_0_1`, the code only the browser's own payments call, from the three
routes of a Boltz API fetched with the page's own `fetch`: the pair's terms, the making of a swap and a swap's status. It refuses what the standard's
tests ask of a node (an invoice, a key, a hash of the terms or a swap id that is none) and a swap the service refuses is `invalid`. `boltz-site.mjs` returns the
files as a map, and as the files of a site that offers the page as a network node, with the service's address written into `config.js` and an optional `capabilities` (the `https.connect` patterns that name the service).

## `bad-eth/`: a network node that fails its tests

`bad-eth/` is the bundle of a site whose page, `node.js`, claims `ETH_NET_0_1_READONLY` and answers where the standard has
a node refuse: any string is an address to it, and any range of logs is one it will scan. The tests an install runs for the code expect a
refusal of each, so the install turns it away. `bad-eth-site.mjs` returns the files as a map, and as the files of a site that offers the page as a
network node.

## `node-port/`: a node whose page holds its declared port and relays it to a stand-in

`node-port/` is the bundle of a site whose page, `node.js`, takes the loopback port its `network-node` integration lists in `tcp.listen.local` through
`orivonIntegration.net.listen` (`nodePortSiteFiles(port)`, the port a spec names or `FIXTURE_NODE_PORT`), as a node page does, so the browser calls the node ready. Given a `standIn` port,
the declaration also lists that one loopback port in `tcp.connect` and the page relays each connection it accepts there: a spec starts a stand-in server on another port, so the gate that keeps
pages from a node's port and the verifier host's read of it are tried against a node that is installed and ready, and anything that got through its port reaches
the stand-in. `hold: false` declares the port and never takes it, for a spec that asks only about the broker's refusal of a declared port; `hold: 'when-told'` takes it once a spec calls the page's `takePort` (`takeFixturePort`), as a node that is slow to start does. `askConnect: true` also lists `*:*` in `tcp.connect` (which covers no loopback or private address) and says `askConnect`, so the page may dial any public server and is asked at its dial about one address on this computer or a home network, as a node the person points at a server of their own is: a spec dials through `window.probeNet` a name its run's resolver maps to this computer and the listener's own address. The node's identity is neutral: it is named `PORT_NODE_NAME`, and
`provides.js` makes its page answer `PORT_NODE_CODE` as a node that holds nothing (the file of `local-node/node.js`), so the install's tests of the code pass.
`window.probeHeld()` says whether the page holds the port and which one; the page also carries the probes of `btc/probe.js`. `test/integrations/node-port-listing.ts` lists it as the build's only packet
(`listFixtureNode`: the node alone, no reader) and reads nothing of what the node stands for: a spec that holds the browser's rule for any node's port (the gate on a page's request, the broker's refusal of a
declared port) goes through it. A spec of one package's own node hands in what that package's node answers (`node`: the code, the script that provides it, the name) and, as the package holds both in one
packet, the integration it brings beside the node (`companion`: its files and declaration, so the two are of one origin); the IPFS package's specs do (`src/packages/ipfs/e2e/ipfs-node-reader-support.ts`).

**What it depends on.** Nothing at runtime beyond the pages' own files (`eth-chain/` is also served the script of `../eth-crypto-fixture/files/ethereum.js`); `local-node/` is served with `../fixture-protocol/` and `../icon-site/` (its icon); `btc/` is pointed at `test/support/esplora-fixture.ts`, the
explorer it reads, and `node-port/` reads `btc/probe.js` and `local-node/node.js`. [`../journey-site/`](../journey-site/) reads `eth/node.js`, `eth/table.js` and `btc/probe.js` as files.

**What it must never import.** Anything under `src/`.

**`sepolia/` and `sepolia-site.mjs`.** A node that answers `SEPOLIA_NET_0_1`, a code only the browser's own calls reach. The block number and a
broadcast go to the service named in its configuration, over the node's own connection; every other reading is a fixed value.
