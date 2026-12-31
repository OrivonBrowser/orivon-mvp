<div align="center">

<img src="build/icon.png" alt="Orivon" width="112">

# Orivon

### Web3. Trustless. On-the-fly.<br>Pick all three.

**A browser built for owning, and a platform for apps Chrome cannot run.**<br>
Your names, code, keys and decisions belong to you. Open a link, and a desktop app, a peer-to-peer
client or a whole Node.js server runs in your tab, verified on your machine and holding only the
powers you grant it.<br>
No installer. No account. No Orivon server in the path of using it.

[![Release](https://img.shields.io/github/v/release/OrivonBrowser/orivon-mvp?include_prereleases&label=release&color=6d3ff2)](https://github.com/OrivonBrowser/orivon-mvp/releases/latest)
[![Status: early access](https://img.shields.io/badge/status-early%20access-a7e638)](docs/known-limitations.md)
[![Licence: BUSL-1.1](https://img.shields.io/badge/licence-BUSL--1.1-6d3ff2)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-1fb4ff)](#download)
[![CI](https://github.com/OrivonBrowser/orivon-mvp/actions/workflows/ci.yml/badge.svg)](https://github.com/OrivonBrowser/orivon-mvp/actions/workflows/ci.yml)

**[Download](#download)** · [Website](https://www.orivonstack.com) · [Docs](https://docs.orivonstack.com) · [Discord](https://discord.gg/DuRg87MvgD) · [X](https://x.com/OrivonBrowser) · [Telegram](https://t.me/OrivonBrowser)

<br>

<img src="docs/assets/readme/hero.png" alt="Orivon showing a directory of Web3 sites, opened from its .eth name, each site marked with its Web3 Score" width="900">

</div>

<br>

## Two things, equally

Orivon is a browser you can live in: Web3 for everyone, with the names, code, keys and decisions
that matter belonging to you. It is also a platform: a capability API and a broker that run
applications a web page could never be, such as ported desktop apps, Node.js servers in a tab and
real sockets. Neither is the side project of the other.

## The web forbids what Web3 needs

A web page cannot open a socket, join a peer-to-peer network, check a blockchain or keep a file on
your disk. That is the browser's sandbox doing its job, and it is why every decentralised protocol
ends up behind a middleman:

- the "decentralised" app at a `.com` is found through a registrar's DNS and served from a company's
  server;
- the chain is read through an RPC provider you never chose, and IPFS through a gateway that sees
  every byte and could change it;
- anything that needs a real socket becomes a download: a binary to install, update and trust on
  faith.

**The protocol is decentralised. The road to it is not.**

Orivon takes the veto away from the browser and gives the decision to you. An app is still a web
page at a link. It declares what it needs, you grant it in plain words, and Orivon enforces that on
every call. Names and content are proven on your machine instead of taken on a server's word.

## What you get

<table>
<tr>
<td width="50%" valign="top">

### 🔗 Desktop apps, from a link

FreeTube, Element and The Lounge run in a tab from a `.eth` name: upstream code, **unmodified**,
with no installer, no fork and no native helper. The Lounge's own Node.js server runs right
inside the tab.

</td>
<td width="50%" valign="top">

### 🔑 Every power is yours to grant

An app lists what it needs. You read it in plain words, such as *"connect to any computer on the
internet"*, and decide. Whatever an app did not declare it can never get, not even from you.

</td>
</tr>
<tr>
<td valign="top">

### 🛡️ Verified, not trusted

`.eth` names are proven by a light client running on your machine, and every IPFS block is hashed
against its CID. Servers deliver the bytes, and none of them is believed.

</td>
<td valign="top">

### 📊 A Web3 Score on every site

A shield in the address bar says what you are on: plain Web2, content you can verify, or open and
trustless. The levels come from a score provider you choose, never from Orivon by decree.

</td>
</tr>
<tr>
<td valign="top">

### 🧱 Native code only as WebAssembly

Node addons load as WebAssembly, spawned programs run as WASI, and their sockets and files pass
through the same grants. Nothing an app ships runs as machine code on your system.

</td>
<td valign="top">

### 🏠 No Orivon server in the path

Nothing of ours sits between you and an app. No account, no cloud: your keys and data stay on your
machine. Usage statistics and bug reports go to a small endpoint we run, and only if you say yes.
The source is public, and each version becomes AGPL a year after its release, so it stays that way.

</td>
</tr>
</table>

## Open these in Orivon

Every one of these is a real app, published to IPFS and named on Ethereum.

| App | Address | What it shows |
|---|---|---|
| **FreeTube** | [`freetube.orivonstack.eth`](https://freetube.orivonstack.eth.limo) | The private YouTube desktop client, running in a tab |
| **Element** | [`element.orivonstack.eth`](https://element.orivonstack.eth.limo) | The end-to-end encrypted Matrix chat client, with nothing to install |
| **The Lounge** | [`thelounge.orivonstack.eth`](https://thelounge.orivonstack.eth.limo) | An IRC client whose own Node.js server (Express, Socket.IO, SQLite) runs inside your tab and reaches any IRC network |
| **AirGap Vault** | [`airgapvault.orivonstack.eth`](https://airgapvault.orivonstack.eth.limo) | AirGap's secret storage for offline signing, opened from a link |
| **ASGARDEX** | [`asgardex.orivonstack.eth`](https://asgardex.orivonstack.eth.limo) | The THORChain wallet and cross-chain swap client |
| **Orivon Explore** | [`explore.orivonstack.eth`](https://explore.orivonstack.eth.limo) | A directory of Web3 sites, each with its Web3 Score |

In another browser these links go through the eth.limo gateway, and the app says it needs Orivon.
In Orivon the same link opens as the real `.eth` name, proven on your machine. The ports are early-access
software: keep funds you cannot afford to lose out of the wallets for now.

<table>
<tr>
<td width="50%"><img src="docs/assets/readme/consent.png" alt="Element asking, in plain words, for network access, the camera, the microphone and screen sharing before it runs"></td>
<td width="50%"><img src="docs/assets/readme/app.png" alt="FreeTube running in an Orivon tab from freetube.orivonstack.eth, showing Blender Studio's open movies"></td>
</tr>
<tr>
<td align="center"><sub>One question, in plain words, before an app runs</sub></td>
<td align="center"><sub>Then it runs as its desktop version did</sub></td>
</tr>
</table>

## Built for owning, and for living in

Orivon is built to be lived in, not opened only when you need a dapp.

| | |
|---|---|
| 🛑 **Full uBlock Origin** | The complete MV2 extension with blocking `webRequest`, the version Chrome no longer runs. uBlock Origin Lite and other MV3 blockers work as well |
| 🧩 **Chrome extensions** | Install from the Chrome Web Store, a `.crx` or `.zip`, or a folder. Popups, side panels, keyboard shortcuts and DevTools panels work |
| 🕶️ **Profiles and private windows** | Each profile is a separate browser with its own data. A private window keeps nothing and sends no statistics |
| 🗂️ **Tabs that scale** | Groups, split view, pinning, tab search, idle tabs put to sleep, tear-off with a live preview, and session restore |
| 🔒 **Privacy controls** | Global Privacy Control on by default, third-party cookie blocking, Do Not Track, HTTPS-only, DNS over HTTPS (on by default, with a fallback), and pop-ups blocked unless you clicked |
| 📊 **Telemetry only if you say yes** | The first screen asks once, with two equal buttons, and Settings has a switch. A monthly count of use, split into Web3, Web2.5 and Web2 time, goes to a small endpoint Orivon runs in the EU; never a page address or your IP. Orivon Search also sends the words searched on it, and has its own switch. The [privacy notice](docs/privacy/notice.md) lists every field |
| 🧰 **Everything else you expect** | A password manager in your OS keyring, bookmarks and history imported from Chrome, Edge, Brave or Firefox, reader view, printing to PDF, screenshots, screen sharing and picture-in-picture |
| 🖥️ **Linux, Windows and macOS** | The same browser on all three, with packages for each. On Linux it runs natively on X11 and on Wayland |

## How it works

```mermaid
flowchart LR
    A["app.eth"] --> B["Light client<br/>proves the name"]
    B --> C["Every IPFS block<br/>hashed against its CID"]
    C --> D["Manifest:<br/>what the app needs"]
    D --> E{"You decide,<br/>in plain words"}
    E -- Grant --> F["The app runs<br/>in a tab"]
    F <--> G["Broker checks<br/>every call"]
    G <--> H["Network · files · keys"]
```

1. **The name is proven.** A `.eth` name is resolved by [Helios](https://github.com/a16z/helios), an
   Ethereum light client that runs on your machine from a recent checkpoint: the one shipped with each release, or one two beacon servers agree on. No
   RPC provider is trusted to tell the truth.
2. **The content is checked.** Every IPFS block is hashed against its CID before it is used.
   Gateways are trusted to deliver bytes, never to be right about them. A server can refuse to
   answer; it cannot hand you a wrong byte unnoticed.
3. **The app says what it wants.** Its manifest declares each capability: which hosts it may reach,
   whether it may listen, keep files or sign with a key. The bundle is hash-pinned and cached, so
   later visits run from your disk.
4. **You decide, once.** One prompt, in words a person reads. The grant belongs to that app's origin
   and nobody else's, and the address bar lets you switch any of it off.
5. **The broker enforces it.** Every socket, file and signature passes through Orivon's capability
   broker and is checked against what you granted, on every call.

### Know what you are touching: the Web3 Score

| Level | What it means | Mark |
|:---:|---|:---:|
| 1 | A standard website | Web2 |
| 2 | The site publishes a hash of its files (DDOC), so you can check you got exactly what its owner published | Web2.5, or Web? until a provider has judged it |
| 3 | Its code is open source and runs nothing external without your informed consent | Web2.5 |
| 4 | Trustless in its operations and connections | Web3 |

Levels 1 and 2 are measured by your own machine. Levels 3 and 4 are judged by the score providers you
have on in Integrations, and a lookup names a group of sites rather than the one you are on. Orivon's own
provider is the default; you can add others, put them in the order you trust them, or turn them all off. The level shown is the
first provider's that judged the site, named.

## For developers

Write an ordinary web frontend. Add a manifest at `/.well-known/orivon.json`:

```json
{
  "orivonApiVersion": 0,
  "id": "chat.example.irc",
  "name": "My IRC client",
  "version": "1.0.0",
  "entry": "index.html",
  "capabilities": {
    "net": { "https": { "connect": ["irc.libera.chat:6697"] } }
  }
}
```

Name it in your page, so that Orivon reads it (a site opened by its `.eth` name needs no such line):

```html
<link rel="orivon-manifest" href="/.well-known/orivon.json">
```

Then use what you declared, from a script in a file of its own (a page with grants runs no inline script):

```js
const irc = await orivon.net.connectSecure({ host: 'irc.libera.chat', port: 6697 })
const out = irc.writable.getWriter()
await out.write(new TextEncoder().encode('NICK satoshi\r\nUSER satoshi 0 * :satoshi\r\n'))
```

Already have a Node.js or Electron app? Keep using `net`, `tls`, `dgram`, `fs`, `http`,
`child_process`, `worker_threads` and `node:sqlite`: Orivon's Node layer maps them onto the same
capabilities. [orivon-ports](https://github.com/OrivonBrowser/orivon-ports) holds the recipes
that turn upstream FreeTube, Element, The Lounge, AirGap Vault and ASGARDEX into Orivon apps
without forking them.

### The idea underneath

The part of Orivon built to last is the interface apps are written against:
[`src/contracts/`](src/contracts/), the whole `orivon.*` surface as TypeScript types with no
implementation in them. Today `orivon.net.connect()` reaches a socket in Electron's main process.
The interface is designed so that what sits underneath it can change without an app written
against it changing a line. Read those files first if you want to know what Orivon is;
[`ARCHITECTURE.md`](ARCHITECTURE.md) explains how they fit together.

## Download

| | Package |
|---|---|
| 🐧 **Linux** | One line in a terminal (below), a `.deb` for Debian and Ubuntu, or an AppImage for any distribution (x64) |
| 🪟 **Windows** | One line in PowerShell (below), or an installer for x64: per user, no administrator needed |
| 🍎 **macOS** | One line in Terminal (below), or a `.dmg` for Apple silicon and for Intel |

**macOS, one line.** Paste this into Terminal. It installs Orivon into Applications (or updates it)
and opens it, with no Gatekeeper warning. The `.dmg` stays for people who prefer it.

```bash
curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-macos.sh | bash
```

**Windows, one line.** Paste this into PowerShell. It installs Orivon for your user, with no administrator and no
SmartScreen warning, and opens it. Run it again to update.

```powershell
irm https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-windows.ps1 | iex
```

**Linux, one line.** Paste this into a terminal. It installs Orivon for your user, with no sudo (the newest
release's AppImage unpacked once so that it starts as fast as the `.deb`, a menu entry and an icon), and opens it. Run it again to update.
It needs what a desktop already has (GTK 3, NSS, ALSA, GBM) and names what is missing. The AppImage run by itself also
needs FUSE (package `fuse3` or `fuse`): where it cannot mount, start it with `--appimage-extract-and-run`.
**On Ubuntu 24.04 and other systems that do not let a program make a user namespace, this install and the AppImage run
with Chromium's sandbox off**, which the installer and a bar in the browser say; the `.deb` keeps it on
([details](docs/known-limitations.md#packages)).

```bash
curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-linux.sh | bash
```

**[Get the latest release →](https://github.com/OrivonBrowser/orivon-mvp/releases/latest)**
&nbsp;·&nbsp; also at [`download.orivonstack.eth`](https://download.orivonstack.eth.limo)

Every release is also published on IPFS, and its `ipfs://` address is in the release notes. The
Windows installer is not signed with a bought certificate, so Windows warns once before the first
run ([what to click](docs/known-limitations.md#packages)); the one-line installs above do not warn.
The macOS app is signed with an Apple Developer ID and notarized.

### Run from source

```bash
git clone https://github.com/OrivonBrowser/orivon-mvp.git
cd orivon-mvp
npm ci
npm start         # your real profile, as an installed build
# npm run dev     # developer mode, on a throwaway profile each launch
```

You need Node.js 22.19 or newer and no compiler. [`docs/development/setup.md`](docs/development/setup.md)
is the full account: prerequisites, the commands, the profiles and the traps.

**On Ubuntu 24.04, and other systems that do not let a program make a user namespace, no window opens** until
Chromium's sandbox helper belongs to root ([why](docs/development/setup.md#no-window-on-ubuntu-the-sandbox-helper)):

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

The install also downloads the files of the local nodes and light clients from IPFS gateways, each
checked against its pinned hash. When no gateway gives a build, the launch does not wait for it: one line
names the node and how to provide its files by hand, the node stays off, and the next launches skip it for
six hours (`node scripts/build/fetch-local-nodes.mjs --retry` asks again at once).

## Roadmap

**Now:** a full browser shell with profiles, private windows and Chrome extensions · the capability
broker and a Node.js layer · the app loader with hash-pinned apps · `.eth` names and
`ipfs://` / `ipns://` content verified on your machine · the Web3 Score with providers you choose ·
a built-in wallet for Ethereum, Bitcoin and Nostr that confirms every signature on its own sheet ·
packages for Linux, Windows and macOS.

**Expected next, with no promise and no date:** payments a site asks for, routed across coins and swaps · signed self-update ·
Orivon Explore as a directory of apps · more ported apps.

**Later:** mobile · cross-device sync · stronger sandboxing of untrusted apps · native desktop apps
such as Bisq · proxy chains (one tunnel behind another) · Web3 search.

The goal that runs through all of it: any Web3 codebase, from a full node to a DEX to a Tor proxy,
running as a site the moment you open its name. [`docs/roadmap.md`](docs/roadmap.md) has the whole
list and [`docs/features.md`](docs/features.md) says what works today.

## Documentation

| | |
|---|---|
| [Features](docs/features.md) | What works today, one line each |
| [Roadmap](docs/roadmap.md) | What is expected next, and what is later |
| [Known limitations](docs/known-limitations.md) | What Orivon does not do yet, and what each server it talks to can see |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the pieces fit, in five minutes |
| [`docs/README.md`](docs/README.md) | The documentation index |
| [Compatibility matrix](docs/planning/compatibility-matrix.md) | What a ported app can rely on, row by row |
| [`CHANGELOG.md`](CHANGELOG.md) | What each release changed |

## Community

- 💬 [Discord](https://discord.gg/DuRg87MvgD): the main community, for questions and contributors
- 🐦 [X](https://x.com/OrivonBrowser): news
- ✈️ [Telegram](https://t.me/OrivonBrowser): support and discussion

[`CONTRIBUTING.md`](CONTRIBUTING.md) says how a change gets merged. Report a security
issue privately, as [`SECURITY.md`](SECURITY.md) describes, never in a public issue.

## Licence

[Business Source License 1.1](LICENSE) (`BUSL-1.1`). Copyright (C) 2026 Davide Martinico.

Use it, change it, and build apps, sites and integrations for it, for any purpose except one:
offering it, or a work made from it, in a commercial product or service that competes with Orivon.
[`LICENSE`](LICENSE) says exactly what that covers, and where to ask for other terms. Each version
becomes [AGPL-3.0-only](https://www.gnu.org/licenses/agpl-3.0.html) one year after its release, and
a version first released under AGPL-3.0-only keeps that licence. [`vendor/`](vendor/) holds
third-party code under its own licences, beside each package: GPL-3.0, MIT and BSD-3-Clause.
