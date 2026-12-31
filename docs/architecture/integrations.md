# Integrations: the declaration

A Web3site is any site; a person never installs one. An **integration** is a piece a Web3site ships
that the browser uses for everything it does, for one **type**, and it is the only thing a person
installs. A site names the integrations it carries in its manifest, so the browser can offer them
and a person can add them with one click.

The types are defined in [`src/contracts/integrations.ts`](../../src/contracts/integrations.ts), with the Account
type and its document in [`account-descriptors.ts`](../../src/contracts/account-descriptors.ts), the protocol type in
[`integration-protocols.ts`](../../src/contracts/integration-protocols.ts), the search type in
[`integration-search.ts`](../../src/contracts/integration-search.ts) and a wallet's other types in
[`wallet-integrations.ts`](../../src/contracts/wallet-integrations.ts); the
manifest fields that carry them are in [`src/contracts/manifest.ts`](../../src/contracts/manifest.ts).
Those files transcribe this page; where they disagree, this page wins ([`src/contracts/README.md`](../../src/contracts/README.md), section Source of truth).

## What a manifest may declare

Four optional top-level fields. A browser that predates them ignores them and logs a warning naming
each, as it does for any unknown top-level field ([`capability-api.md`](capability-api.md), section
Manifest). Declaring anything here grants nothing and installs nothing.

| Field | What it holds |
|---|---|
| `integrations` | The integrations the site carries: at most 16 entries, each told apart by `type` |
| `package` | How the package this site offers is described to a person: `summary`, `description`, `picture`, `gui`, `guiHost` and `homepage`, each optional (section Packages) |
| `standards` | Standard codes the site expects to ask for through `orivon.use`, so the browser can show them before the first call. At most 16, each with the grammar `orivon.use` checks (`NAME_MAJOR_MINOR[_PROFILE][@definer]`). Each is still asked for when `orivon.use` runs |
| `widgets` | Small views the site offers a dashboard to place: at most 8, each `{ id, name, entry, minWidth?, minHeight? }`. A widget is part of the Dashboard type, so any site may offer one |

A bound holds as follows. An entry past a per-entry bound (an `id` or a `name` too long, in an
integration or a widget) is skipped and logged, as an entry of an unknown type is, and the rest
load. More entries than a field allows makes the browser ignore that whole field and log it. The
widget `name` has the same 60-character bound as an integration's.

```jsonc
{
  "integrations": [
    {
      "type": "network-node",
      "id": "bitcoin-node",
      "name": "Bitcoin node",
      "hosting": "component",
      "module": "node.wasm",
      "hash": "9f2c...e1",            // SHA-256 of node.wasm, 64 lower-case hex digits
      "codes": ["BTC_NET_0_1", "BTC_PRICE_0_1"],
      "local": true,
      "runner": "runner.html",        // a page that lets the person run and tune the node
      "uses": [
        { "code": "NAMES_0_1", "optional": true, "why": "Find peers by their names." }
      ],
      "onTheFly": true
    }
  ],
  "standards": ["BTC_NET_0_1"],
  "widgets": [{ "id": "price", "name": "Bitcoin price", "entry": "widgets/price.html", "minWidth": 200 }]
}
```

### Every integration

| Field | Meaning |
|---|---|
| `type` | One of the eighteen below. A browser that does not know a type skips that entry and loads the rest |
| `id` | Lower-case letters, digits and hyphens, starting with a letter, 40 characters at most, unique in the manifest. It names the entry in the grants it holds and in the person's order of preference. A library's shared id is its own `library` member |
| `name` | What the person reads, 60 characters at most. Self-asserted, like `Manifest.name` |
| `hosting` | `page`, `worker`, `component` or `data` (section Hosting shapes). Omitted, the type's default |
| `entry` | The hidden page of a page-hosted integration, the script of a `worker` one, or the page of a dashboard, as a path in the site's bundle |
| `module`, `hash`, `export` | A component's WebAssembly file, its SHA-256, and the interface it exports for the browser to call |
| `onTheFly` | `true` lets the integration run for its own site alone, with no install, while the browser has none for what the site needs; a protocol serves its scheme for the pages the site opens |
| `background` | `true` asks to keep running with no tab of the site open. Its own grant, asked at install |
| `uses` | Standard codes the integration calls: `{ code, optional?, why }`. Each is a grant the person sees at install and again when an update adds it, with its `why` quoted as the integration's own words under the first row of the code (led by the integration's name, so it never reads as the browser's), and on the integration's page |
| `capabilities` | What the integration asks for as a site does: the manifest's own `capabilities` member (the [capability API](capability-api.md)), read by the same reader with the same refusals and limits, and kept in the declaration. Declaring it grants nothing. An Account and a Crypto, the two types that hold keys, may declare no network member (`net`, `fetch`, `web`, `native`) and the reader refuses one with its reason; `native`, the programs it runs, only a network node may declare, and it is installed only when every code it provides is an AI model's (`nodeKind` `model`), since a program acts as the person; an Account asks for devices and the camera through `hid` and `camera`, so it declares no `devices` or `media` here; a library has no grants of its own and declares none; every other type may declare any member a site can |
| `panel` | A page of the integration that the browser draws inside the confirmation of an operation it takes part in (section The panel) |
| `icon` | An image drawn beside the name, as a path in the site's bundle (section The icon) |

Every path is inside the site's own bundle; a path that leaves it is refused. A `hash` is 64
lower-case hexadecimal digits.

### The eighteen types

| Type | Supplies | Members beyond the common ones | Default hosting |
|---|---|---|---|
| `account` | Key holding and signing | `descriptors` (required), `hid?`, `camera?` | `page` |
| `crypto` | One crypto code each; the browser keeps exactly one per code | `codes`, `page?` (at most 4 names pages find the coin under, as data the browser draws them from; `codes` of one names the node codes its requests may call as the page), `assets?` (at most 64 coins and tokens that can be held and paid with it), `sends?` (at most 8 node functions the browser itself sends a signed payment through) | `page` |
| `address-list` | Addresses for a crypto code | `codes`, `paths?` (only with `data`: section Hosting shapes) | `page` |
| `payment` | Payment legs such as `swap:ETH>USDC`, answered over `FACILITATOR_0_2` | `legs` | `page` |
| `network-node` | Network codes, with fallback among the nodes the person has | `codes`, `local?`, `runner?`, `tunnelOnly?`, `net?` | `page` |
| `tunnel` | A stream to host:port for the browser's own traffic | `kinds` (`tcp`, `udp`), `net?` | `page` |
| `name-resolution` | The records of a namespace such as `.sol`, the account a name is paid to and the account that controls it | `namespaces`, `codes?` (`NAMES_0_1`, `NAMES_0_2`, `NAMES_0_3`, `NAMES_PAY_0_1`, `NAMES_OWNER_0_1`; `NAMES_0_1` when left out, and `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` only beside one of the first three), `contracts?` (section Name resolution), `gateways?` (section Name gateways), `writtenAs?` (section Names that are not hosts) | `page` |
| `data-gathering` | The bytes of a record type such as `arw` | `records`, `endpoint?`, `net?` | `page`; `data` when only `endpoint` is given |
| `web3-score` | Judgements about sites | `address`, `outputs?` | `data` |
| `extension` | A Chrome extension that acts on websites | `crx`, `hash` | none: it runs as an extension |
| `library` | A shared WebAssembly module with no state and no grants | `library` (`lib.<name>@<semver>`), `module`, `hash` (all required); `library` and `hash` name the shared copy | `component` |
| `standard` | The definition of one standard code | `code`, `module`, `hash` | `data` |
| `catalogue` | Browser-wide suggestions from a content-addressed feed ([catalogue-feed.md](catalogue-feed.md)) | `feed` (`ipfs://<cid>`) | `data` |
| `dashboard` | The new-tab page | none | `page` |
| `search` | An address-bar engine | `url` (with `%s` for the query), `suggest?`, `keyword?`, `mode?` | `data` |
| `link-scheme` | Opens links of schemes such as `magnet`; with `opens: 'payment'` it reads the links as the person follows them and the browser opens the payment sheet on the tab (`LINK_PAYMENT_0_1`) | `schemes`, `opens?` (then `entry`) | `page` |
| `ai-agent` | The assistant: turns what the person says into calls to standard codes, and has no network of its own | none | `page` |
| `protocol` | The pages of the address schemes it lists, such as `web3://`, answered over `PROTOCOL_0_1` | `schemes`, `followsNames?`, `loadingScreen?`, `gateways?`, `net?` | `page` |

`tunnelOnly: true` on a `network-node` says the node answers only a call that serves a website or app on a tunnel of its own, by its instance on that tunnel (the router asks it nothing else, and the walk goes on to the next node). It is for a node that reads servers which learn who asks, so that what a site reads off a tunnel is never read from them: a call that serves no tunnel is refused before the node's host is asked or started, and a call that serves a tunnel is answered by the instance on that tunnel, whose requests leave by it and by no other. The flag has no effect on a type other than `network-node`, which refuses the field.

The defaults are provisional until the install step reads them; what would settle them is the first
integration of each type installed from a real site.

A `search` declaration's `url` carries the query as `%s` exactly once and never in the host (a typed query must not choose which
server is contacted), carries no user name or password, is at most 2048 characters, and has a scheme that is `https` or one of the
address grammar (lower-case letters and digits) that the browser, Chromium and IANA's permanent list do not keep for themselves:
an `ipfs://` template passes, `http://` and `orivon://` do not. A `url` that breaks the rule refuses the manifest. `keyword?` is
what the person types before a query to search with the engine, 1 to 20 letters, digits, dots, underscores or hyphens (the grammar
of the keyword of the person's own engines); `mode?` is `web2` or `web3`, and `web2` when left out. A keyword or a mode outside
those skips the entry and is listed, as an unknown member of another type does. The loader reads and keeps both members. The engines that come with the browser are declarations of this type in the files of a site the browser carries
(`src/packages/search/`) and adds at a profile's first start, so each is a row of that site, read the way an installed one is, and the address bar tells none of them apart. An engine is listed only while its address's scheme is served: `https`, a protocol the
browser carries, or a scheme an installed protocol integration claims. A declared keyword takes effect only while no other engine holds it: the person's own keywords are never replaced, and of
two engines that declare one word the first in the person's order keeps it. The install question names the keyword. With no engine of the mode on, nothing is searched and the address bar says so.

A `native` declaration holds 1 to 4 programs (`NativeProgram` in `manifest.ts`): `file` is a file name and never a path, each command is a whole command line, a fixed list of arguments that a connect names and cannot add to. The install question has one row, `Run <title>, a program on this computer`, at the top of the risk scale, saying that it runs as the person and that only a file of that name is started, one that belongs to the person or to the computer's administrator (Windows does not tell Orivon whose a file is, and the row says so there). Under it come the folders the declaration has searched first and the environment variables it adds to the short list, each line bounded and what is left out counted. Then the command lines, led as the author's words: each argument but a plain option is quoted, what could end the quotes or break the line is spelled, at most 8 lines of 400 characters are drawn, and what is left out is counted. A program's name is the grant's pattern, so an update that describes a program in any other way asks again, and says which part of it changed.

An `account` entry's `descriptors` say what its keys can do: `algorithm` (`mode`, `scheme`,
`capabilities`), `key` (`keyList`, `held` as `here`, `device` or `elsewhere`, and `transport` when
the key is held elsewhere) and `context` (`chain?`, `network?`, `maxPayloadSize`). An Account asks for
USB devices and the camera as any principal does, in its `capabilities`: `devices.hid` lists the devices it may
be offered, each a filter (`vendorId`, and `productId`, `usagePage` and `usage` to narrow it), and each device is
still asked; `media.camera` is `true` or left out, and lets the panel of the Account, in a signing sheet or in the
Account's setup, read what it is shown (a code on another screen, for an Account whose device shows and reads QR
codes), and nothing else of the Account. It has no microphone or screen. An Account that lists USB devices keeps
every key on a `device`, and one that declares the camera keeps every key `here` or on a `device`; neither uses a
code, so nothing a device or the camera shows has a way out. The install question has a row for each, `Use USB devices
that match: ...` and `Use the camera in its panel`, at the risk of the kind in the one risk table, and accepting
writes the kind to the grant ledger under the Account's principal; an update that adds a filter or the camera asks
again, and one that stops declaring a kind revokes it. What the camera is answered at run time is in
[`ADR-0246`](../decisions/ADR-0246-an-account-that-reaches-no-network-may-use-the-camera-in-its-panel.md).

An Account is asked to sign with `accountOperate(accountId, request)`, and answers `{ ok: true, signature }` or a reason. `request`
holds `scheme`, `path`, `payloadType`, `payload`, `context` (`chain?`, `network?`) and, for a Bitcoin payment, `ownIndexes?`: at most 100
receive indexes of the account the path is in, beside the path's own, whose coins the payment spends. The Account derives the key at
each of them and signs an input there only when that is the key the input pays to. It is asked only for what its descriptors list: a
scheme and a key list with `sign`, and a payload within `maxPayloadSize`. It is asked for the key at the path first (`accountGetKey`),
and the first key it gives for a path is the one every later answer for it is held to. The payload types, and what the wallet checks
the answer by:

| `payloadType` | Scheme | `payload` | What the Account answers |
|---|---|---|---|
| `eth-transaction`, `eth-personal-message`, `eth-typed-data` | ECDSA | One byte naming the kind (1, 2, 3), then the unsigned EIP-1559 or EIP-155 transaction, the message (EIP-191), or the EIP-712 typed data as JSON | 65 bytes: r, s, then the recovery id 0 or 1, by the key whose address the call was made for |
| `nostr-event` | Schnorr | The unsigned event `{ created_at, kind, tags, content }` as JSON | 64 bytes: BIP-340 over the event's NIP-01 id, with the public key of the key at the path |
| `digest-ecdsa`, `digest-schnorr` | ECDSA, Schnorr | 32 bytes, for a path no coin of Orivon's own lists or holds back (Bitcoin's BIP-44 and BIP-49 accounts, `m/44'/0'`, `m/44'/1'`, `m/49'/0'` and `m/49'/1'`, are held back) | 65 bytes (r, s, recovery id) or 64 bytes (BIP-340) over exactly those 32 bytes |
| `btc-psbt` | ECDSA under `m/84'`, Schnorr under `m/86'` | A version 0 PSBT with the amount of every input proven | The same PSBT with a signature on each input of the person's own that the Account was asked to sign: for P2WPKH a witness of a DER signature with SIGHASH_ALL and the key, for Taproot a key-path signature of 64 bytes (the default hash type) or 65 (SIGHASH_ALL). The wallet reads the signatures from it and writes only those that verify into its own copy |
| `btc-bip322` | ECDSA or Schnorr | The address, a line feed (`0x0a`), the message | The BIP-322 simple signature: the consensus encoding of the witness stack |
| `btc-bip137` | ECDSA | The address, a line feed (`0x0a`), the message. The address is P2PKH, P2SH-wrapped P2WPKH or P2WPKH, and the path is the BIP-44, BIP-49 or BIP-84 key of the same type, on the address's own network | The Bitcoin Core `signmessage` format: 65 bytes, a header, then r and s with the lower S, over the double SHA-256 of the length-prefixed `Bitcoin Signed Message:` line and the length-prefixed message. The header is the recovery id (0 to 3) added to 31 for P2PKH, 35 for P2SH-wrapped P2WPKH or 39 for P2WPKH, and the key those bytes recover must be the one given for the path. A Taproot address has no such signature: answer `unsupported` |
| `btc-swap-refund` | Schnorr, at the swap refund path | The PSBT that spends a swap's lockup through its refund leaf | The PSBT with the 64-byte BIP-340 signature of the refund as the first item of the input's final witness |

The wallet judges the answer before the person's sheet closes, whoever the Account is, and an answer it judged and refuses is refused in words and
counted against the Account, as is an answer that is not bytes or is longer than a request may be; each is noted for a report. A request it
cannot judge (a transaction it cannot read, an input with no amount to sign against, a key the Account would not give
when the wallet asked) is refused with the generic words and a note, and counted against nobody. A Bitcoin transaction with an input of the person's own
that names a hash type the wallet signs none of is refused before the sheet, in words that say so: the Account is asked nothing. The keys a check reads are the ones the wallet asked the
Account for once, before the person was asked, never asked again. It reads nothing from a Bitcoin answer but the signatures, so a field an Account adds, or an output it
changes, never reaches the page. A payload type outside this list is refused. Valid signatures leave an Account some choice (a nonce,
64 bytes or 65 on Taproot), which no check can close; the half of S of a BIP-322 message is not one, since the wallet hands on the low one.

