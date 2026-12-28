# Glossary

One canonical term per concept. Where the existing corpus disagrees, the disagreement is
recorded and a canonical form chosen.

---

## Terms the corpus spells more than one way

### DDOC is **Domain Data Ownership Confirmation**

Canonical everywhere. Three expansions are still in circulation:

| Expansion | Where |
|---|---|
| Domain Data Ownership **Confirmation** | `orivon.mdx` (published) |
| Domain Data Ownership **Certification** | `Posts/Technical Specifications` |
| **Data Domain** Ownership Certification | `Old-Private-Plan/Glossario` |

*Confirmation* is what is already published, so the live docs need no correction, and it is the
honest word: *Certification* implies an authority issuing a certificate, which is not what the
mechanism does. It verifies that received data matches what the domain owner published, on the
owner's own say-so. That distinction matters here specifically: in this build the published tree
sits on the site's own host, a `.eth` name's contenthash anchors its content off the host
(`ADR-0029`), and `open-questions.md` C1 records that the vision's DNS trust root is forgeable on
ICANN domains without DNSSEC, so *Certification* would oversell precisely the weakest link.

**Action outstanding:** correct the other two documents (`Posts/Technical Specifications`,
`Old-Private-Plan/Glossario`) to match. Not blocking any build step.

### `+Privacy` attaches to the top rung of each ladder

It is a consequence of the ladders, not a separate choice. `+Privacy` attaches to the top rung,
not to a fixed number: the published `web3-score.md` reads "Level 4 + Privacy" for websites,
"Level 4/5 + Privacy" for operations and "Level 3 + Privacy" for connections, each being that
ladder's own top. The private `Web3 Verification levels` reads L5 for websites only because its
website ladder carries one extra rung, *"full stack runs entirely locally"*, which the public
version dropped.

`ADR-0006` and `open-questions.md` B3 already reinstate that rung. Reinstating it makes the
website ladder five rungs, and `+Privacy` lands on L5 with no separate decision required.
The action is B3's existing public-docs correction, not a new choice.

---

## Product

**Orivon**: the idea and the standard. Per `orivon.mdx`, the project is *The Orivon Project*;
Orivon itself is not owned by it.

**Web4**: the era Orivon aims to open, meaning easy interfaces to *use* Web3, as Web2 was easy
interfaces to *read and write* Web1 (`OrivonBook/Web3 Potential.md`).

**Execution layer**: whatever runs an app from a URL. Today that is the broker, the Node shim and
the WASI host inside Electron. WebAssembly support grows inside it; a switch to a WebAssembly
runtime is a possible option, not a plan (`ADR-0002`).

**Web3site**: any site Orivon opens, served online or kept offline; a sentence a person reads names it
so ("This Web3site wants to:"). Buttons and short labels say *site*. The word *app* is kept for an
operating-system program, the original desktop app, Orivon itself, an extension, and the
developer-facing names (`orivon.app`, manifest fields).

**Keep offline**: what Orivon does with a Web3site's checked files when the person allows
anything: they stay on this computer, so the site opens without its host. It replaces *install*
and *pinned copy* in what a person reads.

**Web3 Accounts**: the no-setup identity system. Silent per-origin app keys, plus named
identities (the built-in wallet's Ethereum, Bitcoin and Nostr keys, reached through `orivon.use`,
`window.nostr` and `orivon.id.requestIdentity`) that are cross-origin. They connect
automatically only on a Web3 Score Level 4 site; elsewhere the person grants them with one click
or a broker prompt, and a value-bearing action always asks (`capability-api.md`). The built-in
wallet is the *Account* below that a profile makes at its first start.

**Web3 Green mark**: another name for the Web3 Score shield. It is not a
separate feature.

## Architecture

**Shell**: the Electron browser UI (tabs, omnibox, navigation). Tied to Electron
(`ADR-0002`).