An Account that signs several requests in one call lists the capability word `sign-many` on the descriptor that serves them, and
answers `accountOperateMany(accountId, requests)`: `requests` is at most 8 (`MAX_BATCH_REQUESTS`), each shaped as the request of
`accountOperate`, `ownIndexes?` included, and the answer is `{ ok: true, signatures }` with exactly one signature for each request,
in the order asked, or `{ ok: false, reason }`. The call is all or none: an Account that cannot sign every request, or whose person
refuses one of them, answers a reason and no signature, and an answer with any other number of signatures is refused, never read
as a part. Each request is held to the rules of `accountOperate` alone (the descriptor that serves its scheme and path lists `sign`
and `sign-many`, its payload fits `maxPayloadSize`, the key at its path is the one the Account first gave), the Account is asked
for each distinct key once, and it has no deadline, as `accountOperate` has none. An Account whose descriptor lacks the word
answers `unsupported`, and an Account that does not sign several at once still provides the function, answering `unsupported`.
The word only says what the Account can do; it is never a reason to list an Account or to prefer one. The wallet asks for a series
(a site's `sendSeries`, an integration's `sendPlan`) in calls of at most 8 requests and 1 MiB of payloads, and one request at a time of an Account
that does not offer it, and judges every signature before it keeps any: one that fails ends the series with nothing sent. The reasons are in
[`ADR-0248`](../decisions/ADR-0248-an-account-may-sign-several-requests-in-one-call.md).

An `ai-agent` entry has no members of its own. It is a logic type (section Reach in
[`integration-hosting.md`](integration-hosting.md)), so it has no network: everything it does outside its own
storage is a call to a code in its `uses`, as its own principal and under the grants the person gave it at
install, and each function of a group it holds is one of its tools. A site's agent runs as a hidden `page`, and only
the agent in use runs: one added beside it is idle, its host does not start, and choosing it (its row's Make default, or the
question after its install) asks 'Replace your AI agent?' first, then makes the old one idle and ends its host. The browser,
not the agent, decides which of its calls the person confirms.

The AI agent the browser brings is an installed agent like any other: the package `orivon.agent`, a site the build carries and adds at a profile's first start
([`src/packages/agent/`](../../src/packages/agent/README.md)). It is added with the uses that only read switched on, its page says to the bug report what it
holds through `orivonIntegration.report`, and going back to it from another agent asks the same question as any change of agent.

An integration whose files the browser ships is identified to the Web3 Score providers by those files, as any installed copy of the same bundle
is: `integration:<bundle hash>#<declaration id>`, the hash in its grant record. A release that ships
new files is unjudged until a provider judges it, and a verdict on one release never covers the next. The build writes the identifier beside
the browser's code (`out/main/shipped-integrations/<name>.json`, from `scripts/build/bundles/embed-bundle-plugin.ts`) so that a provider can read it. The
revocation list names such a row as it names an installed one, by its declaration or its origin. A built-in with no code of its own (a
network node, a name service) keeps its row id as its identifier.

The `web3://` protocol that comes with the browser is a package, `orivon.web3`, and not a row of core's: the browser adds it at the first start of a profile through the install every added integration takes,
with the question answered as it is drawn, as the row `https://web3.orivon.eth#web3` (a `protocol` integration for the scheme `web3`) of a card of its own. Its page is bundled from
[`src/packages/web3/integration/`](../../src/packages/web3/integration/) when the browser is built, with a manifest that declares it as any site that offers a protocol would, and its files are served from the profile's pinned copy
([`src/main/preinstalled/`](../../src/main/preinstalled/)). It reads Ethereum only through `ETH_NET_0_1_READONLY` and names only through `NAMES_0_2_READONLY`, as the call it is answering was handed those codes, so it
reads from the Ethereum nodes the person chose, and from the name service the person has for a name's namespace, and a node that is off
is a node it does not use; with none answering, its row says "no Ethereum node" or "no name resolver". A name in an address stands for the
contract of its `web3` record, whichever name system holds it, and no lookup is followed offchain. Serving, trust and
Settings never name it and never ask whether a protocol row is built in: a protocol a site offers for `web3` is added beside it, made
the one in use by the same question and the same two presses, and then serves the same pages and is listed the same way
(`test/integrations/e2e-web3-protocol-parity.test.ts`); the two rows are told apart by their site, which the question,
the list and the page that says an integration failed show beside a name the two share. Its grant is the install's, with each need the install question draws as off (below) held off until
the person turns it on, and the install tests the page against the vectors of the scheme file with no server. It declares no network kind, and the files a `web3://` address keeps in EthStorage are read only with the package's own EthStorage setting, which is off and which no page of the package sets yet. It is off in a private window, as any added integration is.

An `ai-agent` also declares a `panel`, a page of its own bundle that the side panel shows beside the page of the tab
in front, in a view of the host's session (see [`integration-hosting.md`](integration-hosting.md)), under a frame the
browser draws with the agent's name, its site, a full view and Stop. AI agents are off until the person turns them on in
Settings, or adds one, whose question says so; one function decides whether a row runs, so the switch off ends the
agent in every place that starts it. Stop and the switch each answer the agent's calls in flight `closed` and end its host
and panels.

A `protocol` entry lists the address schemes it serves, each a lower-case letter then lower-case letters and digits, at most 31
characters (a scheme becomes a label of the host `<label>.<scheme>.orivon` its pages open at), and at most 32 schemes in a manifest. An
install, an update and a site's own copy accept at most eight (`MAX_PROTOCOL_SCHEMES` in `src/standards/risk-table.ts`): the question that
asks about them names every scheme, and eight fill about four lines, so a declaration with more is refused with the count and the most. It may set
`followsNames: true`, the only value accepted, which says that a name under a top-level domain Orivon serves (`.eth`) written
after the scheme opens that name's own site and never asks this integration; and a `loadingScreen`, a `title` of 1 to 48
characters and an optional `detail` of 1 to 140, shown over a tab while one of its pages loads; and `gateways`, at most four, the web hosts
any browser opens an address of one of its schemes at, which write the link copied from an address and nothing else (section Name gateways, under
Name resolution). A text with a control, format or
bidirectional character is refused, and an unknown member skips the entry, as for every type. A protocol runs as a page or a component, and
provides the browser-only code `PROTOCOL_0_1` (`canonical`, `mount` and `read`), which the install tests through its own host with no network.
Its network is only what it declares in `capabilities.net` (section Reach in [`integration-hosting.md`](integration-hosting.md)): see the next section.
It is exclusive per scheme: the row added beside the active one for a scheme is idle, and choosing it asks 'Open `<scheme>://`
addresses with <name>?' first, then makes the old one idle. The offer after an install or an update asks about each scheme alone. A scheme
whose links an app opens now (the program the system hands them to, an app the person chose) or that the person has the browser ask about each time
is added idle and asks 'Open `<scheme>:` links in the browser with <name>?', saying which app has them and that they would open in the browser
through the integration instead; a system that cannot say which program opens the scheme (no `xdg-mime`, a sandbox) counts as an app on this
computer opening it, so a missing tool never lets a row take links unasked. The system is read before the registry changes, never inside the change.
Nothing is claimed until the person answers, and a question that cannot be shown leaves the row idle. A row the browser's own first-start pre-install adds from a package it carries is the exception, for the schemes the package's manifest lists: it serves
them inside the browser whatever program the system hands their links to, so it is added in use, with no question and no read of the system; what the person chose in the browser
(an app, the system's app, the browser asking each time, which is also its default for the schemes it routes) still holds it. A row a person adds, a row an update adds, and a scheme the package's manifest does not list are held as any installed integration's. The Integrations page lists the rows under Protocols, each as 'Opens
`<scheme>://` addresses'. A protocol is installed, tested and listed, and its active row, when it is not turned off or revoked,
claims its schemes (section Claimed schemes, under Name resolution). A protocol marked `onTheFly` is not added: it serves its
scheme for the pages its site opens, while the site is open (section Running for the site alone, below).

**The servers an integration reaches.** An integration that reaches the network names each server in `capabilities.net`, as a site does: `https.connect` for a secure connection to a `host:port`
(the name checked against its certificate), `tcp.connect` for a plain socket, and the listen, bind and send kinds for the rest. Every pattern is required. A `net` member of a declaration is read nowhere: an entry that carries one is skipped as having an unrecognised field, like any unknown member.
The install question draws one row for each kind the declaration lists, in a site's words, and the person's yes grants the kind to the integration's principal in
the broker's one grant ledger, over exactly the patterns the declaration names. **One that declares no network kind reaches nothing**: its host is given no sockets,
and a call it makes is refused as a site's is. An Account or a Crypto declares no network kind. The broker checks each connection and each name lookup against the
principal's granted patterns as it does for a site: a private or loopback address only when a pattern names it (T12), the person's system proxy and route beneath it
(T20), the certificate checked against the name, and a refused lookup answers `denied`. A host is given `net` when its declaration declares a network kind, and starts
again when that changes (`declaresSocketKind`, `src/main/integrations/declared-sockets.ts`); a change in what the principal holds, or a move of its route, ends the
sockets that no longer fit. The page of the integration lists, read-only, each kind its principal holds.

A standard's kind in [`standard-boundary-module.md`](standard-boundary-module.md) is the type that
implements its code: every kind except `core` is one of the types above.

## Registry

A profile keeps one registry of its integrations, built in or installed. A row has a type, a key, an
origin, an order and a state (`on`, `off`, `ask` or `idle`). A declaration that lists several codes,
namespaces, record types or schemes has one row for each, so a row is told apart by its id and its
key. What an installed row provides, uses and is shown as comes from the declaration pinned when
the person accepted it, never from the site's current manifest.

| Group | Rows | Types, by what they are keyed on |
|---|---|---|
| Exclusive | One row is active; a row added beside an active one is idle, and an installed `dashboard` is idle whatever else is active, since only choosing it, after its question, makes it the dashboard; an `ai-agent` that is not the one in use is idle and does not run | `crypto` per code, `dashboard` (not its `widget:<id>` keys), `link-scheme` per scheme, `protocol` per scheme, `ai-agent` (one for the browser) |
| Ordered | Tried in the person's order; a new row lands below the last | `network-node` per code, `name-resolution` per namespace, `data-gathering` per record type, `web3-score` |
| Additive | Every row that is on is available | `account`, `address-list` per code, `payment`, `extension`, `library`, `standard`, `catalogue`, `search`, `tunnel` (every row that is on can be picked, one of them the default), and a `dashboard` widget (`widget:<id>`) |

An address list keeps one default per crypto code and search keeps one: the list a site gets unless
the person picks another. Replacing the active row of an exclusive key leaves the old one installed
and idle, one click back. 'Back to the built-in' makes an exclusive key's built-in, or else its row of a package the build carries,
active again, or leaves a key with none asking each time (a link scheme goes back to asking, never to a package's row). Removing
the active row, or Orivon turning it off, hands the key back the same way. It also and puts an ordered key's built-ins back on above every
installed row.

A widget a site offers is a row of the `dashboard` type keyed `widget:<id>`, with the id `<origin>#widget:<id>` and the widget as the
site declared it when the person added it. It has no declaration, no principal and no files: it is a page of the site that runs as
that site, so adding one asks a single low-risk question ('Show Weather from https://weather.eth on your new tab?') and grants nothing. The
group is additive and its own, so a widget never becomes the active dashboard. A dashboard learns of the widgets through
`WIDGETS_0_1`, which the browser answers itself, and places them in its own page: each is a view of the window laid over the
dashboard's tab, kept inside the area the tab fills and below the browser's own panels. Orivon's own new tab shows them in a Widgets
row under Featured, two to a row, each cell headed with the widget's name and site and a menu that moves it one place down or up
and removes it; the new tab asks the browser for the same views through its own channel. A private window shows only a widget the
person let in there.

A link scheme is keyed by the scheme, and its first built-in row is active while no app is chosen: for most schemes that
is 'Ask each time', where a link asks which app should open it, and an installed integration that reads a scheme's links as payments is a row of its own. An app the person picks in that question, with 'Always' ticked, becomes the active row; a row
made only to remember such a choice goes when the choice is taken back, and an integration the person installed stays,
idle; taking a choice back activates the scheme's first built-in. For every scheme, an integration added never becomes the active row by arriving: a scheme
that has no built-in row gets 'Ask each time' when the first app declaring it is added.

What a scheme's links do is one of three choices, read from its active row: 'Ask each time' (the row of that name, or no active row), 'Open
through Orivon' (any other active row: an app chosen, an installed integration) and "Don't open through Orivon", the
scheme's second built-in row, whose links the gate hands straight to the system's app. The page's snapshot carries the choice and the rows that
can open the scheme on each link-scheme group, and `setLinkChoice` sets it by moving that same active row. The system choice replaces only the
question: the gate's press, grammar, window and one-at-a-time checks all apply before it, and a built-in that takes the scheme comes first.

Every built-in is an integration like any other and can be replaced, reordered and switched. It can
be turned off and is never removed. An installed integration runs in a private window only when its
'Allow in private windows' switch is on; so does an Account, built in or not; any other built-in
does unless the person turns it off.

A profile keeps its registry in `integrations/` of its folder: `builtins.json` holds what the person
chose for each built-in, `installed.json` the installed rows with the declaration each was accepted
under, and `grants.json` the grant records. A row, or a record, of an integration offered from a
loopback or plain-`http` origin is held until the browser quits and never written. A private window
starts from copies: the built-ins' choices, and for each installed integration that is not off and has
the switch on, its rows, its record and the code grants of its own principal, never a site's. It runs
the built-ins whose own switch is on, holds every change in memory, and refuses an install, a removal
and a change to the switch.

What a person accepted for an installed integration is its grant record, asked at install and at
update only: the grants listed with their risk, the codes it uses and the groups granted, the
providers chosen for those codes for it alone, the hash of the declaration and of the site's bundle
pinned for it, and the conformance run made at install. The risk of each grant is a row of the one
risk table by type. The question is asked at install and at update only; the person turns one group of a code the integration uses on or off later on its page, and the record and the broker change together for that group alone. An integration reports `working`, `starting`, `needs setup`, `failing` or `off`.

The capability kinds a declaration lists are not in that record: the broker's grant ledger holds each under the integration's principal,
over the patterns the declaration names, as it holds a site's under its origin. An update compares the new declaration's `capabilities`
with the one the person accepted by the subset rule of an app update (security model T19): a kind it did not list, a pattern no accepted
pattern covers, and a quota, socket count or list of curves that grew each ask again, one row for each kind, and nothing is granted before the
answer. A narrower declaration applies without a question and bounds the kind to the new patterns; a kind or a use the declaration drops is revoked. Another icon moves with it. A declaration that changes something else and asks for nothing more (a name, the entry file, a list of codes) is asked about, with what changed;
a change of type forgets the old kinds and grants what the answer accepts. An update also asks when a name resolver newly
answers a code (a list left out reads as `NAMES_0_1`), when a link scheme newly opens payments, and when a protocol or data gatherer gains
say in how sites load: a row of the load order, a content identity, others' servers, or names that opened in the browser before. A contract a resolver newly reads calls to is no new permission by itself; whatever
question moves such a version lists it. The update of an Account or a Crypto, the two types that hold keys,
asks first in one plain row ("Replaces the code that holds your keys") even when its capabilities are the ones accepted, and first among the rows when it asks for more too.

An install is refused when the codes the integration provides and uses close a cycle with those of
the integrations already there, built-ins included. A node and a crypto integration provide the
codes they list, a resolver provides `NAMES_0_1`, a score provider `WEB3_SCORE_0_1` and a data
gatherer that runs a page `DATA_GATHERING_0_1`; an address list, a standard and a data gatherer that
asks a server provide none.

### Data gathering

The order a name's content is loaded in is the data-gathering rows of the registry, and nothing else holds it. The rows
are one list across every record type: a data-gathering row's key is the record type it loads (`contenthash`, `ipfs`,
`bzz`, `https`, `http`, or the type an installed source declares), but its order counts over all the rows of the type, so the
table the person edits (owner record, IPFS node, Swarm node, EthFS, gateways, Web3, HTTPS, HTTP, and any installed source among them)
is the registry's order. The order inside one record type is the relative order of its rows.

| Edit | What it does to the list |
|---|---|
| Switch a row (`setState`) | Puts the row in the mode: On, Ask or Off. The owner record has no Ask |
| Move a row (`moveInList`) | Takes a place among all the rows, whatever their record types |
| Arrange (`arrangeLoading`) | Puts the rows it names in the modes and the order it gives, in the places those rows held; a row it does not name keeps its place |
| A move inside one key, or a new row | A key's rows refill the places the key held; a new installed row lands below the last |

The EthFS row loads an `ethfs` record (an `eth://` address, an `eth://` contenthash or `content.ethfs`) through the Ethereum nodes the person chose, so it uses `ETH_NET_0_1_READONLY`, as the `.eth` resolver does, and reads as needing setup while no Ethereum node is on. The Web3 row loads a `web3` record (a contract on an Ethereum chain, for a name that answers one) through the protocol row the `web3` scheme is claimed by, so it too uses `ETH_NET_0_1_READONLY`, and reads as needing setup while no integration serves `web3://` addresses or the one that does is not running. It asks that row about the record's own address and does not look the name up again, and serves the page at the name's own address only when the spelling the row gives the address and the identity of its mount both name the record's own contract on Ethereum mainnet, the one chain this build verifies; a refusal of the row's own is said under its name. It limits the page's level by the rating of the integration that read the contract as well as by its own (`LoadedFrom.via`). It stands below the public gateways because they check what they serve and it serves the integration's word, so a source whose bytes are checked is tried first. A change of the scheme's claim, or the integration turned off, forgets every mount read through the row that left, and a page that row served is not answered from it. The page is held before it loads like one from a server nothing can check, and the hold is not lifted when the integration is judged (*provisional*: the hold would have to carry the row that serves the integration, which the host learns before the walk). The built-in rows start in the recommended order and modes. The text form of the table (`id:mode`, space separated)
accepts a built-in id once, and an installed row as `<origin>#<declarationId>`. The words of a built-in row come from the
browser; the words of an installed row come from the registry. A row the walk does not know is not walked.

A profile whose `settings.json` still holds the earlier setting `web3.loadOrder`, or `web3.ipfsSource` before it, has it
written into the registry at the start; the key is dropped once the registry kept the result, and a private window never
writes it. A private window reads the order from its copy of `builtins.json`, and changes it for that window alone.

The verifier host builds the order it walks from the registry, the Load from page of the site info lists the registry's
rows the walk can load the site from, and the second source of a cross-check is the next row in the registry that is On and can load the site. The verifier
re-reads the order when a mode or a place changes. A source that loads by asking a server, added, removed or pointed elsewhere, sleeps the
host so the next load starts it with the new set; no other change of the registry reaches it.

A record type a site can be loaded from (`src/standards/record-types/`) that no built-in row gathers has a place in the list of its
own, a placeholder row (`placeholder` on the entry, built in, always Off, never a source): `list` sends the type as an empty group
and its place as a gap, and the Loading view draws the place where it stands as a row that reads 'No source yet' with a 'Find one'
button. The row has a grip and no mode, moves like any other and is kept in `builtins.json` with the rest of the order; the order
the walk follows has no row for it, and it cannot be switched. A new profile starts with them right before the first row a
server is trusted for (Arweave, then Torrent, ahead of HTTPS and HTTP), so a source of such a type that is checked is tried before a
server that is only trusted; a profile whose stored order has none gains one for each such type after its other rows. The first source of the type that is installed lands right after the placeholder, which is the place the
row held, and the placeholder is no longer drawn; it stays in the list, so the place is there again if the last source goes.
'Find one' (`findSource`) matches the person's
catalogues by record type, on this computer, and opens a single-choice sheet 'Find a source for <name> records' with an
'Add <name> to the browser' row for each entry that lists the type and 'Not now' last; Continue on an entry asks the install
question of its site, as every other add does. A type no catalogue lists is said so, and a private window is told that nothing
can be added there.

### A data source that runs as a page

A data-gathering integration with an `entry` and no `endpoint` is a page the browser hosts, and it provides the gather group
of `DATA_GATHERING_0_1` (`src/standards/official/data-gathering-0-1.json`) for the record types it declares, which are the ones the
host has no hash to check: Arweave and torrent. IPFS and Swarm content is hashed by the host, so a source of either is an
endpoint source, and a declaration that runs as a page for one is listed as a row that is never asked. The group is
browser-only: no site reaches it.

| Call | What the source answers |
|---|---|
| `mount(recordType, value, partition)` | The record's value (an Arweave transaction id, a magnet info-hash) is opened. The answer is a mount id, the identity it says it loaded (`arw:<id>`), a list of hops that is read for its shape and never kept, and what it checked of the site's declared files |
| `read(mountId, path, offset, length)` | One range, at most 1 MiB, of one file, with the size of the file and the path it was served under |
| `report(mountId)` | What it has checked of the site's declared files so far, asked again after each body |

The verifier host is the party that asks and does not believe the answer. It builds the first step of the pointer chain itself
from the record, so the source never names where a load started; it keeps no hop the source says it followed (a record of these
types names its content by hash, which already fixes the identity); it takes the source's identity as a claim and runs the identity check of the record
type on it, so a source that says it loaded another site's content is refused with a source fault; and it checks the files
against the declared tree itself when a site anchors one, so the source's report can lower the result and never raise it.
Chunks come back checked for bounds, for the path they were served under, and for size and progress between reads.

Main answers the host's calls (`gather-call`) as the verifier, on behalf of the load, to the provider of the row alone. A row is
asked only while it is an installed data-gathering entry of the record type, not Off (an Ask row the person answered yes to
for the load is asked), and a mount id belongs to the provider, host generation and profile space it was minted for.

The `partition` every call carries is not the profile space but a key made from it and the profile's salt, so a source can file
what it caches under one space and tell two spaces apart, and cannot read the name of either. A load with no profile space gets
a new key each time. A website in a tunnel's profile is read through such a source by a second copy of its page that
leaves by that tunnel, started at the first call; a source that reaches a node on this computer waits on the nodes running through that tunnel. A tunnel with no address
carries nothing, and the load fails with a message that says so. The
`fetch` group of the same code is answered by the browser and never by a source; nothing above depends on it.

### Built-ins

The browser registers the rows below at each start; a row that is already there keeps the order, state and answers the
person gave it, and a row can be switched off but never removed. They are the rows core itself still holds. A service the
browser ships as a package (Helios, ENS, `.og`, IPFS, Swarm, EthFS's `eth://` protocol and node, `web3://`, the wallet, the Bitcoin, prices, THORNode and Boltz nodes, the search
engines, Attila, the default extensions) has no row here: its integrations are added at a profile's first start through the install an added
integration takes, so each is an installed row of its package's origin, removable, judged and updated as one, and off in a private window until the person allows it
([`src/packages/README.md`](../../src/packages/README.md)). The table lists a few of them where a row's words name one.

| Row | Type (group), key | Provides, uses | Where its state comes from |
|---|---|---|---|
| `https://nodes.orivon.eth#bitcoin` (the Bitcoin node, an added row of the package `orivon.nodes`) | Network node (ordered), `BTC_NET_0_1` | provides `BTC_NET_0_1`; a hidden page of the site `nodes.orivon.eth`, declared as an installed node declares itself, with `mempool.space` and `blockstream.info` as its servers | its row in the registry and its record of what the person accepted, written at the first start as an Add of the same files writes them; removable, and off in a private window until the person allows it |
| `https://ipfs.orivon.eth#ipfs-node` (the IPFS node, an added row of the package `orivon.ipfs`) | Network node (ordered), `IPFS_0_1` | provides `IPFS_0_1` and `IPFS_0_2`; a hidden page of the site `ipfs.orivon.eth` that holds the loopback port its declaration names and runs the node at the first connection | its row in the registry |
| `https://nodes.orivon.eth#prices` (the prices node, one row for each code) | Network node (ordered), `ETH_PRICE_0_1` and `BTC_PRICE_0_1` | provides `ETH_PRICE_0_1` and `BTC_PRICE_0_1`, uses `ETH_NET_0_1_READONLY`; a Worker of the same site, declared with no server | as the Bitcoin node's |
| `https://thorchain.orivon.eth#thornode` (the THORNode node, an added row of the package `orivon.thorchain`) | Network node (ordered), `THORNODE_NET_0_1` | provides `THORNODE_NET_0_1`; a hidden page of the site `thorchain.orivon.eth`, declared as an installed node declares itself, with `thornode.ninerealms.com` and `gateway.liquify.com` as its servers | its row in the registry and its record of what the person accepted, `browser-calls` among it, written at the first start as an Add of the same files writes them; removable, and off in a private window until the person allows it |
| `builtin:direct-transfer` | Payment (additive), `payment` | provides nothing, uses `ETH_NET_0_1_READONLY`, `ETH_NET_0_1`, `ETH_0_1`, `BTC_NET_0_1_READONLY`, `BTC_NET_0_1` and `BTC_0_1` | its row in the registry |
| `https://uniswap.orivon.eth#swap`, `https://boltz.orivon.eth#swap` and `https://thorchain.orivon.eth#swap` (the swaps of the packages `orivon.uniswap`, `orivon.boltz` and `orivon.thorchain`) | Payment (additive), `payment` | each provides `FACILITATOR_0_2`; Uniswap uses the Ethereum codes, Boltz the Bitcoin codes and `BOLTZ_NET_0_1`, THORChain the Ethereum and Bitcoin codes and `THORNODE_NET_0_1` | its row in the registry |
| `builtin:socks5` | Tunnel (ordered), `browser` | none | `network.route.kind`, which holds the key of the default tunnel and which Settings under Tunnels and the tunnel button's Browser-wide panel both write, through the settings store |
| `builtin:load-owner`, `builtin:load-https` and `builtin:load-http`, the three sources of 'Load sites from' that are no integration's | Data gathering (ordered), the record type the source loads | none | its row in the registry, written by the Loading view and the migration of `web3.loadOrder`; every other source is a row of the integration that brings it |
| `builtin:newtab` | Dashboard (exclusive), `dashboard` | none | its row in the registry |
| `builtin:std-<CODE>`, one for each official module | Standard (additive), `standard` | none: a standard defines a code | its row in the registry |
| `https://ethfs.orivon.eth#ethfs` (the EthFS node, an added row of the package `orivon.ethfs`) | Network node (ordered), `ETHFS_0_1` | provides `ETHFS_0_1`, uses `ETH_NET_0_1_READONLY` and `ETH_0_1_PLAN`; a hidden page of the site `ethfs.orivon.eth`, declared as an installed node declares itself, with no server | its row in the registry and its record of what the person accepted, written at the first start as an Add of the same files writes them; removable, and off in a private window until the person allows it |

**Marks.** A built-in row may name a mark, the id of a file the browser bundles (`IntegrationEntry.icon`, named in the literal that
describes the row, and never a path or an address). A service shows its own mark, taken from its
project's own source, and a feature of Orivon's own shows Orivon's, never a third party's;
`src/renderer/assets/integrations/README.md` records where each file came from and on what terms. The page draws a letter tile
for a row that names none. An installed row has no mark: the icon its declaration names is vetted and drawn from
the site's own files, and never takes a built-in's mark (section The icon), so a site cannot show the mark of a built-in
beside its own name.

**The Web3 mark.** Every row of every list of integrations, built-in or installed, wears the Web3 mark the Web3 Score providers earned the
integration (`src/main/integrations/integration-marks.ts`): the graded mark of the level the first provider that judged it gave,
in that provider's look of it, with the mark the evaluation names beside it and the red "!" when a provider warns; Web? while the
providers are being asked and when none judged it; while the first provider in the person's order has yet to answer, the Web? of a
row keeps the red "!" of a warning a later provider gave. It stands between a row's name and how it is doing; in the Loading table, which
says nothing of health, between the source's note and its mode; and on the card of an extension and of an integration in the Health view,
after its name. A placeholder row
and a widget wear none, for neither is an integration's code; nor does a shared copy under Libraries, a file kept by its hash that
is no row of the registry, so no provider is asked about it. The mark rides on each row `list` answers; the Loading table and the
cards of the Extensions type read it from the rows the page holds (a card names its row, `parts.integration`), and the page draws it
again when an answer lands, so opening the section never waits on a provider. The page of an integration shows the same mark beside its name, with the offering site's own score
below it, worded as the site's. The rule is that of [the Web3 Score provider](web3-score-provider.md): no built-in is
exempt.

A built-in row and the provider that answers for it carry one name, so the row in Integrations and the name in a question are the same: "Helios" for the Ethereum light client, "Orivon's ENS resolver" for ENS.

A call of a code goes to the rows that provide it and are on, in the person's order. A row that asks answers no call
(asking belongs to loading), and a provider the browser ships with no row of its own, such as the Web3 Score
provider, answers after the rows. An integration that named a row for a code in its own record (found by the code's
module) is answered by that row alone while the router would ask it: the row is on, Orivon has not turned it off, its host
is not being passed over for failing, and the browser itself does not answer the group. When any of those stops being true
the person's order answers, as it always does for a built-in, which has no record of its own to name a row in.

**Health.** Each row reports `working`, `starting`, `needs setup` or `failing`. A node, Helios and a tunnel
read their switch first ('Turned off in Settings' for a tunnel; a node's is its row in Integrations, under Loading for the IPFS node), then what the node says ('still syncing' for Helios
while it has not caught up). A row that works on its own but uses a code that nothing which is on and works can
answer needs setup for that code: ENS reads 'no Ethereum node' while Helios is off, and the Health view
offers to find one for the code. A payment facilitator reads the same way for the node or service its
page asks through the router (Uniswap 'no Ethereum node', Boltz 'no Bitcoin node' or 'no Boltz node'). The direct
transfer pays in the coin it is asked to pay, so it lists its Ether uses and its Bitcoin uses as two families and needs
setup only when neither family is answered whole: a person who pays in Ether only, with the Bitcoin node off, sees it
working. THORChain swaps between the two chains, so every swap has a side on each and it needs both. A use counts as
answered only by a row that is on and that itself works or is starting, so Helios switched off, off for
the run, or still syncing answers nothing and the Uses lines of the rows that use it read as the status does. The
reading only informs: a facilitator whose row is on is still asked, because a payment on the other coin does not
need that node.

### Pre-installed sites

A build can carry the files of a site, the ids of the integrations it adds from them, the bundle hash the files must have and the publisher
the build read for the site (`src/packages/preinstalled.ts`; the files are in `resources/preinstalled-sites/`). It can also turn a package of
`src/packages/` into such a site (`src/packages/preinstalled.ts`; `src/main/preinstalled/README.md` says how a package becomes a packet). Either way the
build writes the site's files to a folder of the packet store beside the main build, `out/main/packets/<store>/`, and embeds in the main build only that folder's
name, bundle hash and what the build read of its checked manifest (namespaces, look, declarations, `package` block); a run reads the folder back and refuses the site when a file is missing or is not the one the build hashed, and reads nothing else of it at a start. Which sites a build carries is
a decision of the build; this build lists `qrwallet.orivonstack.eth`, which adds its `qr-wallet` Account, `nymvpn.orivonstack.eth`, which adds its `nymvpn` tunnel with its background execution off until it is used (`starts`), and the packet `boltz.orivon.eth`, which adds the Boltz node (`BOLTZ_NET_0_1`, row id `https://boltz.orivon.eth#boltz-node`) and the Boltz swap. Nothing about a row says it came from here.

- **At the first start of a profile** the browser runs the install's own runner for each listed site, in the
  person's normal profile only. The runner reads the manifest and fetches the files from the packet store's folder through the loader's own path, so the
  files are verified against the root the plan read, and every check of an install still runs except the test hosts of a package the build
  carries (the next point): the refusals, an id or a namespace already held, the size limits. The question is answered as drawn, as pressing Add
  to browser answers it, and the grant records the publisher the build read. It adds with no sheet and no tab.
- **A package the build carries starts no test host, in the passes of the pre-install that ask for it.** These are the pass that adds the packages the build carries (a profile's first start, and a later start for a packet its record does not hold as added) and the background rounds that try again what it left refused. Its files are still refused unless they hash to what the build embedded, and every check
  that reads only the declaration, the files or the profile still runs: the plan's refusals, a standard's file, hash, validation and code, a decoder's
  file, hash and limits, the name contracts' declared shape and chain read, the search address and the catalogue feed, and, for an Address list hosted as `data`,
  its paths' fit to the coin's keys and the lists the profile already offers. What does not run is what needs a host: the vectors of the codes a page or a
  component provides, a decoder's vectors, and the Crypto and hosted Address list tests. The vectors are a fact about the build's own bytes, so the
  build's tests run them (`test/integrations/e2e-packet-checks.test.ts`). Such a record holds no count of tests, and the integration's list row, its hero chip and its page say it came with the browser, where a verified one says "Verified implementation".
  Only the pre-install's runner is given this way (`carriedByBuild`, `src/main/integrations/carried-checks.ts`), and only by a start that asks for it
  (`testHosts`): a person's Add of the same package, an update, a Try again on a resolver and a site a test hands in by folder make every check, test hosts
  included. A test build can ask for every check at any pass (`ORIVON_TEST_PACKET_CHECKS=full`). The pass's log line says beside a try whether it was checked by the build.
- **The profile writes each try down first** (`integrations/preinstalled-sites.json`, an entry `<origin> <outcome> <tries>`) and writes how it
  ended after. A site whose outcome is `installed` is never tried again, so a row the person removed is not added back by a later start; nor is a site whose
  outcome is `present`, which the profile already held in full (the person added it before this build listed it) and so counts as added. Any
  other outcome, a refusal, a cancel or a try the browser stopped in the middle of (left as `started`), is tried again at the next start. Only
  a try that ended in an answer about the site counts, up to three in all, after which the site is left: it was added, it was held, or it was
  refused for a lasting reason (its files, its declarations, a vector that failed). A refusal that comes and goes (a host that did not start, a
  feed that did not answer, a download or a write that failed: the list is `PASSING` in `src/main/integrations/run-refusals.ts`,
  by refusal code and never by site) and a cancel count for nothing, so a start offline never uses the tries up; a run of five starts the
  browser stopped in the middle of, with no answer between them, gives the site up as well. A record that cannot be read tries no site, and the
  file is kept as it is.
- **The first window waits for no packet; web pages wait for the first pass.** The pass begins when the window is shown, or after 5 seconds when
  none is (at once when the record lets no packet be tried), and web pages wait for it, at most 20 seconds; a pass that has not finished by then goes on in the background,
  and the payments left in flight resume then. A new profile's content blocker comes from a package, and
  the `ipfs`, `bzz` and `web3` schemes have no "being added" state, so a page loaded before the pass could miss them (names say they are being added, and wait). After the packets and the vendored sites, each site a pass left refused for a passing reason is tried again in
  the background, after 15 seconds, a minute and five minutes; what is still refused is tried at the next start (`src/main/preinstalled/launch.ts`).
- **A try that does not add the site is reported.** Its files not matching the list, a refusal of the install, a row of the same id held as
  another version of it, a cancel and an error are each noted through diagnostics with the site and the reason, so `orivon://report`
  names it, and the log line of the note carries the number of the counted try (or says the refusal is not counted and the site is tried again)
  and, for a host that did not start, the reason the host gave; the third counted try's note says the site will not be tried again, and so does the note of a
  site given up after its starts were cut short. Nothing is shown over a tab.
- **The row is an ordinary added copy.** It has the origin, bundle hash, declaration snapshot, grants and publisher baseline a network add of
  the same files writes, and is judged under the same identity, `integration:<bundle hash>#<id>`. It follows the site's name to new
  versions as any added copy does, one update question for the site. Remove removes it and it stays removed; "Add from a site..." adds it back
  from the network. No serving, trust, Settings or update code names these rows.
- **What a first start leaves out.** It makes no offer to replace a provider of a code the person already has, does not turn on the AI
  agents switch, asks no Web3 Score provider how a node is rated (only the question shows it), adds none of the extensions a site carries, and runs no update. The first copy holds no content root in its pin, since it
  came from the build and not from a name; an update compares declarations and does not read it.
- **No request can ask for it.** The files and the answer as drawn are given to the runner when the pre-install builds it, and are never a
  field of an install request: a page, an IPC message, the dev route and the install test hook cannot take that path.

## Install checks

Adding an integration from a site starts with a plan. The plan reads the site's declarations through the
loader, at the root the site's name leads to now and never from a page, and writes nothing. For each
declaration it lists the rows to add, the grants of the integration itself with their risk, the codes it
uses with the groups of each and who answers them now, the paths in the site's bundle that it needs at run
time, and the offering site's score. It carries the root and the manifest it read, so the bundle is pinned
at the same root. A declaration that fails a check is listed with the reason in words and is not installed;
the others of the same site still are.

| Check | What it refuses |
|---|---|
| Private window | Any install, before anything is read. Use on the fly and the copies of integrations the person allowed run in a private window; adding one does not |
| Runnable | A type or a hosting this version of Orivon cannot run yet |
| Namespace | A `name-resolution` namespace that is reserved, or that Orivon cannot route (section Name resolution) |
| Scheme | A `protocol` scheme that cannot be the label of an address host, or that is reserved (below) |
| Claimed scheme | A `link-scheme` whose scheme a protocol serves as an address, since the browser opens such links itself |
| Cycle | A declaration that closes the chain section Registry describes, counting the declarations installed in the same step beside the registry's rows. A cycle the registry already holds is not the new install's |
| Provided codes | A code whose module is defined for another kind of integration, and a code the core answers itself, as a whole or in every group. A code only the browser calls is refused unless the browser itself calls it on that type: a network node may provide one whose module is of kind `network-node` and is then asked for the grant `browser-calls` (section Answering the browser's own calls in [`integration-hosting.md`](integration-hosting.md)) |
| Defining a code | A `standard` whose code has no definer, one Orivon ships, or one whose definer is not the offering site's own `https` host (no port, no subdomain) |
| Reach | Below |

**Reach follows the type** (the egress and logic classes say which codes a type may use and gate no socket; a socket is the declaration's `capabilities.net` and what the person granted, under Reach in
[`integration-hosting.md`](integration-hosting.md)). A type of the egress class (network node, data
gathering, tunnel, protocol) uses no code that reaches keys, addresses, an Account or payments. A type that holds
keys or addresses (account, crypto, address list) uses only codes Orivon defines, and of those only groups
whose calls stay with a provider the person ordered: reads of Bitcoin and Ethereum on the read-only
profile, prices and scores. It uses no group in section `write` (what a crypto names in `sends` and in the `codes` of a page's name is no
use of its own: the browser sends what the person signed, and a page's request runs on the page's grants;
`main/integrations/crypto-nodes.ts` holds both to Orivon's codes of a chain's nodes), and no read whose argument picks the party
it reaches: name lookups, IPFS reads and Swarm reads. The other logic types may use those, and the prompt
names each one: 'Can send what it sees out through name lookups', 'Can send data out through IPFS (add)'.
No type but an AI agent uses a code that reaches keys, addresses or payments beside another that can send data out: an
agent may, whoever made it, because the browser asks the person about what an agent does call by call, and the question that
adds one says so ([ADR-0283](../decisions/ADR-0283-an-ai-agent-may-hold-the-wallet-beside-the-web.md)). An agent that declares a
network of its own uses no code that reaches keys.
A data or page type acts as a site does and is asked as one. A function of a code Orivon ships has a
verdict in `OFFICIAL_FUNCTION_REACH`, and one without a verdict counts as sending data out.

### Adding it

After the plan, an install fetches the site's files if any item needs them, checks what each integration claims, asks the
person once and then writes. The files are fetched and verified by the loader against the root the plan read, into a
store of their own (`integrations/bundles/<originHash>/`). They are pinned once the person agrees, except that a page node's bundle is pinned for its tests before the question and released on any refusal or cancel (unless another integration of the site runs from it). The checks:

| Type | What is checked before the question |
|---|---|
| Catalogue | The feed is at the content identifier of its file and answers as a catalogue (`orivon-catalogue/1`, at most 2000 entries) |
| Search | The address is one a search can be made with: `https`, or the scheme of an address Orivon opens, with `%s` once and not in the host (the manifest's own rule) |
| Standard | The module is among the site's files, hashes to the declaration's hash, validates, defines the declared code, and a WebAssembly decoder it carries passes its own vectors in the decoder host |
| Network node | A node that runs as a page names its page (an entry), and one that runs as a component names its module. Either is started as a host of its own over the files already pinned for it, so its tests run against what would be added. The standards the site defines in the same install or update count beside the browser's own, so a node is tested against the code its site defines, and a standard the site edited replaces the held one for those tests (a code another origin defines is never replaced). A component's Worker is given no network in that host, and each socket it opens is refused, so its glue may name sockets and a test that needs an answer from the network is one the author marks `live` |
| Name resolver | The contracts it declares are vetted first (section Name resolution). A resolver that runs as a page names its page (an entry), and one that runs as a component names its module. Either is started as a host of its own over the files already pinned for it, with no network and no grant, and the vectors of each names code it lists go through that host's channel, so a resolver whose page answers what the standard says to refuse is refused with the count of the tests it failed, the same as a node. A build that cannot start the host refuses the resolver rather than add it unchecked |
| Payment | Every route it declares is one the browser's executors can carry out (from Ether, a pinned token or Bitcoin, into one of those or a Lightning invoice), it uses no code that reaches the person's keys or payments, every code it uses is defined beside it or by Orivon, and its page, started as a host of its own over the files just pinned, answers `FACILITATOR_0_2` as the standard says ('This version of Orivon can pay from Ether, Bitcoin or a token it knows, into one of those or a Lightning invoice, so it cannot offer atomic-swap:BTC>XMR.'). It is never carried into a private window |

An integration that provides a code also runs the vectors of the module that defines it, through a host of its own. A package the build carries
runs none of them at its first start, and its record holds no count (section Pre-installed sites). The tests that passed are kept in
the record and shown as 'Checked: N tests passed'. 'Verified implementation' needs every vector that ran to pass and at
least one of them to have expected a value or a shape, so a run that passed only refusals does not earn it.

A node is held to the vectors of the groups it declares, not to those of the whole module. A code on a profile
(`ETH_NET_0_1_READONLY`) covers the groups of that profile only, so a node declared for it is not asked to broadcast, and the
router never hands it a call for a group it did not declare. The vectors that run offline (the refusals of an address that
is none, of a range too wide, of a transaction that is no transaction) go through the channel of the node's own host, below
the adapter that tells an asker only 'unavailable', so a node passes by refusing with the code the standard names. A vector
whose arguments break the shape of the function (an amount in the wrong form) is refused by the browser before the node is
asked, so the node passes it by being there. A node
that fails is refused before the question, with the code and the count ('Chain node did not pass the tests for
ETH_NET_0_1_READONLY: 2 of 5 failed.'), and nothing it needed is kept: the host is stopped and its storage cleared, and the
files pinned for the tests are released unless another integration of the site runs from them. A build that cannot start the
host refuses the node rather than add it unchecked. A node that runs as a component is held to the same tests, through the same channel of its host, and a component that answers other than the standard says is refused the same way.

A host is told, when it is started, which codes its declaration provides and the functions of each that a page answers, and `provide` refuses `invalid` for a code the declaration does not provide, a function the module does not define, a defined function the page lacks, and a group the browser answers itself.

The question also says the integration level of the node's content: the level the person's Web3 Score providers give the
content the node was pinned from, or 'Not rated'. The node's own claim about itself is never shown as a level.

The question has one row for each grant of the integration itself and each group of each code it uses. Each kind the
declaration lists in `capabilities` is one more required row, in the words a site's prompt uses for the same kind and with the
one risk table's risk for the patterns the declaration names, and under it the sentence a site's row says, such as the home-network or
`localhost` addresses a wildcard does not cover. A name resolver that lists
`gateways` has one required row naming every host. A row the
integration cannot work without has no switch and reads 'Required'; the others start on. A button that adds needs a
second press while a High or Severe row is on. Only Add to browser adds anything.

The writes follow one order, and a failing step takes back the ones before it: the bundle is pinned, a standard's module
is added to the live registry, the code grants of each integration's own principal are recorded (marked as asked at
install), the principal is registered with the broker from its declaration and granted each capability kind it accepted over
exactly the patterns the declaration names (starting from nothing: a principal of the same name that was removed holds none of
what it held), each grant record is written with the hash of its declaration, the hash of the bundle and the conformance run,
and the rows are added last as one change. The kinds are held by the broker's one grant ledger under the integration's
principal, as a site's are held under its origin, so the record keeps none of them. At each start every installed principal
that declares capabilities is registered again from the declaration its row holds and the version its record holds, so its
persisted grants come back there and nowhere else, bounded by that declaration; the site's current manifest, and anything a
frame sends, never builds a principal's manifest. The site's current manifest is never read again for an integration that is
added: what runs is what the person accepted, until an update is accepted. Adding what is added already asks nothing, and
a declaration the site has changed since is refused with that reason.

**One bundle for each offering site.** The integrations of one site that need files share the bundle pinned for the
site. Adding another when the site now serves other files is refused ('Update the integrations of <site> first').

**Removing.** The integration's host is stopped first and waited for. Then its code grants are removed, and a standard it
defined takes every grant on its code with it, on any site, on every profile of the code and on the lower minors it served.
If the disk refuses those grants the integration stays listed, to be removed again. Then its rows and record are removed
and the standard leaves the live registry; only after that are the partitions its code kept in named anew, so what it kept
in the IPFS node is out of reach and the node's page lets go of it when it is told (a partition that cannot be named anew is
logged and does not stop the removal), so a host that starts in the meantime finds no row to run, and
with the site's last integration the bundle is removed.
A built-in is never removed. At each start, beside the first window, the standards of the installed integrations are read again
from their site's bundle into the live registry, each integration is held to the rules of this version and its principal is
registered with its grants. Until then no integration's host starts, Settings > Integrations waits, and web pages wait, at most 20
seconds (provisional).

**Deleting a site that added integrations.** The armed Delete of a site in Settings > Web3sites lists each integration the site added
to the browser and each extension it carried, one row each with a box that starts unticked: 'Press again to delete. The integrations and extensions <site> added to
your browser stay there unless you tick them:'. The second press deletes the site's data, permissions and offline copy, and removes only
the ticked rows: an integration through the removal above, after the site's own grants and choices and before its browser storage, so
nothing that goes runs on over data that is gone, and an extension through the removal the Extensions view uses. What was not ticked
stays installed and keeps what it holds under its own name: its record, its code grants, its host, the files it runs from, what it asked
the IPFS node to keep, and its wallet connection and address choices. What it uses that is filed under the site's origin is given back: a
dashboard in use keeps the list it reads, when the site held it before the Delete (a list the person had switched off stays off), and an
installed integration that takes a kind of link stays the active row. A library is no row of the question, but a line under the rows names the libraries and says
whether they go: they go when no other row of the site is left in the browser, a widget counted, together with the version of the site the
person kept the old one of and the files it ran from. The Delete releases only the libraries the question named, so one added after it was
shown stays. A site whose only install is a library has it named on the armed line and swept by the same Delete. A widget is the exception: it
runs as the site, so the site's permissions, storage and offline copy it used go with the site. A removal that is refused is named *integrations* or
*extensions* among what the delete could not do, and the others are still removed; so is a partition a removed
integration kept in that could not be named anew, which a second Delete cannot retry: the person is told, without a Try again, that clearing Cached files under Privacy
reaches them and clears the whole IPFS store. The lasting IPFS addresses a site made are one more row, ticked unless the person unticks it: ticked, Delete withdraws what the site
announced and deletes its keys, and a node that cannot be asked keeps the keys, reports the entry as not done and deletes them the next time the node runs. When what a site's last integration left behind (libraries, files) could not be removed, Orivon
tries again at its next start. An integration the site ran for itself alone, never
added to the browser, ends with the site. A site that added integrations but holds no permission and is not kept offline is not listed
in Settings > Web3sites: its integrations are removed in the Integrations section of Settings.

### Where an install starts

Four places lead to the one install above, and none adds anything itself.

- **The site info popover.** Its Uses page lists, under 'Brings its own', each integration the site's manifest declares that the
  browser does not have: the name the site gave it, its type in words and an Add to browser button. The list is read from the
  manifest the browser already holds for the site, so opening the popover asks the site nothing. The button starts an install
  for that one integration, and the question opens in the tab. In a private window the rows are listed and the button is
  replaced by 'Not available in a private window'.
- **The Integrations section.** 'Add from a site...' takes an address typed by the person. It is read as the origin of a site (a
  name such as `bisq.eth`, or an http or https address; one that carries a user name or a password is not an address), and the
  install is asked for everything that site offers.
- **The sheet that finds a provider for a code** adds a catalogue's candidate through the same address.
- **A folder on this computer**, under the Developer switch 'Unpacked integrations' (`developer.unpackedIntegrations`, off by default). The folder
  is read once into memory and served to the install at `https://<slug>.unpacked.invalid`, a name under the reserved `.invalid` that no site can hold and
  no resolver routes: the slug is the folder's name and the first digits of the hash of its real path, so two folders never share an origin. The install
  runs its own plan, checks, question and writes over those files, and the question says the source is a folder on this computer that no site publishes. Only
  the lookup of a public address is not run, since the folder has none. The origin is refused on every other route, so no page, message or address names it, and
  an integration loaded from a folder runs in a private window only while its own 'Allow in private windows' switch is on, as an installed one does (off until the person turns it on). What runs is the copy pinned at that moment, never the live folder: a private window is given a copy of the pinned files, holds no folder and adds, reloads or removes none.

Each entry point refuses a private window before it reads an address, with the install's own words.

## Name resolution

A `name-resolution` integration claims namespaces, each a dot and a label (`.sol`), and answers the names codes it lists in `codes`
(`NAMES_0_1` when it lists none) for the names under them. Nothing is mapped when the browser starts: the name router decides, at every
load, which of the hosts a session asks for go to the verifier (the integration path) and which take Chromium's own way, from the order of the
rows of the name's group. A resolver added for any namespace works at once, and so do its reordering, its switch and its removal, with no
restart. A name the internet answers (`.com`, `*`) is the engine's until the person moves a resolver above the engine row (section Placement
and the confirmation).

**What a protocol may claim.** The install checks refuse each scheme that cannot be the label of a host (the manifest reader skips
such an entry; a declaration pinned elsewhere or run on the fly meets the same words) and each scheme that is reserved
(`isReservedScheme` in `src/integrations/reserved.ts`, over the lists of `src/protocols/reserved-names.ts`): the schemes the
browser already means something by (`http`, `https`, `file`, `data`, `blob`, `about`, `mailto`, `javascript` and the rest of the
protocol layer's own list), every scheme starting `orivon` or `orvint` (the scheme a website links into a package's GUI by, section Packages), Chromium's own (`chrome`, `chrome-*`, `devtools`, `view-source`), the
schemes the external-link gate never hands to the system, the link schemes read with a grammar of their own (`magnet`,
`bitcoin`, `nostr`), every scheme IANA lists as permanent (a pinned snapshot, `src/protocols/iana-uri-schemes.json`, refreshed from the
registry's CSV as the list of top-level domains is), the schemes Orivon registers itself (`crx`), and the schemes of the built-in
protocols, read from their descriptors. A scheme IANA lists as provisional or historical is not reserved (`hyper`, `dat`, `ssb`, `ens`, `matrix`,
`otpauth`, `ar`, `web3` and the rest): any integration may serve the scheme of its network. What keeps the links an app opens now from moving
unseen is the install, which names every scheme, and the question asked before a row takes a scheme an app holds (section Protocols). The
lists that live in `src/main/` stay there, and a unit test holds each to be reserved.

**Claimed schemes.** The scheme of the active, working row of a protocol (not turned off, not revoked) is claimed: it joins the
table every address reader uses, while the browser runs and with no restart, and leaves it when the row is turned off, removed
or revoked, or another row becomes the active one. A claim carries the scheme, whether it follows names, the words of its loading
screen and an opaque handle for its row with the integration's name; it never says whether a row is built in, so the browser treats
every row alike. The address bar, links, `window.open`, the external-link gate, history and the page's address shown over the
loading screen then read `<scheme>://<name>/<path>` as they read a built-in scheme: it loads from `https://<scheme>.orivon/<written>`,
is shown as written, and raises no question about another program; a frame or a subresource of a page cannot load it. The verifier
host is sent the claims by `protocol-schemes`, checks them again, and serves a claimed scheme through its row (below); a host under
the suffix that nothing claims, or whose claim has gone, is answered with a page that says no integration serves the address (404,
no script) in place of the refusal a host that is no address gets. A claim of a scheme a descriptor serves, one the browser or the internet keeps, or one that cannot be
a host label is dropped. A link scheme and a protocol are exclusive: a site that offers a claimed scheme to apps is refused at
install, and an installed link scheme row of a scheme that becomes claimed stays, its group on the Integrations page saying that
the browser opens the scheme through Protocols. A `link-scheme` declaration is installable as the site's own page: its row is a
candidate beside the scheme's first built-in ('Ask each time' for most schemes), which stays in use until the person picks the
row in the question or makes it the default. A row's site is a candidate for the scheme of its row with no capability grant: the install question named the scheme, so adding the row is the person's consent to be offered its links, and the site's page reads them through `orivon.app`, as the question to make it the default and `isSchemeHandler` do. The row covers its own schemes and no other, and it stops counting once it is switched off, removed or revoked. A site that is only an app, listing a scheme in its manifest's `protocols`, is still a candidate only while it holds a grant, and so is not one for a scheme its row does not name. An address in a claimed scheme that only arrives in the launch arguments of a cold
start (`orivon:open?u=...`) is read before the registry is, so it is a search until the browser is running. An `orivon:open` link opens only
a scheme that an installed or a built-in row claims: a scheme claimed for one site's pages alone is that site's own address.

**The pages of a claimed scheme.** `fixproto://Hello/a?x=1` is sent to `https://fixproto.orivon/Hello/a?x=1`, which asks the row for
the one spelling it gives `Hello` (`canonical`, 5 s) and redirects to `https://hello.fixproto.orivon/a?x=1`; so one site has one
origin, a label reached directly is refused unless the row spells it as it is, a name that cannot be a host label is refused with
"too long, or not lowercase, to be a host of its own", and a scheme that follows names sends a name that is already a host name to
its own origin with the row never asked. The pages of that origin are read from the row (`mount`, then `read` one 1 MiB chunk at a
time, 30 s each), by the host asking main, which asks the row's provider as the verifier and only while that row is still the active
one: the host answers for no row, and the rows the browser ships and the ones a site offered are asked alike. A row's answer is
never believed past a check: a status outside the allow-list (200, 204, 301, 302, 303, 307, 308, 400, 401, 403, 404, 405, 410,
429, 451 and 500 to 504; `206`, `304` and `416` are the core's) or a header outside it (`content-type`, `content-encoding`,
`content-language`, `content-disposition`, `location` on a redirect, `permissions-policy`, `referrer-policy`, `x-frame-options`,
`access-control-allow-origin: *`, `content-security-policy`), more bytes than were asked, an answer that changes between two
reads, or one past the bounds (512 MiB, or 16 MiB when the size is not said and the answer is held whole) is a fault of the
source: a 502 page with the row's name, never a try of another row. What Orivon sets stays its own (`nosniff`, the check mark
`x-orivon-loaded-under: unchecked-https`, `cache-control`, the length, the ranges and an entity tag made from the mount's
identity, `no-store` when there is none); the row's content security policy is sent beside Orivon's, so a page can narrow what it
may do and never widen it; no cookie, service worker header or mark of Orivon's own gets through, and no page registers a service
worker. A page the row answers with a status of its own (its 404 page, a redirect to a path or to another address of the scheme)
is shown as the page, served whole to that request, never cached. When the row cannot give a page the error page says so, and
the words the row used (its refusal of a name, the detail of a problem) are shown under its name as the integration's, apart from
the browser's own lead. The loading screen lists "Checking the address" and "Loading the content" under the integration's name and
shows the progress lines the row reports while it works. A row sees a name, a path and a query to load them, the name of the load
they are for, and one opaque key for the profile space, never the origin of the page asking.

**The trust of a page a claimed scheme serves.** Nothing checks the bytes of such a page, so it is observed at Level 2 and judged by its address, as
the Web3 Score provider filed `address:<scheme>://<name>`, and it shows no more than the integration that served it is rated: an integration no provider
rates lends Level 2, one rated Level n lends n, and one rated Level 4 caps nothing. The integration is filed under what every integration is
([`web3-score-provider.md`](web3-score-provider.md) section Integration identifiers), so a row Orivon ships and a row a site offered, of one declaration,
get one level, and nothing in the serving, the level, the question or Settings asks whether a row is built in. The Web3 Score page and the site info say "Served by
<integration>" with a mark at the integration's own rating, the address and what the mount reads, which is evidence beside the level and never in it. An integration's page is never held back: its rating caps the level shown and nothing else, whatever permissions the site holds. While the first
provider is still asked about the integration the shield shows Level 2 and "still checking", and asks again.

**What a resolver may claim.** The install checks refuse each namespace that is reserved: the special-use names (`.localhost`,
`.local`, `.test` and the rest of RFC 6761, 6762, 8375 and 9476), the names networks use inside themselves (`.lan`,
`.localdomain`, `.home`, `.corp`, `.mail`, `.intranet`, `.private`), every two-letter label that ISO 3166-1 assigns or reserves,
delegated by ICANN or not (`.bl`, `.eu`, `.xk`, `.zz`) and `.orivon`. A two-letter label no country has (`.ox`) may be claimed until
ICANN delegates it. They also refuse each namespace Orivon cannot route: the label starts with a letter, holds letters, digits and
hyphens, and does not end in a hyphen, so `.123` is refused, since a host such as `10.0.0.123` would then be a routed name and fail the
certificate check. A top-level domain ICANN delegates (`.com`) and `*` may be claimed: the internet's DNS answers those names, so the
row is installed below the engine row of its group (section The engine row) and waits for the person to move it above. A namespace a
built-in serves (`.eth`) may be claimed too; the resolver's row lands under the built-in's, above the engine row (section The order of
resolvers). The checks run for an install.

**What a resolver's answer holds.** `resolve` answers `{ ownerDefault, records, provenance }` (`src/standards/official/names-0-1.json`), and the browser reads
the records as it reads an ENS name's (`src/protocols/verifier-host/integration-resolver.ts`): it reads the default and at most sixteen `records`, each a
`type` and a `value` of at most 2048 characters, and keeps a record only when its type is in the table, its value is that type's own form and, for a
server, the URL fence passes it. It drops any other record on its own. The source is the name of the resolver's row, never a word of `provenance.by`;
`provenance.proven` and `block` are the resolver's word and are believed as it gave them (unproven when it says nothing, or when `block` is not a safe whole
number), and the level shown beside what the resolver served is what the person judges that word by. A
reply that held something and kept nothing is a failure of the row, never a name with no records. A resolver that has no record for a name answers
`ownerDefault: null` and `records: []`.

| Field and `type` | The value is | The browser keeps it as |
|---|---|---|
| `ownerDefault`: `ipfs`, `ipns`, `bzz`, `arw`, `web3` | The address with its scheme: `ipfs://<cid>`, `ipns://<key or DNS name>`, `bzz://<64 hex digits>`, `ar://<id>`, `web3://<0x address>` (`:<chain>` after it when the contract is not on Ethereum) | The Site Owner Default |
| `records`: `contentHash` | The contenthash as the chain stores it (EIP-1577, ENSIP-7): `0x` and whole bytes in hexadecimal, as ENS's `contenthash(bytes32)` returns them, in either case of digit | The Site Owner Default, after `ownerDefault` |
| `records`: `ipfs` | `ipfs://<cid>`, or `ipns://<key or DNS name>` | The `content.ipfs` record |
| `records`: `bzz`, `arw` | `bzz://<64 hex digits>`, `ar://<id>` | The `content.bzz`, `content.arw` record |
| `records`: `magnet`, `ethfs`, `web3` | `magnet:?xt=urn:btih:<hash>`, `eth://0x<40 hex digits>` (the pointer of the EthFS file), `web3://<0x address>[:<chain>]` | The `content.magnet`, `content.ethfs` and `contentcontract` record |
| `records`: `https`, `http` | An absolute URL with no credentials, on the port of its scheme and not on this computer or a private network | The `content.https`, `content.http` record |
| `records`: `ddoc` | `sha256:<64 hex digits>`, the hash of a DDOC bundle | The `content.ddoc` record |

A `contentHash` value is decoded as the bytes of an ENS contenthash are, and kept when they name IPFS content, an IPNS key or DNS name, Swarm content or an
Arweave transaction. An empty `0x`, hexadecimal with an odd number of digits or a stray character, an `ipfs://` text (that is a `records` entry of type
`ipfs`), the bytes of an `eth://` address, a codec this build does not read and a value longer than 2048 characters are dropped. A resolver that answers a
name registry on a chain hands the bytes it read over as they are and writes no decoder. Several `contentHash` records load in the order the resolver gave them,
after `ownerDefault`, each pointer once, through the rows of the type of what it names; the Site Owner Default row of Loading (`orivon://settings/integrations/loading`)
decides whether they load at all. Any other `type`, `link` and a lower-case `contenthash` among them, is dropped.

**Address records and every other name.** A namespace in a declaration is a dot and a label, or `*`, which stands for every top-level domain no other
group of resolvers claims; the label may be a top-level domain ICANN delegates. A resolver may answer a name with the address of a server as well as
with content: the names standard `NAMES_0_3` adds the record types `ipv4` and `ipv6` to `resolve` (`src/standards/official/names-0-3.json`), and a name is
connected to an address only from a resolver that provides that code, which it does by listing `NAMES_0_3` in its `codes`
(a resolver that lists none answers `NAMES_0_1` alone, and `NAMES_0_2`, which adds the group that changes where a name points, may be listed too). The address is read as the records write it (`src/protocols/verifier-host/address-records.ts`:
four decimal numbers with no leading zero, or RFC 4291 text with no zone, at most sixteen records) and is dialled only when it passes `isPublicAddress`,
the check a DNS answer passes (`isPublicUnicast`, security model T12): no loopback, private, link-local or shared address and no range set aside for
documentation, benchmarks or multicast, in either family or written inside an IPv6 address. The connection keeps the name, so the site's own certificate is
checked as for any site.

**The engine row.** Every group of name resolvers holds a built-in row for the browser's own engine, shown as "Orivon" with the tag "Built in
engine" (`engine: true` on the entry, id `builtin:chromium-<label>`, `builtin:chromium` for `*`; `src/main/integrations/builtins/engine.ts`). It is
the one row that is not an integration: it has no publisher and no page, so a row's menu offers neither Details nor Remove for it, and nothing
branches on a row being built in to tell it from the others (`isEngineRow` does). It stands for the browser's own resolution, and who looks a name up
is the site's route: for a site that goes direct, Chromium's resolver does (the computer's setting, or the Secure DNS setting); for a site that goes through
the person's proxy or a tunnel, that proxy or tunnel does; behind the system's proxy it is the proxy, unless the Settings switch "Look up site addresses in
Orivon, not in your proxy" is on, which has Orivon look the name up through the proxy. The rows above it are asked first, in the person's order. Switched
off, it keeps that group's names off every lookup it would have made, so a name no row above answers does not open; in the group of every other name it stays on while no row above it
is on, since the group would answer nothing (`engine-needed`). The group `*` is titled "Every other name" and is always listed, with the engine
row alone when no resolver claims it.

**Placement and the confirmation.** An installed resolver lands directly above the engine row of its group, under the rows already above it, so a
name the internet does not use (`.orv`, `.ox`) works as soon as it is installed. A namespace the internet's DNS answers (`*` and every top-level
domain ICANN delegates, `isEngineFirstNamespace`) lands below the engine row, where it is never asked. Moving a row above the engine row of such a
group is refused by the registry (`needs-confirmation`) unless the call says the person confirmed it, and the page asks first with a sheet that
says "<Integration> will answer names ending .com, in place of the built-in engine, which looks them up on the internet's DNS or lets your proxy or tunnel
do it." (for `*`: "<Integration> will answer every name no other resolver covers, in place of the built-in engine, which looks them up on the internet's DNS or
lets your proxy or tunnel do it."). A confirmed move records on the entry that the person placed it (`enginePlaced`), so the next start keeps it
there. At each start a row that stands above the engine row without that record, in a group whose namespace the internet answers (a label ICANN
delegated after the row was installed), moves below the engine row once and records it, so the person may move it back up
(`settleEngineFirst`). A move among the rows above the engine row, or below it, needs no confirmation, and neither does any move in a group the
internet does not answer.

**A domain a proxy is found to resolve.** A top-level domain that the internet's root zone does not hold, and that a tab on the person's own
proxy or on a tunnel integration opened a name under, is found for that proxy (`src/protocols/found-domains.ts`; [`egress.md`](egress.md) section
Domains a proxy is found to resolve says how it is found and why its names open nowhere else). Name resolution lists each one as a group of its own,
after the groups of the other namespaces and before "Every other name", with one row: the engine row, "Orivon" tagged "Built in engine", the line
"Through your proxy, found automatically" (the tunnel integration's name for a domain found for one), a switch and a Forget button. The group has no
grip and no menu, and its row is never moved: nothing stands above it and the page offers no placement. Switched off, the row keeps the domain's names off
every lookup, its carrier's included, and says so; Forget removes the record, and the domain is found again the next time a name under it opens
through a proxy. A private window keeps the record in memory only, switches a domain for that run and forgets none. A name resolver installed for the
domain takes it over: the record forgets the domain, the resolver's group is the one the page shows, and the resolver lands above the engine row as for
any namespace the internet does not answer. A proxy's address cleared or changed forgets what was found for the old one, and so does uninstalling the
tunnel integration the domain was found for.

**The account a name is paid to.** The names standard `NAMES_PAY_0_1` (`src/standards/official/names-pay-0-1.json`) holds one function, `payTo(name, coinType)`,
which answers the account the name is paid to on one coin: a `recipient`, an account of that coin or `null`, with the provenance of `resolve`. It is a code of its own and
a resolver lists it in `codes` beside a code that looks names up (`NAMES_0_1`, `NAMES_0_2` or `NAMES_0_3`): a function added to one of those would break every resolver
that provides it, and a payment power inside `NAMES_0_3` would tie it to the power to send a name to a server. The manifest refuses `NAMES_PAY_0_1` alone, because a row
that answered payments and nothing else would leave every name of its namespace unloadable. A resolver that lists it says so at install ("says which account a name is paid
to"), at the risk of the type, and its reach is `sends`, as `resolve`'s is. The coin type is ENSIP-9's number: `0` Bitcoin, `60` Ethereum, `0x80000000` together with a chain id from 2 for an EVM chain.
`src/standards/pay-accounts.ts` says, from the standard's own data (`pay-accounts.json`), which of them a name may be paid on and reads an account from text, and the ENS package reads one from ENSIP-9 bytes (`src/packages/ens/integration/coin-types.ts`): an EVM account in EIP-55 case, the zero account
as `null`, a mainnet Bitcoin address in lower case and never a testnet one. The router keeps three rules for `payTo` (`src/main/standards/call-rules.ts`). A coin type this build cannot check an account of ends the call `invalid` before any resolver is asked. The first
resolver of the name's namespace in the person's order that lists the code answers alone: when it fails, times out or is not to be asked, the call ends and no other resolver is asked in its place,
which `resolve`'s walk still does, because asking a second row only when the first is down would change who decides where money goes. A row the person has not turned off keeps that place when it cannot answer (revoked by Orivon, passed over for failing, asking, stopped or with no provider running): the call ends `unavailable` at it, and only a row the person turned off is skipped. And the answer is written in its canonical text, or the call
ends `invalid`: a mixed-case account with a wrong checksum, a testnet address, another coin's account and any other value that is no account of the coin asked. `orivon://report` counts each refusal,
and each call that ended at its first resolver, by the code and the function, never by the name or the account. The wallet's send form asks this call itself, as any caller does, and main keeps the answer under an id the page names (the page never hands main an account); `orivon://report` counts how those lookups ended in `browser.walletSends`, as counts alone.

Orivon's own ENS resolver (the package `orivon.ens`) provides `NAMES_PAY_0_1` for `.eth`. It reads `addr(node, coinType)` through the Ethereum read code
of the nodes the person ordered, at the block the node that answered says it verified, so its answer is proven only when that node proves its answers and names the block; a node that does not prove its answers
is named and the answer is not proven. Its row is the first resolver of `.eth`, which the group keeps first, so a `.eth` payment lookup ends at it even when it fails: a second resolver of `.eth`
is asked only when the person switches ENS off. A lookup that serves an AI agent or a protocol integration follows no offchain gateway, as `resolve` does, and a name answered off the chain is `unavailable`
in the words that say so; a record that is no account of the coin is `unavailable` in its own words, never `null`, which would claim the name holds none. `orivon://report` counts how each lookup ended with the
lookups of records (answered, refused for being offchain, failed), never by the name or the account.

**The account that controls a name.** The names standard `NAMES_OWNER_0_1` (`src/standards/official/names-owner-0-1.json`) holds one function, `owner(name)`, which answers the account that
controls the name, written as its namespace writes an account and in lower case, or `null` when the name has none, with the provenance of `resolve`. It is a code of its own for the reasons
`NAMES_PAY_0_1` is, and a resolver lists it in `codes` beside a code that looks names up; the manifest refuses it alone. Any caller may use it, a site included, at the risk of `resolve`
(2, *provisional*: the first read of an owner that a page puts to use settles it). A resolver that lists it says so at install ("says which account controls a name"), at the risk of the type, and its reach is `sends`.
Nothing is routed to the code yet: the browser reads who publishes a site that offers an integration through the verifier host's own owner read, and the module and the manifest's reading of `codes` are what exist.

**Contracts of a name system.** A resolver may declare `contracts`, up to four contracts of its name system on an Ethereum chain the browser
runs a node for. Each carries its address, the Keccak-256 hash of its code (behind an ERC-1967 proxy, also the implementation and the hash of
that code), the namespace its names belong to and up to 16 functions. A function names the shape of what it does, one of eleven:
`claim-name`, `give-name`, `set-record`, `clear-record`, `set-manager`, `clear-manager`, `set-primary`, `clear-primary`, `prepare-wrap`,
`wrap` and `unwrap`. It also names the part each argument plays (`name` as a label, a DNS name or a full name; `key`; `account`; `token`;
`value` as an address, text, a contenthash or a `bytes32`) and, for a shape that changes something, the view function that reads what is
there now. Without a declaration a call to such a contract reads as any other contract call: in the words of the person's Web3 Score
providers when they explain its function ([web3-score-provider.md](web3-score-provider.md) section Functions), and 'Contract call (unknown
function)' when none does; with one the signing sheet reads what the call does, in the browser's own words for the shape. The integration supplies no text: the headline, the rows and the chips are the
browser's, and what the contract holds now is the browser's own read through the person's Ethereum node, marked `(not verified)` when the
node cannot prove it, never the resolver's answer.

- *Refused at install, with no network.* A function whose selector one of the browser's own readers owns (tokens, Permit2, ERC-721 and
  ERC-1155 transfers and approvals, content hashes) or that forwards or grants authority (`multicall`, `execute`, Safe `execTransaction`,
  `upgradeTo`, `transferOwnership`, `grantRole`), computed from the signature and never from its text; a contract the browser pins for any
  purpose, or another installed integration declares; a signature that is not canonical; an argument with no part, a part used twice or
  a type outside the closed set; a function that does not fit its shape; a namespace the integration does not serve, or `*`. Any one
  refuses the whole integration.
- *Checked against the chain, at install and at every sheet.* The code at the address hashes to the declared hash, the proxy slots are
  what the declaration says (a proxy that is not ERC-1967 is refused, and so is a plain contract whose code can `DELEGATECALL`), and each
  declared selector is in the code. A node that does not answer at install leaves the declaration installed and unchecked; the sheet
  checks it before it reads it.
- *Read only once the person's providers have checked it.* A declaration is read for a call while the integration is on and answers for the
  name's ending and every Web3 Score provider the person uses lists the declaration's hash (the SHA-256 of the canonical JSON of one entry of the
  `contracts` list) in its evaluation of the contract's operation. An entry that changes is another hash and is read again once the
  providers list that one. Until then, and whenever a check fails, the call reads as an unknown call does.
- *Never a change of risk.* The risk of the call, its operation score and the presses it asks are what they are with no declaration: the
  screening reads the payload without it, so a declaration lowers nothing, and a wrong confirmation can mislabel a call but cannot change its risk. A name is drawn
  only inside the integration's namespace, from ASCII labels. A call that sends coin, a name given only as a hash and a series of
  transactions are not read.

The shapes are the browser's: a name system with a call outside them waits for a browser release. In this build the manifest names
`contracts` as a member of a name-resolution entry and skips an entry that carries one, listing why: the install checks, the provider
confirmation and the sheet that read a declaration follow.

**Name gateways.** A resolver may declare `gateways`, at most four: the web hosts that serve the names of one of its namespaces, as
`{ host: 'eth.limo', namespace: '.eth' }` serves `vitalik.eth` at `vitalik.eth.limo`, so an address `<labels>.<host>` stands for the name
`<labels><namespace>`. A host is lower-case ASCII of two labels or more, with no scheme, port or path, and each is listed once; the namespace
is one of the resolver's own, never `*`. The browser refuses the install when a host is a public suffix, ICANN's or a private one, or is equal
to, under or over a host another installed name resolver declares or the browser lists itself. A declaration grants nothing: the install
question lists the gateways in one row ("Opens links to eth.limo and eth.link as .eth names, and replaces what any website loads from there, scripts
included, with those names' files", risk 7, *provisional*), and an update that names
a host the person has not accepted asks again. A gateway is in force while the resolver's row for the namespace is on and not revoked and the
person's record holds that row on (the rows the browser ships list theirs themselves and have no row to accept).
In force, an address under the host opens as the name, a tab's own address and what a page loads from it, a frame excepted, whenever the
browser can load the name now and the person's setting to open gateway addresses as names is on (Settings, Web3; on by default). A link another
browser opens for a name in the namespace is written with the first gateway in force for it, and a namespace with none has no such link. The
core holds the setting and the mapping and no host: every host comes from a declaration.

A protocol integration may declare `gateways` too, as a different thing that shares the shape. Each has a `namespace` of the form `<scheme>:` for one of its
schemes (`{ host: 'gateway.example', namespace: 'web3:' }`): at most four, in the order a link should prefer them, each host once, a host lower-case ASCII of
two labels or more with no scheme, port or path. They write links and nothing else. A link copied from `web3://<label>/<path>` is
`https://<label>.gateway.example/<path>`, written with the first host of the integration in use for the scheme (its row on and not revoked; an idle or off
integration's hosts write no link), and only for a name that is one lower-case DNS label of at most 63 characters: any other name, and a scheme with no
host, has no such link, so a name a page chooses never moves the link to another host. The address under the host is never read back.

Declaring one grants nothing and opens nothing in Orivon. An address under the host is never opened as the name or as anything else, a gateway of a
protocol never enters the rule that opens gateway addresses as names, the browser never fetches from the host, and the member adds nothing to what the
integration may reach (`capabilities.net`). The install asks nothing about it, and it claims nothing: it refuses no other integration's install, and two
protocol integrations may list the same host. The browser refuses the install when a host is equal to, under or over a host a name resolver or
the browser lists as a gateway, or is under a top-level domain a name resolver serves (so a copied link never opens as a name in Orivon, which would be a different
name than the content copied), or is not a name by the one name rule (`nameRefusal`, `src/standards/dns-name.ts`), which refuses every top-level domain the browser keeps
for itself: `.orivon`, `.localhost`, `.local`, `.internal` and the rest, which only Orivon or the reader's own computer or network answers (a shared link would point
its recipient at their own computer). Any other host, a public suffix included (`ipfs.dweb.link` is one), is the integration's choice: it is where the integration
sends the people it shares a link with. A resolver installed after the protocol that lists a host it overlaps, or that serves the top-level domain a host is under,
leaves that host out of the links in force, with a line in the log, and refuses nothing.

**The order of resolvers.** The rows of one namespace are asked in the order the person sees them in the list: installed name
resolvers, Orivon's own ENS resolver for `.eth`, and the browser's own engine as a row among them. Main hands the
host every group again whenever the registry changes it (`name-resolvers`), and the host reads it for each name, so installing,
switching, removing or moving a row applies to the next load of a name with no restart.
A name is walked through the rows of its last label's group (the group of `*` when it has none) by these rules, which are the same
for every row, built in or installed (`src/protocols/verifier-host/name-chain.ts`):

- **Off:** the row is skipped, and the next one is asked.
- **Stopped or revoked:** the chain ends on a page that names the resolver that waits for the person (stopped) or is on the
  revocation list (revoked). The name never falls to the row below it or to the engine, because an integration the person has not
  accepted must not be walked around.
- **Records:** the row answers, and the rows below are not asked. A row is asked over the highest names code it provides
  (`NAMES_0_3`, then `NAMES_0_2`, then `NAMES_0_1`), and `ipv4` and `ipv6` records from a `NAMES_0_3` row answer with an address
  instead; an answer with content and addresses is content. A reply that held records and kept none (a URL the fence refused, a
  type nobody has, addresses from a row that may not say them) is a failure of the row, not a nothing.
- **Nothing:** the next row is asked, unless the row could not prove it: an empty answer by the word of an Ethereum node that
  proves nothing ends the chain as not found, so no resolver below it can take a name the light client never saw.
- **A failure** that is not a plain not-found (a proof that failed, a resolver that could not answer, one that took too long) ends
  the chain with that failure. It never falls to the next row or to the engine, so a failed proof of Orivon's own ENS resolver
  is final wherever its row stands.
- **The engine row:** the chain ends and the browser's own networking takes the name. When the engine row is off and the rows
  are spent, the name is not found.
- **A row that cannot be asked** (a provider that answers no names code, or none of Orivon's own resolvers available) is a row
  that fails: the chain ends there, never at the next row or the engine.

Names under `.orivon` are the protocols' own addresses, not names of a group: no name resolver is asked about one, and the
engine never takes it.

Orivon's own ENS resolver is a row like any other. It heads the `.eth` group by default and a resolver installed for `.eth` lands
below it, but nothing pins it: its row has a grip like the others, and the person may move any row above or below it, the built-in
engine's included. An installed resolver of `.eth` moved above it answers a name ENS also holds, and one below it is asked only when ENS
found nothing. What a front does with the end of
the chain (serve the content, connect to an address, hand the name to the engine, or show the page of a stop) is in
[the verifier host's README](../../src/protocols/verifier-host/README.md).

**How a name reaches the verifier.** Nothing is mapped at launch: Chromium's resolver rules hide no namespace (the developer names, `.localhost` and
the clauses for the domains found for a proxy before the start are the only ones the launch composes), and no session's setting names a namespace or ends in `DIRECT` for one. The name router
(`src/protocols/name-router.ts`) is fed with the registry's rows whenever it changes (`src/main/verifier/name-router-feed.ts`) and puts a domain
on the integration path when an integration row of any state stands above the engine row, or the engine row is off, and on the engine path
otherwise; `orivon`, the protocols' own suffix, is always on the integration path, and a host no group names takes the path of `*`. A domain found for a proxy is a group of its own whose only row is the engine's, so it is on the engine path (and on the integration path while its switch is off, the engine row being off), and the sessions' fence keeps its names to their carrier. A request for a
host on the integration path reaches a front in every session: a session that follows the computer is set to a script of Orivon's own that answers
the name front for it (or to the bridge, or to the name relay's listener), and a route's sessions are set to the route's front, which carries every
host and refuses or opens each name itself ([the route README](../../src/main/route/README.md)). The front asks the name chain on the route it
travels; a name nobody answers is 'Nothing here', whichever way the chain ended, and never a lookup by DNS. The omnibox, the partition stamp, the
listening gate and the names the verifier serves read the router, and the certificate check reads the decision the front made for the host
(`src/main/verifier/certificate-check.ts`). A change of the registry's rows closes the idle connections of the sessions that follow the computer or
a route, so a connection made under the old answer does not carry the next load. The installed file is a person's, and a row that the revocation
list in force names, or whose namespace is reserved or not routable, is left out on its own, never the list (`routableResolverRow`).

**In the verifier host.** The host holds the rows main sends it (`HostConfig.nameResolvers`, then `name-resolvers` while it runs) and the table's
paths as sets of labels (`HostConfig.namePaths`), so main and the host name the same hosts. A name under a namespace nothing resolves answers
'Nothing here'.

**After an install.** A resolver added for any namespace draws the install's one question and no restart: its names are answered by it from the
moment its row is written, on every kind of computer. A private window adds no integrations and so asks nothing.

**After a removal.** The row, the record and the grants go at once, and a name under the namespace is the engine's again unless another resolver
is on for it.

### Names that are not hosts

Some name systems do not write their names with dots: the Spaces Protocol writes `alice@bitcoin`. A resolver says so with `writtenAs`, at most one form for
each of its namespaces: `{ namespace: '.example', sign: '@', places: ['before', 'between'] }`. The sign is the integration's to choose: 1 to 4 characters, each one of
`! $ & * + < = > @ ^ ~`, a currency sign or an emoji. Any other is refused: `#`, `/`, `:` and the like are parts of an address, and Unicode holds many characters drawn like them. The browser
prefers no sign to another.

A page is known by a host, so each written name stands for one host under the namespace, and each such host for one name:

| Written | Where the sign stands | Host |
|---|---|---|
| `@bitcoin`, `bitcoin@` | `before`, `after` | `bitcoin.example` |
| `alice@bitcoin` | `between` | `alice--bitcoin.example` |
| `sub.alice@bitcoin` | `between` | `sub.alice--bitcoin.example` |

The two labels at the sign share one label of the host, so two names never share cookies or storage. `before` and `after` are never both listed, since their names would
stand for one host. A name whose host would hold a label over 63 characters has none, so it is not offered. The namespace is one of the resolver's own, never `*` and never a
top-level domain ICANN delegates.

**Typing such a name searches.** Text with a sign in it is an e-mail address, a handle or a search far more often than a name, and the person did not say which name system
they mean. So Enter does what it does with any text that is no address, and the suggestions under the address bar offer the name with each resolver whose form it fits, as
`Open with <integration>`, in the list that holds the bookmarks, the history and the open tabs. The row stands under the first one and is never selected by itself, and the
address bar never finishes text into such a name. Nothing is asked of a resolver before the person chooses its row. While a tab shows a site under a written name, Enter on that name
in the same tab opens it, with any path: that is the address the tab already shows.

**How it opens.** At `http://<host>/`: a server is asked over plain HTTP on port 80, with the written name in `Host` when it is ASCII, and a redirect it makes to a written name is
turned into that name's host. No public certificate covers such a name, so the page is marked "Not secure". When the name holds content instead of an address, or opens
nothing, the browser moves the tab to `https://<host>/`, where the verifier serves the content or the page that says why; and an https request for a name that is at a server is moved to http, so a tab
follows an answer that changes, or that comes late. `resolve` is given the host, never the written name.

**How it is shown.** As it is written, wherever the browser shows an address, with the label at the sign and what follows it in the strong tone, so `example.com@place` never reads as
`example.com`. What is stored (history, bookmarks, a session) is the URL. Where two resolvers use one sign, only the names of the first in the registry are shown as
written; the others' show their host, so one text never stands for two sites.

A form grants nothing. An update that adds one, or changes one, asks the person again.

## The page

The Integrations section of Settings, `orivon://settings/integrations`, is where the registry is read and changed. Settings' own
sidebar has one line for it, lit on every page of the section, with the amber dot when something needs the person. The section opens on an
index headed Play with Ownership: a search box, a shelf of packages, and the types as tiles. The search is client-side over the registry's rows and the package
cards, and lists at most eight integrations with a count of the rest. The shelf is the `packages` answer of the `integrations` domain, asked with `pictures: false`
because a package's picture can be 512 KiB: each card shows `hasPicture` until the card is in view, when the page asks `packagePicture` for that one name, once per page.
A tile is a type with an icon of its own, how many integrations it holds and a chevron, then Loading, Models and Libraries among them in
the registry's order, with the packages whose members include the type as mark chips (five, then a count), and Health last in a group of its own, with the dot when something needs the person.
The look is scoped to the section's body (`--pwo-*` tokens, light and dark with the shell's own switch) and the condensed face is bundled, never fetched. A tile opens that place, which shows the
chosen type with its rows under a heading for each key, in the person's order, across the full width, under a link "< Integrations" that returns to the
index (the Back button does too). Every place is below the
section (`/integrations/type/<type>`, `/entry/<id>`, `/health`, `/loading`, `/models`, `/unpacked`), the bare address is the index, and `orivon://integrations/...` and
`orivon://extensions/...` open the matching place there. The `integrations` and `extensions` domains answer the Settings page, so
the Settings document can call them; main checks every field of each call again. A row shows its place, the mark of the service it is (a letter tile for a row with none), name, the Web3 mark the providers gave it, who offered it (or 'Built in'), how it is doing, and the control its group asks for: a
switch, or Default and Make default. Rows of an ordered group are moved by their grip or by Alt+Up and Alt+Down (a move above the engine row of a group the internet answers asks first), and each
exclusive or ordered key can go back to its built-in. A built-in can be switched off and never removed.
The Tunnel type is one ordered list with a switch on every row and no Make default: every tunnel that is on is offered by the tunnel button, the tunnel page of a site and Settings, in the person's order, and an installed one
lands on top of that order. A tunnel list has no built-in to go back to. The default tunnel is `network.route.kind`, which holds a tunnel's key (empty means the build's default) and which Settings, under Tunnels, and the tunnel
button's Browser-wide panel write. It is what a request with no choice of its own goes through while `network.tunnel.everywhere` is on.
The type's PATH draws that, and no more: no tunnel until a site is sent through one, then the default tunnel, and a tunnel that is failing is drawn as failing.

Unpacked folders have a view of their own, `/integrations/unpacked`, with a line in the index after Libraries that counts the folders while the switch is on. The view opens
with the switch (the same setting as the Developer row of Settings) and, with it on, the button 'Add folder...' and a card for each folder: its name and path, the bundle
hash the SDK prints for the same files, the host it is served at, the provider id of each declaration, the state (loaded, changed since the last load, not found, or why
the last try was refused, with the check's detail), and the buttons Reload, Remove, Show folder, Copy log and, once a try was refused and noted, Report this problem. Reload
reads what the folder declares now: it asks nothing while only code changed, asks the update question when a declaration widened, asks the install question for an entry the folder
gained, asks whether to remove an entry the folder no longer declares, keeps what an unchanged entry was allowed, and leaves what runs as it was when an entry it adds would be refused.
The card counts every entry the folder holds and, under the count, says what the last reload added, updated and removed. Copy log puts the path, origin, bundle hash, provider ids, health and last outcome on the clipboard. A row loaded from a folder reads `Unpacked`, then the folder's name, where a site is
named. The folders written down (`integrations/unpacked.json` in the profile) persist as any installed site does; nothing is read from a folder until the person adds or reloads it. With the
switch off the view is the switch alone and every other request answers that the feature is off, and a profile that never turned it on changes in nothing.

A group lists every row that serves its code, not only the rows stored under it. The rule is the router's (`satisfiesCode`,
read through `src/integrations/serving.ts`): a row that is on and provides a code with no profile serves the profile codes of
its module, so mempool.space, stored under `BTC_NET_0_1`, is also listed under `BTC_NET_0_1_READONLY`; a row is listed under every code
it provides, so Helios, stored under `ETH_NET_0_1_READONLY`, is also listed under `ETH_NET_0_1`; and a row Orivon
turned off serves nothing. A row listed under a key it is not stored under is the same row: its name, health, switch and menu act on
the one stored row, and it has no grip or number, because its place is under its own key. A group no row serves says 'Nobody
provides this yet'. The detail page of an integration names who answers each of its uses by the same rule, and reads
'answered by Orivon' when the browser answers every group it was granted.

Every integration row says what it uses, on a line of its own that is the same under every type that lists integrations; the Extensions cards and the Libraries copies draw their own rows and carry no such line. 'Uses ETH_NET_0_1_READONLY' names the
code as the row declares it, profile included, when the browser-wide order answers it; 'Uses Spare node' names the
integration instead when the person chose one for that integration alone and the router honours the choice now. Several uses
are joined with commas, an optional one ends 'when there is one', and a code the row needs and no row answers reads
'ETH_NET_0_1_READONLY: nothing answers it' in the warning colour. A chosen integration the router passes over (off, failing,
turned off by Orivon) leaves the row reading the code, with a warning line that names the integration. A built-in always
reads the code, because it runs as the browser and has no record of grants to name another in. A code of a row that
lists its uses in families (the direct transfer) which nothing answers, while another family is answered whole, reads
'when there is one' and not as a warning, because the row works without it. A row that is on answers a code only while
it works or is starting, as Health counts it, so the line is in the warning colour exactly when the status of the row
says it lacks the node. Main works the facts out once
(`src/main/integrations/uses-facts.ts`) for the list and for the 'Uses from your browser' section of the integration's page,
so the two cannot say different things; the page only words them (`uses-words.ts`).

Main answers `list`, `move`, `setState`, `makeDefault`, `backToBuiltIn`, `remove`, `installFrom`, `findOne` and `findSource` from the page
(`src/main/integrations/integrations-domain.ts`) and checks every field again; the page decides nothing. A private window
lists the built-ins and the integrations the person allowed there, lets the order and the states change for that window
only, and offers no add, no remove and no change to the private-windows switch.

## Running for the site alone

A declaration with `onTheFly` is not added to the browser: it is the site's own copy, run for that site only
([ADR-0178](../decisions/ADR-0178-on-the-fly-integrations.md)).

- **When it is offered.** After the person allows a site a code and the browser has no provider for it (per code, per key, a row in
  any state counting), the missing-provider sheet lists the site's own integration first and selected, with where it runs and the
  site's score. The same declaration checks as an install apply (`checkDeclaration`), except the private-window refusal.
- **What is kept.** The choice (origin, declaration id, declaration hash) in `integrations/on-the-fly.json`, in memory in a private
  window. A site whose declaration changes is checked and chosen again.
- **Who it answers.** The site and its own on-the-fly integrations, only while one of the site's pages is open, and only for a
  code the browser has no provider for. The browser's own calls, an installed integration of the site and every other site are
  told what a browser without the integration tells them.
- **Only for a code the browser describes.** A code the site defines itself (a `standard` entry whose definer is the site's own host) has
  no definition in the browser until the person adds the site's `standard` entry with the rest, since a standard is added to the browser,
  never run for one site. Until then a page that asks for it is shown a question that says the site defines it and nothing answers it,
  is answered `null` after Allow, and is offered no sheet: a node of the site marked `onTheFly` is not chosen or started for it. Once the
  definition is added the page's next ask draws the question again. Run on the fly beside an added `standard` entry, the node answers it
  as it answers any code the browser describes.
- **How it runs.** A sealed host of its own for the declaration, in memory (`integration-otf-<32 hex>`), serving the verified
  files the site's page loaded. It starts on a call, ends with the site's last page, and its session is cleared each time it ends.
  A call from a page that loaded other files is answered as unavailable.
- **What forgets it.** Delete of the site, and Clear data (site settings forget the choice; cookies and site data end the hosts).

**A protocol run for the pages its site opens.** A `protocol` declaration with `onTheFly` is checked as an installed one is
(`checkDeclaration`: the same refusals for a scheme the browser or the internet keeps), and it is offered when a page of the
site follows a link to an address of its scheme that no row serves, not when a code goes missing. The sheet is asked in the
site's tab ("Open `<scheme>://` addresses with <name> from <site>? Only for pages opened from <site>, while it is open.", with
the site's score), and the choice is kept as every on-the-fly choice is, so the next visit asks nothing. The scheme is then the
site's **scope**, held by main (`src/integrations/protocol-scopes.ts`, pure; the process's one table in
`src/main/verifier/protocol-scopes-store.ts`):

- **Who is in it.** The tab the address opens in, a new tab beside the site's own, so the site's last page is never the one that
  leaves; a tab a page of the scope opens to an address of the scheme, or a tab a page of the site opens to one; and a link of the
  site's page, while the scope is live, opens beside it the same way. A tab leaves the scope when it commits a page that is not a
  page of the scheme (a document with no address of its own, such as `about:blank`, is no page to leave for), and when it closes.
- **The token.** Each scope has an opaque token. The shell's request handler (`installPartitionStamp`) stamps it, as
  `x-orivon-protocol-scope`, on a request of a tab in the scope to `<name>.<scheme>.orivon` or `<scheme>.orivon` (a subframe or a
  file counts only while the tab's top page is a page of the scheme), and removes the header from every other request, so no page,
  worker or frame can set it. The verifier host passes on a value only in the token's exact shape, keeps a scoped mount apart from
  an unscoped one, and hands the token to main with each `protocol-call`. Main names the provider only for a live token whose scope
  has the call's handle and scheme (`protocolProviderOf`), and answers a read of a mount only for the token the mount was made
  for, so a stale or missing token is refused and the row is never asked.
- **The claim.** While a scope is live its scheme is claimed (the address table's `onlyFrom` is the site), so the addresses load in
  the browser. A registry's claim for the scheme comes first, since an integration the person added answers for the whole
  browser. A load of the scheme outside every scope gets a page that says `<scheme>://` opens only from the site, with an Add to
  browser button: a link to a fragment of the page itself, which main answers with the ordinary install question (`addOne`), loading
  the page again once the row is in. Main acts on the fragment only when the person's own click or key press in that tab made it
  and has not been spent, so a script that sets the fragment asks nothing; and not in a tab inside a scope, nor for a scheme that an
  installed or built-in row serves, whose pages can name the fragment as any page can.
- **How it is answered.** The router lists a scope's provider to the verifier for `PROTOCOL_0_1` alone, and the call names it; the
  provider is the declaration's own page in the sealed host of the site's on-the-fly integration, which ends with the site's last
  page.
- **What ends it.** The site's last page, Delete of the site and Clear data, the choice of that declaration being forgotten, and
  the person adding an integration for the scheme, whose row then keeps the scheme claimed. The page is held to the trust rule of
  an installed row: there is no branch for being run on the fly.

## The kill switch

Orivon keeps a list of what it has turned off ([ADR-0165](../decisions/ADR-0165-the-browser-holds-a-kill-switch-for-integrations.md)).
It is one file, `orivon-revocations/1`, of at most 4096 entries: a `hash` (a declaration's hash, or the hash of the module a
standard points at), an `origin` (a site, and so all it offers, a widget included: it is turned off and is
not added again) or a `code` (a standard code), each with a reason of at most
100 characters. The build carries a list in `resources/integrations/revocations.json`, and a browser asks for a newer one at an
Orivon `.eth` name about once a day, through the verifier and the route of Orivon's own requests. The list carries no signature, so a
fetched one is taken only while the verifier holds the name as proven, on the word of nothing but the integrations that came with the browser (the name resolver,
the node it read through and the reader of the content); any other answer changes nothing and is asked again. The name may hold an IPNS key in place of
the content id: the key signs the record that says which list is the newest, and the reader that checks the signature is held to the same rule. A DNS name in that place is not proven, so a list behind one is never taken. The list with the newer
`issued` date is the one in force, and a profile keeps the newest it fetched in `integrations/revocations.json`.

What a list does, with no question to the person:

- **At start and when a newer list arrives,** every installed row it names is `off`, and its health reads 'Turned off by
  Orivon: <reason>'. Its host, if one runs, leaves at once and the data it stored stays. A revoked active row of an exclusive
  group hands its place to the built-in, or the shipped package's row, beside it. A built-in is never named.
- **An extension a Web3site carries is named by the file or the site it was added with.** A `hash` entry for the file its
  declaration pinned, or an `origin` entry for the site, turns the extension off at start and when a newer list arrives, and
  it is not loaded at the next start; turning it on is refused as for any revoked row, and removing it is allowed. An extension
  from the store, a file or a folder has no site and no declaration, so the list names nothing of it.
- **A revoked row is not switched on,** made the active one or added again. The router and the providers of the standards
  registry skip it. A standard whose code or module is named leaves the live registry at once.
- **An install of a revoked integration is refused** with 'Orivon has turned this integration off: <reason>', before any
  question is drawn. Removing it is allowed.
- **A turned-off standard keeps its grants,** so that a newer list can turn it back on as it was. Another declaration of the
  same code is therefore refused while the row is installed ('An integration that defined <code> is installed and turned off
  by Orivon ...'), whatever the list names: a module that took its place would answer every grant given on the code without a
  question. The same holds for a code the row's grants also cover: a higher or lower minor of it (at MAJOR 1 or above) and its
  profiles, and a row whose definition is not in the live registry is held the same way, whatever the list names. Removing
  the row forgets the grants, and a new MAJOR, or a new MINOR at MAJOR 0, is a new definition.
- **A newer list that no longer names it** lets the row be switched on and the integration added again.

A private window fetches nothing. It starts on the newer of the build's list and the copy of the profile's list it was given
beside the integrations allowed there.

`RESERVED_NAMESPACES` and `isReservedCode` (`src/integrations/reserved.ts`) say what an integration cannot claim: every ICANN
top-level domain, every two-letter label ISO 3166-1 holds (`ISO_3166_CODES` of `src/protocols/iso-3166-codes.ts`: the assigned
codes, the reserved and user-assigned ones, and the withdrawn ones), the special-use names, the names networks use inside themselves
and `.orivon` as a namespace, and any code only Orivon may define. They are built on
`RESERVED_TOP_LEVEL_DOMAINS` of `src/standards/reserved-top-level-domains.ts` (re-exported by `src/protocols/reserved-names.ts`), the one
special-use list, which the rule for a written name (`nameRefusal` of `src/standards/dns-name.ts`) reads too: a manifest's `domain`, a declaration's
`address` and `feed` and a catalogue feed's entries are refused under any of its names.

## Hosting shapes

- **Page-hosted.** A hidden page at the integration's own origin, answering the browser through a
  channel it is handed. Suits accounts, resolvers, the dashboard and anything light or with a screen.
- **Worker-hosted.** A classic script of the site's bundle, run as a Worker of a page of the browser's, with no document, storage or
  network of its own. A name resolver, a network node, a protocol, a Crypto, a link scheme, an address list, a data gatherer and a
  payment may be hosted so, and one that is declares no `capabilities`, `background`, `panel` or `runner` and draws no package's page.
  Several may run in one process ([`integration-hosting.md`](integration-hosting.md), A Worker of a shared page).
- **Component-hosted.** A hash-pinned WebAssembly component the browser runs, sealed, inside the
  integration's hidden host; it has no sockets of its own unless its type carries traffic and it
  holds that grant.
- **Data.** No running code: a declaration or a feed the browser reads. An Address list hosted so names its `paths`, one for each
  code it lists: `code`, `pathTemplate` (exactly one `{i}`) and, when the coin's key has several spellings, `format`. The browser
  holds each to what it holds a hosted list's `ADDRESS_LIST_0_1.describe` answer to (the coin's keys, its spellings, the paths the
  wallet offers already), at install and when the wallet reads it. Such a list names no `entry`, `module`, `uses`, `capabilities`,
  `background` or `panel`, and starts nothing. An update that moves a hosted list to `data` asks nothing for the move.

How each is hosted, and what a page or a component is handed, is in [`integration-hosting.md`](integration-hosting.md).

None of them needs anything Electron supplies, so an engine beneath Orivon without Electron can host them. An integration is never Electron-shaped.

## A Crypto's page names, assets and sends

A `crypto` declaration says more than its codes (`src/contracts/crypto-integration.ts`), all of it data the browser reads:

- `page`: the names pages find its coin under, such as `window.ethereum`, with their functions, events, failures and announcement. The browser draws them, no code of the
  Crypto runs in a page, and each request is answered by the Crypto's `page` function one step at a time, under the page's own grants. A name is one the coin's file
  lists or `CoinProviders.Coin`; `quiet` is what the browser answers a site that holds nothing of the coin.
- `assets`: what can be held and paid, which the send form, the popover and the payments read.
- `sends`: the node code, function and form that take a signed transaction. The browser sends there the bytes the person signed; no Crypto may use a code that can send.

The Crypto's `read` says what the person is shown on a sheet and its `finish` whether the Account's answer is the signature. What one for `CRYPTO_RULES_0_2` must do:
[`crypto-rules-0-2.md`](../../src/standards/official/crypto-rules-0-2.md).

## The panel

An account or a payment integration often has something to show while a person confirms an
operation: the steps on a hardware device, its options, a QR code. `panel` names that page. The
browser draws the frame (who asks, the Web3 Score), the facts of the request as the installed Crypto read it,
and the Reject and Confirm buttons; the panel fills the space between. It is sandboxed at the
integration's own origin, it can reject, and it cannot confirm.

## The icon

`icon` names an image in the site's bundle that the browser may draw beside the integration's name,
on the Integrations page and in the question that adds it. It is PNG, WebP or ICO, or SVG, at most
64 KiB (`INTEGRATION_LIMITS.iconBytes`), and it is self-asserted, like `name`. The file is one of the
files fetched with the integration, so it is hashed with the rest of the bundle and a site that
names a file it does not serve is refused as it is for `panel`.

- **The browser vets the file by its content.** Main reads the bytes under the size cap
  (`src/main/integrations/icon-vetting.ts`), never trusting the extension, and draws the file only
  as a `data:` URL of the bytes it checked. The renderer is never given a path or an address and
  loads nothing from the site. A file is refused when it is not one of those formats, is over the
  size, is a bitmap that declares more than 1024 pixels on a side, or is an SVG with anything
  active in it: an element that runs or embeds (`script`, `foreignObject`, `iframe`, `object` and
  their kin), an event attribute, a link or `url()` that is not a `#fragment` of the file, an
  `@import`, an entity or a DOCTYPE that names a file, a processing instruction, a backslash or a
  character reference (either could spell the rest past the checks), or text that is not UTF-8. The browser refuses such an SVG rather
  than rasterising it. An SVG is also bound in the work it takes to draw. It may name at most 16 things in its own file
  (`href="#a"`, `url(#a)`), because a chain of such names repeats a drawing inside a drawing and the work grows as the product
  of the repeats: ten groups of ten `<use>` make ten billion shapes in two KiB. It may hold no `<pattern>`, `<filter>`, `<mask>`,
  `<marker>` or `<image>`, which draw their content again for each element that names them (an image can name the file it is in), and no style sheet that names a shape of the
  file, because one rule names it for every element it matches. A picture over any of these is refused as one with anything active in it is. A refused icon is not an error for the integration: it is added, the question
  draws nothing beside its title and the Integrations page draws the letter tile. A value that is not a path inside the bundle refuses the manifest, as any
  other path does.
- **It never takes a built-in's place.** An icon whose bytes equal a mark the browser bundles (an
  SVG is compared without its whitespace), and any icon beside a name that draws as a built-in's
  name, the name of a service a mark stands for or a name the browser reads records from, or that holds
  the name of a service or a source as a word or a run of words ("Ledger Connect" holds "Ledger"), is not
  drawn: the page draws the letter tile and the question nothing. Names are read as Unicode's table of
  lookalikes reads them (`src/protocols/resolution/confusables.ts`), in lower case and as typed, and compared by their letters and digits, so capitals,
  accents, spacing, punctuation, another alphabet's letter that draws the same (a Cyrillic "e" in "Helios") and a width of letter
  do not change the result; "Lens" holds no "ENS", for a word is cut at anything that is not a letter or a digit, at a trade mark sign
  or a raised letter ("Ledger" followed by a trade mark sign holds "Ledger"), where a lower-case letter meets a capital ("LedgerConnect", "MyLedger") and where a letter
  meets a digit ("UniswapV4"). A picture that only looks like a built-in's
  mark, with other bytes, is not caught under a name of its own: the check on the picture is on content, not on appearance, and
  it is the name that stands in the way.
  `src/main/integrations/builtins/mark-digests.ts` holds the digests of the bundled marks, and a
  unit test fails when a file of the marks' folders is missing from it.
- **The question shows it for one integration.** A question that adds several integrations at once
  names none of them in its title, so it carries no icon; the question about a single integration
  draws it beside the title. The Integrations page draws it for every installed row that names a
  good one.
- **Changing it is not a widening.** An update that changes only the icon asks nothing again; it
  grants nothing. The icon is part of what the site declared, so it is in the declaration's hash,
  and an update that moves the files for another reason shows the icon of the new files.

A catalogue feed entry has no icon: it names a site, and the icon is the one its declaration
carries once the integration is offered ([`catalogue-feed.md`](catalogue-feed.md)).

## Packages

The origin that offers a manifest is one **package**, whatever types its integrations are: IPFS is a node, a
Loader and a protocol, and is one package. The manifest's `id` is its name, written as Android writes one
(`com.example.prices`: 2 to 8 lower-case reverse-DNS labels, 120 characters at most); an `id` that is not such a
name, or that starts `orivon.` (the browser's own packages), is replaced by the origin's host written backwards
(`org.uniswap.app`), as [`capability-api.md`](capability-api.md), section `id` and `package`, says. On one browser a
name belongs to the first origin that installs it, and only that origin installs or updates it: a second origin that
declares the name is refused before anything is asked or written, in words that name the first. The hold is read from
what the registry holds, so it ends with the package: removing the last integration of a package frees its name, and
nothing else removes it. The profile keeps beside the registry (`package-names.json`) what each origin's package is called,
the title its manifest gave it and its `package` block, since an origin whose integrations all run from their declaration
pins no manifest to read them from; a file that cannot be used as a whole stops every install until it is moved out of the
profile folder. A package the browser carries whose record an earlier build wrote without the summary or the page takes them from
the build's own manifest of the same packet at the next start, and nothing else of the record changes. A name that is held is also refused to an update that would take it. A name equal to the
origin's reversed host or under it is shown as verified, and every page that shows a package shows its origin.

The Integrations page asks main for the packages as cards (`packages`) and for one package's Info page (`package`, with the
description, the homepage, the member of each integration and the Web3 Score of the offering site). `packages` with `pictures: false` leaves
every picture out and marks a card that has one with `hasPicture`; `packagePicture` answers the vetted `data:` URL of one package's picture, read from
that package's origin alone, so the index draws every card at once and asks for a picture only when its card is in view. A package the browser carries as a packet is the rows of one origin, as an installed one is, and has no
line in [`builtins/packages.ts`](../../src/main/integrations/builtins/packages.ts), which describes only the rows core still holds
(the components, the direct transfer and saved passwords, SQLite). The browser's own services are grouped by the job they do, in the shelf's order: IPFS, Swarm, Ethereum, ENS, Orivon Wallet, Nym, Default nodes
(the Bitcoin node of mempool.space, Chainlink prices and the Gnosis Chain light client), EthFS, THORChain, Boltz, Uniswap,
Default Extensions (the browser extensions a new profile starts with: uBlock Origin, declared as a site declares a carried extension and filed under the package by the file it was added from; the page of the package adds one back after the install question, and its GUI is the Extensions list), SQLite and Orivon Components (how a site is loaded, the new tab and Featured, the SOCKS5
proxy, the Orivon agent, Attila and every standard Orivon defines). The standards are one row each, made from the standard modules the build holds, so
Orivon Components names them by the prefix of their ids and no list. Orivon Components has no page of its own: the agent's page is the
AI agent type's. A row of the registry that is no integration of its own (the engine row of a group of name resolvers, a stand-in of
the load order, the "ask each time" row of a link scheme) is in no package.

`/integrations/packages` lists every package as the shelf's cards in a grid, with a chip for each type some package holds and the count; `/integrations/package/<name>`
is a package's Info page. It reads `package`, then the `entry` of each member (sixty-four at most), and draws the grants of the whole package as read-only rows,
because an integration's own page is where a grant changes. An address whose name is no package name is the index, and a valid name that nothing holds says the
package is not installed and links to its GUI address, where the catalogues' packages are listed. Settings' search has a row for All packages and one for each package by its title.

**A website links into a package's GUI by `orvint://GUI/<name>`, and by nothing else.** A website cannot navigate to an `orivon://` page, and
this is the one door it has instead: a click on a link, a script's `window.open` or the typed address opens the GUI page of the package it
names, in front and beside the tab, with nothing passed but the name. The link is read as exactly `orvint://GUI/<name>` (the scheme and the
word GUI in any case, one trailing slash, a name that is a package name); any other link of the scheme, with a query, a fragment, an escape
or another place, does nothing and leaves a line in the report. A page opens one only for a press of the person (the input the browser
process saw in that tab, in the last five seconds, once for each press), so a script that fires the link opens nothing. That press is one mark for the whole tab, so a
frame of another site cannot use it: a click or navigation opens only when the page's own frame sent it, and a `window.open` only while no frame of another site is in the
page. No integration
claims `orvint`: a protocol or a link scheme that lists it, or a scheme that starts with it, is refused at install, and no program or app is
offered a link of it. The page the link opens acts on nothing without a press of its own.

`package.picture` is vetted as `icon` is, with the size cap `PACKAGE_LIMITS.pictureBytes` (512 KiB). `package.gui` is a page of
the bundle, shown at `orivon://integrations/GUI/<name>` and linked from a website as `orvint://GUI/<name>`, a scheme
kept apart from `orivon://`. `package.guiHost` names the declaration of the manifest (a page integration that is neither a dashboard nor an AI agent) whose session draws that page: the page is
given that declaration's `orivonIntegration.use`, under its grants, and nothing else of it, and each call it makes is the declaration's own, through the doors and the one rate of its own host's channel. Without it the first host that starts
draws the page and the page calls nothing. The rules are in [`ADR-0232`](../decisions/ADR-0232-integrations-come-in-packages.md) and the
threat in [`security-model.md`](security-model.md); the pure decisions (`isPackageName`, `packageNameOf`,
`isVerifiedName`, `holdsName`) are in [`src/integrations/package-name.ts`](../../src/integrations/package-name.ts).

## What older and newer browsers do

A browser that does not know a top-level field ignores it and logs a warning; one that does not know a type
skips that entry, and one that does not know a member of an entry skips that entry too, since it cannot tell what
the member changes (a resolver that declares `contracts` or `gateways` is skipped whole by a browser that does not read them). The
manifest's other fields and entries apply as written. Nothing in this page changes what a site without these fields
does.

## What developers are told

Orivon runs sites shaped for Electron (the Node shim, native modules, `spawn`) so that existing
desktop programs can be ported. The Node bridge belongs to this build's Electron shell. An integration
on the web platform, `window.orivon` and WebAssembly depends on nothing Electron supplies, so an engine
beneath Orivon without Electron can host it ([ADR-0002](../decisions/ADR-0002-capability-api-is-the-durable-asset.md)).

**Build new Web3sites and every integration on the web platform, `window.orivon` and WebAssembly.**

For an integration this is a rule, not advice: it is page-hosted or component-hosted, and a
declaration that needs more than that has no hosting to name. Nothing written that way depends
on the Electron shell.

## Where it lives

| Part | Where |
|---|---|
| The types and their bounds | `src/contracts/integrations.ts`; the Account type and its document in `account-descriptors.ts`, the protocol type and its servers in `integration-protocols.ts`; the gateways of a name resolver in `name-gateways.ts`; the search type and its keyword grammar in `integration-search.ts`; Cryptos, Address lists and payments in `wallet-integrations.ts` |
| The manifest fields | `src/contracts/manifest.ts` (`integrations`, `package`, `standards`, `widgets`) |
| The grammar of a standard code | `src/broker/policy/standard-code.ts`; a code in `standards`, in `uses`, in `codes` and in `standard` is checked with it |
| The loader | `src/loader/manifest/integrations.ts`, `package-info.ts`, `standards.ts` and `widgets.ts` validate those fields (`integration-capabilities.ts` reads a declaration's `capabilities` through the site's own reader and holds it to the rule of the declaration's type); `declarationHashOf` is the hash of one declaration's canonical JSON; `src/loader/update-route.ts` tells an update what changed in them |
| The registry | `src/integrations/`: the entries and their changes, health, the grant record, the dependency graph and the package names (`package-name.ts`); the risk of each grant is `integrationGrantRow` in `src/standards/risk-table.ts` |
| The install plan | `src/main/integrations/install-plan.ts` builds it and exports `checkDeclaration`, the checks of one declaration that on-the-fly use runs too; `install-refusals.ts` holds the words, `reach-tables.ts` the reach classes and the verdict on each official function |
| The kill switch | `src/integrations/revocations.ts` (the format, parsing, the newer list wins, what a list names), `revoked-rows.ts` (turning rows off) and `reserved.ts`; `src/main/integrations/revocation-feed.ts` (the daily fetch), `revocation-store.ts` (the profile's copy), `bundled-revocations.ts`, `revocation-subsystem.ts` and `revoked-standards.ts`; the list the build carries is `resources/integrations/revocations.json` |