**Broker**: the main-process component enforcing manifests and grants, and the sole path from
app code to OS resources. Also the source of the trust indicator's behavioural data
(`ADR-0006`).

**Capability**: an ability an app may hold (`net`, `fs`, `id`). Declared in the manifest,
granted by the user.

**Grant**: a user's authorisation of a declared capability. Manifest declares; grant
authorises; absence means denial.

**Manifest**: the JSON declaring an app's identity, entry point and requested capabilities.
Fetched and pinned with the bundle.

**Origin**: the isolation key. It keys storage, session partition, grant ledger and derived
identity key. Standard web origin for HTTPS-delivered apps (`ADR-0003`).

**Bundle**: an app's manifest plus frontend assets, addressed by URL, cached locally,
hash-pinned. The manifest is a hashed leaf, not served or pinned separately, so a manifest
change alone changes the bundle hash (`ADR-0009`, `architecture/bundle-hash.md`).

**`orivon-node-shim`**: the package [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim), built in its own repository and pinned here. It implements Node's `net`, `dgram` and `fs` over `orivon.*`, so existing
Electron apps port mechanically. Load-bearing for every Node.js app (`ADR-0005`).

**Developer mode**: off by default, and set only from outside the browser (`ORIVON_DEV_ORIGINS=1`).
It lets a plain-http `.eth` name that points at this computer be granted what its manifest asks for
without being installed, and lets the shell's own pages be inspected. A page on a loopback address is
granted the same way in every build.

**Unpacked integration**: an integration loaded from a folder on the person's computer, under the
Settings > Developer switch "Unpacked integrations" (off by default). It goes through the install every
site's integrations go through, with its checks and its question, runs from the copy taken when the
folder was loaded, and is served at a name under `.invalid`. Developer mode is another thing: it loads
nothing from a folder, and a local name it lets through is granted without being installed, while an
unpacked integration is held to every check and grant of an installed one.

## Trust

**Trustlessity**: Orivon's term for how little trust an operation requires. Three ladders:
sites, connections, operations.

**Security score**: distinct from Trustlessity; how *risky* an operation is, as opposed to how
much trust it requires. Levels remain unspecified (`web3-score.md`: "Work in progress").

**Web3 Score**: the umbrella for Trustlessity plus Security.

**Website level**: a site's place on the canonical Web3 scores page's site ladder. Level 1 is a
standard site ("Web2"); Level 2 a site that meets DDOC, which the browser detects itself; Level 3
and above are judged, and only a Web3 Score provider gives them, or, in this build, a
developer-only override previewing one (`src/main/dev/score-levels.ts`). The address bar's Web3
Score shield leads with it, coloured red/orange/yellow/green, a mark at the pill's right end
names it Web2 (Level 1), Web2.5 (Levels 2-3) or Web3 (Level 4), or a gray Web? when a Level 2 site has no judged score yet, and a Level 1 page loaded over plain HTTP wears a red Unprotected in place of Web2; the mark opens the Web3 Score card with that level marked, and the Web3 Score page the
shield opens leads with it too (`ADR-0006`).

**Web3 Score provider**: an entity issuing judged scores, published at an address the person
chooses in Settings: any address Orivon opens, `https://`, `ipfs://`, `ipns://` or a `.eth` name
among them. Never required for the automatic ladders. In this build a profile reads the official
one until the person chooses another or clears it, it need not be trustless, and Orivon asks it
by hash bucket, so a request names a group of sites, never the site
(`ADR-0054`, `docs/architecture/web3-score-provider.md`).

**Evaluation**: a provider's judgement of one content identifier, a bundle hash or a CID: its
level on the subject's scale, and for a website its operations and connections. Unsigned in this
build (*provisional*, `ADR-0054`).

**Observed behaviour**: what the broker actually saw an app do. The basis of today's
indicator. Always reported as *observed*, never *guaranteed*.

**TOFU**: trust on first use. The delivery host is trusted once at install; the bundle is then
pinned, so later host compromise cannot silently swap code (`ADR-0006`).

## Names and content

**`.eth` name**: an ENS name, loaded as the origin `https://<name>.eth` and served by the verifier
(`ADR-0030`). A developer-mode name from `orivon-ports` is a different thing: plain HTTP on
loopback, with no verification.

**Contenthash**: the ENS record naming what a name's site is, ENSIP-7: an IPFS CID, an IPNS key,
or a DNS name to follow through DNSLink; Orivon also reads one that starts with the bytes of `eth://` and holds the address of an EthFS file. It is the name's Site Owner Default.

**EthFS**: the contract that keeps files on Ethereum (`FileStore`). A File is named by a pointer, the address of its data contract, which commits to its bytes; `eth://0x<pointer>` is the address of one, and Orivon loads it as a one-file page, every byte checked against the pointer.

**Record**: one pointer a name carries to where its site is, with a type (`contenthash`, `ipfs`, `bzz`,
`arw`, `magnet`, `ethfs`, `web3`, `https`, `http`, `ddoc`, `link`), the key it was read from and a provenance. An ENS name
carries its records beside its contenthash as text records under `content.ipfs`, `content.bzz`,
`content.arw`, `content.magnet`, `content.ethfs`, `content.https`, `content.http` and `content.ddoc`, and a `web3` record under `contentcontract`; the ENSIP-5 `url` record
is a `link`, shown and never loaded. A `ddoc` record is a check on the files, not a source of them
(`ADR-0146-a-name-loads-from-several-records-in-the-order-the-person-sets`).

**Site Owner Default**: the one record the owner set to say where the site is: an ENS name's contenthash,
or the first `/ipfs/` or `/ipns/` DNSLink value of a DNS name in DNSLink's sort order. Every other record
is one the person has chosen to accept. Its row is the first in the recommended order of Load sites from.

**Source row**: one line of the table under Loading in Integrations: the Site Owner Default,
Orivon's IPFS node, Orivon's Swarm node, EthFS Files on Ethereum, the public IPFS gateways, Web3 Sites on Ethereum, a site's server over HTTPS, a site's server
over HTTP. A row has a mode, On, Ask or Off. A load tries the rows in the person's order and uses the first
that serves a record of its type; Ask stops the load and offers the row for that one load. Surfaces name a row
by the words the table gives it, never by its id.

**Unprotected**: the mark of a page loaded over plain HTTP, from a name's `content.http` record: white on red
in the address bar, on the Level 1 row of the Web3 Score card and in the site info, which also says the
connection is not secure. It stands in place of Web2 because anyone on the network could have changed the page.
A DDOC tree that checks the files lifts the page to Level 2, and the site info still says the connection is not
secure.

**CID**: an IPFS content identifier, the hash of a block and how to read it. A site's root CID
commits to every file under it, so fetching by CID and hashing what arrives is the whole
verification.

**Trustless gateway**: an HTTP server that returns IPFS blocks as raw bytes, for the client to
hash against their CIDs. It is trusted for availability only.

**DNSLink**: a DNS TXT record (`_dnslink.<domain>`) naming IPFS content. Followed, and shown as an
unproven hop: ordinary DNS can be forged on the path.

**DNSLink value**: one `dnslink=` value of that record: `/ipfs/`, `/ipns/`, `/arw/` or `/magnet/`, each a
record of an `ipns://` DNS name. Orivon loads from the first, in DNSLink's sort order and then the person's, that
serves it; the first `/ipfs/` or `/ipns/` value is the Site Owner Default. A `DDOC=<version>/<hash>` TXT record on
the domain itself is read as its `ddoc` record.

**Light client**: a client that verifies Ethereum state from block headers and proofs rather than
trusting an RPC's answer.

**Helios**: the Ethereum light client Orivon runs as the package `orivon.helios`, and the name its row in Integrations, its card in Available networks, the question that names who answers an Ethereum read, and Settings all use. It starts when a `.eth` address is first needed and stops after ten idle minutes (`ADR-0031`).

**Checkpoint**: the recent finalized beacon block root Helios starts from and trusts. It comes from the release, from Helios's last sync, or, when both are too old or the beacon server will not start from them, from two beacon servers that agree.
Shipped with each release, replaced by the newest one verified here, refused past 14 days.

**Verifier host**: the utility process that walks the person's load rows and serves a tab the bytes a row's
integration answered, once they are checked, from a loopback TLS server (`src/protocols/verifier-host/`). It runs
no light client and no node: those are packages' pages.

**Standard code**: the name a site uses to ask the browser for one standard at one version, such as `BTC_0_1` or
`ETH_NET_0_1_READONLY`. The site calls `orivon.use(code)` and the person's chosen integration answers; the site never
names it. Grammar: `NAME_MAJOR_MINOR`, an optional `_PROFILE`, an optional `@definer` (`capability-api.md` section
`orivon.use`).

**Boundary module** (Standard boundary module): the small JSON document that says what one standard code means: its
functions and their types, the groups a person grants together with a plain-words line and a risk, and the test vectors a correct implementation passes. The core reads and enforces it; an
integration implements it (`standard-boundary-module.md`).

**Code profile**: a standard code with fewer functions, written as a last segment: `BTC_NET_0_1_READONLY` is
`BTC_NET_0_1` without sending. A provider of the full code serves a site that asked for a profile.

**Code kind**: the integration type that implements a code: crypto, network node, Web3 Score, name resolution, data
gathering, or the core itself. Each code has exactly one.

**Browser-only code**: a code only internal parts of the browser (the wallet, the passwords store, payments) use. A site
that asks for it gets the answer it would get for a code that does not exist.

**Core-answered code**: a code, or a group of one, the core itself answers. No integration may provide it, and its
decoder is never third-party.

**Account**: the integration type that holds keys and signs. Several can be on at once, and each lists what its keys can
do in a descriptor. It signs a payload it hashes itself (several in one call, when its descriptor lists `sign-many`) and, when its descriptor lists `nip44-v2`, encrypts and decrypts
with a conversation key it computes inside itself; it gives out a public key and never a private one. Not the
*Web3 Accounts* identity system above (`src/wallet/README.md`).

**Crypto**: the integration type that implements one crypto code (`ETH_0_1`) and holds no key. Exactly one is active per
code. It says which keys it needs, turns a public key into an address, says what a site's call is and what the person
reads of it, and whether the Account's answer is the signature; the browser keeps the sheet, the press and the sending.

**Page door**: a name such as `window.ethereum` that a Crypto declares as data and the browser draws in a page. Each
request is answered by the Crypto one step at a time, and each step runs under the page's own grants.

**Address list**: the integration type that turns an Account and a Crypto into addresses by index, and holds no key. A
derivation list is a path template with one `{i}`; a fixed list names addresses and is for viewing only. A code keeps one
default list, and a person can pick another for a site.

**Address group**: a set of addresses a site or a persona is given, one index for each code it has been asked for. The
main group is what a site gets unless the person asks for a separate address. An index belongs to one group only.

## Compatibility tiers
**Tier 1** already a web app · **Tier 2** Electron/Node · **Tier 3** native/JVM/Qt ·
**Tier 4** does not exist yet. See `architecture/app-compatibility.md`.

---

## Deprecated usages
- **"Special extensions"** (`orivon.mdx`) → say **Web3sites**.
- **"App"** for a site, in a sentence a person reads → **Web3site**; in a button or short label →
  **site**.
- **"Install"** for keeping a site → **keep offline**.
- **"Pinned copy"** → **kept offline**.
- **"Wallet"** for the no-setup identity → say **Web3 Account**; reserve *wallet* for
  funds-bearing, setup-requiring accounts.
- **"Advanced WASM"** → say **execution layer**; today it is the broker, not a WASM runtime.
