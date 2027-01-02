# Changelog

All notable changes to this project are recorded here, at most three lines each; the full
account of a change is in its pull request.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Orivon is published on
[GitHub Releases](https://github.com/OrivonBrowser/orivon-mvp/releases): the `0.0.x` versions were pre-releases, and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) applies from `0.1.0`, the first release.
Each section below lists what that release carried; `[Unreleased]` is what has landed on `main` since the last one.

## [Unreleased]

### Added

- **A new tab like a phone's Home screen**, with dozens of Web3sites: drag an app to any place, drop one on another for a folder, keep your own in a dock.
  One move to the right, or "All apps", shows them all by category. Widgets have a screen of their own, left of Home.
- **Names that are not made of dots**: an integration can bring names written with any sign, such as `alice@place`. Typing one still searches; the suggestions under the address bar offer to open it.
  You can add your own in Settings, Search: `~bob` for `https://github.com/bob`, for example.
- **Orivon updates itself** on Windows, macOS and Linux: a release signed by Orivon's key downloads in the background and installs when you close the browser.
  Settings > About switches it off; if `latest.orivonstack.eth` does not answer, it asks once whether GitHub may be used.
- **Drag a downloaded file where you want it**: from the downloads bubble, the Downloads page or the side panel to a folder, another program or a page that takes uploads. It gets a copy.
- **One Windows download for every release**: `Orivon-Setup.exe` finds the newest Orivon, checks Orivon's signature on it and starts its installer.
  Its bytes never change, so Windows' warning goes away once enough people have it; with Smart App Control on it offers the Microsoft Store.

### Fixed

- **Sites that build an audio worklet from text can run it**, with two scripts the Node shim provides; a script made from text stays refused. A file opened to be emptied and appended to at once opens too.
- **More Electron apps run as Web3sites.** One that updates itself starts on a site whose version has four numbers, one that keeps its settings with `electron-store` starts, and a large one builds in minutes.
- **A program that needs much memory starts quickly on Windows and macOS**: getting 512 MB took 19 seconds on Windows and takes 0.2.
- **Packages compiled with napi-rs run in a page**, such as `@node-rs/argon2`, `snappy` and `@napi-rs/image`, where the package's `-wasm32-wasi` half is installed beside it.
- **An app's file work no longer fails because the computer is busy.** A call was given up after 15 seconds, and a database or `git` stopped half way. A connection that was written to meanwhile was ended too.
- **An app can answer after the other side has finished sending**, as many network programs expect. The connection was closed on both sides, and the answer was lost.
- **A connection an app closes is closed for the other side too.** What the other side sent after that was taken and thrown away for some ten seconds; it is refused at once now.
- **Orivon no longer stops answering on Windows when it was started with a low priority**, by the task scheduler for example. A site that used every processor stood above the browser, and all tabs froze.
- A site that may both serve and connect on this computer no longer loses its own requests to the programs you allowed it to reach.
- **Tabs**: a tab whose page is loaded again after a permission was granted is checked to be on screen and shown again when it is not, so that a page put in place while a question was closing cannot stay hidden behind a white tab.
- **Graphics**: pages keep WebGL and WebGPU after the graphics process was lost several times, where the third loss took them from every site until Orivon was started again and the sixth ended Orivon. After a third loss in a short while they may have to be loaded again two minutes later. Losses that come five in a minute, or twenty in an hour, still end in drawing without the graphics card.
- Linux, Wayland, a computer with Intel and NVIDIA graphics: pages get working WebGPU on the card that draws the screen. Settings, Performance, Graphics turns this off.
- A server started with an encrypted TLS key and a wrong passphrase is always told that the passphrase is wrong. About one time in 256 the key was said not to be PEM.
- A button held on a gamepad that is unplugged is released: a program in a page reads what was reported before, then `ENODEV`.
- A program that saves to an SQLite database without a time limit is no longer kept from its turn by others that wait for the same lock.
- **A page no longer stays white for a minute while an extension is busy**, such as a content blocker that reads its lists after the first start. Each file the page asked for waited 10 seconds for the extension.
  Now they wait 10 seconds in all, then load without it until it answers again.

### Changed for apps

- **`audio-worklet-from-text`**: new, with `orivon-shim` 0.17.1: a worklet made from text loads on a site that carries the shim's two worklet scripts. Sites that want it add them. Recheck: apps that play sound through an audio library.
- **`node-fs-open-empties-and-appends`**: new, with `orivon-shim` 0.17.1: `O_TRUNC` and `O_APPEND` together empty the file and append. Apps change nothing. Recheck: apps that store through `localdrive`.
- **`orivon-shim`** 0.17.0 and 0.17.1: a view that loads an empty page at another https origin stands at that origin where the site holds `web.contexts` for it; without the grant nothing changes. A page's `fs` and the programs of its site give a file the same number (`ino`), so what one wrote down the other recognises. Recheck: Electron apps with views of other sites, apps that keep a file's number.
- **`electron-app-is-told-its-own-version`**: new, with `orivon-shim` 0.17.4: `app.getVersion()` is the version in the app's own `package.json`, and the site's only where that says none or `0.0.0`. An app that showed the site's version shows its own. Recheck: Electron apps that compare or show their version.
- **`electron-app-answers-its-name-version-paths-and-lock`**: changed with the row above: the version is the manifest's only where the app packs no `package.json` that gives one. Recheck: as above.
- **`electron-main-has-nothing-only-a-page-has`**: new, with `orivon-shim` 0.17.4: `require('electron')` in main has no `ipcRenderer`, `contextBridge`, `webFrame` or `webUtils`, as in Electron. Apps change nothing; one whose main used them stops there, as it does in Electron. Recheck: Electron apps.
- **`wasix-memory-grows-in-large-steps`**: new, with `orivon-shim` 0.17.2; what a program may count on. Apps change nothing. Recheck: none.
- **`orivon-shim`** 0.17.2 to 0.17.4: a program's memory grows in few large steps; a load just past a program's own memory may read zeros where it ended the program. A program published rewritten by an older orivon-shim and started with `inPage` grows as it did until `wasix-runnable.mjs` is run on it again. Under `dirname: 'main-folder'`, packages whose files have one name stay apart. Recheck: apps that publish a program rewritten ahead, apps bundled with `dirname: 'main-folder'`.
- **`contracts/integrations.ts`**, **`contracts/index.ts`**, **`contracts/name-forms.ts`**: a name resolver may say how people write its names when they are not hosts, such as `alice@bitcoin` (`writtenAs`). Resolvers that leave it out change nothing. Recheck: none.
- **`names-open-as-their-system-writes-them`**: new. Such a name is offered in the suggestions and opens over plain http, with the written name in `Host`. Apps change nothing. Recheck: none.
- **`tcp-answer-after-the-peer-has-ended`**: new. A connection stays open for writing after the other end has ended its side, plain, secure and through a tunnel, where the browser ended both. An app that uses `orivon.net` itself closes the socket once it has read it to its end; `net` and `tls` of `orivon-shim` do it as Node does. Recheck: apps that call `orivon.net` without the shim.
- **`file-calls-wait-for-the-disk`**, **`file-call-whose-answer-is-lost-fails`**: new. A file call is never given up after 15 seconds; it is answered when the disk is. An app that counted on `timeout` sets a time of its own. Recheck: apps with a picked folder on a network drive.
- **`connections-outlast-a-busy-browser`**: new. A write that waits while the whole browser stands still for over 15 seconds no longer ends its connection as `timeout`. Apps change nothing. Recheck: none.
- **`file-calls-have-no-rate`**: no longer speaks of a time limit, since there is none. Apps change nothing. Recheck: none.
- **`lookup-nobody-answered-may-be-tried-again`**: new. A lookup with no answer has the platform code `EAI_AGAIN`, where it had Chromium's own error text. Apps that read that text look for `EAI_AGAIN`. Recheck: apps that say they are offline by a failed lookup.
- **`tcp-closed-port-refuses-where-granted`**: new; it says what was so already. Apps change nothing. Recheck: none.
- **`wasix-no-file-grant-no-files`**: a program of a site with no files permission sees an empty folder, where every call failed `EACCES`: looking a name up is `ENOENT`, and making, renaming or removing one is `EACCES`. Recheck: ports whose programs start without the files permission.
- **`wasix-files-stay-in-the-site`**, **`wasix-quota-is-a-full-disk`**, **`wasix-program-held-to-the-patterns`**, **`wasix-waiting-call-hears-a-withdrawn-grant`**, **`wasix-datagrams-again-after-a-new-grant`**, **`wasix-star-grant-leaves-this-computer-shut`**, **`wasix-program-through-the-tunnel`**, **`wasix-program-in-a-site-from-ipfs`**: new; what a program built for WASIX may count on in a site. Apps change nothing. Recheck: none.
- **`orivon-shim`** 0.15.0, programs: `child.kill('SIGKILL')` ends that one program and not the ones it started (`process.kill(-child.pid, 'SIGKILL')` ends them all), `'exit'` comes when the first program ends and `'close'` when the last holder of its output does, and a file the site ships cannot be written. A program that uses `setjmp` or shared libraries is built again with the kit 0.3.0. Recheck: every port that starts programs.
- **`listening-app-keeps-its-own-requests`**: new. An app that listens reaches the ports of this computer its `tcp.connect` grant names by a worker's `fetch` and a beacon too, where they were refused once it held a `tcp.listen` grant. Apps change nothing. Recheck: apps that serve and connect on this computer.
- **`orivon-shim`** 0.16.2, programs: a program that lists `/` sees the folder `orivon` (**`wasix-root-lists-orivon-folder`**, new). The app's files are in `/` and also in `/orivon/app`, so a program that walks the whole of `/` leaves out `/orivon`. A site or program that works goes on as it is; a program that uses `vfork`, task switching, `regexec`, `mktime`, `strftime` or `realpath` is built again with the kit 0.4.2 for their mends, and C++ built with the kit 0.3.0 or 0.4.0 is built again in any case. Recheck: ports whose programs search from `/`.
- **`wasix-open-file-sees-another-tab`**, **`wasix-killed-script-leaves-no-threads`**, **`wasix-hard-link-whole-or-absent`**, **`wasix-timed-wait-hears-the-clock-set`**, **`node-page-atomics-wait-thread-starts-a-child`**: new; what a program, and a page that waits for a thread, may count on. Apps change nothing. Recheck: none.
- **`orivon-shim`** 0.16.3, programs: `/proc/self/exe` is the file the page names a program by (`argv0`, where it is a path), and no longer the address the site serves it at. A site whose program looks for its data beside that address, and names it by another path in `argv0`, lays the data beside that path. Recheck: apps that start programs with `inPage`.
- **`wasix-program-is-the-file-argv0-names`**, **`sqlite-writer-gets-its-turn`**: new; what a program, and an app with an SQLite database, may count on. **`site-program-input-device`**: reworded, what a gamepad reported before it was unplugged is still read. Apps change nothing. Recheck: none.
- **`tls-server-takes-sni-callback`**, **`page-sync-fs-writes-land`**: both say what every app has, and no longer what an app with an `orivon-shim` older than the one Orivon carries is refused. Apps change nothing. Recheck: none.
- **`page-loads-while-an-extension-is-busy`**: new. Requests made while an extension answers nothing wait for its blocking `webRequest` listeners 10 seconds in all, where each waited 10 seconds. Apps change nothing. Recheck: none.
- **`napi-rs-package-runs-in-a-page`**: new; what an app that uses such a package may count on with `orivon-shim` 0.17.3 or later. Apps change nothing. Recheck: none.

## [0.2.2] - 2026-12-31

Release. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.2.2).

### Changed for apps

What 0.2.0 and 0.2.1 already changed; the records come with their source. The lines on `orivon-shim` and the first nine are new.

- **`one-browser-identity-on-every-host`**: new. A page on `accounts.google.com` and `accounts.youtube.com` is told the same Chromium identity as any other page, where it was told Firefox. Apps change nothing. Recheck: apps with a Google sign-in.
- **`page-chrome-object-as-in-chromium`**: holds on Google's two sign-in hosts too. Apps change nothing. Recheck: none.
- **`contracts/app.ts`**: `telemetryNotice`, new and optional: the version of the telemetry notice the browser asks under, never whether the person accepted. A site that follows `clientId()` looks at it first. Apps change nothing. Recheck: none.
- **`connect-secure-trusts-the-computers-roots`**: `connectSecure`, and Node's `tls` and `https` over it, reach a server of the internet whose certificate only this computer's own store vouches for (an antivirus or a company's proxy that inspects HTTPS). An address of this computer or its network is held to what it was. Apps change nothing. Recheck: none.
- **`given-site-is-asked-nothing`**: new. Orivon Search holds the permissions the default profile lists for it with no question. Every other site is asked as before. Apps change nothing. Recheck: none.
- **`client-id-follows-the-notice`**: new. `clientId()` rejects `unavailable` for a site the default profile gives `install.id` to until the person accepts the telemetry notice that names it. Any other site gets its id as before. Apps change nothing. Recheck: none.
- **`listener-takes-a-burst`**: new. A listener holds 511 connections the app has not read yet, where it held 64, and all of a site's listeners together no more than 512 less its open sockets; the rest are reset. Apps change nothing. Recheck: apps that serve many clients.
- **`listening-app-tab-goes-on-to-loopback-pages`**: new. A tab that shows an app with a `tcp.listen` grant can go on to any other page on this computer. What the app's page may load from this computer's ports stays the same. Recheck: none.
- **`routed-app-loads-from-a-server-that-answers-at-once`**: new. A file a page loads from a granted `https` host over a tunnel or a proxy no longer fails when the server answers very fast. Such a request ends after five minutes in which the server sends nothing, as one without a tunnel does. Recheck: apps that hold a silent request open over a tunnel.
- **`orivon-shim`** 0.14.1, programs with threads: they no longer end by themselves on ARM computers, Macs with Apple's processors among them. An app that ships its own copy of the shim is built again to have it. Recheck: ports whose programs start threads.
- **`orivon-shim`** 0.14.0, stricter answers: a path that ends in `/` is `ENOTDIR` for a file, two picks of one folder are one place, a socket's `blockList` is honoured, malformed HTTP and TLS answers end in an error, and a page of another site sends and sets `SameSite=None` cookies alone. Recheck: every port that bundles the shim.
- **`orivon-shim`** 0.14.0, `inPage.sockets`, `inPage.devices` and `inPage.files` with a `size`: a page can serve a program's Unix sockets, feed its input devices and hand it files when it opens them. Apps change nothing. Recheck: none.
- **`orivon-shim`** 0.13.0, programs: a WASIX program may install WebAssembly it wrote while it runs, and the files a site ships are read at their paths, whatever the app has there itself. Recheck: apps that start programs with `inPage`.
- **`allowed-app-worker-keeps-grants`**: reworded, from "with the gateway gone" to "with its content source gone". Apps change nothing. Recheck: none.
- **`declined-capability-is-refused`**: `requestGrant` for a capability the person turned off resolves `false` with no question, also after a Deny, and resolves `true` with no question once it is switched on again. It still resolves `true` for what the site holds. Apps change nothing. Recheck: ASGARDEX.
- **`local-node-port-closed-to-pages-at-every-spelling`**: covers every port a local node's declaration lists, where it named the ports of the IPFS and Swarm nodes, and a request is cancelled whatever its method and path. Apps change nothing. Recheck: none.
- **`udp-burst-waits-for-a-busy-browser`**: up to 1,024 datagrams wait for a busy browser, where it was 256; the 1 MiB bound stays. Apps change nothing. Recheck: none.
- **`routed-app-asks-before-opening-a-website`**: now also says that a window of its own that a routed app opens stays in the app's session, wherever its page goes and whatever it opens. Apps change nothing. Recheck: none.
- **`routed-app-on-nym-sends-nothing-direct`**, **`routed-app-on-nym-fails-closed`**: no longer promise that Settings says whether Nym is ready or not answering, or that a Test of it succeeds. What goes through the tunnel is the same. Apps change nothing. Recheck: none.
- **`nym-privacy-level-applies`**: the privacy level is set on the Nym package's page, where it was in Settings. Apps change nothing. Recheck: none.
- **`nym-settings-test-answers`**: removed. A Settings test of Nym is no longer promised, and no row replaces it. Apps change nothing. Recheck: none.
- **`nym-tunnel-tries-another-gateway`**: no longer names the Settings test among what a second gateway answers. Apps change nothing. Recheck: none.
- **`onion-site-through-own-proxy`**, **`onion-address-typed-without-a-scheme`**, **`onion-name-never-resolved`**: removed. `found-domain-site-through-own-proxy`, `found-domain-address-typed-without-a-scheme` and `found-domain-opens-only-through-its-proxy` replace them: they hold for any top-level domain the person's own proxy is found to resolve, not for `.onion` alone. Apps change nothing. Recheck: ports that open onion addresses.
- **`tunnel-on-a-failed-page`**: the example is a name only the person's proxy resolves, where it was an onion address, and the page loads even though the launch refused the name's lookup. Apps change nothing. Recheck: none.
- **`serve-retries-a-file-before-it-fails`**: holds for every page served by name, where it named `.eth` and `ipfs://` pages. Apps change nothing. Recheck: none.
- **`tunnel-everywhere-app-follows-the-default`**: the app's tunnel switch is shown under Settings, Web3sites, where it was on its Apps card. Apps change nothing. Recheck: none.
- **`tunnelled-website-children-leave-through-the-tunnel`**: a child process reaches a host the website holds no grant for by no way, a redirect included, and follows a redirect inside the website. Apps change nothing. Recheck: ports whose child processes follow redirects to other hosts.
- **`browser-wide-tunnel-sets-the-whole-browser`**: turning a tunnel on browser-wide asks about tabs only while a tab keeps its own tunnel, and an installed tunnel, Nym among them, first says what Orivon's own requests then depend on. Apps change nothing. Recheck: none.
- **`file-calls-have-no-rate`**: whole-file writes are now sent as they are asked, within a bound on what is unanswered, so several large ones that a page waits for without giving a turn all arrive. Apps change nothing. Recheck: none.
- **`app-media-declared-is-asked-once`**: a Deny now holds after a reload too, until the person turns the camera or microphone on in the site's permissions, where it held for that page load. Apps with calls or recording must not count on a reload to be asked again. Recheck: apps that use the camera or microphone.
- **`published-website-popup-keeps-opener`**: holds for a site opened by its name, where it named `ipfs://` addresses. Apps change nothing. Recheck: none.
- **`eth-name-shown-by-network`**: the network shown is the one the name was loaded from, not the one its records point to, and a name loaded from a server record is shown as its plain origin. Apps change nothing. Recheck: none.
- **`score-lookup-answers-the-chosen-provider`**: also answers for `bzz://` addresses and for names of any name resolver the person has on. A name counts when the evaluation lists it, or lists none and the content's manifest names the host. Apps change nothing. Recheck: Orivon Explore.
- **`eth-page-opens-by-itself`**: the waiting page asks again by itself, and Try again ends the wait after a failed checkpoint fetch. The row no longer promises that a load cut by a restart of the verifier is made again. Apps change nothing. Recheck: none.
- **`scheme-link-always-skips-the-question`**: the default is listed in the site's permissions panel under Settings, Web3sites, where it was on the app's card. Apps change nothing. Recheck: none.
- **`scheme-link-malformed-is-refused`**: also refuses a `bitcoin:` link with a bad checksum, a `req-` parameter or more than 8 decimals, and a `nostr:` link that is an `nsec` or has text after the identifier. Apps change nothing. Recheck: none.
- **`contracts/app.ts`**: `orivon.site` is a second name for `orivon.app`, and `clientId()` answers this computer's id for this site, under the `install.id` grant. A browser without it has no `clientId`: look for it before calling. Recheck: none.
- **`contracts/capability-api.ts`**: `orivon` has `site`, `integrations`, `use`, `pay` and `fetch`. `id.requestIdentity` knows the kind `nostr` alone and resolves `null` for any other; its key and grant are those of `orivon.use('NOSTR_0_1')`, not ones derived from the app's keys. Recheck: apps that call `requestIdentity`.
- **`contracts/manifest.ts`**, **`contracts/embed.ts`** (`EmbedCapability`, moved out of `manifest.ts`): `id` is now the package name, and one that is not usable is replaced by the origin's host, reversed. New and optional: `integrations`, `package`, `standards`, `widgets`, and the capabilities `fetch`, `integrations`, `install` and `native` (integrations only). Apps change nothing. Recheck: none.
- **`contracts/manifest-net.ts`** (the network types, moved out of `manifest.ts`): new `tcp.askConnect` and `tcp.router`, both for integrations only; a site that declares `tcp.router` is refused. Apps change nothing. Recheck: none.
- **`contracts/datagram.ts`**, **`contracts/lan.ts`**: the types of `net.udp.sendLan`, described under 0.2.0. It reaches private addresses of the person's own network alone, never loopback or multicast, and `udp.send` does not include it. Recheck: none.
- **`contracts/limits.ts`**: one file read answers at most 64 MiB, so read on from where it ended; `readFile` rejects `limit` past 512 MiB; a UDP socket holds 1,024 datagrams, where it held 256; new bounds for `orivon.fetch`: 16 reads at once, 90 s for the head, 300 s of silence in the body. Recheck: apps that read files over 64 MiB.
- **`contracts/trust.ts`**, **`contracts/mark.ts`**: `websiteScore` asks every Web3 Score provider the person has on, reads names of any name resolver and addresses such as `bzz://`, and counts a level 3 or 4 at the names the evaluation lists. New: `orivon.trust.mark` and the `<orivon-mark>` element, under the `trust.score` grant; look for `mark` before calling it. Recheck: Orivon Explore.
- **`contracts/fetch.ts`**, **`contracts/installed.ts`**, **`contracts/pay.ts`**, **`contracts/standards.ts`**: the types of `orivon.fetch`, `orivon.integrations`, `orivon.pay` and `orivon.use`, described under 0.2.0. Recheck: none.
- **`contracts/integrations.ts`**, **`contracts/account-descriptors.ts`**, **`contracts/crypto-integration.ts`**, **`contracts/wallet-integrations.ts`**, **`contracts/integration-protocols.ts`**, **`contracts/integration-search.ts`**, **`contracts/name-calls.ts`**, **`contracts/name-gateways.ts`**: the types of what a manifest declares under `integrations`. Apps that declare none change nothing. Recheck: none.
- **`contracts/integration-host.ts`**, **`contracts/integration-host-native.ts`**, **`contracts/integration-host-tunnel.ts`**: the types of `window.orivonIntegration`, which only an integration's own page has. Apps change nothing. Recheck: none.
- **`contracts/index.ts`**: exports the types and values of the files above. Apps change nothing. Recheck: none.

### Added

- **NymVPN comes with Orivon** (GPL-3.0, a program of its own): the tunnel button lists it switched off, and it runs nothing until you open its page or use it. Its page takes a code for free time, or opens Nym's checkout for a plan.
- **The source of Orivon 0.2 is public**, under the Business Source License 1.1: read it, change it and build it, for any use but a commercial product that competes with Orivon. Each version becomes AGPL-3.0-only a year after its release.

### Changed

- The tunnel button's list shows an "Open GUI" pill beside the switch of each tunnel that has a page of its own, where it had a small "Open" link.
- **The new tab's search box shows what it searches with.** Your Web2 and Web3 engines sit side by side with the one in use highlighted, and a green Web3 or orange Web2 pill says the mode. Press either to switch; what you typed stays.
- **Orivon Search is the Web3 search engine a new tab and the address bar start with**, in place of Explore. An engine you chose yourself stays, and Explore is still in the list.
- **Orivon Search opens with its permissions already granted**, for new and existing profiles, so the first search asks nothing. They are listed under the key in the address bar, and one you switch off stays off.
- **Telemetry now also turns on Orivon Search's own statistics**, which hold the words searched on that site. If you had accepted telemetry you are asked once more: a No refuses only this, and the rest goes on until you turn it off in Settings.
- The new tab's default picture is new: a voxel valley under a floating crystal. A picture you chose yourself, or none, stays as it is.

### Fixed

- **You can sign in to Google again.** Google answered "This browser or app may not be secure". Its sign-in pages were told that Orivon is Firefox, which Google no longer believes; they are now told what every other site is. You may have to sign in once more.
- **`.eth` names open again where an antivirus or a company's proxy inspects HTTPS**: the Ethereum light client trusts what the computer trusts, as pages do.
- **The IPFS node starts after you go back to 0.1 and return.** It stayed off for good when 0.2 was the first version on the computer. The node of 0.2 runs on its own files, and what 0.1 kept stays on the disk.
- **Swarm sites open after an update on Linux without a keyring.** The Swarm node stayed off; it now runs with a key for each run, and your earlier wallet moves in once there is a keyring.
- **The IPFS and Swarm nodes wait for a file a virus scanner or a backup holds** at the first start after an update, where they stayed off until the next one.
- **Programs with threads no longer stop by themselves on Macs with Apple's processors** and on other ARM computers. It could happen to any app that runs such a program.
- **An address with very many dots is read at once**, where it could keep the browser waiting.
- **A tab that showed a program listening on this computer opens other pages again.** Another page on this computer was refused in that tab, however you went to it.
- **An app that serves others takes 511 waiting connections**, as many as Node.js asks for. It took 64, and a burst of visitors past that was turned away.
- **A click on Orivon's own pages is no longer lost.** Settings, Bookmarks, Profiles and Integrations could redraw while the button was down, and nothing happened.
- **A request over a tunnel or a proxy no longer ends in "socket hang up"** when the server answers at once.

## [0.2.1] - 2026-12-28

Release, published 2026-12-28. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.2.1).

### Changed for apps

One line per behaviour, naming its id from [`test/app-behaviours/catalogue.md`](test/app-behaviours/catalogue.md).

- **`local-node-port-taken`**: new. An integration that names one fixed loopback port in `tcp.listen.local` and also dials it is given a free port when another program holds that one, and its own dials follow. Apps change nothing. Recheck: none.
- **`first-visit-grant-on-an-unchecked-key-is-asked-once`**: also holds for a name that leads to an `ipns://` key, and a permission given again is not asked about. Apps change nothing. Recheck: none.
- **`orivon-fetch-says-when-content-was-checked`**, `contracts/fetch.ts`: `checked` no longer depends on the Web3 Score of the integration that read the content. Recheck: apps that read `checked`.
- **`system-proxy-leaves-an-apps-own-page`**, **`system-proxy-refuses-sockets-and-hides-addresses`**: new. Behind a system proxy an app with `tcp.listen.local` may listen on this computer, where every listener was `denied`. The network, UDP and direct connections stay refused. Recheck: apps that serve a page of their own.
- **`system-proxy-port-is-taken`**: new. The port the system's proxy is named on answers a listen with `EADDRINUSE`, whether or not a program listens there. Recheck: apps that listen on a port they choose.
- **`dropped-file-is-held-and-a-folder-is-refused-at-once`**: now also says that a place Orivon never hands out is answered with an `AbortError`. Recheck: apps that take dropped files.

### Added

- **`.wei` names open in Orivon**: an address like `name.wei` opens the website its Wei Name Service record names, read through Orivon's Ethereum light client as a `.eth` name is.

### Changed

- **IPFS sites open faster.** A first visit no longer waits for computers that cannot send the site, and a site you opened before shows in well under a second.
- **An integration you installed is trusted.** Its Web3 Score no longer delays a page, holds it back or brings up a question; the score is shown, and that is all it does.
- **A site can be of any size.** What your disk has free is the limit, once you allow the download. One file may still be 64 MB at most, and a site may hold 4,096 files.

### Fixed

- **The IPFS, Swarm, Ethereum and `web3://` integrations take their updates again.** Version 0.2.0 kept the copies your profile first got, so an older IPFS node could stay in use. They are moved to the current version the first time you start this one.
- **Two copies of Orivon can run at once.** The second one used the first one's IPFS or Swarm node; each now has its own.
- **An IPFS file that cannot be read is asked for again after seconds**, where a page could wait half a minute for it.
- **An app can show its own page when your computer uses a proxy.**
- **A page is answered at once when you drop your home folder or a system folder on it.** Orivon never hands a page those places, and it now says so: the page's request fails with an `AbortError`, where it used to wait for ever.

## [0.2.0] - 2026-12-26

Release, published 2026-12-26. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.2.0).
The source of this version was published two days later, on 2026-12-28. It and the package are under the Business Source License 1.1; versions up to 0.1.2 stay under AGPL-3.0-only.

### Changed for apps

What an app that runs on Orivon must now do differently. One line per behaviour, naming its id from
[`test/app-behaviours/catalogue.md`](test/app-behaviours/catalogue.md), what changed, what apps must
now do and which ports to recheck. CI requires a line here for a row of that page that is rewritten or removed, and for a change to the
public surface of `src/contracts/` (named `contracts/<file>`).

- **`orivon.use`**, **`orivon.pay`**, **`orivon.fetch`**, **`orivon.integrations`**: new members of `window.orivon`. Each is asked about once and answers `undefined` on an earlier Orivon: look for the member before calling it.
- **`net.udp.sendLan`**: new. An app that sends UDP to devices on the person's own network declares it. An Orivon before 0.2.0 refuses a manifest that names it.
- **`tab-tunnel-carries-the-page-sockets`**: new. In a tab on a tunnel `orivon.net` goes through that tunnel: no network listener or bind, no address from `localAddresses`, no multicast, no chosen port to leave from, and a socket ends when its tunnel changes. An app that listens for others must handle the refusal.
- **`tunnelled-website-children-leave-through-the-tunnel`**: new. Pages of one website in a direct tab and in a tunnel tab have child processes of their own.
- **`orivon-shim`** 0.10.0: the Node shim's package on npm is named `orivon-shim`; `@orivon/shim` ends at 0.9.0. An app that bundles it installs `orivon-shim` and writes that name in its imports and its build. Recheck: every port that bundles the shim.
- **`orivon-shim`** 0.10.0, programs: a program written for Linux and compiled to WebAssembly (WASIX) gets processes and signals, Linux's files, sockets and terminals, and what programs share. A build of a site that uses `child_process` writes `orivon-programs/` beside its output, and the site serves it. Recheck: ports that start programs.
- **`node-net-local-socket-server-on-page`**: reworded, for the package's new name only. Apps change nothing. Recheck: none.
- **`orivon-shim`** 0.12.0, sizes: a program that imports the shim bundles much smaller. Minified, a program that forks goes from 17.2 MB to 11.4 MB, and a page that imports only `path` from 163 kB to 42, `timers` from 131 to 9, `util` from 259 to 137. Apps change nothing but the version. Recheck: none.
- **`orivon-shim`** 0.12.0, `workerRuntime: 'file'`: a new plugin option writes the runtime a child starts from as `orivon-shim-worker.js` and `orivon-shim-worker-wasix.js` beside the bundle, which takes the forking program to 3.2 MB. An app that uses it serves both files and lists them in its manifest's `assets`. Recheck: none unless a port turns it on.
- **`orivon-shim`** 0.12.0, programs: a WASI 0.2 program that binds a port and then connects dials from that port, and a tab runs 100 Linux programs at once where it ran 75 to 80, which still holds after programs end. Apps change nothing. Recheck: ports that start programs.
- **`node-worker-runtime-as-a-file`**, **`node-worker-runtime-file-missing-is-named`**, **`node-thread-waits-for-a-thread-it-just-made`**, **`node-wasi-connects-from-its-bound-port`**: new. Apps change nothing. Recheck: none.
- **`site-program-runs`**, **`site-program-changed`**, **`site-program-needs-isolation`**, **`site-program-writes-past-2-mb`**, `orivon-shim` 0.12.0: new. `child_process.spawn` with `inPage: { sha256, files }` runs a WebAssembly (WASIX) program the site serves in its page, under the site's own permissions. A site built with that shim runs in Orivon 0.1.2 too. Recheck: none.
- **`node-page-atomics-wait-thread-writes-past-2-mb`**, `orivon-shim` 0.12.0: new. A thread of a page that waits with `Atomics.wait` writes one open file past 2 MiB, where it failed with `ERR_ORIVON_FS_SYNC_UNSUPPORTED`. Recheck: a port whose threads write large files.

### Added

- **Integrations.** Settings > Integrations shows what your browser uses for each job: names, storage, wallet, payments, tunnels, search, scores and AI. Turn any of them off, or add one a site offers. Nothing a site offers is added without your yes.
- **A built-in wallet** for Ethereum, Bitcoin and Nostr, behind the wallet button. Every signature is confirmed on Orivon's own sheet, which says what it does and how risky it is. Back your account up before you keep coins in it.
- **Payments.** A site can ask to be paid, and Orivon lists the routes that can pay, with their fee and time. You choose one and confirm each step.
- **An AI agent**, off until you turn it on. It works in a panel beside the page with an AI model you connect, and you choose what it may do.
- **`web3://` addresses** open as pages, read from Ethereum through the light client on your computer.
- **Publishing.** A site you allow can publish a folder from your computer to IPFS or Swarm, after you confirm it.
- **More tunnels.** A site can offer a tunnel of its own beside Nym and your proxy, and each tab, site or app can use a different one.

### Changed

- **uBlock Origin can be removed**, like any other integration.
- **Chrome extensions run on Orivon's own code.** Toolbar icons are sharper, and notifications and menus answer as Chrome's do. If an extension misbehaves, tell us at `orivon://report`.
- **Usage statistics are asked about again** if you had turned them on: a new report counts the integration packages you added through a Featured site.

### Fixed

- **An app with network access, opened in a tab on a tunnel, no longer connects directly.** Everything it opens leaves through that tab's tunnel or not at all: connections, packets, name lookups, child processes and the pages it shows inside its own.
- **What Orivon asks about a page leaves by that page's tunnel**: its score, its icon and the files of a first visit, also after the tab has gone elsewhere.
- **Closing a site's first question while one of its files is still being saved no longer closes the whole browser.**

### Security

- **Many security repairs across the browser.** If you use an earlier version, update.

## [0.1.2] - 2026-12-24

Release, published 2026-12-24. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.1.2).

### Changed for apps

- **`local-manifest-edit-is-asked-on-reload`**: new. The manifest of a page on a loopback origin is read at every load, and what it asks beyond what was granted is asked about then, a wider list for a held permission included. Apps change nothing: edit the manifest and reload. Recheck: none.
- **`single-file-root-opens`**: reworded. A root that is one text file is served `text/plain` and shown, where it was `application/octet-stream` and downloaded; SVG, XML and script roots are text too and do not run. A page that fetches such a root reads the same bytes under another `Content-Type`. Recheck: none.
- **`@orivon/shim`** 0.9.0, Electron apps: a `BrowserWindow` made during a click, with a frame and at least 360 by 240, asks the person and opens as a window of the system; refused, it is painted in the tab as before. A page cannot hide or minimise such a window: `hide`, and a `close` the app prevents and hides, bring its page back into the tab, loaded again. Recheck: every Electron port with a second window.
- **`@orivon/shim`** 0.9.0, Node: `fs` keeps an app's dates and modes on the disk itself and lists a folder without a call for each entry; `fs.watch` hears other programs in a picked folder, and threads and forked children open picked paths; `listen` and `bind` take one address of this computer, `net.connect` a `localPort`, `resetAndDestroy()` sends a real reset, and `dgram` joins multicast groups with `net.udp.discovery` in the manifest. Recheck: ports that watch folders, and ones that find devices on the local network.
- **`electron-second-window-is-a-window`**, **`electron-second-window-kept-comes-back`**, **`electron-second-window-refused-is-painted`**, **`electron-second-window-closes-with-the-tab`**, **`electron-second-window-draws-its-menu-and-boxes`**, **`electron-second-window-leaves-for-another-site`**, **`electron-second-window-asks-before-it-closes`**, **`electron-second-window-with-no-listener-closes-at-once`**, **`electron-second-window-reload-is-no-close`**, **`electron-second-window-destroy-closes`**, **`electron-trash-empties-a-picked-folder`**, **`node-fs-lists-kinds-without-a-call-per-name`**, **`node-fs-rmdir-dates-and-modes-on-the-disk`**, **`node-fs-dates-and-modes-after-a-reload-and-another-write`**, **`node-fs-picked-folder-watch`**, **`node-fs-picked-own-write-heard-once`**, **`node-fs-picked-folder-in-a-thread-and-a-fork`**, **`node-fs-rename-under-an-open-file`**, **`node-fs-picked-watch-ends-when-the-pick-is-taken-back`**, **`node-net-listen-and-bind-on-a-chosen-address`**, **`node-net-connect-from-a-chosen-port`**, **`node-net-reset-and-destroy`**, **`node-dgram-multicast-needs-its-grant`**, **`node-dgram-multicast-both-ways`**: new, with `@orivon/shim` at 0.9.0. Apps change nothing. Recheck: none; rebuild a port to get them.
- **`permission-query-reads-prompt-when-a-request-would-ask`**: reworded. `Notification.permission` reads `default`, and `permissions.query` `prompt`, for a site the person has not decided about, where both read `denied`. An app that asks only on `default` now asks. Recheck: ports that notify.
- **`@orivon/shim`** 0.9.0, Node: a server started with no host listens on IPv6 and IPv4 at once, so `address()` says `::` and an IPv4 peer reads `::ffff:` before its address, as in Node; `dns.resolve*` needs no `setServers`; `crypto` signs, verifies, derives and agrees with OpenSSL's own code, in a page, a Web Worker and a thread, and a hex Diffie-Hellman key is read as Node reads it. Recheck: ports that compare a peer's address with an IPv4 text.
- **`@orivon/shim`** 0.9.0, Electron apps: a notification is the browser's own once the person allows it, `clipboard` reads what other programs copied after the person allows it, `app.setBadgeCount` and `win.setProgressBar` mark the tab, the developer tools open from a click, `session.setProxy` carries the app's requests and WebSockets (the network permission has to cover the proxy's address), and `shell.trashItem` takes a file of a picked folder. Recheck: ports that notify, read the clipboard or set a proxy.
- **`electron-notification-asks-once-and-shows-a-card-meanwhile`**, **`electron-notification-is-the-browsers-once-allowed`**, **`electron-notification-with-buttons-reaches-another-tab`**, **`electron-clipboard-reads-another-copy-after-allow`**, **`electron-badge-and-progress-mark-the-tab`**, **`electron-toggle-dev-tools-opens-the-browsers`**, **`electron-trash-takes-a-picked-file`**, **`electron-trash-never-deletes-through-a-link`**, **`electron-own-proxy-carries-the-apps-requests`**, **`node-dns-records-with-no-server`**, **`node-dns-records-outside-the-grant`**, **`node-net-server-with-no-host-takes-both-families`**, **`node-dgram-udp6-both-ways`**, **`node-crypto-every-family-in-a-page`**, **`node-crypto-every-family-in-a-worker`**, **`node-crypto-every-family-in-a-thread`**: new, with `@orivon/shim` at 0.9.0. Apps change nothing. Recheck: none; rebuild a port to get them.
- **`socket-reset-cuts-a-stalled-connection`**: reworded. After `reset()`, `writable.abort()` or a permission taken away, the other side of a `connect` or `connectSecure` connection sees a reset (`ECONNRESET`), where it saw an ordinary end; one already told of the end by `writable.close()` may see only that. Apps change nothing; a server that counts broken connections now counts these. Recheck: nothing.
- **`fs-holds-1024-open-files`**: the row is replaced by `fs-holds-2000-open-files`. An app holds up to 100,000 files open with nothing declared, where 0.1.1 refused the 65th with `limit`. Apps change nothing. Recheck: ports that close files to stay under a limit.
- **`contracts/resources.ts`**, **`contracts/consent.ts`** (`ConsentGranularity`, moved out of `manifest.ts` unchanged), **`contracts/manifest.ts`**, **`contracts/limits.ts`**, **`contracts/app.ts`**, **`contracts/fs.ts`**: a manifest may declare `capabilities.resources` (`openFiles`, `programs`, `threads`, `sharedMemoryBytes`), the new capability kind `resources`. Up to `LIMITS.undeclaredResources` nothing is declared; above it the person is asked, as a warning. Only `openFiles` raises a limit in this version: a WebAssembly program keeps to 64 programs, 512 threads and 256 MiB. `orivon.app.undeclaredResources` says the browser has it. Apps change nothing. Recheck: none.
- **`contracts/net-options.ts`**, **`contracts/capability-api.ts`**, **`contracts/handles.ts`** and **`contracts/index.ts`**: `listen`, `listenSecure` and `udpBind` take `address`, one address to open in place of the scope's own; `connect` and `connectSecure` take `localPort`, the port to leave from; and a socket has `reset()`, which cuts the connection at once even while the other side has stopped reading. Apps change nothing. Recheck: none.
- **`listen-opens-one-chosen-address`**, **`connect-leaves-from-a-chosen-port`** and **`socket-reset-cuts-a-stalled-connection`**: new rows. `TcpSocket.reset()` cuts a connection at once, and a `connectSecure` connection that is aborted or revoked now sends a reset too. Ask for `reset` before calling it, and read `localAddress` or `localPort` to learn what was opened: an older browser ignores an option it does not know. Recheck: nothing.
- **`contracts/datagram.ts`**, **`contracts/handles.ts`**, **`contracts/capability-api.ts`**, **`contracts/manifest.ts`**, **`contracts/limits.ts`** and **`contracts/index.ts`**: new capability `net.udp.discovery`: `UdpSocket.joinGroup`, `leaveGroup`, `setMulticastInterface`, `setMulticastLoopback`, multicast and broadcast sends, and `udpBind`'s `reuseAddress`. No app needs to change.
- **`udp-discovery-needs-its-grant`**, **`udp-discovery-finds-by-group-and-broadcast`**, **`udp-discovery-shares-a-port-another-program-holds`**: new rows. An app that declares `net.udp.discovery` finds devices on the local network. No app needs to change; the Node shim's `dgram` uses it from `@orivon/shim` 0.9.0. Recheck: none.
- **`file-calls-have-no-rate`**: new row, in place of `file-calls-past-the-rate-wait`. A file call, by path, on an open handle or synchronous, is never refused `limit` for being too many or too soon (`contracts/limits.ts`): it was refused past 200 at once and 100 a second. A page sends a few at a time, and a call's time limit starts when it is sent. Apps change nothing and may drop a delay or a retry written for the refusal. Recheck: none.
- **`dns-records-of-a-granted-name`**, **`dns-records-only-of-granted-names`**: new. `orivon.net.resolve({ hostname, type, signal })` works under the grant `net.lookup` uses, and covers `_service` names in front of a granted host. Apps change nothing. Recheck: none.
- **`picked-folder-watch-hears-other-programs`**: new. `watch({ path, recursive })` on a picked folder answers a `FolderWatch`, whose `changes` name the paths to look at again; it rejects `notFound` or `limit`. An app that lists a folder every few seconds may watch it instead. Recheck: none.
- **`tab-progress`**, **`tab-badge`**, **`app-opens-developer-tools`**: new. `orivon.app.setProgress`, `navigator.setAppBadge` on an app's own top page, and `orivon.app.openDevTools`. Apps change nothing. Recheck: none.
- **`app-with-grants-is-asked-as-a-website`**, **`installed-app-without-grants-is-asked-as-a-website`**, **`permission-query-reads-prompt-when-a-request-would-ask`**, **`app-media-undeclared-is-asked-as-a-website`**, **`app-screen-undeclared-shows-the-picker`**, **`app-hid-undeclared-is-a-websites`**: an app is no longer refused a web permission the browser gives websites. An app that shows its own explanation because the browser refused may now simply ask. Recheck ports that use notifications, location, clipboard or camera.
- **`page-cannot-take-the-focus`**: reworded. `window.focus()` right after a click on one of the page's notifications brings its tab forward; at any other time it does nothing, as before. Apps change nothing. Recheck: ports that open their window from a notification.
- **`app-content-rules-apply`**: an image, sound, pop-up, automatic-download or WebGPU block the person set now applies to apps (a JavaScript block only to an app loaded from the network). An app loses nothing else it had.
- **`webgpu-asked-per-site`**: an app holding grants still gets its adapter with no question, and now gets none where the person set its site to Block (a default of Block already refused it). Apps that use WebGPU must handle a `null` adapter, as a website does. Recheck: ports that use WebGPU.
- **`app-media-undeclared-is-refused`**, **`app-screen-undeclared-is-refused`**, **`app-hid-undeclared-is-refused`**: removed. A camera, microphone, screen or HID device the manifest does not declare is no longer refused outright: the app is treated as a website for it (the rows above). Apps change nothing. Recheck: ports that rely on the refusal.
- **`close-asks-before-losing-work`**: new. A page the person pressed into runs `beforeunload` when its tab, window or the browser closes. An app that sets a handler it does not need now gets a Leave or Stay question; set it only while something is unsaved. No port needs a change to keep working.
- **`contracts/dns.ts`**, **`contracts/fs-watch.ts`** (new), **`contracts/capability-api.ts`**, **`contracts/handles.ts`**, **`contracts/app.ts`**, **`contracts/limits.ts`** and **`contracts/index.ts`**: `orivon.net.resolve` for DNS records of any kind, `watch` on a picked folder, `orivon.app.setProgress` and `orivon.app.openDevTools`; a browser without one answers `undefined` for it. Apps change nothing. Recheck: none.
- **`contracts/net-options.ts`**, **`contracts/capability-api.ts`**: `listen`, `listenSecure` and `udpBind` take `family: 'ipv4' | 'ipv6' | 'both'`, and `net.localAddresses()` answers this computer's network addresses to a site that may be reached from the network. A browser without them opens IPv4 and has no `localAddresses`. Apps change nothing. Recheck: none.
- **`contracts/datagram.ts`** (split from `contracts/handles.ts`), **`contracts/handles.ts`**, **`contracts/ipc.ts`**: a datagram an app sends may carry `ttl`; `UdpSocket.datagramTtl` says it is applied. Apps change nothing. Recheck: none.
- **`contracts/fs.ts`** (split from `contracts/capability-api.ts`), **`contracts/fs-entries.ts`** (split from `contracts/handles.ts`), **`contracts/index.ts`**, **`contracts/limits.ts`**: `orivon.fs.readdir('.')` and `stat('.')` answer for the app's own files folder, `readdir(path, { kinds: true })` says what each entry is, and `rmdir`, `utimes` (dates up to `LIMITS.maxFileTimeMs`) and `chmod` are new, with `mode` in what `stat` answers. Each says in its comment how an app tells whether the browser has it. Apps change nothing. Recheck: none.
- **`node-net-local-socket-server-on-page`**: reworded, with `@orivon/shim` at 0.7.1. A `net.connect` to a local path made in the same turn as the `server.listen` on it now connects. Apps change nothing. Recheck: none.
- **`@orivon/shim`** 0.7.1: a page that uses `workerpool` without a script of its own now serves the thread's file, so its manifest's `assets` lists the `orivon-child/` files the build writes (`builds: 'browser'` keeps the package's browser side). Recheck: ports that use `workerpool` or `threads`.
- **`@orivon/shim`** 0.7.1, fixes: a file with several names (`fs.link`) is no longer read as empty, nor a write over 8 MB to it lost, after a thread or tab changing links is killed; `socket.destroy(error)` ends the connection as Node's does, so only `resetAndDestroy()` resets it; an optional dependency that is not installed throws `MODULE_NOT_FOUND` where it is required instead of failing the build. Recheck: none; rebuild a port to get them.
- **`node-page-atomics-wait`**, **`node-page-atomics-wait-thread-writes-a-file`**, **`node-child-process-sync-forms-in-a-thread`**, **`node-child-process-sync-forms-on-the-page`**, **`node-child-process-stdio`**, **`node-child-process-shell`**, **`node-child-process-fork-ipc-exit-and-signals`**, **`node-sqlite-two-connections-on-one-file`**, **`node-sqlite-file-survives-a-restart`**, **`node-test-runner-in-a-page`**, **`node-wasi-programs`**, **`node-async-local-storage-follows-await-timers-and-io`**, **`node-net-local-socket-server-in-worker`**, **`node-net-local-socket-server-on-page`**, **`node-http2-server-and-client`**, **`node-tls-loopback-self-signed-and-sni`**, **`node-tls-session-resumption`**, **`node-server-close-lets-open-connections-finish`**, **`electron-app-answers-its-name-version-paths-and-lock`**, **`electron-first-window-is-the-tab-and-later-ones-are-hidden`**, **`electron-web-contents-loads-runs-code-and-refuses-pdf`**, **`electron-menu-accelerators-and-popup-run-their-click`**, **`electron-dialog-message-box-answers-the-button`**, **`electron-web-request-hooks-see-and-change-requests`**, **`electron-session-cookies-are-sent-kept-and-isolated`**, **`electron-downloads-run-through-will-download`**, **`electron-native-image-reads-writes-and-resizes-png`**, **`electron-quit-asks-before-quit-and-each-window`**: new rows, with `@orivon/shim` at 0.7.0. A Node app's child processes and their synchronous forms, `node:test`, `node:wasi`, local sockets, `http2`, TLS over loopback and `AsyncLocalStorage`, and an Electron app's main process, work in a tab. No app needs to change; rebuild a port to get them.
- **`node-async-hooks-create-hook-resources-timers-and-storage`**: reworded. An `AsyncLocalStorage` store is now read after an `await` and in a `.then`, as in Node, where it was lost. Recheck: a port that passes the store on by hand may stop doing so.
- **`node-sqlite-sessions-changesets-backup-locking-and-statements`**: reworded. Connections to one file now lock per transaction, as in Node: a second connection reads what is committed, where opening it failed. No app needs to change.
- **`@orivon/shim`** 0.7.0: a site whose page uses synchronous file calls or `spawnSync` lists `orivon-shim-sync-agent.js` and `orivon-shim-sync-run.js` in its manifest's `assets`; a TLS client that names only a `ca` needs `https.connect` as well as `tcp.connect`. Recheck: every port that runs Node code.
- **`@orivon/shim`** 0.7.0, as Node and Electron do: `crypto.createCipher`, `createDecipher` and `listCiphers` are gone, a name neither has reads `undefined`, HTTP refuses what llhttp refuses (the client's header limit is 16 KiB), and a thread or forked child has no global `postMessage`.
- **`@orivon/shim`** 0.7.0, Electron apps: the application menu is a bar over the top of the page, a window opened later with `show` left out is visible, closing the first window leaves the others open (the app ends when the last one closes), and a page of a `data:` address or another origin reaches nothing of the app.
- **`tls-server-takes-sni-callback`** (was `tls-server-refuses-sni-callback-by-name`), **`page-sync-fs-writes-land`**, **`electron-dialog-paths-read-and-write-the-pick`**, **`electron-clipboard-reads-the-pasted-text`**, **`node-fs-stats-glob-readv-and-cp-answer-as-node-does`**, **`fork-runs-module-in-worker`**, **`node-events-on-iterator-listener-limits-and-captured-rejections`**, **`node-vm-contexts-scripts-timeout-and-this-context`**, **`node-module-require-packages-resolve-hooks-typescript-and-source-maps`**, **`node-repl-domain-v8-test-inspector-and-small-modules`**, **`node-async-hooks-create-hook-resources-timers-and-storage`** and **`node-sqlite-sessions-changesets-backup-locking-and-statements`**: reworded. Each row, and its spec, now says what holds with a `@orivon/shim` that has the behaviour and what holds with one that does not, so both are proven. Apps change nothing. Recheck: none.
- **`contracts/handles.ts`**: a file handle opened to append writes at the end of the file whatever `position` or `start` it is given, on every system, and each byte counts against `fs.quotaBytes`. On macOS a write could land over what was in the file. Apps change nothing. Recheck: none.
- **`eth-page-opens-by-itself`**: reworded to add that a `.eth` page also opens by itself with no checkpoint yet, or after Orivon restarts its verifier under its load (never for a POST). Apps change nothing. Recheck: none.
- **`contracts/capability-api.ts`**, **`contracts/index.ts`**, **`contracts/ipc.ts`**, **`contracts/limits.ts`**, **`contracts/net-options.ts`** and **`contracts/secure-listen.ts`**: new `orivon.net.listenSecure`, which serves TLS on a listener under the app's own certificate and key, with `SecureListenOptions`, `SecureTcpServer`, `AcceptedSecureSocket`, `AcceptedHandshake` and `LIMITS.secureHandshakeMs`. No app needs to change.
- **`tls-listener-serves-plaintext-to-the-app`**, **`tls-listener-reports-the-client-certificate`**, **`tls-listener-never-delivers-a-failed-handshake`**, **`tls-listener-refuses-unusable-credentials`**: reworded. A listener offers no session resumption: it issues no ticket, one that a client presents anyway gets a full handshake, and a client with no certificate is never reported as `authorized`; one remote address may hold eight connections that wait or handshake at once, and its further arrivals are reset and counted as failed handshakes (a client on this computer is not counted); a listener's `ca` is at most 64 KiB; an empty `cert`, `key`, `pfx` or `ca` entry, and a bundle or passphrase-protected key that takes the runtime longer than 250 ms to open, are refused as `invalid` (`net.connectSecure` refuses the same). Apps change nothing but a credential that is empty or that costly; recheck a port that serves clients from one remote address in a burst of more than eight, or loads a bundle of a very high iteration count.
- **`tls-listener-serves-plaintext-to-the-app`**, **`tls-listener-reports-the-client-certificate`**, **`tls-listener-never-delivers-a-failed-handshake`**, **`tls-listener-refuses-unusable-credentials`**, **`tls-listener-needs-the-listen-grant`**, **`tls-listener-appears-in-the-report-without-its-key`**: new rows. `orivon.net.listenSecure` is callable: an app that serves TLS to other programs passes its own certificate and key, and reads plaintext. No app needs to change. Recheck: none; the Node shim's `tls.createServer` and `https.createServer` use it from `@orivon/shim` 0.1.4 (next line).
- **`https-server-serves-over-tls`**, **`tls-server-serves-over-tls`** and **`tls-server-refuses-sni-callback-by-name`**: new rows, with `@orivon/shim` at 0.1.4. A Node app's `https.createServer` and `tls.createServer` now serve TLS under its own certificate and key, with the listen grant it holds; they threw before. An app that picks its certificate by name (`SNICallback`, `addContext`) is refused by name. No app needs to change; recheck none.
- **`node-timer-handle-unref-ref-refresh`**, **`node-timer-handle-number-and-clear`**, **`node-fs-writev`**, **`node-fs-opendir-for-await`**, **`node-fs-close-sync-of-an-open-descriptor`** and **`node-fs-symlink-readlink-lstat`**: new rows, with `@orivon/shim` at 0.3.0. A Node app's `setTimeout` and `setInterval` now return a `Timeout` and `setImmediate` an `Immediate` on its page (`unref()`, `ref()`, `hasRef()` and `refresh()` work), and `fs.writev`, `fs.opendir`, `fs.closeSync` of a descriptor from `fs.open` and symbolic links work on its files; the handles were numbers and the calls refused before. An app that passes a string to `setTimeout`, `setInterval` or `setImmediate`, which a browser evaluates, must now pass a function: it throws `ERR_INVALID_ARG_TYPE` on the page. Other apps need not change. Recheck: a port that reads a timer handle as a number (`typeof`, `JSON.stringify`) or passes a string to a timer function.
- **`node-fs-readlink-finds-no-links`**: reworded. It now says what `readlink` answers for a path that is not a link, where it said that it answered as on a disk with no links, since links now exist (`node-fs-symlink-readlink-lstat`); the answers it names are unchanged. Apps change nothing. Recheck: none.
- **`node-fs-stats-glob-readv-and-cp-answer-as-node-does`**, **`node-fs-promises-filehandle-readv-readlines-and-streams`**, **`node-path-win32-glob-format-and-argument-errors`**, **`node-os-user-system-constants-and-priority`**, **`node-net-ip-blocklist-socketaddress`**, **`node-dns-resolve4-browser-resolution`**, **`node-http-websocket-echo-and-close`**, **`node-tls-context-roots-and-ciphers`**, **`node-http2-settings-pack-and-unpack`**, **`node-crypto-keys-signatures-and-certificates`**, **`node-zlib-brotli-zstd-and-crc32`**, **`node-buffer-transcode-limits-and-object-urls`**, **`node-stream-compose-checks-and-abort`**, **`node-events-on-iterator-listener-limits-and-captured-rejections`**, **`node-util-parseargs-styletext-mime-parseenv-and-diff`**, **`node-url-urlpattern-file-urls-legacy-parse-and-domains`**, **`node-assert-partial-deep-equal-errors-and-call-tracker`**, **`node-timers-promises-scheduler-and-console-class`** and **`node-process-hrtime-warnings-usage-ids-and-tty`**: new rows, with `@orivon/shim` at 0.5.0. A Node app's `fs`, `fs/promises`, `path`, `os`, `dns`, `tls`, `crypto`, `zlib`, `buffer`, `events`, `util`, `url`, `querystring`, `assert`, `timers/promises` and `console` hold every export Node 24 has, `process` 80 of its 83 names, and `net`, `http`, `http2` and `stream` the names those rows list; they refused by name, read `undefined` or were missing before. An app that caught such a refusal to fall back now gets the call; `stream` is Node 18's classes with Node 24's additions (readable-stream 4), `path` throws Node's `ERR_INVALID_ARG_TYPE`, `util.inspect` and `util.format` print as Node's do, `process.stdout`, `stderr` and `stdin` are streams, and `tty.ReadStream` and `tty.WriteStream` exist. A port that imports a name Node's own module lacks from a builtin (`DATA_GAPS`, `fs`'s `FSWatcher`) must drop the import: it fails the build. Recheck: ports that test for a refused Node name, or that extend the `stream` classes; a `typeof process.getuid === 'function'` guard (or one on `process.kill`, `chdir` or `binding`), which now takes its Unix branch; code that compares printed `util.inspect` output; and a large folder listing (`readdir` with file types, `opendir`, `glob`), which now waits for the call budget where it returned entries of no kind.
- **`node-worker-threads-data-ports-broadcast-environment-and-untransferable`**, **`node-vm-contexts-scripts-timeout-and-this-context`**, **`node-module-require-packages-resolve-hooks-typescript-and-source-maps`**, **`node-sqlite-sessions-changesets-backup-locking-and-statements`**, **`node-async-hooks-create-hook-resources-timers-and-storage`**, **`node-perf-hooks-histogram-event-loop-delay-and-constants`**, **`node-readline-interface-questions-terminal-and-keypress`** and **`node-repl-domain-v8-test-inspector-and-small-modules`**: new rows, with `@orivon/shim` at 0.6.0. A Node app's `worker_threads`, `vm`, `module`, `node:sqlite`, `async_hooks`, `perf_hooks`, `readline` and `readline/promises` hold every export Node 24 has, and `repl`, `domain`, `v8`, `cluster`, `inspector`, `trace_events`, `node:test`, `node:sea`, `punycode`, `stream/web`, `stream/consumers`, `path/win32`, `assert/strict`, `sys` and the `_http_*`, `_stream_*` and `_tls_*` names exist, so all 72 of Node's builtin specifiers map; `vm.createContext`, `runInNewContext` and `Script#runInContext`, `readline.createInterface` and a `createRequire` of a package in the app's `node_modules` folder refused by name or threw before, and a name such as `cluster`, `v8` or `path/win32` failed the build or read `undefined`. An app that caught such a refusal to fall back now gets the call: `worker_threads` runs a thread's own threads and `eval: true`, `vm` runs code in the page's own realm (not a security boundary, and under the site's `'unsafe-eval'`) and checks a `timeout` without enforcing it, `AsyncLocalStorage` still loses its value after an `await`, and a `node:sqlite` file takes one connection at a time in a thread, and a second one from another Worker is not detected and corrupts the file. A port that aliased one of these names to a stub or an npm copy may drop it. Recheck: ports that test for a refused `vm.createContext`, `readline.createInterface` or `createRequire` id with `typeof` or `try`/`catch`; ports that alias `cluster`, `v8`, `path/win32`, `punycode` or `stream/web` to a stub or an npm package; and code that reads a `vm` `timeout` as a stop.
- **`wasix-program-runs-in-tab`**, **`wasix-files-shared-with-page`**, **`wasix-threads-share-memory`**, **`wasix-fork-exec-pipe-wait`**, **`wasix-sockets-use-the-site-grant`**, **`wasix-sockets-refused-without-grant`**, **`wasix-kill-reaches-the-handler`**, **`wasix-terminal`**, **`wasix-programs-cannot-reach-each-other`**, **`wasix-no-file-grant-no-files`**, **`wasix-starts-no-os-process`** and **`wasix-needs-cross-origin-isolation`**: new rows. `child_process.spawn` runs programs built with WASIX (threads, `fork`, `exec`, pipes, sockets, signals, `dlopen`, and a terminal through the new option `terminal`) for a site whose manifest says `crossOriginIsolated: true`. `child.kill(signal)` sends such a program the signal; every other child behaves as before. A program that calls `fork` must be built without WebAssembly exceptions (`WASIXCC_WASM_EXCEPTIONS=no`); `posix_spawn` and `exec` work in both builds. Recheck: ports that left out a WASIX program or a terminal because neither ran.
- **`@orivon/shim`**: the Node shim's source is now the repository [`OrivonBrowser/orivon-shim`](https://github.com/OrivonBrowser/orivon-shim), under MIT, and no longer `src/shim/` here. A port installs the package (`npm install --save-dev @orivon/shim`) and bundles with its esbuild plugin, and needs no Orivon checkout; `ORIVON_MVP_ROOT` is no longer how a port finds the shim. What each shimmed module does is unchanged. Recheck: any port that sets `ORIVON_MVP_ROOT` or imports the plugin by a path into an Orivon checkout.

### Added

- **An app can open a second page in a window of its own**, after asking you. The window always shows the site's name.
- **An app can find printers, speakers, TVs and other computers on your local network** once you allow it. It is a permission of its own, and Orivon warns you what it means.
- **An app can ask for notifications, location, the clipboard and every other permission a website can**, with the same question and the same switches. A click on a notification brings its tab forward.
- **An app hears when another program changes a folder you gave it**, without reading it again and again.
- An app can show its progress and a count on its tab.
- An app that needs an unusual number of open files says how many, and you are warned before it gets them.
- **The page asks before you lose work**: closing a tab, a window or the browser lost unsaved work without a word. A page that objects now stays, and Leave or Stay is asked first.
- **Orivon signs in to your proxy once**: behind a proxy that asks for a username and password, it asks once, over the page that waits, and its light client, updates and nodes use the answer until it closes. A node cannot give a Windows sign-in (NTLM, Kerberos).
- **A bug report says why `.eth` names do not open on a computer**: the light client's state, how far the clock is off, how each default server answered, and which DNS the IPFS and Swarm nodes use. It holds codes and numbers only, never a site's name or a server you set, and shows them in plain words before you send.

### Changed

- **The first start of a new version is faster**: a package ships the compiled form of the browser's main code, which every start of an AppImage now uses too.
- **The Linux AppImage starts without `libfuse2`, and faster.** Where it cannot mount (no `fuse3` or `fuse`), it says so and names `--appimage-extract-and-run`.
- **The blocker that comes with a new profile blocks from the first page.** Until it has read its lists, about a second, a page's own parts wait for it, eight seconds at most; the page itself does not. Updates of its lists wait for the first page, so a slow line brings the page first.
- **Ethereum names are proven with other default servers**: `eth.rpc.blxrbdn.com`, `ethereum-rpc.publicnode.com`, `api.zan.top` and `ethereum-json-rpc.stakely.io`. Two of the old three often failed. In a replay of recorded proofs, proving a name takes about half the time. The servers asked see the names you open.
- The history of a `.og` name is read from `public-eth.nownodes.io` and `eth.api.pocket.network`, the servers that still give old records; `.eth` names are not asked of them.
- Orivon runs on Electron 44.13.3, with the browser engine's fixes of the last two months.
- An error page says in words what the IPFS or Swarm node or the gateways answered, and what happens next; the addresses and status codes are in the log and a bug report.

### Fixed

`.eth` Web3sites on a computer whose clock is wrong:

- **A `.eth` name opens on a computer whose clock is a little behind or ahead.** The correction Orivon measured never reached the light client in an installed Orivon.
- **A fresh install opens `.eth` names on a computer whose clock is hours off**, such as a wrong time zone. The age of what the Ethereum servers send is judged by the servers' own time when they agree on it, and Settings says so.
- **A computer whose date is days off opens `.eth` sites again** when three independent servers agree on the time, IPNS records and the IPFS node included. Otherwise the wrong date is named as the reason.

`.eth` Web3sites when a server does not answer:

- **A `.eth` page no longer waits a minute or more for a beacon server that cannot be reached.** A second one is asked after 2 seconds, or at once when the first refuses, errs or stops part way; the one found unreachable is asked last for the next hour, a restart included.
- **`.eth` names open when one checkpoint server is blocked, rate limited or slow**: a fresh checkpoint needs two of three to agree and none to differ, and is tried again within seconds after a failure. One is refused when a server that was unreachable answers again and contradicts the others.
- **A `.eth` name no longer fails because one Ethereum server never answers.** Orivon gives up on that server and asks once more.
- The first `.eth` page after a start waits for the Ethereum light client's first sync instead of 8 seconds. When no beacon server gives a block, the page says so.

`.eth`, IPFS and Swarm on difficult networks:

- **Pages open where a proxy or a VPN program in "system proxy" mode carries the traffic**: the IPFS and Swarm nodes connect through the proxy your settings or their script name, where they did not start before. Nothing goes around it, and no `.eth` name is shown to it.
- **A proxy that was switched off but left behind in the settings no longer stops `.eth` names**, nor does a policy that blocks the registry tools on Windows, a slow or late read of the proxy settings, or a proxy that serves no public DNS. A proxy or VPN turned on is followed within about two seconds.
- **A mistyped proxy password is sent once and asked for again**, however many pages wait, so it no longer risks locking a company account.
- **Sites open where an antivirus or a company proxy inspects HTTPS**: Orivon and its IPFS node trust the roots this computer trusts. Where the computer trusts nobody who signed the certificate, Settings and the error page say a program answers in the servers' place.
- **Sites open where the provider filters DNS or every foreign name server is blocked**: this computer's DNS is asked beside secure DNS, its answers are checked, and a filtering provider's answer is dropped. The IPFS and Swarm nodes no longer stand still for 8 to 18 seconds at each name.
- **Sites open on a network with only IPv6** (some mobile operators and offices), and the IPFS node reaches hosts over IPv4 where the computer has no IPv6.
- **Sites keep loading where a network cuts foreign connections after a few kilobytes**, as some countries do: files are fetched in pieces. Where every server is cut, the page says so and what gets past it: a VPN or a tunnel.
- **A page keeps its files on a slow or interrupted line**: the IPFS node no longer drops every server for ten minutes after one lost connection, cuts off a file that is still arriving, or gives a file up after the first directory it asked. Slow content has up to 135 seconds while bytes arrive.
- A Swarm page says when the network keeps Orivon's node from its peers, where it said for ever to try again in a moment.

Pages that load by themselves:

- **A page that failed because the network changed or was not there loads again by itself** (waking the computer, switching Wi-Fi, a VPN connecting), as in Chrome, and its sheet says so. A sent form is never sent again.
- **A `.eth` page opened before the network answers, or while Orivon restarts its verifier, opens by itself** instead of staying on an error page.

Swarm and IPFS content:

- **A Swarm site opens on a first visit on a modest or busy computer**, where it took minutes or failed, and the newest version of its feed is found in a few rounds in place of one round per version.
- **A name or address that points at one picture, video, PDF or text file opens it**, where it was saved as an unnamed download.
- **A deep link or reload of a single-page site opens**: a site's `_redirects` file is followed on `ipfs://`, `ipns://` and `.eth`. A Swarm site's own error page is sent with its 404.

Everything else:

- **A profile file left damaged by a power cut, or a full or read-only disk, no longer stops `.eth` pages**: the damaged file is made again or set aside, and the log says so. A profile nothing can be written in says so instead of closing without a word.
- **An app's connection, name lookup or UDP packet that was waiting when you switched on a tunnel for that app** could leave beside the tunnel and show your address. It now ends instead.
- A connection an app cuts, or that ends because you took its permission away, reaches the other side as a reset, where a server took a broken connection for a finished one.
- An app's UDP socket is no longer lost when a tunnel or a name lookup is slow to start, and a fast download over UDP loses fewer packets: Orivon asks the system for a queue of up to 4 MB in front of each socket.
- While the whole browser is on a tunnel, installs, icons and update checks of the Chrome Web Store go through it, where they left beside it.
- An app's own window no longer moves or resizes itself while a question or a popup is open in it.
- On Windows, removing a folder an app was watching no longer keeps the browser busy without end.
- Allowing a new app reopens it at the address its page is at by then, so a search typed before you answered is kept when the page holds it in its address.
- Text you typed in the address bar and did not send stays with its tab when you move the tab to another window.
- A page on your own computer whose `orivon.json` you edit is asked, at the next reload, about whatever it now wants beyond what you allowed. A change that asked more of a permission it held was refused until Orivon restarted.
- A site you have not decided about reads `default` for notifications, not `denied`, so a site that checks before it asks now asks.
- The spelling dictionary is fetched once, when you type in a page or after the first page has loaded, and not at all with spell checking off.
- The start-up timings stay whole in the log and in a problem report.

## [0.1.1] - 2026-12-02

Release, published 2026-12-02. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.1.1).

### Changed for apps

- **`allowed-app-worker-keeps-grants`**, **`allowed-app-unchecked-worker-never-installs`**: new rows. A page an allowed Web3 site's own service worker answers (an offline-first app's reload, a start, the gateway gone) keeps `window.orivon` and the site's grants, which it had lost; a worker script Orivon did not serve is refused at registration, and a worker's answer counts only after Orivon has loaded the site's open website pages again and removed what they left. No app needs to change. Recheck: ports that register a service worker.
- **`app-storage-survives-an-update`**: new row. An installed app's session folder has a shorter name, and the folders of the old names are renamed at the first start, so an app finds what it stored; nothing to change in an app, recheck any that keeps an offline copy.
- **`service-worker-keeps-an-offline-copy`**: new row. A service worker in an installed app can fill Cache Storage on Windows when the profile folder's path is up to 80 characters; it could not past 48. Ports with an offline copy need no change.
- **`extensions-reach-an-allowed-site`**: new row. An allowed Web3 site (an `ipfs://`, `ipns://`, `.eth` or Swarm address) now runs in the session websites run in, so the person's extensions act on its page as on a website: content scripts run, the toolbar popup opens. A site with a tunnel entry of its own runs in that entry's session, as a website does. A site that kept data in the old session of its own starts with empty storage in the shared one. The page's `window.orivon` and grants are unchanged; recheck a port that read a value it had stored before this change.
- **`storage-follows-an-app-into-the-website-session`**: new row. Soon after a start, Orivon copies the cookies of its own host, the local storage and the IndexedDB an allowed Web3 site kept in its old session of its own into the session websites run in, replacing what that session held for the site, and the site's first page waits until the copy has ended. If the old session holds nothing for the site, nothing changes. Service workers and Cache Storage are not copied and the app makes them again. Apps change nothing; recheck a port that keeps a login or local data and was opened before the change.
- **`first-visit-enters-at-once`** and **`first-visit-service-worker-is-checked`**: reworded. The app is served from the copy Orivon keeps, in the session websites run in rather than a session of its own; a service worker is checked as before. Apps change nothing; recheck a port that relied on its page being the only one in its session.
- **`tunnel-per-site`**: an `ipfs://<cid>` typed in the new-tab page for a site with a tunnel entry of its own, `on` or `off`, now loads in that entry's session; it was cancelled with `ERR_BLOCKED_BY_CLIENT`. No app needs to change. Recheck: any port opened by its `ipfs://<cid>` address from a new tab.
- **`tab-tunnel-new-tab-starts-with-no-choice`**, **`tab-tunnel-new-tab-from-direct-tab-follows-the-browser`**: new rows, in place of `tab-tunnel-new-tab-keeps-the-tunnel` and `tab-tunnel-new-tab-follows-the-tunnel-of-a-sites-entry`, which no release carried. A new tab started from a tab (the plus button, the new-tab key, "New tab to the right") has no tunnel choice, whatever that tab carries or shows, and follows the browser; a link, a window or Alt+Enter from a tunnel tab still carries its tunnel. It is the browser's own new-tab command, so apps need no change. Recheck: none.
- **`webgpu-asked-per-site`**: new row. A website whose page calls `navigator.gpu.requestAdapter()` is now asked under the address bar, and a Block or a closed question gives it `null`, as on a computer without WebGPU. A page whose own fallback runs on `null` needs no change; an installed app that holds grants is not asked, and a private window is asked when there is an adapter to give. The restart question that an X11 session adds is its own row, `webgpu-grant-restarts-on-x11`, which holds on Linux only. Recheck: any port that uses WebGPU.
- **`extensions-reach-a-site-that-holds-permissions`**: new row. An extension's requests, rules, menu entries, command keys, side panel, history and tab capture now reach a site that holds Orivon permissions, as on any website; `window.orivon` still refuses the extension's own code. A page that asked for no extension on its site now has one: recheck an app that a blocker or a recorder would break.
- **`extensions-reach-a-site-that-holds-permissions`**: reworded. An allowed Web3 site now counts as a website the extensions reach, so what the row says of a pinned copy in a session of its own holds only for a plain `https` host or a loopback address served from a kept copy. Apps change nothing. Recheck: an allowed port that depends on an extension acting on it.
- **`node-fs-readlink-finds-no-links`**: new row. `fs.readlink`, `fs.readlinkSync` and `fs.promises.readlink` no longer throw "not implemented" before the call returns: they answer `ENOENT` for a path that is not there and `EINVAL` for one that is, since the app's files hold no links, and the async forms reject or call back. Code that probes a new file with `readlink(...).catch(...)` now works. Ports that bundle the shim must be rebuilt to get it. Recheck: Actual Budget, ZenNotes, WebTorrent, The Lounge, Wikifolder, DecentraWiki, Share, TorSocks.
- **`node-fs-filehandle-reads-the-rest-and-appends`**: new row. A file handle from `fs.promises.open` now has `readFile` (from its position to the end, a Buffer or a string for an encoding) and `appendFile`; calling them used to be a `TypeError`. Code that falls back to defaults when reading through a handle now reads the file. Ports that bundle the shim must be rebuilt to get it. Recheck: ZenNotes, and the other ports that bundle the shim (Actual Budget, WebTorrent, The Lounge, Wikifolder, DecentraWiki, Share, TorSocks).
- **`odd-response-from-a-website-never-stops-the-browser`**: new row. An answer the browser cannot hold as a response (a header value outside Latin-1, a status outside 200 to 599) no longer ends the browser: the header is dropped and the status refused as a failed request. No app needs to change. Recheck: none.
- **`contracts/manifest.ts`**: new optional manifest field `otherDomains`, up to 15 other ENS names or DNS hosts that serve the same content, allowed only with `domain`. Apps need not change; a port published at several names may list the others for a Web3 Score provider to check and judge. Orivon counts a judged level only at `domain`, as before.

### Added

- `orivon.net.resolve` asks DNS for records of any type (MX, TXT, SRV and the rest), where the person has names asked and never around their proxy or tunnel.
- A page can watch a folder the person picked and hear what other programs change in it.
- An app's tab shows its progress and a count, the taskbar and dock show them too, and an app's menu can open the browser's developer tools.
- **`.og` names open in Orivon**: an address like `aiagent.og` opens the website its Linagee Name Registrar record names (IPFS, IPNS or Swarm), checked through Orivon's Ethereum light client as a `.eth` name is. A record the name's previous holder wrote does not count, and a record of a kind Orivon cannot open (Arweave, a contract) says so.
- **The next start says when your desktop ended Orivon's window**: when the display server drops Orivon's connection (on Linux, Wayland can do it to a client that stalled), the bar after the restart says the desktop ended the window rather than that Orivon did not shut down correctly, and a report names it `display-lost`. A report's technical details also count how often Orivon's main process stopped answering for a second or more, and the longest time.
- **Look up site addresses in Orivon, not in your proxy**: a switch in Settings, Privacy and network, off by default. Behind a proxy your system sets, Orivon looks each site's address up itself, over HTTPS through the proxy with your Secure DNS provider, and asks the proxy to connect to the address: the proxy sees no name in the connection it is asked for, and this computer's DNS is asked for none. Names only the proxy can find do not open, and a proxy that wants a sign-in does not work. A tab's icon, the frame an app embeds, the check before an app is installed and the Ethereum name check use the same lookup while it runs, a page that was open when you turn it on is loaded again, and clearing browsing data forgets the addresses it found.
- **Keep tunneled sites separate**: Settings > Tunnels has a switch, on by default. Off, the cookies of each site you open in a tunnelled tab are kept the same in the tunnel profile and in normal browsing, both ways, so the tab is signed in to your accounts and keeps its own route; a site joins when you open it or when a tab has landed on it, so a tracker a page bounces through, and the cookies of trackers and embeds, are not shared, and page storage stays apart. On again, or clearing history, clears those copies from the profiles.
- **A problem report says where a slow start went**: its technical details hold the milliseconds each step of the start took, from the process's creation to the first window shown and its first page loaded, with the time of each of Orivon's parts starting, names and numbers only. Orivon prints the same record once on its output at each start (`[orivon][startup]` and one JSON object), so a build can be timed before and after a change.
- **A start can be profiled**: starting Orivon with `ORIVON_STARTUP_PROFILE=<file>` writes a CPU profile of its start (function names and Orivon's own file paths) to that file, on any build, a package included. Nothing is recorded or sent unless you ask for it.
- **Background brightness for the new tab**: a slider in Settings, Appearance, under the picture choice, makes the Orivon picture or your own darker or brighter, from 20% to 180%, starting at 80%. Open new tabs follow as you move it; the text, tiles and search box keep their colours.
- **The Web3 / Web2 switch and the tunnel button on Orivon's own pages**: on `orivon://settings` and the others, the switch shows all the time and the tunnel button is drawn, reading as it does on a new tab; its popup is the Browser-wide panel alone.
- **A website asks before it gets WebGPU**: "wants to use your graphics card for WebGPU", with Block and Grant WebGPU, kept per site in Settings, Sites. On an X11 session, granting also turns on "Use the graphics card for WebGPU on X11" and offers Restart Orivon, which reopens the site by its origin (your tabs and windows too when Orivon continues where it left off, and no site for a tab with a tunnel of its own). The bug report counts the sites allowed and blocked, never which.

### Changed

- **The start separates its registrations from its slow tail**: the route's first read of the system's proxy settings and the loading of your extensions now run as a step of their own after every subsystem has registered, and an extension install or change asked meanwhile waits for it.
- **uBlock Origin is in the package unpacked, and a new profile writes none of its files**: the build checks its signature and unpacks it, the installer writes it, and the first start loads it from there, which took a quarter of a second on Linux and about a second on Windows before the first web page. A newer one in an Orivon update replaces the version of a profile that still has the bundled one; one you installed or changed stays.
- **The system's proxy settings are read while Chromium starts**: the route starts reading the computer's proxy settings (`reg.exe`, `gsettings`, `scutil`) before the browser is ready, and its first check takes that read instead of starting one, so a start no longer waits for those programs (20 to 30 ms on Windows and macOS runners). A window held to a tunnel reads none, as before.
- **A new profile opens its history faster**: the history file is built in one disk commit instead of one per statement, which took about 90 ms off a first start on a hosted Windows runner (about 200 ms to about 110 ms for the stretch that loads the stores). A start that finds the file is unchanged.
- **The Linux one-line install starts as fast as the `.deb`**: it unpacks the AppImage once, at install time, instead of keeping it, so a click no longer pays about two seconds of mounting or unpacking, and it needs no `libfuse2`. Run the command again to update, or to convert an earlier install; an update never removes the files a running Orivon is using.
- **Orivon starts faster and the download is smaller**: every library the browser's own process uses is bundled into its files, instead of read module by module from a folder of packages shipped beside them, so its main file loads in about half the time (350 ms to 180 ms in one measurement) and `app.asar` holds 16 MB where it held 88. The licence text of every package bundled into the app, the shim's Worker runtime included, ships in `THIRD-PARTY-NOTICES.txt` beside it.
- **A page waits for the start to finish**: an address, link or restored tab opened before the proxy route and the extensions are in place waits for them and then opens, so no page loads unrouted or unblocked.
- **The window shows before the start finishes**: the browser appears as soon as its own page has painted. The route's first read of the system's proxy settings and the loading of your extensions start with the rest of the start and run beside the making of the window. A restored tab, a link from the command line or an address typed into a tab meanwhile opens once they are done, in the order it was asked, and a second launch is answered then too; a start that cannot finish them says so and ends, as before.
- **The taskbar menu, the history retention and an old cleanup wait for the end of the start**: on Windows they cost the first window about 0.2 s on a first start (the jump list alone 55 ms on every start), so they now run three seconds after the window is filled, one at a time, and the History page follows the prune when it lands. The cookie mirror stays before the window.
- **Cookies and site data no longer clears a Web3 site you allowed**: its data sits in the session websites use, so that choice now leaves its cookies and storage alone and App data clears them; the Cache API of every site, an allowed one included, still goes with site data.
- **A page in an ordinary tab that loads a file from an allowed web3 app's own address gets it from the copy Orivon keeps**, with the app's own rules, and it works with no network. Files are checked as before.
- **An allowed Web3 site gets its permissions only on a page Orivon checked**: a site with a tunnel of its own opens at once while its copy is still being made, each file checked and read through that tunnel, and a page of the site left open from before you allowed it loads again.
- **Split view has no ring**: the purple line round the pane in use is gone and the panes meet the edges of their area; the lit tab in the strip shows which one you are in, and the gap between the panes is the toolbar's colour.
- **New-tab pictures keep their own colours**: nothing dark lies over the Orivon picture or your own any more; the text on it has a soft shadow instead.
- **The Orivon picture on the new tab is in evening light**: the same scene, darker and still in full colour, so the default background is no longer glaring.
- **Extensions work on a site that holds Orivon permissions as on any other website.** Their right-click menu entries, command keys, side panel, history and search answers, `webRequest` listeners, `declarativeNetRequest` rules and `chrome.tabCapture` reach that site's tab; `window.orivon` still refuses their code.
- **A `.eth` name opens behind a manual proxy in GNOME's, KDE's, Windows' or macOS's settings.** Orivon copies the proxy's servers and exceptions into its sessions with the names it serves left out, after checking the copy against Chromium's own answer; ordinary sites still go through the proxy and a change of the setting is followed within seconds. KDE's reversed exceptions and scripts keep the refusal. `orivon://report` says whether the proxy is copied and why not.
- **A `.eth` name opens behind a proxy script in GNOME's, KDE's, Windows' or macOS's settings.** Orivon fetches the script direct, wraps it so that the names it serves always go direct and every other name gets the script's own answer, and gives its sessions the wrapped copy once it answers as Chromium's own session does. A script that cannot be fetched, or answers differently at every question, keeps the refusal.
- **A system proxy script is never run with a `.eth` name.** Behind a script Orivon cannot copy, automatic detection that may find a script, or settings it could not read, a name it serves is refused without the system being asked about it, so a script that resolves the host it is shown cannot send the name to a DNS server. An app's lookup of such a name is refused the same way, and a name the script would have let through is refused too. Automatic detection counts as finding no script while Chromium answers DIRECT for two ordinary addresses, asked after the settings were last read: a Windows computer left as it was installed ("Automatically detect settings" ticked) opens the names, and a detection script that answers DIRECT to everything is not noticed.
- **A `.eth` name opens behind a proxy script in the environment's `auto_proxy`.** On Linux with no desktop proxy setting, Orivon copies the script as it does a system one: fetched direct, wrapped so that the names it serves go direct, checked against Chromium's own answer. `no_proxy` does not apply to `auto_proxy`, which beats the manual variables.
- **A start with many installed apps no longer waits for every app's files to be checked**: Orivon used to read every file of every installed app before it showed the window (4 to 8 seconds on a profile of 35 apps and 810 MB, more from a cold disk). It now checks each app's record and manifest at the start, which reads one small file per app, and checks the rest of an app's files the first time the app is opened, or a few seconds after the start when nobody has opened it. A damaged app is found then, is refused for the rest of that run, and is checked in full before it is served at the next start, so reopening it after a restart repairs it.
- **The window no longer waits for your installed apps to be restored**: the start used to check each installed app's files before showing the first window, which took seconds with dozens of apps. The window now shows first and the apps are served again beside it; a page still opens only once they are, and Settings sections that list or change your apps answer at the same moment.
- **The update check offers only full releases**: a pre-release no longer raises the question under the address bar, the Settings > About row or the new-tab "Update Orivon" button.
- **`latest.orivonstack.eth` and the Linux one-line install take the newest full release**: a newer pre-release no longer replaces it there, as it already did not in the macOS and Windows one-line installs; with no full release, the newest pre-release is taken.
- **A published app with many files loads faster on its first visit**: while Orivon downloads the app to keep it, the page's own files now go first; the download still gets a share while the page loads, and runs at full speed once the page has gone quiet. On a test app of 120 small files and four large ones, loading after Allow fell from 8-12 s to about 6.5 s.

### Fixed

- **Orivon's window appears about 0.8 s sooner after a click.** The first window waited a full second for a first paint that a hidden window never made, and was shown by a timer; its page now paints while the window is hidden, and the window is shown as soon as it has painted (measured on Windows and Linux packages: 1.0 s after the window was created before, 0.15 to 0.2 s after). The window is still shown only once it has painted.
- **The start-up record is printed only once the window's own page has loaded.** It was printed when the window was shown and the first tab had loaded, which could come before the window's page, so a record could lack that step and the start-up check of `npm run smoke` failed on it at random.
- **A `.eth` name's Ethereum reads no longer fail because one execution server errs on a fresh block.** When every server of a request had failed and one of them answered a JSON-RPC error, a rate limit or a server error (what a load-balanced server gives for a block newer than its backend knows), the light client gave up. It now asks the servers once more after 0.3 s, unless every one was unreachable or silent.
- **An installed app's offline copy works on Windows with a longer user name.** A service worker's cache could not be made when the profile folder was over 48 characters, so the worker's install failed without an error. The session folders have shorter names and the folders from before are renamed at the first start, keeping every app's data.
- **A page could reach a local node's port at `http://[::ffff:0:0]:<port>/`.** That IPv4-mapped spelling of 0.0.0.0 matched none of the gate's host patterns, so a page could ask the IPFS or Swarm node and time what it had kept, over http and over a WebSocket. The gate now takes every request to a held port and decides the host from the URL itself: `localhost` and any name under it with any trailing dots, and 127.0.0.1, 0.0.0.0 and `::1` once a mapped literal is unmapped.
- **The storage carry no longer leaves a hidden page open at its deadline or ends as carried over a database it could not remove.** A page that finishes opening after the carry stopped is closed; a failed database that stays fails the carry and the log names it; a carry that takes the browser down is counted and stops after three starts; an app's first page waits for the clearing of a half copy to end, up to five minutes instead of one.
- **A picture with an odd answer no longer closes the browser when you open the Reader.** A picture server whose answer has a header value outside Latin-1 or a status outside 200 to 599 made the browser exit; the header is now left out, the status refused as a failed picture, and the Reader opens with the rest of the page. A request whose answer is let go before its end is also cut off instead of left running.
- **A page can no longer see a frame of a screen share it was refused.** A page that made its own screen-share request in the same moment as the one Orivon wraps could be handed a live stream of the screen for up to two seconds before its tab was ended. The wrapped call now follows a refused test call, and the page's own request is refused with it, before any stream exists.
- **`ipfs://<cid>` typed in a new tab opens a site that has a tunnel of its own.** The address redirects to the site's own origin, and that redirect was cancelled with `ERR_BLOCKED_BY_CLIENT` before the tab moved to the session of the site's entry (`on` or `off`); a `.eth` name and a tab that already showed a page were not affected.
- **An extension's toolbar button works over any page**: on `orivon://settings` or another Orivon page, where it did nothing, it now opens the extension's popup (or its side panel, when the extension asks for that), as it does over a website; `chrome.action.openPopup()` and the extension's `_execute_action` key too. The popup finds no tab in front, and an extension with no popup is not told of the click. A click acts on the page in front of its own window when it is made, not on the tab the toolbar last drew.
- **Secure DNS and `.eth` pages survive Chromium's network service restarting.** After a crash or an out-of-memory kill the new service started with secure DNS off and without the verifier's certificate check, so lookups went out in plain text and every `.eth` page failed with a certificate error. Requests now wait while both are set again, about a fifth of a second and at most five seconds; `orivon://report` says when it happened and what was sent, and counts the restarts of the run. What the old process held (session cookies, open WebSockets, downloads) is still lost.
- **Behind a system proxy, a `.eth` name is no longer sent to the proxy.** On Linux with a proxy set by environment variables it opens as it does without one. Behind a proxy that your desktop, Windows or macOS sets, Orivon asks which proxy the request would use and refuses it before it is sent unless the answer is none; the tab says whether the proxy would have seen the name or Orivon could not tell, and adding `*.eth` to the proxy's exceptions opens the names. A proxy found by a script or by automatic detection is waited for up to fifteen seconds, and a plain-http page the proxy serves under a `.eth` name no longer loads.
- **A name written with the DNS root dot (`vitalik.eth.`) is refused instead of looked up.** It used to miss the rules that keep `.eth` names on this computer, so Chromium's own resolver or a proxy, a tunnel's front or its exit could receive it. It now fails as not found in a session with no proxy, behind a tunnel, behind a system proxy, refused or copied, and in the verifier host's CCIP-Read requests.
- **A strong password fills the password and its confirmation, and nothing else,** on sign-up pages with no `<form>` or with each box in layers of its own: a PIN after them, a login in the page's header and the current-password box of a change-password form stay as they were, also from the password button. A press on the sign-in list under a box that grows or moves as it takes the focus no longer opens the list again with another password before the click lands. A press that fills nothing leaves a line in the bug report saying why.
- **The top of the window no longer goes blank when Explore asks for Web3 Score data on a first search.** The question comes up while the page still loads, and Chromium then counted the tab strip and toolbar as covered by the loading screen, so they stopped drawing until the window moved or the tab changed. The loading screen now stops one pixel short of the window's right edge, which Chromium does not count as covering them, and a repair that still finds them hidden shows them again and says so in the bug report.
- **Restart Orivon from an AppImage** starts the AppImage file again, for the Settings rows that restart and for the WebGPU offer; it quit before and never came back, because the program it named sat in a mount that ends with the process.
- **A `.eth` page no longer fails after 45 s when one Ethereum server stops answering**, the failure a reload then got past at once. Orivon asks the next server when one has not answered within 1 s, gives up on a server after 10 s while another is left to ask, and asks a server that keeps failing last; the bug report says which server was slow, and what a name that ran out of time was waiting for.
- **On a Windows computer that draws pages on the processor, orivon://about says so as the reason WebGPU is off.** A computer with only Microsoft's Basic Render Driver, as GitHub's Windows runner is, read "Chromium has turned WebGPU off on this computer" before; it now reads "this computer draws pages on its processor", as Linux does, and a bug report carries the reason `software-only` for it.
- **A bug report's recent log no longer names a page.** A failed load printed by Electron (`Failed to load URL: https://bank.example/account?token=...`) and the origins Orivon's own lines name reached the log whole, and the log box is ticked when the form opens. Every `scheme://` address in the report's log lines is now cut to its scheme and the kind of its site (`https://••••.example/••••`, `ipfs://••••`); the error name stays, and `logs/current.log` on your computer keeps the line whole.
- **A name published over IPNS opens its newest version on a fresh profile.** A source behind a cache could answer first with an old record that is still validly signed, and a profile with no sequence kept for the name had nothing to refuse it by. A lookup now stays open up to 1.5 s after the first verified record and returns the highest sequence received; block reads are unchanged.
- **A window that ends with no close no longer throws in the main process.** When the display connection was lost, or a window was destroyed outright, a tab's page ending after it put a neighbouring tab in front of the dead window, and the extensions library read that window's id, which threw and was logged as a crash of the browser. The window's tabs are now closed as it ends, nothing is put in front of a window that is gone, and the session file stays as it was last written, unclean, so the next start offers the window's tabs back.
- **An `orivon:` link from another program reaches Orivon after the one-line Linux install.** The install's desktop entry listed `http` and `https` only, so a link another browser handed to the desktop found no program; it lists `orivon` now, and running the install command again repairs an earlier install. The release workflow also checks, on the .deb and on the one-line install, that the system hands the scheme to Orivon and that a link reaches it.
- **A link another program hands to the desktop reaches Orivon after the one-line Linux install, on a machine with no desktop environment too.** The install's desktop entry named its program in quotes, which the generic `xdg-open` of a bare window manager such as i3 or sway, a container or a CI runner cannot start, so an `http` or `orivon:` link never arrived there; the entry names it as a bare word now, as the .deb's does, and running the install command again repairs an earlier install. The release workflow also hands a link through `xdg-open`.
- **An app's Node server can run `ws` 8.23 or later on the shim.** The shim's `http` answered `websocketMask` and `websocketUnmask`, which `ws` tests for before using a native masking path, with a stand-in that throws, so the first masked frame of 24 bytes or more ended the server; both now read `undefined`, as on the Node the shim reports.
- **An installed app updates on Windows while a page of the earlier build is still loading its files.** Windows refuses to replace a file a page still holds open, so the update failed with `EPERM: operation not permitted, rename`; the loader now tries each such rename again for up to 15 s, on Windows only.

## [0.1.0] - 2026-11-05

Release, published 2026-11-05. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.1.0).

### Changed for apps

- **`tunnelled-website-gets-its-own-storage`**: the tunnel button's list on a website now sets the tab, and the website's own tunnel is made by "Always use for this site". Apps need no change; a port that opens a website through a tunnel on purpose turns Always on for it. Recheck: nothing.
- **`tunnel-on-a-failed-page`**: the row that loads a failed page through a tunnel now sets the tab's tunnel, not the website's. Apps need no change. Recheck: ports that open onion addresses.
- **`tunnel-everywhere-leaves-a-site-set-to-off-direct`**: a site turned off under a tunnelled browser stays that way for the site, and shows in Settings, only once "Always use for this site" is on; the row alone sends the tab. Apps need no change. Recheck: nothing.
- **`browser-wide-tunnel-sets-the-whole-browser`**: the first panel of a website is named "This tab", not "This site". Apps need no change. Recheck: nothing.
- **`tab-tunnel-button-opens-before-the-first-page-commits`**: the button on a tab opened onto a website that has not answered opens the tab's list, naming the website, with or without a choice on the tab. Apps need no change. Recheck: nothing.
- **`tunnel-menu-sets-the-proxy`**: changing the proxy's address now also asks when only tabs go through it, and the popup's first panel says its normal case in one line. Apps need no change. Recheck: nothing.

### Added

- **WebGPU, and why it is off**: the Graphics tab of `orivon://about` (also `orivon://gpu`) starts with a WebGPU section: it says whether the page gets an adapter and shows its vendor and architecture, or gives the reason in one sentence (an X11 session, a graphics card not on Chromium's list, pages drawn on the processor). Bug reports carry the same state and a reason code.
- **WebGPU on an X11 session, as a setting**: Settings, Performance, Graphics has "Use the graphics card for WebGPU on X11", off by default and read when Orivon starts. On, Orivon draws through Vulkan so pages get WebGPU; it turns itself off if graphics stop working while it is on, and says so in Settings and on `orivon://gpu`.
- **The address a link goes to, in the corner of the page**: point at a link, or move the keyboard onto one, and a small bubble in the bottom-left corner of that page says where it goes; when the pointer reaches it, it moves to the bottom-right corner. It is one line, as wide as the address (long ones end in an ellipsis), never takes the keyboard and lies under menus. In a split window it is in the corner of the pane the link is in.
- **A website's tunnel is kept with one switch**: the rows of the tunnel button's list now set the tab, and "Always use for this site" under them saves what they show as the website's own choice, for every tab and after the tab closes. Turning it off keeps the page where it is and leaves the tab with that tunnel.
- **The tunnels popup has a Browser-wide part**: a control under its heading chooses between the page's own tunnel ("This tab" or "This app") and the whole browser's, with a switch to send the IPFS and Swarm nodes through it too. Setting a tunnel browser-wide while tabs keep their own asks first, and lists those tabs.
- **A copied Web3 address pastes as a link**: copying a `.eth`, `ipfs://` or `ipns://` address in Orivon (the address bar, Copy link, a link's or image's address, a bookmark, a history row, the QR sheet) also puts a link on the clipboard, so a document or chat that pastes formatted text shows the same text linked to its `eth.limo` or `dweb.link` address. Plain-text fields get the address as before.
- **A tunnel for one tab, chosen before the first address**: the tunnel button is now on the new tab. Turn on Nym or your proxy there and the address you type, and every site that tab opens until it closes, goes through it from its first request; on a website that goes through the tab's tunnel the button says "Set for this tab". The new-tab page is not kept in the saved session until it navigates. In a window 640 pixels wide or less the toolbar's navigation buttons and the address bar's padding are 2 to 4 pixels tighter, so the address field keeps its room beside the new button.

### Changed

- **The first page of an app no longer waits behind the app's download**: when a published app is opened for the first time, Orivon now holds the background download back until the page has finished loading (at most 10 seconds, and not at all once you press Allow), so the page's own files are no longer queued behind the app's.
- **A magnifying glass on the Web3 / Web2 search switch**: the chip in the address bar now carries a search icon beside its word, so it reads as the control that picks where a search goes.
- **The Swarm and IPFS nodes spend less CPU waiting on their sockets**: a wait over 265 sockets costs about a fifth of what it did, every socket readable in one pass of the event loop is answered together, and the nodes' WebAssembly host no longer reads the environment on each call.
- **Swarm sites opened before load faster**: their chunks are checked on several threads, so the rest of the browser keeps answering while a large page is read back.
- **A Swarm site opened before opens at once after a restart, without waiting for the Swarm node**: when every chunk a page needs is kept on this computer, the page loads while the node is still starting or has failed; the node is waited for only where a chunk has to come from it. With Swarm switched off in Settings, a site on disk still does not open.
- **A Swarm feed site opened before opens at once, even offline; a newer version is used from the next load**: the last update a feed was followed to is kept on this computer, checked against its signature each time, and the page opens from it without waiting for the Swarm node or the network; Orivon looks for a newer update in the background; a reload or a later visit shows it, and a page you are reading keeps the version it opened with for the next two minutes, unless another tab loads the same site.
- **A published app that moved is noticed much sooner, even when the page came from what Orivon had kept**: a visit or a reload now asks the name itself, at most every 30 seconds, instead of reading the answer kept for loading pages, which could be minutes old. An app open in a tab is looked at every 5 minutes instead of every 30, and a check that could not reach the name no longer holds back the next one.
- **An update that keeps its version number now says so**: when an app's files changed but its version did not, Orivon offers "A new build of version 0.24.0.2" instead of "Version 0.24.0.2 is available (you have 0.24.0.2)", and the unverified warning names the same thing.

### Fixed

- **Back to the new tab shows the new tab**: pressing Back until the page a tab started on showed the page's internal address as if it were a website, and from a site in a session of its own Back never reached that page at all. It is now the new tab again, with an empty address bar, except in a tab the memory saver put to sleep, which does not keep that page.
- **An app whose page starts its main program only after Allow no longer takes so long on the reload**: Orivon downloaded an app's files in the order its manifest lists them, so a large main file that the first page leaves for after Allow came near the last. The download now reads the files the first page leads to first, and the reload finds the main file already read.
- **An app of several large files no longer stalls and loses a file when allowed during its first load**: files the page asked for together could each hold part of the room Orivon keeps for checking them and wait on each other for ten seconds, until one was refused and its script never ran. A site's reads now take turns, so the oldest finishes and frees its room for the next, within the limit every site shares.
- **Bug reports now include what Orivon's background processes log**: the lines the `.eth`, IPFS and Swarm host (page and file timings, name and gateway failures), the IPFS and Swarm node hosts and the Nym tunnel write, and what one prints as it crashes, went to the app's own stderr and past the log a report carries, and a packaged Windows app has no stderr at all. Main now writes each line to its own log, so the report's "Recent log" shows them: at most 60 a minute from each process, a line printed again and again once with a count, the last few of any overflow with the count, and from the Nym tunnel only its own lines, never the library's.
- **An app on an ordinary web host no longer stalls and loses a file when several large files load together**: they could each hold part of the room kept for checking them and wait on each other until one was refused. A file refused part way, or found too large, also gave none of that room back, so later files were refused sooner. The files of an app now take turns, and every file gives its room back.

## [0.0.12] - 2026-10-28

Pre-release, published 2026-10-28. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.12).

### Changed for apps

- **`swarm-url-opens`**: a Swarm file's leaves are now read over the node's `/bytes` route, each checked against its parent, and fetched over `/chunks` alone only when that answer fails. Apps need no change; a Bee-API endpoint used for testing should serve `/bytes`, or each file is read a chunk at a time. Recheck: nothing.
- **`permission-query-reads-prompt-when-a-request-would-ask`**: new row. `navigator.permissions.query({ name: 'camera' })` (and microphone, geolocation, clipboard-read, midi, idle-detection, window-management) now reads `prompt` for a permission the person has not decided, where it read `denied`, so an app that waited for anything but `denied` before asking can ask. An app that held back a request because it read `denied` needs no change; it can now ask. Recheck: any port that reads a permission before it asks for the camera or microphone.
- **`page-drag-region-never-swallows-a-press`**: new row. A page's `-webkit-app-region: drag` no longer takes a press from the controls inside it, and the page's own regions are no longer reported to the window, so an app that draws its own title bar must not expect to drag Orivon's window by it. Recheck: Fluux Messenger, and any port that sets the property.

### Added

- **Settings > Web3 can ask your own Ethereum servers**: choose Your own servers and name up to four Ethereum RPC addresses and a beacon server; a node on this computer or your home network works. They replace Orivon's, which are never asked in their place, and a key in an address is hidden in the log, on screen and in a bug report.

### Changed

- **Swarm sites open about eight times sooner**: a file's leaves come from Orivon's Swarm node in one request per 512 KB, each still checked against the address its parent lists, up to 4 MB ahead, from a node that keeps 250 peers; a feed with no new update is found in one round. The WebTorrent app's page loaded in 15 to 18 s where it took 141 s, and a first start finds its peers about 10 s sooner.
- **A newer Orivon release is announced inside the browser**: the update check no longer raises an operating-system notification. Once per version, in the window you are using, a question under the address bar offers "Download from GitHub" (the release page, in a new Orivon tab), "Download from latest.orivonstack.eth" (the start page of that name, which downloads the package for your system, in a new Orivon tab) or "Not now", and waits while the window is minimised, full screen or covered by another question. Settings > About shows a release the background check found, and the report log says why a check failed.
- **The newest-release start page asks search engines not to index it**: the `index.html` that `latest.orivonstack.eth` opens now carries `<meta name="robots" content="noindex">`, as its `latest.orivonstack.com` twin does. A visitor sees the same page; the folder's CID changes on the next `sync`, the releases' do not.
- **Orivon's IPFS node is built from public source**: the node now comes from the public `orivon-ipfs-node` repository (MIT or Apache-2.0), built by its workflow and published as one pinned IPFS folder that the app checks by size and sha256. It resolves peers' `/dns` and `/dnsaddr` names over TCP to `1.1.1.1` and `1.0.0.1`, so it sends no datagrams, and its default bootstrap list gains the one peer reached by address alone.
- **Orivon's IPFS node can fetch from a provider behind a relay**: a provider whose only address goes through a circuit relay is now ranked after the direct ones and reached through that relay, so an `ipfs://` address whose only provider sits behind a home router and a relay can open. The relay is the one the provider's record names; it sees the two IP addresses, never the content, which is encrypted end to end.
- **A provider behind a relay has longer to answer**: when the IPFS node asks a peer it fetched from a moment ago and every address of that peer goes through a circuit relay, it waits 8 seconds for the answer instead of 2, since a provider whose idle connection closed needs about 2.5 seconds to be reached again; the next file of a shared folder no longer fails because that provider was passed over.
- **A fresh share's provider is found in seconds**: the IPFS node now keeps the addresses a provider's record carries, so a provider that is reachable only through a circuit relay can be dialled, and its walk through the network asks 10 peers at a time, holds up to 64 connections and ends 250 ms after the first provider it can reach. A share announced a moment ago opened in 4 to 9 minutes on Linux; on GitHub's Linux, macOS and Windows runners its provider was found in 2 to 7 seconds, 20 of 20 times each.

### Fixed

- **A program in WebAssembly that drops sockets no longer runs its app out of them**: a socket it dropped while still connecting kept its dial running and its place in the app's in-flight calls, one it wrote to and dropped stayed counted for as long as its peer kept quiet, and a dial that answered after the program had ended was never closed. Orivon's IPFS node, which drops most sockets it opens, lost its connections and its HTTP API after about half an hour on macOS. A report's technical details now list, for the eight apps holding the most connections, how many each holds and may hold.
- **An onion address is never looked up by a resolver**: with no tunnel on, a website set to go direct, an app that is not routed or a Nym tunnel, `name.onion` was resolved like any name, so a resolver learned the hidden service and an ISP that answers every unknown name with loopback sent the tab to this computer. Only your own SOCKS5 tunnel carries an onion address now; the sheet over the tab says so.
- **An onion address typed with no scheme opens over http**: `name.onion` was sent to `https://name.onion/` and failed with a certificate or tunnel error, because an onion service serves plain http on port 80 and Tor already encrypts the connection. "Always use secure connections" leaves an `http://` onion address alone, and an explicit `https://` one stays https.
- **A release is no longer lost when the system shows no notification**: the version used to count as told before anything was shown, so a system without notifications never told you of it. It now counts as told once the question has been on screen and you answered or dismissed it, so a question that could not be drawn is asked again.
- **A `.eth` name that does not exist says so again under ENSv2**: a missing subname of a name ENS still serves from its first registry (`foo.vitalik.eth`) showed "Cannot check this site right now", because ENSv2's mirror of that registry answers it with an `UnreachableName` revert; Orivon now reads that as a proven absence and shows "Nothing here".
- **A page that checks a permission before it asks no longer reads "denied"**: a camera, microphone, location, clipboard, MIDI, idle-detection or window-management permission nobody has decided now reads `prompt` to `navigator.permissions.query`, on websites and on an extension's own pages, so a wallet extension's webcam check reaches the question instead of saying it has no permission. A stored block and Settings' block still read `denied`.
- **An extension no longer takes a `.eth` page elsewhere when its load fails**: a name-resolution extension (MetaMask's address-bar resolution, for one) answers the error of a top-level `.eth` load by sending the tab to a gateway. Orivon now keeps the error of a load it makes itself from every extension, so a failed or interrupted `.eth` load stays in Orivon; the load's other events and the errors of other sites still reach extensions.
- **A click on a password in the sign-in list fills it**: pressing a saved login, or "Use a strong password", in the list that opens under a password box closed the list and filled nothing, because the press moved the keyboard and the page reported the box as left. The press is now a choice, and the list stays open under its box until one is made.
- **Buttons inside a page's own title bar can be clicked**: a page that marks a header `-webkit-app-region: drag` (Fluux Messenger's "+" buttons, for one) no longer has real mouse presses on the controls inside it taken for a window drag. On a page that re-lays-out every frame this costs about 1.7 ms of main-thread time per frame at 3,000 nodes.

## [0.0.11] - 2026-10-24

- **A Swarm site seen before opens from disk**: the chunks a site's pages read are kept on this computer (up to 256 MB of chunks in all, which take a little over 300 MB of disk; kept apart for each site, each chunk checked against its address again when read back), so a revisit, after a restart too, asks the node for none of them; clearing cached data or all history forgets them.
- **Swarm sites open about eight times sooner**: a file's leaves come from Orivon's Swarm node in one request per 512 KB, each still checked against the address its parent lists, up to 4 MB ahead, from a node that keeps 250 peers; a feed with no new update is found in one round. The WebTorrent app's page loaded in 15 to 18 s where it took 141 s, and a first start finds its peers about 10 s sooner.
- **A newer Orivon release is announced inside the browser**: the update check no longer raises an operating-system notification. Once per version, in the window you are using, a question under the address bar offers "Download from GitHub" (the release page, in a new Orivon tab), "Download from latest.orivonstack.eth" (the start page of that name, which downloads the package for your system, in a new Orivon tab) or "Not now", and waits while the window is minimised, full screen or covered by another question. Settings > About shows a release the background check found, and the report log says why a check failed.
- **Swarm sites open about five times sooner**: a file's leaves come from Orivon's Swarm node in one request per 512 KB, each still checked against the address its parent lists, and a feed with no new update is found in one round; the WebTorrent app's page loaded in 25 s where it took 141 s.
- **The newest-release start page asks search engines not to index it**: the `index.html` that `latest.orivonstack.eth` opens now carries `<meta name="robots" content="noindex">`, as its `latest.orivonstack.com` twin does. A visitor sees the same page; the folder's CID changes on the next `sync`, the releases' do not.
- **`.eth.limo` addresses inside a page load as `.eth`**: an image, script, stylesheet, font, media file or request a page loads from a `<name>.eth.limo` or `.eth.link` address now comes from the `.eth` name, checked on this computer, and a request from another origin can still read it. Frames keep loading through the gateway, since a `.eth` site refuses to be framed by another site; Settings > Web3 turns it off.
- **Orivon's IPFS node is built from public source**: the node now comes from the public `orivon-ipfs-node` repository (MIT or Apache-2.0), built by its workflow and published as one pinned IPFS folder that the app checks by size and sha256. It resolves peers' `/dns` and `/dnsaddr` names over TCP to `1.1.1.1` and `1.0.0.1`, so it sends no datagrams, and its default bootstrap list gains the one peer reached by address alone.
- **Orivon's IPFS node can fetch from a provider behind a relay**: a provider whose only address goes through a circuit relay is now ranked after the direct ones and reached through that relay, so an `ipfs://` address whose only provider sits behind a home router and a relay can open. The relay is the one the provider's record names; it sees the two IP addresses, never the content, which is encrypted end to end.
- **A provider behind a relay has longer to answer**: when the IPFS node asks a peer it fetched from a moment ago and every address of that peer goes through a circuit relay, it waits 8 seconds for the answer instead of 2, since a provider whose idle connection closed needs about 2.5 seconds to be reached again; the next file of a shared folder no longer fails because that provider was passed over.
- **A fresh share's provider is found in seconds**: the IPFS node now keeps the addresses a provider's record carries, so a provider that is reachable only through a circuit relay can be dialled, and its walk through the network asks 10 peers at a time, holds up to 64 connections and ends 250 ms after the first provider it can reach. A share announced a moment ago opened in 4 to 9 minutes on Linux; on GitHub's Linux, macOS and Windows runners its provider was found in 2 to 7 seconds, 20 of 20 times each.

### Added

- **Settings > Web3 can ask your own Ethereum servers**: choose Your own servers and name up to four Ethereum RPC addresses and a beacon server; a node on this computer or your home network works. They replace Orivon's, which are never asked in their place, and a key in an address is hidden in the log, on screen and in a bug report.
- **Node shim: `/` and `/orivon` exist as directories**: a program that makes a folder by walking from `/` (`stat` each ancestor, `mkdir` the missing ones) now reaches the app's files. They list one entry, the next segment toward the files, and every write, removal, rename and open on them, and any path beside the files, still fails `EACCES`.
- **Node shim: `crypto.randomInt`, `fs.mkdtemp`, `fs.cp` and `fs.copyFile`**: `randomInt` draws by rejection sampling over the platform's random values, in both forms; `copyFile`, `cp` (with `recursive`, `force`, `errorOnExist` and `filter`) and `mkdtemp` work on the app's own files and on a folder the person picked, in the callback and promise forms, with Node's errors.

- **Node shim: SQLite user-defined functions and backup**: `better-sqlite3`'s `db.function(name, [options], fn)` and `db.backup(destination)`, and `node:sqlite`'s `DatabaseSync#function`, now work (they threw "not built"); `aggregate`, `table`, `serialize` and `loadExtension` still refuse by name, and a backup cannot start inside a transaction.
- **Node shim: a SQLite database from bytes, and `serialize`**: `better-sqlite3`'s `new Database(buffer)` opens the bytes of a database file as a database in the engine's memory (readable, writable, never written to a file; with `readonly` it refuses writes), and `db.serialize()` returns a database's bytes as a `Buffer`; `aggregate`, `table` and `loadExtension` still refuse by name.
Pre-release, published 2026-10-24. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.11).

### Changed for apps

- **`sqlite-database-from-bytes`**: new row. An app that opens a database from a `Buffer` (`new Database(buffer)`) or reads one with `db.serialize()` no longer needs a change to run. Recheck: any port that caught the refusal, or that went through a temporary file.

### Added

- **Node shim: a SQLite database from bytes, and `serialize`**: `better-sqlite3`'s `new Database(buffer)` opens the bytes of a database file as a database in the engine's memory (readable, writable, never written to a file; with `readonly` it refuses writes), and `db.serialize()` returns a database's bytes as a `Buffer`; `aggregate`, `table` and `loadExtension` still refuse by name.

### Fixed

- **`.eth` names load on a fresh install again**: the bundled light-client checkpoint is now the first block of a finalized epoch that the beacon server bootstraps from, and a checkpoint that server answers 404 to is replaced in the same run.

## [0.0.10] - 2026-10-23

Pre-release, published 2026-10-23. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.10).

### Changed for apps

- **`sqlite-user-functions`** and **`sqlite-backup-to-app-files`**: new rows. An app that registers SQL functions on its database, or copies it with `db.backup`, no longer needs a change to run; `backup` cannot run inside a transaction. Recheck: any port that caught the refusal.
- **`node-fs-ancestors-of-the-files-root-exist`**: new row. `fs.stat`, `existsSync` and `mkdir` on `/` and `/orivon` now answer as for directories that exist, and `readdir` lists the one entry toward the app's files; they failed `EACCES` before. Writes on them and any path beside the files still fail `EACCES`. Recheck: any port that walks a folder's ancestors.
- **`file-handle-streams`**: new row. A page's `FileHandle`, from `orivon.fs.open`, a pick or a folder, now has the `readable()` and `writable()` its contract names; they were missing, so calling one threw. Each chunk is an ordinary positional `read` or `write`, counted and refused as one. Recheck: TorSocks.
- **`node-random-int-in-range`** and **`node-fs-copies-files-and-trees-and-makes-temp-folders`**: new rows. `crypto.randomInt`, `fs.copyFile`, `fs.cp` and `fs.mkdtemp` now work (they threw "not implemented"); `cp` does not set file times or follow links, and a copy reads the whole file. Recheck: any port that caught the refusal.
- **`electron-dialog-paths-read-and-write-the-pick`**: also covers `copyFile`, `cp` and `mkdtemp` on a picked folder and between it and the app's files. Nothing for apps to change.
- **`routed-fetch-sends-no-origin-by-default`**, **`routed-fetch-delivers-body-in-pieces`**, **`routed-xhr-puts-binary-body-without-cors`**, **`routed-fetch-loopback-grant-covers-both-spellings`**, **`routed-websocket-wss-carries-origin-and-subprotocol`**, **`routed-websocket-reaches-granted-loopback-port`**, **`web-lock-if-available-follows-the-holder`**, **`user-agent-redefinable-by-head-script`** and **`cache-api-stores-and-reads-back`**: new rows that pin behaviour already documented, each with an end-to-end spec. A routed `fetch` adds no `Origin` or `Referer`, and delivers a chunked body as it arrives; a routed `WebSocket` sends the page's origin and the subprotocol it offered. Recheck: nothing.
- **`routed-fetch-sends-formdata`** and **`routed-fetch-follows-redirects`**: now proven by an end-to-end spec. The first row's sentence also names the multipart body, the file's name and bytes, and a `File` body's type; the second names the bound (forty hops fail). Recheck: Element.

### Added

- **Node shim: `/` and `/orivon` exist as directories**: a program that makes a folder by walking from `/` (`stat` each ancestor, `mkdir` the missing ones) now reaches the app's files. They list one entry, the next segment toward the files, and every write, removal, rename and open on them, and any path beside the files, still fails `EACCES`.
- **Node shim: `crypto.randomInt`, `fs.mkdtemp`, `fs.cp` and `fs.copyFile`**: `randomInt` draws by rejection sampling over the platform's random values, in both forms; `copyFile`, `cp` (with `recursive`, `force`, `errorOnExist` and `filter`) and `mkdtemp` work on the app's own files and on a folder the person picked, in the callback and promise forms, with Node's errors.
- **Node shim: SQLite user-defined functions and backup**: `better-sqlite3`'s `db.function(name, [options], fn)` and `db.backup(destination)`, and `node:sqlite`'s `DatabaseSync#function`, now work (they threw "not built"); `aggregate`, `table`, `serialize` and `loadExtension` still refuse by name, and a backup cannot start inside a transaction.

### Changed

- **`.eth.limo` addresses inside a page load as `.eth`**: an image, script, stylesheet, font, media file or request a page loads from a `<name>.eth.limo` or `.eth.link` address now comes from the `.eth` name, checked on this computer, and a request from another origin can still read it. Frames keep loading through the gateway, since a `.eth` site refuses to be framed by another site; Settings > Web3 turns it off.
- **Releases carry the plain downloads only**: the installer and AppImage copies named for an app are no longer attached to a release or its IPFS folder. A copy renamed for an app still opens it on first run.

### Fixed

- **A page that failed to load opens once its tunnel is turned on**: an onion address opened in a new tab failed, and choosing "Your proxy" from the tunnel button left it on the error; the tab now moves to the tunnel and loads the address.
- **The tunnel test no longer reads as a problem when a proxy takes a sign-in**: Settings and the tunnel menu now say that Orivon signs in for you, with a different name for each app and site.
- **A page's first files from a `.eth` name no tab had opened no longer fail at random**: a stylesheet, image or fetch could be refused with a certificate error when several arrived at once; the first request to a name now connects before the others.
- **One-line installs no longer stop on a blank answer from GitHub**: the Linux, macOS and Windows commands ask again when GitHub's release list comes back empty, instead of saying no release exists yet.

## [0.0.9]

Pre-release. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.9).

### Changed for apps

- **`contracts/manifest.ts`**: a manifest may carry `support: { issues }`, an absolute `https://` URL where its publisher takes problem reports; a malformed value rejects the manifest and absence is allowed. Older Orivon builds skip the field. Recheck: nothing; ports add it on their next republish.
- **`manifest-support-link-in-site-panel`**: new row. A manifest that names `support.issues` now has "Report a problem with this site" in its site popover, opening that address in a new tab. Ports can name their own tracker there; nothing changes for apps that name none. Recheck: every port, once it republishes with the field.
- **`contracts/handles.ts`**, **`electron-dialog-paths-read-and-write-the-pick`** and **`user-picked-file-and-folder-handles`**: `FileHandle` gains an optional `name`, the basename of the file the handle is open on (never a path), and a picked file now has its real name. `dialog.showOpenDialog` and `showSaveDialog` in the `electron` shim return a stand-in path (`/orivon/picked/<id>/movie.mkv`) that `fs` reads and writes straight through the pick, so `path.basename` and `path.extname` work on it. An app can drop a picker of its own and the copy it made of each picked file; a path lasts until the page reloads and `*Sync` calls on it fail. Treat an absent `name` as unknown. Recheck: WebTorrent (its copy-in picker can go); ASGARDEX and Ledger Wallet answer `electron` with their own objects and can use it only by moving to the shim.
- **`electron-ipc-send-sync-answers-from-the-listener`** and **`electron-power-save-blocker-holds-a-wake-lock`**: new rows. The `electron` shim now has `ipcRenderer.sendSync` (answered by an `ipcMain.on` listener's `event.returnValue`, else a named error), `addListener`, `off` and chainable `on`/`once`, and `powerSaveBlocker` over `navigator.wakeLock`. A port can drop its hand-written `sendSync` and wake-lock code: recheck WebTorrent, whose build bundles this shim, and Ledger Wallet and Element, which answer `electron` with their own objects.
- **`wake-lock-held-on-a-visible-page`**, **`wake-lock-absent-outside-a-secure-context`** and **`wake-lock-released-when-the-tab-goes-behind`**: new rows. `navigator.wakeLock.request('screen')` is now granted to a tab's top frame (it was always refused), and is released when the tab goes behind another or its window is hidden; ask again on `visibilitychange`. FreeTube, Element, Ledger Wallet and WebTorrent need no rebuild.
- **`direct-app-names-resolve-through-chromium`** and **`named-host-resolving-to-loopback-is-refused`**: new rows. The host names an app's `fetch`, `orivon.net.connect`, `connectSecure`, `udp` and `lookup` dial are looked up by the resolver pages use, so Secure DNS applies to them; a host grant that names a host never reaches a loopback or private address the name resolves to. A routed app still sends the name to its tunnel. Recheck: nothing.
- **`tls-connect-honours-reject-unauthorized`**, **`routed-fetch-refuses-untrusted-certificate`**, **`oauth-popup-reaches-the-app-by-channel`**, **`routed-fetch-sends-webdav-methods`**, **`blob-download-saves-without-dialog`** and **`audio-loads-from-granted-https-host`**: new rows that pin behaviour already documented. A sign-in popup that leaves for a provider on another origin and returns to the app's own page arrives with no `window.opener`: report the code over a same-origin `BroadcastChannel`. A routed `fetch` has no TLS option and refuses a self-signed host; `tls.connect` and `connectSecure` honour `rejectUnauthorized: false`. Recheck: apps with a popup sign-in.
- **`orivon:` links**: `orivon:open?u=<name>.eth/path` and `orivon:open?u=ipfs://<address>` open that page in Orivon when clicked in another program; any other `orivon:` link, and any target that is not a `.eth` name or an IPFS or IPNS address, only brings Orivon to the front. Recheck: nothing.

### Added

- **One-line Windows install**: paste a PowerShell command and Orivon installs for your user and opens, with no SmartScreen warning; the README and each release's file table carry it.
- **What's new in this version**: the first start of a newer version opens a page listing what it changed, once; Settings > About has a link to it. Nothing is fetched: the list is part of the download.
- **Start here card on the new tab**: three steps, each ticked once Orivon sees it happen: open an app, see the shield on a `.eth` name, and bring your bookmarks (shown only when another browser's profile is on this computer). A line says when full uBlock Origin is on. Dismiss closes the card for good, and so does finishing every step. A private window never shows it.
- **A download can be tagged for an app**: the Windows installer and the Linux AppImage come as `Orivon-Setup-<version>-x64.<app>.exe` and `Orivon-<version>-x86_64.<app>.AppImage`, and the Mac and Linux one-line installs take the app as an argument. The first time it runs on a new profile, that app opens after the welcome screen, asks what it may do as for any visit, and shows first in Orivon Featured. A plain package behaves as before.
- **Your apps on the new tab**: a row under Orivon Featured lists the apps this profile has allowed to do more than a web page may, the one used most recently first, with a link to Settings > Apps.
- **Hide a tile in Orivon Featured**: a small cross on each tile hides it for the profile, and "Show hidden" under the row brings them all back.
- **`orivon:` links open from other programs**: a link written `orivon:open?u=<name>.eth/path` or `orivon:open?u=ipfs://<address>` opens that page in Orivon on Linux (the .deb), Windows and macOS. Any other `orivon:` link only brings Orivon to the front.
- **Copy web link**: a page at a `.eth`, `ipfs://` or `ipns://` address has "Copy web link (opens in any browser)" beside Copy Link, in a tab's Share menu, the main menu's Share list and a link's right-click menu. It copies an `https` address that a browser without Orivon opens.
- **Report a problem with a site**: the site popover has a "Report a problem with this site" row for a site whose manifest names where its publisher takes problem reports, and it opens that address in a new tab.
- **One-line install on Linux**: a command in a terminal installs the newest release's AppImage for your user, without sudo, with a menu entry, an icon and an `orivon` command, and checks the download against the SHA-256 GitHub reports. Run it again to update.
- **IPFS folders without an index page list their files**: an `ipfs://` folder with no `index.html` shows its sub-folders and files with their sizes, instead of "Nothing here". A link opens a sub-folder or downloads a file.
- **Video and call pages can keep the screen on**: an app's tab or a website in front is now granted the screen wake lock, and releases it when the tab goes behind another or the window is hidden. Before, every request was refused.

### Changed

- **A site's first load waits 45 seconds** instead of 25 before Orivon offers public gateways, since a cold `ipns://` load of an app sometimes took 26 to 40 seconds.
- **The default-browser question comes later**: Orivon asks once, after the first app has opened or on the second day of use, whichever comes first, instead of 30 seconds after the first start. It no longer appears over an app's consent prompt, and "Don't ask again" is on every ask.
- **The first permission question says why it is asked**: one line above its buttons, "This is a desktop app. It needs more than a web page may have, so it asks you once." Later questions are as before.
- **An app can open and save the file you pick**: an app's own Open and Save buttons now work on the file or folder you choose, and edits land in that file instead of a copy; a video you open is no longer copied into the app's storage first. The app sees the file's name, so it can tell its type.
- **A release's page lists what changed** and a table of which file suits which computer.

### Fixed

- **An app's connections look names up with Secure DNS**: the host names an app's `fetch` and network calls dial now use the same resolver as pages, so on a network whose DNS hijacks a host such as an IPFS gateway the app no longer fails with a certificate or refused-connection error.
- **Settings > About "Check now" and the daily update check see a release**: every release is a pre-release, and the check reported that the release could not be read.
- **`.eth` names open on an install whose built-in checkpoint is old**: on the first `.eth` name, Orivon asks two beacon servers for a fresh checkpoint and uses it only if both agree. Settings > Web3 says where the checkpoint came from, and why when it could not be fetched.
- **Swarm sites with zero-padded chunks open**: sites whose chunks are stored padded with zeros to 4096 bytes were refused as malformed; they load now, and a chunk that carries anything but zeros past its length is still refused.

## [0.0.8] - 2026-10-17

Pre-release, published 2026-10-17. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.8).

### Changed for apps

- **`installed-app-without-grants-is-asked-as-a-website`**: an installed app that holds no grant is now asked for a location, a notification or a clipboard read as a website is, and the person's answer and site rules apply to it. An app that needs such a feature declares the capability instead; recheck apps that call these web APIs with no grant.

### Added

- **Look for updates is on by default**: Orivon asks GitHub once a day whether a newer release exists, and installs nothing; Settings > About turns it off. A profile made before this follows the new default.
- **Secure DNS is on by default, with a fallback**: site names are looked up at Quad9 over HTTPS, and this computer's own DNS answers when Quad9 cannot be reached. Settings > Privacy offers Quad9 or Cloudflare alone, Automatic and Off as before. Sites sent through a tunnel are never looked up here.
- **The "?" marks of the Web3 Score shield are links**: each one, in the site popup's Web3 Score page and in the "Web?" mark of the address bar, opens the Web3 Score guide at `docs.orivonstack.eth` in a new tab.
- **Each site and app picks its own tunnel**: the tunnel menu lists Nym and your own proxy for any website, Web3 site or installed app, so one can go through Nym while another goes through the proxy. A website asks first before it moves into a tunnel's profile, where you sign in to it once; people who already used their own proxy keep their logins on updating.
- **Set and test your proxy from the tunnel menu**: an address field, a Test, and a question first when sites or apps already use the address you change.
- **Choose whether the nodes use the tunnel**: Settings > Tunnels has "Use tunnel to run network nodes (such as IPFS and Swarm)", off by default. With a tunnel on for the whole browser, the IPFS and Swarm nodes and the Ethereum service that checks `.eth` names connect directly, so `ipfs://`, `bzz://` and `.eth` pages load at a normal speed while the sites' own connections stay in the tunnel.

### Changed

- **The Nym logo in the tunnel list is Nym's own mark** (the NymVPN app icon: a dark N on a green square).
- **The welcome screen no longer promises Bitcoin nodes.**
- **Installed apps choose their tunnel as websites do**: from the tunnel menu, or from the same three choices (Off, Nym, Your proxy) on the app's card in Settings > Apps. Settings > Tunnels gains a default tunnel and a Test for each tunnel.
- **Each "Unlimited network access" row says what it is for**: connecting to any computer, sending data to any computer (peer-to-peer and calls), or loading anything from any website, so an app that asks for several shows rows that differ.
- **Orivon no longer reads a public IPFS gateway on its own**: when your node cannot serve a page, the page says why and offers "Load through public gateways" for that one load. The next load asks again.

### Fixed

- **Maximizing the window no longer freezes the loading bar**: opening an `ipfs://` or `.eth` page after maximizing or fullscreening left the tab's loading bar still until another tab was clicked.

## [0.0.6] - 2026-10-15

Pre-release, published 2026-10-15. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.6).

### Changed for apps

- **`app-hid-device-can-be-forgotten`**, **`scheme-link-always-skips-the-question`** and **`website-hid-chooser-unless-blocked`**: reworded. Nothing an app can observe changes: the person now takes an approved device, a chosen link kind or a granted permission away by switching it off in Settings, where it was a Forget, Stop or Revoke button; the app sees the same refusal and asks again as before. Recheck: nothing.
- **`first-visit-enters-at-once`**, **`first-visit-caches-beside-the-question`**, **`first-visit-deny-stops-caching`** and **`first-visit-deny-is-a-website`**: rewritten; **`first-visit-asks-with-switches`**, **`first-visit-key-dot`** and **`first-visit-review-permissions`**: new rows. The first visit's question is one panel of switches (Grant all, Close) for every app, whatever its `consentGranularity`; closing with some on lets the app in holding only those, with none on refuses it, and the key wears a dot while permissions are off. Apps must work with a subset of what they declare. Recheck: the ports.
- **`tunnelled-website-sends-nothing-direct`**: rewritten. A `.eth`, `ipfs://` or `ipns://` website with the tunnel on is now read entirely through the tunnel (gateway blocks, DNSLink, name proofs, CCIP-Read) and shown as fully tunnelled; a `bzz://` address, or a name whose content is on Swarm, does not open while its tunnel is on. Recheck: any port a person opens by a Web3 name or address through Tor, and any hosted on Swarm.
- **`tunnelled-website-gets-its-own-storage`** and **`tunnelled-website-sends-nothing-direct`**: new rows. A website the person turns the tunnel on for from its site-info popover runs in the tunnel profile, one persistent session shared by every website with an on entry, apart from the default session and behind the profile's tunnel sign-in; the person is told first that it moves to their tunnel profile. An app whose pages are also opened as websites must not assume that a visit in the default session and one through the tunnel share cookies or storage, and every tunnelled website shares one tunnel identity. Recheck: any port a person may open by its address through Tor.
- **`tunnel-everywhere-carries-a-plain-website`**, **`tunnel-everywhere-leaves-a-site-set-to-off-direct`**, **`tunnel-everywhere-moves-no-website`**, **`tunnel-everywhere-sends-nothing-direct`**, **`tunnel-everywhere-on-nym`**, **`tunnel-everywhere-carries-orivons-own-requests`**, **`tunnel-everywhere-app-follows-the-default`** and **`tunnel-everywhere-app-set-to-off-asks-the-system`**: new rows. A person can send all of Orivon's traffic through the tunnel (Settings > Privacy and data): an installed app with no setting of its own then follows it, its `orivon.net` goes through the tunnel with the name unresolved and its own sign-in, and one the person switches off on its card is asked about the system's proxy as before. Websites with no setting are carried by the default session; a site the person turns off lives in the direct profile. Orivon's own requests go through the tunnel or do not happen, and the local IPFS and Swarm nodes are off meanwhile. Recheck: any port that assumes `orivon.net` of an unrouted app is refused whenever the default session has a proxy.
- **`tunnel-everywhere-held-by-unreadable-settings`**: new row. A settings file that cannot be read now leaves the whole browser on the tunnel, with Settings saying why, instead of silently off. Recheck: none.
- **`tunnel-hardening-direct-profile-leaves-through-the-tunnel`** and **`tunnel-hardening-app-set-to-off-leaves-through-the-tunnel`**: new rows. With the whole browser on the tunnel, a page of a site or app the person set to off that links to, redirects to, or opens a sized window onto an ordinary website now reaches it through the tunnel from its first request, where it could commit in the session it left. Apps set to off must not assume their session serves the sites they link to. Recheck: any port a person may use with one site left outside the tunnel.
- **`extensions-run-in-the-profiles`**: new row. The person's extensions run in the tunnel profile and the direct profile as in the default session: the toolbar button, popup, `chrome.tabs`, run-time rules and blocking webRequest listeners (uBlock Origin) work there. Each profile's copies run only while one of its websites is open, and are removed, with their pages and workers, when the last closes. Each profile keeps its own extension settings.
- **`nym-privacy-level-applies`**: new row. Nym tunnels are made at Balanced by default (no steady stream of decoy packets, loop cover traffic kept; much less processor time) and at Strongest, Nym's own defaults, when Settings says so; a change closes the idle tunnel at once. Recheck: none.
- **`nym-settings-test-answers`**, **`nym-tunnel-tries-another-gateway`** and **`nym-dead-tunnel-is-replaced`**: new rows. The Nym host looks names up itself, tries a tunnel that cannot come up again through another gateway, and replaces a tunnel that carries nothing; the Settings test shows that it is working and why it failed. Nothing for apps to do; recheck any port that waited on a Nym connection for longer than a minute.
- **`routed-app-on-nym-sends-nothing-direct`** and **`routed-app-on-nym-fails-closed`**: new rows. The tunnel for installed apps is Nym by default: a routed app's `connect` and datagrams leave through a mixnet tunnel of its own, built into Orivon, with nothing set up; a person can still choose their own SOCKS5 address, and an address saved earlier stays the choice. Nothing to do for apps; recheck ports that tell a person to run Tor.

### Added

- **"Orivon Featured" on the new tab shows Explore, WebTorrent, ASGARDEX, Ledger Wallet and The Lounge**, each with its icon. The Extensions menu and page no longer point people to the Chrome Web Store.
- **Nym privacy**: Settings > Privacy and data offers Balanced (the default, a fraction of the processor time) or Strongest (Nym's steady decoy traffic, about a third of a core for each open tunnel). Tunnels now start at Balanced unless you choose Strongest.
- **A website can go through the tunnel too**: the key in the address bar offers "Use the tunnel for this site". The site then gets its own
  storage, kept apart from the rest of your browsing (you are told first, and sign in to it again once), and Settings lists the sites and apps with a setting of their own (ADR-0082).

### Fixed

- **The default Secure DNS keeps its promise from the first second.** Chromium's automatic mode answered from this computer's DNS for the first tens of seconds, so on a network that hijacks DNS a page or app opened early kept the hijacked addresses. Orivon now starts with Quad9 alone, falls back to this computer's DNS only when Quad9 does not answer, and checks again every five minutes and when the network returns.
- **An app's direct connections follow Secure DNS.** The host names an app's `fetch` and `orivon.net` calls dial were looked up by the system's resolver, so on a network whose DNS hijacks a host the app failed with a certificate or refused-connection error and the name leaked to that network; they now use the same resolver as pages, and the address checks are unchanged. A routed app still sends the name to its tunnel. This includes `https` fetches and `connectSecure`, which handed the bare name to Node's own resolver.
- **A middle-click on a tab no longer pastes into the address bar on Linux.** The release of the middle button pasted the selection into the focused field before the tab closed; it is cancelled everywhere but over a field, so pasting into one still works.
- **Nym is much faster to load pages and no longer leaves every page failing.** The Nym host looked names up one at a time inside the module, so each new site waited a second behind the one before it and a lost datagram stalled all of them for 30 s; about one tunnel in six came up unable to answer any lookup and was never replaced. The host now looks names up itself, all at once, tries a tunnel that cannot come up again through another gateway, and replaces a tunnel that carries nothing. The Settings test says that it is testing and why it failed, and the tunnel it opens is closed after its answer instead of burning a third of a core for ten minutes.
- **Web3 through a tunnel waits as long as a mixnet needs.** With a tunnel carrying the verifier, a `.eth` load waits up to 60 s for the light client to sync (8 s before) and a name's proof is given 100 s (25 s), and the light client starts when a `.eth` name needs it or three minutes after the verifier starts, so its two-megabyte sync does not crowd out an `ipfs://` page.

### Security

- **A website that moves into its own session keeps every setting it had**: the privacy signals, third-party cookie blocking, HTTPS-only, the per-site
  content blocks, the sign-in headers and the verifier's stamps are installed on every session a website runs in, through one seam, and a session missing one is refused (ADR-0082).

## [0.0.5] - 2026-10-13

Pre-release, published 2026-10-13. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.5).

### Changed for apps

- **`routed-app-sends-nothing-direct`**, **`routed-app-keeps-its-loopback-listens`** and **`routed-app-refuses-what-the-route-cannot-carry`**: new rows. An installed app the person routes through their tunnel, a SOCKS5 server (Settings > Privacy and data sets it, the app's card in Apps turns it on) sends everything through it: `connect`, `connectSecure`, datagrams and the page's own network use the tunnel with the name unresolved, `lookup` and a `network`-scope `listen` are `denied`, and WebRTC and the app's update checks are off. An app must not rely on `dns.lookup`, a LAN listener or a direct route while routed. Recheck: any port a person may run through Tor.
- **`routed-app-asks-before-opening-a-website`**: new row. A routed app's page that navigates its tab, opens a window or follows a `target=_blank` link to an address outside its own sessions now asks the person first, each time: through their tunnel (a temporary in-memory session, kept apart from the app's), directly, or not at all. `window.open` to such an address returns `null` whatever the answer, because it is answered after the call returns, so an app must not wait on that window's `opener`; a popup that asks for a window of its own (sized, `popup`) is unchanged. Recheck: any port a person may run through Tor that opens links to other sites.
- **`routed-app-sends-nothing-direct`**, **`routed-app-keeps-its-loopback-listens`** and **`routed-app-refuses-what-the-route-cannot-carry`**: new rows. An installed app the person routes through their tunnel, a SOCKS5 server (Settings > Privacy and data sets it, the app's card in Apps turns it on) sends everything through it: `connect`, `connectSecure`, datagrams and the page's own network use the tunnel with the name unresolved, `lookup` and a `network`-scope `listen` are `denied`, and WebRTC and the app's update checks are off. The page's requests to the local network, link-local addresses included, go through the tunnel too; only this machine stays direct. An app must not rely on `dns.lookup`, a LAN listener or a direct route while routed. Recheck: any port a person may run through Tor.

### Added

- **An installed app can send everything through a tunnel**: set your own SOCKS5 address (Tor on `127.0.0.1:9050`, say) as the tunnel under Privacy and data, then
  turn it on for an app on its card in Apps. Its connections, datagrams, shown pages and image loads leave through the tunnel, what the tunnel
  cannot carry is refused, and the app stops when the tunnel does. Its updates are not checked, and WebRTC is off, while it is on (ADR-0080).

## [0.0.4] - 2026-10-13

Pre-release, published 2026-10-13. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.4).

### Changed for apps

- **`routed-app-asks-before-opening-a-website`**: an address Orivon loads itself (`ipfs://`, `ipns://`, `bzz://`, a `.eth` name) that a routed app's page opens is now asked about too, with *Directly* and *Cancel* only; and while a question from the app is open its other requests are cancelled unasked, so `window.open` returns `null` for them. An app must not wait on such a window or loop on a cancelled open. Recheck: any port a person may run through Tor that links to `ipfs://` or `.eth` pages.
- **`eth-name-shown-by-network`**: a `.eth` name is shown as `bzz://<name>` or `ipfs://<name>` from the moment its records resolve, on the loading screen and in the address bar, and as its plain origin (`https://<name>.eth`) until this install has learned which network it is on; it is never shown under a network it may not live on. The name's origin, grants and storage are unchanged, so an app needs no change. Do not read the address bar to learn which network an app came from: it can read `https://<name>.eth` on a first visit. Recheck: any port that opens by a `.eth` name.

### Added

- **`bzz://` addresses and `.eth` names on Swarm**: every chunk is checked against its address and a feed's update against its owner's signature.
  Chunks are read only from a Bee node on this machine, and this build configures none yet, so Swarm content opens only in tests.

### Changed

- **A gateway that stalls costs `ipfs://` and `.eth` pages less**: a block that one gateway is slow to send is asked of the
  next after about three times a typical answer (0.5 to 2 s), instead of after a flat 2 s.

## [0.0.3] - 2026-10-12

Pre-release, published 2026-10-12. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.3).

### Changed for apps

- **`first-visit-loads-as-a-website-while-asking`** (replacing `first-visit-asks-before-any-file`), **`consent-question-holds-the-page`**, **`first-visit-enters-at-once`**, **`first-visit-pins-in-the-background`**, **`first-visit-background-mismatch-blocks`**, **`first-visit-deny-is-a-website`**, **`first-visit-blocks-a-file-that-differs-from-the-declaration`** and **`first-visit-bad-first-document-never-shows`**: a published app's page no longer waits for the person's answer. It loads at once as an ordinary website (the default session, no grants, no Node globals, no `orivon` grants) while Orivon asks and caches the app beside the question; Allow reloads the tab as the app with its grants, Deny leaves the website and stops the caching, and a file that differs from the declared tree stops the page with the security warning, even before any answer. An app must not assume its first load is the app: state written by that first load stays in the default session and does not reach the app. New rows: `first-visit-caches-beside-the-question`, `first-visit-deny-stops-caching`, `first-visit-bad-file-found-before-allow-stops-the-page`. Recheck: Ledger Wallet and every `ipfs://`/`.eth`/https port.
- **`first-visit-asks-before-any-file`**, **`first-visit-enters-at-once`**, **`first-visit-pins-in-the-background`**, **`first-visit-background-mismatch-blocks`**, **`first-visit-blocks-a-file-that-differs-from-the-declaration`**, **`first-visit-bad-first-document-never-shows`** and **`first-visit-unreadable-declaration-offers-retry`** (replacing `first-visit-verifies-before-entering`, `first-visit-blocks-files-that-differ-from-the-declaration` and `first-visit-download-failure-offers-retry`): a published app is no longer downloaded whole before it opens. Allow grants and opens the app at once; each file it loads is checked against the leaf of `/.well-known/orivon-ddoc.json` as it is served, and one that differs (or a bad first document) is never delivered, with every grant removed and a security warning shown; the rest of the bundle is pinned in the background and a later visit is served from the pin. Publish the declared tree to be checked, and list in `assets` every file the page loads: a file the manifest does not list answers 404 until the pin, as after it. An https app is served and checked the same way, and an app allowed but not yet pinned is served again, checked, after a restart. A republished name or a deployed site is followed to its new version, never blocked, and a block keeps what the app stored. New rows: `first-visit-follows-a-new-version`, `first-visit-resumes-after-a-restart`, `first-visit-service-worker-is-checked`, `first-visit-https-app-is-checked-as-it-is-served`. Recheck: Ledger Wallet and every `ipfs://`/`.eth`/https port.
- **`consent-question-holds-the-page`**, **`first-visit-asks-before-any-file`**, **`first-visit-verifies-before-entering`**, **`first-visit-deny-is-a-website`**, **`first-visit-blocks-files-that-differ-from-the-declaration`** and **`first-visit-download-failure-offers-retry`**: a published app's first visit now asks before any file comes down, downloads and checks the files before its page runs (never run before consent), and Deny opens a plain website with no `orivon`; files that differ from `/.well-known/orivon-ddoc.json` are never entered, and nothing is granted before the files are checked. An app that relied on its page running before the question, or on an install after Deny, must not. Publish the declared tree to be checked. Recheck: Ledger Wallet and every `ipfs://`/`.eth` port.
- **`process-is-node-shaped`**: an app's `process` and `os` now present as Node on Linux: `process.version` is `v24.11.1`, `versions` holds
  `node`, `process.browser` is gone, `platform` is `linux` and `arch` `x64` on every host (it was `''`, `{}`, `true`, `'browser'` and `'javascript'`). A
  library that detects Node takes its Node path; a port that compiled these values into its bundle can drop them. Recheck: webtorrent, rebuilt with its bridge that compiles in an Electron development run's `execPath`; without it upstream reads the app as a production install and starts its telemetry.
- **`scheme-link-offers-declared-apps`**, **`scheme-link-opens-in-chosen-app`**, **`scheme-link-held-until-the-app-listens`**, **`scheme-link-always-skips-the-question`**, **`scheme-link-malformed-is-refused`** and **`scheme-app-asks-to-be-default`**: new rows. An app that lists a scheme in `protocols` and holds a grant is offered when a page opens a link of it; it hears the link through `orivon.app.onOpenUrl` (or `app.on('open-url')` in the `electron` shim), and the `electron` shim's `app.on` now exists for `open-url` alone and throws `unimplemented` for any other event, where it read `undefined`. Apps that polled or bridged links by hand: use these. Recheck: webtorrent.
- **`contracts/app.ts`, `contracts/capability-api.ts`, `contracts/index.ts`, `contracts/manifest.ts`**: `orivon.app` gains `onOpenUrl`, `requestSchemeHandler` and `isSchemeHandler`, so a link of a scheme the manifest lists in `protocols` (first `magnet:`) can open in the app the person chooses. Nothing existing changes; an app that wants links declares the scheme and registers a listener. Recheck: webtorrent.
- **`fs-open-create-in-place`**: `fs.open` with `O_CREAT` and no `O_TRUNC`, `O_APPEND` or `O_EXCL` (`O_RDWR | O_CREAT`) now
  creates a missing file and keeps an existing one, where it failed `EINVAL`. Apps that opened such files by another
  route: open them directly. Recheck: webtorrent.
- **`file-calls-complete-beside-hung-dials`**: asynchronous `fs` calls queue in the shim under half the per-origin
  operation bound and socket dials under a quarter, so a program that writes at full speed or abandons many dials
  waits where Node would, and no longer meets `limit`. Apps that retried `limit` on files may drop it. Recheck: webtorrent.
- **`socket-destroy-abandons-dial`** and **`connect-signal-abandons-dial`**: `socket.destroy()` on a `net.Socket` that is
  still connecting now abandons its connection attempt at once, as in Node, and `orivon.net.connect` and `connectSecure`
  take a `signal` that does the same; the origin's in-flight slot is free at once instead of after the 30 s dial timeout.
  Apps that destroyed abandoned sockets and waited for the timeout need no change. Recheck: webtorrent.
- **`node-constants-and-exec-path`**: `require('constants')` resolves to Node's table (Linux values) and `process.execPath`
  is `''` rather than `undefined`. Apps that stubbed either for their bundle: remove the stub. Recheck: webtorrent.
- **`page-shows-own-files-by-url`**: an app that holds `fs` may point `<img>`, a CSS image, `<audio>` and `<video>` at
  `/orivon/app/<path>` (the virtual root `os.homedir()` and `app.getPath('userData')` name) and at
  `file:///orivon/app/<path>`, and the browser shows the file `orivon.fs` calls that path, which Electron allows and a web
  page did not; a path an app joined for its own page needs no change. For an app that holds `fs`, a file its own host
  serves under `/orivon/app/` is shadowed for images and media. `fetch` and `XMLHttpRequest` of the path are not served:
  use `orivon.fs`. Recheck: `webtorrent`.
- **`media-element-track-lists`**: an app's tab now gives every `<audio>` and `<video>` element the standard `audioTracks`
  and `videoTracks` lists, which Electron apps get from `enableBlinkFeatures: 'AudioVideoTracks'` in their window; an
  ordinary site's tab is unchanged. A player that guarded or polyfilled the lists: read them directly. Recheck: webtorrent.
- **`electron-clipboard-reads-the-pasted-text`**, **`electron-shell-open-external-opens-a-tab`** and
  **`window-open-external-address-asks`**: the `electron` shim's `clipboard.writeText`, `clipboard.readText` (the text of
  a paste in progress, `''` otherwise) and `shell.openExternal` now work instead of refusing, and a `window.open` of a
  `mailto:` or `magnet:` address asks the person instead of leaving a blank tab. Apps that bridged these by hand: use
  them directly. Recheck: webtorrent.
- **`page-media-from-own-listener`**: an app that holds a `tcp.listen` grant may point `<img>`, `<audio>` and `<video>`
  at `http://localhost:<port>`, `127.0.0.1` or `[::1]` when `<port>` is one its own listener holds, which Node and
  Electron allow and the page's policy refused; every other loopback port stays refused for images and media. Apps
  that run their own HTTP server for their player need no change. Recheck: `webtorrent`.
- **`url-parse-escapes-like-node`**: the legacy `url.parse` now percent-encodes a space, quotes, `<`, `>`, braces, the caret and
  the backtick after the host and turns backslashes before the query into slashes, as Node's does. Apps that escaped paths
  before `http.request` to avoid `ERR_UNESCAPED_CHARACTERS`: drop that. Recheck: webtorrent.
- **`page-sync-fs-writes-land`**: the page's `fs.mkdirSync`, `writeFileSync`, `copyFileSync`, `statSync`, `readdirSync`,
  `renameSync` and `rmSync` now work instead of throwing; `openSync` and its family still refuse on the page. Apps that
  worked around the refusal: use them directly. Recheck: webtorrent.
- **`contracts/capability-api.ts`**, **`contracts/net-options.ts`** and **`contracts/index.ts`**: `orivon.net.connect` and `orivon.net.connectSecure` take an optional `signal`
  (an `AbortSignal`); aborting it before the call settles abandons the dial and rejects with `'closed'`. Nothing changes
  for a call that passes none. Recheck: none.
- **`contracts/devices.ts`, `contracts/index.ts`, `contracts/manifest.ts`, `contracts/limits.ts`**: new capability kind `devices.hid`
  (declare `"devices": { "hid": [{ "vendorId": 11415 }] }`, at most `LIMITS.hidFilters` filters); an app then uses
  `navigator.hid`. Each device is still asked. Recheck: hardware-wallet ports (Ledger).

### Added

- **A link of a scheme an app lists opens in the app you choose**: a `magnet:` click or `window.open` asks which app should open it
  (an app that lists the scheme and holds a grant, or your system's app), "Always use the app I pick" makes it the default, and the
  app's page receives the link. Settings, under Apps, lists the default with Stop. An app can ask to be the default from a click,
  and the `electron` shim's `app.setAsDefaultProtocolClient` and `app.on('open-url')` work (ADR-0072). Links from other programs
  and `.torrent` files are not routed yet.
- **USB HID devices for apps and websites** (`devices.hid`): an app that declares the vendors it talks to uses `navigator.hid`, and the
  person approves each device, in a chooser or in a question in the tab; a website gets the chooser. Approved devices are listed in
  Settings with Forget, and "USB and HID devices" joins the site settings. WebUSB and Web Serial stay refused (ADR-0068).
- **Docs: a features list and a roadmap** replace the scope page and the build plan; the README leads with a browser built for owning and a platform for apps Chrome cannot run.

### Changed

- **Telemetry is asked in a popup after "Enter Orivon"**: the welcome screen is back to its single button, and the popup
  "Support us for free through telemetry" sits over the browser, blurred behind it, with equal "Accept" and "Deny" buttons.
- **The welcome screen's default-browser box is gone**: the default-browser question now first comes half a minute into first use, then weekly.

## [0.0.2] - 2026-10-07

Pre-release, published 2026-10-07. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.2).

### Added

- **A new profile starts with something in it**: five bookmarks in the bar, uBlock Origin installed and pinned to the toolbar, the Extensions
  button shown, and "Orivon Featured" (Explore, The Lounge, FreeTube, ASGARDEX, Element) on the new tab in place of the Torrent and Nostr tiles. The Web3 Score
  provider is now `ipfs://attila.orivonstack.eth/score` for a profile that never chose one. Removing a bookmark or uBlock Origin is never undone.
- **Report a problem** (menu, `Alt+Shift+I`, a crashed tab's Report button, or the bar after Orivon closed unexpectedly): a form
  for a description, with the recorded crash, technical details and recent log attached and shown in full before Send; a crash dump
  only if ticked. Nothing leaves without Send. Orivon now keeps a log, crash records and local crash dumps in the profile.
- **Telemetry, chosen on the welcome and switched in Settings**: two equal buttons, neither preselected; when shared, a monthly
  count of use split into Web3, Web2.5 and Web2 time goes to `telemetry.orivonstack.com`, with public Web3 and Web2.5 sites in a
  separate unlinked report. Never in a development build or a private window; [`docs/privacy/notice.md`](docs/privacy/notice.md) says all.

### Changed

- **A run from source is a program of its own**: it keeps its data in `orivon-source` with its own lock and dock icon, beside an
  installed package now named "Orivon Browser". Its profile starts empty (`docs/development/setup.md` says how to bring data across).
- **Global Privacy Control is on by default**, and every site sees it both as `Sec-GPC: 1` and as `navigator.globalPrivacyControl`
  in pages, frames and workers of every session; turning it off makes the property `false`. A change applies at the next start.

## [0.0.1] - 2026-10-06

Pre-release, published 2026-10-06. [Release page](https://github.com/OrivonBrowser/orivon-mvp/releases/tag/v0.0.1). Everything that landed before the first pre-release.

### Changed for apps

- **`ipfs-url-opens`**: an `ipns://` key now opens the site its signed record names, as an `ipns://` DNSLink name
  already did; nothing changes for apps already published. Apps that keep grants across releases may ship under a key.
  Recheck: none.
- **`contracts/manifest.ts`**: a manifest may carry `domain`, the one ENS name or DNS host the app calls home; a
  malformed value rejects the manifest and absence is allowed. Apps published under a name set `domain` to that name,
  as a lower-case host with no scheme, port or path. Recheck: every port.
- **`contracts/manifest.ts`**: an app may now declare `media.screen` in `capabilities.media`; nothing changes for
  existing apps. See `app-screen-declared-shows-the-picker` below.
- **`app-media-declared-is-asked-once`, `app-media-undeclared-is-refused`**: `media: { camera: true, microphone: true }`
  in the manifest now works. A declared kind is asked once, in the tab's panel, at the first `getUserMedia`; an
  undeclared one is refused with no question, as before. Apps that record or call: declare it. Recheck: Element.
- **`app-screen-declared-shows-the-picker`, `app-screen-undeclared-is-refused`, `electron-desktop-capturer-serves-the-picked-source`**:
  a declared `media.screen` is asked once, then Orivon's picker opens; the `electron` shim's `desktopCapturer.getSources`
  returns the one source chosen and its `chromeMediaSource: 'desktop'` call takes it once. Apps that list every screen: use that. Recheck: Element.

### Added

- **"Orivon (source)" in the Linux dock** (`node scripts/launch-from-source.mjs install`), with New Window and New Private Window:
  a click with Orivon open reaches it at once; only a start with nothing open builds first. With it installed, a Linux
  run from source can be made the default browser from Settings.
- **Open a file from this computer**: by a typed path or `file:` address, `Ctrl+O`, a second start's command line or Open with, in a
  persistent session of its own. A file that links a manifest is asked about once per run, in a warning whose Allow needs two presses, and
  may then use `window.orivon`, its grants and data kept with its exact path (ADR-0060). The packages claim HTML, XHTML, SVG and PDF.
- **Screen sharing**: a page's `getDisplayMedia` opens Orivon's picker (a tab, a window or the entire screen, with tab
  audio), the tab and the shared tab show it, a bar offers Stop sharing, and a site can be blocked. Only the call
  Orivon's preload makes after the pick is granted, so the legacy `chromeMediaSource` capture is refused (ADR-0055).
- **A registered app's camera, microphone and screen**: `media.camera`, `media.microphone` and `media.screen` are read
  from the manifest, offered at consent, asked before first use and refused when undeclared; the `electron` shim's
  `desktopCapturer.getSources` returns the source the person picked.
  existing apps, and it is not yet granted (the implementation follows).
- **`contracts/trust.ts`, `contracts/manifest.ts`, `contracts/capability-api.ts`**: new capability kind `trust.score`
- **`contracts/trust.ts`, `contracts/manifest.ts`, `contracts/capability-api.ts`, `contracts/index.ts`**: new capability kind `trust.score`
  (declare `"trust": { "score": true }`) and `orivon.trust.websiteScore(address)`, which answers with the Web3 Score
  provider the person chose and the level it judged for that content. Apps that show a mark per site may declare it
  and must treat a `null` level, a `denied` rejection and a `limit` rejection as "use what you ship". Recheck: none; no
  port declares it yet.
- **The shell's own pages load from `orivon-shell:`, not `file:`**, and Electron's file-protocol fuse is off in a package
  and, after `npm install` or `npm run install:electron`, in a Linux checkout's binary: a `file:` page gets no more reach
  than a web page. A website cannot load, frame or navigate to a page of the shell. A copied tab, or one that becomes an
  app, no longer keeps the new-tab page behind it.
- **A `<name>.eth.limo` or `<name>.eth.link` address opens as `<name>.eth`**, checked on this computer, with its path, query and
  fragment kept; Settings > Web3 turns it off. Data a site keeps under its gateway address stays there and is not seen at
  the `.eth` name.
- **An installed app at a name moves to new content only when you accept.** Orivon notices a moved name on a visit and in
  an open tab, fetches only the new manifest, and asks "switch to the new version?" when a Web3 Score provider has judged
  it; otherwise it says why and the key icon offers Trust & Force update. The version you run keeps running meanwhile.
- **A manifest `domain` field** names the one ENS name or DNS host an app calls home. A provider's judged level shows
  only at that name; elsewhere the page shows the observed level and says why, and the install question names the home.
- **Default browser, asked properly**: Settings > Default browser, an unticked box on the welcome screen and a question
  a week after the last ask (in the default profile, "Don't ask again" from the third week). Only an installed package
  registers; a source run and an AppImage say why not. Windows and macOS packaging is written and unbuilt.
- **New Window and New Private Window** from the dock, the taskbar and the installed entry's menu, and a second start of
  a running browser with no address (or `--new-window`, `--new-private-window`) now opens a window or a private session.
- **An extension's side panel** (`chrome.sidePanel`): its page is listed in the panel's view picker, opens from its toolbar
  button, its `_execute_side_panel` key or `open()` after the person's input, and follows the tab in front.
- **Packages for Linux, Windows and macOS on every GitHub release**: a deb and an AppImage, a Windows installer and a dmg each
  for Apple silicon and Intel, each launched by CI before it is attached. Windows and macOS packages are not signed with a
  bought certificate, so the system asks once before the first run.
- **Every release is on IPFS** as one folder, `ipfs://<cid>` in its description, pinned by the Orivon node with the two
  before it; anyone can reproduce the CID and pin it.
- **A manifest `domain` field** names the one ENS name or DNS host an app calls home; the loader parses it
  (ADR-0056). Update behaviour that uses it lands with the app-update work.
- **A page can ask the Web3 Score provider the person chose** (`orivon.trust.websiteScore`, behind a declared `trust.score`
  grant): the provider's name and the level it judged for an `ipfs://` address or a `.eth` name, from caches and a verifier
  partition of the page's own, limited to 128 lookups refilling at 2 a second.
- **`test/` is ordered by area**, with a Layout table in `test/README.md`; a spec left at its top, a folder with no
  row and a dead `test/` path in any tracked file now fail CI, and a new capability kind needs a catalogue line.
- **An app-behaviour catalogue** names what a working app relies on, one row each, and each row is proven by an
  end-to-end spec whose test is titled with the row's id, so a change that breaks an app fails a test that says which.
- **`npm run perf:probe`** measures each process's CPU and memory through fixed scenes, to compare a change before and after.
- **Profiles with no Web3 Score provider saved read Orivon's own** (Settings > Web3), existing ones too: a field cleared before
  this change was never saved, so set it empty again to ask nobody. A provider a person saved keeps.
- **Web3 Score providers** (Settings > Web3): judged Levels 3 and 4, with a site's operations and connections, from any
  address Orivon opens, asked by hash bucket so a request names a group of sites, not the site. Build one with web3-score-manager.
- **Tabs can be grouped**: name and colour a group from the tab menu, collapse it to one chip, drag it, move it to its own
  window, and get it back after a restart; a link opened from a member opens inside the group.
- **Idle tabs go to sleep** (Settings > Performance): after 30 minutes by default, and sooner when the computer is low on memory, a tab frees its page and wakes
  where it was when you open it; sound, pinned, typed-in and prompt-waiting tabs stay awake, and an energy saver sleeps sooner on battery.
- **Reader view** (F9, the book button in the address bar): an article opens in its own tab with your font, size, width and
  colours, and can be read aloud with the system's voices.
- **A side panel** (Ctrl+Alt+B) beside the page, on the right or the left, resizable, lists bookmarks, history and downloads.
- **F6 steps through the address bar, toolbar, tabs, bookmarks bar, side panel and page**; the toolbar and tab strip take
  arrow keys, and every control shows a focus ring.
- **Caret browsing** (F7, Settings > Accessibility) moves a text cursor through any page, asking first by default.
- **A website asks once for the camera, microphone, location, clipboard, MIDI, idle detection, window placement and
  notifications**, in a prompt under the address bar; the answer is remembered and changes from the address bar chip,
  the site's popover or Settings > Site settings. Location is asked, but no position is ever delivered.
- **Pop-ups are blocked unless you clicked**, with a chip that lists them; JavaScript, images and sound can be switched
  off per site or for every site, and a second download a page starts on its own waits for your answer.
- **Orivon keeps your passwords** (Settings > Passwords): it offers to save after a sign-in that worked, fills the account
  you pick, makes a strong password for sign-up forms, and imports and exports CSV. It needs the system keyring.
- **Privacy settings**: block third-party cookies, send Do Not Track and Global Privacy Control, always use secure
  connections (a sheet when the upgrade fails), and secure DNS with Cloudflare or Quad9.
- **Sign-in sheets, a certificate viewer and a client-certificate chooser**: a site's HTTP sign-in asks in a sheet over
  the page, a certificate opens from site info, and a page that fails on its certificate shows why, with only Go back.
- **See and delete a site's cookies** (names, never values) from site info or Settings > Privacy, which also lists every
  site that stores data; Ctrl+Shift+Delete opens Clear browsing data, which can include site settings.
- **Orivon can be your default browser** from a packaged install (Settings > About), opens links other programs hand it
  on macOS, shares a page by link, email or QR code, creates a desktop shortcut for a site, and links to a new release.
- **Downloads have a page, a toolbar button and a bubble** (Ctrl+J): files save into the Downloads folder or the one
  you choose, or ask each time; pause, resume, cancel and retry; a ring shows progress and a new download peeks.
- **A file that runs code waits for your answer**: it sits as `Unconfirmed ... .download` until you press Keep or Discard,
  and Orivon never opens it for you.
- **Bookmarks have folders**, a bar with a menu for each and drag to reorder, a manager (Ctrl+Shift+O), an edit bubble
  on the star, Bookmark all tabs (Ctrl+Shift+D) and HTML import and export; an older flat file is carried over.
- **The address bar suggests as you type** from history, bookmarks and open tabs, finishes the text inline, searches
  after a `?` or a site keyword (`w cats`), hides `https://` and `www.`, marks insecure pages, and makes a QR code.
- **The search engine's own suggestions are available, off by default** (Settings > Search); a private window never
  asks for them.
- **History shows site icons**, groups by day or by session, sorts by recency, visits or name, selects many rows, and
  lists the recently closed tabs.
- **Import bookmarks and history from Chrome, Chromium, Edge, Brave or Firefox**, or bookmarks from an HTML file, at
  `orivon://import`; passwords are not imported.
- **About and a task manager** (`orivon://about`, `orivon://tasks`, Shift+Esc), `about:` and `chrome://` names typed in
  the bar, typed `view-source:`, and a JavaScript console shortcut (Ctrl+Shift+J).
- **`better-sqlite3` runs on the Node shim**: an adapter over `node:sqlite` with `Database`, `Statement` (`run`, `get`, `all`, `iterate`,
  `pluck`, `raw`, `expand`, `bind`, `safeIntegers`), `pragma`, `transaction` with its variants and `SqliteError`; the esbuild plugin
  points the package name at it. `function`, `aggregate`, `table`, `backup`, `serialize` and `loadExtension` refuse by name.
- **A program that starts with a burst of file calls no longer fails on the first one past the limit**: a synchronous `fs` call
  that the per-origin limiter refuses is asked again with a growing pause, and a WebAssembly program's file call is retried for
  about five seconds before it sees `EMFILE`.
- **An asynchronous file call the limiter refuses is asked again too** (`fs.promises`, `readFile`, `writeFile`), and so is `readFileSync`
  in a Worker, for about five seconds before the call fails, so an app that loads its data files beside another program doing the same does not see the limit as an error.
- **A spawned program is given the app's files under their own path as well as `/`**, so a path the app holds
  (`/orivon/app/...`) means the same file to the program.
- **A wildcard host pairs with a port in `tcp.connect` and `https.connect`**: `*:6697` and `*:6660-6699` are declarable, so an
  app that dials a server the person types reaches a reserved port by naming it. `*:*` and ranges still skip reserved ports, and
  the prompt names the ports a wildcard pattern opens and what each is for, and every named pattern the wildcard does not cover; a
  granted `*` covers public hosts only, so naming a local address under it asks again; `udp.send` keeps `*:*` only.
- **Tabs can be pinned, muted and duplicated**, and show when a page is playing sound; Close other tabs and Close tabs
  to the right keep pinned ones. A long strip scrolls and keeps the tab in front in view.
- **A closed tab or window comes back with Ctrl+Shift+T**, in its place and with its history; the main menu names what
  would return.
- **Orivon can start where it left off, or on pages you list** (Settings, On start-up); after a crash a bar offers the
  last session back. The first window opens where the last one was.
- **A Home button and a home page**, addresses on the command line opening as tabs, Keep window on top, and
  `--orivon-kiosk` for one full-screen page that can only be left by quitting.
- **Find in page** (Ctrl+F) with a live count and match case; the reload button is Stop while a page loads, and so is
  Escape.
- **Right-click menus for links, images, video, selected text, text fields and pages**, with spelling suggestions and
  Paste and Go in the address bar.
- **Print, Save as PDF, Save page as, View page source, screenshots (visible area or the whole page) and Picture in
  picture**, each reporting in a toast; a PDF opens in a tab.
- **Tab search** (Ctrl+Shift+A) lists every open tab of every window and the recently closed ones, filtered as you type.
- **A tab whose page crashed or stopped answering shows a card with Reload**, and a warning mark on the strip.
- **A forked child behaves as a Node child does**: it ends when nothing listens on its IPC channel, `setTimeout` and friends
  return Node's objects (`unref`, `refresh`), `process.versions.node` is set, a taken port is `EADDRINUSE`, a bundled
  `require('assert')` is the function, and `fs.Stats` reports the modes of an app-private store. The Lounge's server runs on it.
- **A Node web server's stack runs on the shim**: real `express` and `socket.io` on `http.createServer`, `fs.watch`, a run-time
  CommonJS `require` (also a forked child's global one), the full `fs.Stats`, `chmod`, and `tty`, `readline`, `http2`,
  `diagnostics_channel`, `async_hooks`, `perf_hooks`, `console` (with its `Console` class) and `process` modules; a fork's `console`
  is a `Console` over its `process.stdout` and `process.stderr`, and `require('process')` is the global itself.
- **An esbuild plugin for ports** (`src/shim/bundler/`): maps every Node builtin to the shim under `platform: 'node'`, fails the
  build on a builtin it lacks, serves `node:sqlite` with its browser engine, and loads from another repository.
- **`node:sqlite` in the Node shim**: `DatabaseSync` and `StatementSync` over the SQLite WebAssembly build, with a database file in
  the app's files (a rollback journal, page-level writes) in a forked child or thread of a cross-origin isolated app, and
  `:memory:` everywhere. A commit reaches the file at the end of its transaction, `synchronous=off` included. Function, aggregate,
  session, extension and backup members refuse by name.
- **The compatibility matrix covers everything a ported app can need**, in readable tables, one row per topic:
  what works, what does not, and what the app sees at the gap. Every Node builtin, `electron` export, `orivon.*`
  member, permission and protocol is also listed one by one, checked against the code, in `docs/planning/compatibility/`.
- **An app can show pages it serves itself**, each at an origin of its own, beside ordinary websites: a
  `web.embed` local pattern (`http://*.localhost:<port>`), admitted only while the app holds a listener on
  that port (ADR-0047).
- **An app hears of a shown page's new window and download** (`orivon-popup`, `orivon-download` on the
  `<webview>`); nothing opens and no file is kept. A shown page's link to another program is never offered to it.
- **A listener can be loopback only.** `orivon.net.listen` and `udpBind` honour `scope`; `'local'`, the
  default, binds `127.0.0.1`, and the shim maps a loopback host onto it (ADR-0034).
- **`http.createServer` in the Node shim**, with `Server`, `ServerResponse` and `OutgoingMessage`, over
  `orivon.net.listen`; `https.createServer` still refuses.
- **Content blockers.** MV3 blockers such as uBlock Origin Lite block ads and trackers: Orivon applies their
  `declarativeNetRequest` rules itself, with Firefox's matcher, and shows each one's per-tab count on its badge.
- **Full uBlock Origin blocks**: Orivon serves extensions' `chrome.webRequest` listeners itself, blocking ones included
  for MV2 extensions, so blockers built on it cancel, redirect and rewrite requests as in Chrome.
- **Chrome extensions.** Install from the Chrome Web Store, a `.crx`/`.zip` file or a folder, and manage them at
  `orivon://extensions`, which always says who updates each one. Content scripts, service workers, toolbar buttons,
  popups and options pages work on every website and on apps holding permissions, whose `window.orivon` refuses extension code.
- **An Extensions button lists every extension**: its badge, a pin that puts its icon on the toolbar (a new one is pinned),
  options, Manage and a two-click Remove. It shows while an extension is loaded unless Appearance says otherwise, and
  an unpinned extension runs from its row.
- **An extension asks for more access in a sheet**: nothing is granted until you press Allow, the install prompt says
  what it may later ask for, grants last across restarts, and each can be taken back from its details page.
- **Each extension has a details page** (`orivon://extensions/details`) with its source, who updates it, where it runs,
  what Orivon does not provide and the extra access you allowed.
- **Extension keyboard shortcuts work**: a command binds its suggested key when it is free, never takes one Orivon uses, and
  can be changed, cleared or moved at `orivon://extensions/shortcuts`.
- **Extensions can use bookmarks, history, top sites and search** (`chrome.bookmarks`, `history`, `topSites`, `search`);
  they cannot save a script address as a bookmark, and an app's pages never reach them.
- **An extension's DevTools panel works**: a manifest's `devtools_page` runs and `chrome.devtools.panels.create` answers.
- **Google's sign-in pages are shown a Firefox identity**, since Google rejects this browser as "not secure"; the
  request headers, `navigator.userAgent` and the missing `navigator.userAgentData` agree on `accounts.google.com`
  and `accounts.youtube.com` alone. Not yet confirmed against a real account.
- **A failed e2e spec leaves its evidence** in `qa-artifacts/latest/`: a screenshot per shown view, the console,
  page errors, failed requests, crashes and the main log. `npm run qa` adds layout-audited, baseline-compared
  shell states, a restart journey and adversarial specs; CI uploads the evidence on a red e2e job.
- **An app's child processes outlive the tab that started them** while another tab of the app is open,
  and end with its last page: they run in a hidden host of the app's own, with the app's grants
  (ADR-0046).
- **`worker_threads.Worker` runs a thread** in a Web Worker, with `parentPort`, `workerData`,
  message ports and `terminate()`, from the page or from a forked child.
- **A forked child or thread of a cross-origin isolated app can call every `fs` `*Sync` method**
  and `spawnSync`/`execSync`/`execFileSync`; the page keeps `readFileSync` and `existsSync`.
- **A CommonJS `require()` of a Node module the shim lacks a member of names the gap** when called,
  instead of `undefined is not a function`.
- **Extensions that capture a tab's audio work**, Volume Master among them: `chrome.offscreen`, `chrome.tabCapture`
  and `chrome.runtime.getContexts`. A capture needs the extension's toolbar button on that tab, and the tab is
  heard only through the extension while captured.
- **A middle click or ctrl+click opens a link in a background tab**, and a shift+click opens it in a new window,
  a private one from a private window.
- **Settings, History and Profiles update live** when a permission, a visit, cleared data or a profile changes
  anywhere, in any window or profile.
- **Tearing a tab off shows where its window will open.** A preview of the page follows the pointer; letting go
  over the page or outside every window opens the window there, in front and at once. Over another window's
  strip a line marks where the tab will land. On Linux X11 a middle click on the strip's empty end opens a tab.
- **Settings and History have a new look**, shared with Profiles and Private: Settings' sections are grouped
  in a sidebar with icons and its search; History marks each site and heads each day with a rule.
- **Chrome extensions.** Install from the Chrome Web Store, a `.crx`/`.zip` or a folder; `orivon://extensions` says who
  updates each one. Content scripts, workers, toolbar buttons, popups and options pages work on every website and on
  apps holding permissions, whose `window.orivon` refuses extension code; blocking rules come next.
- **`worker_threads` and `vm` import**: `worker_threads` answers as Node's main thread does, and
  `vm` runs code in the page's own context; starting a thread, or a context of its own, refuses
  by name.
- **A `.eth` name is shown as `ipfs://<name>`** wherever an address or origin is shown; typing or
  linking either `ipfs://<name>` or `ipns://<name>` opens the name's own, unchanged origin
  (ADR-0038).
- **A spawned program can open sockets**: `spawn` runs a WASI 0.2 component from the jco output
  shipped beside it, its files and sockets reaching `orivon.fs` and `orivon.net` under the app's
  grants (ADR-0040). A Rust program built for `wasm32-wasip2` runs, whether it blocks on `std::net`
  or runs tokio.
- **A Settings page, and the browser features a person lives in.** `orivon://settings` has a section for
  everything Orivon implements: appearance (theme, bookmarks bar, page zoom), search, tabs and windows,
  profiles, privacy and data, the apps that hold permissions, the Ethereum light client, remappable
  keyboard shortcuts, developer tools, and About. It searches, links to each section, marks what differs
  from the default and applies a change at once. The browser gained a main menu, keyboard shortcuts for
  everything it does (each can be changed, swapped, cleared or restored), zoom kept for each site, a
  history that stays on this computer (`orivon://history`, searchable, kept 90 days by default, with
  Clear browsing data), and developer tools on any page with F12, which ask once before opening on an app
  that holds permissions.
- **Tabs move, and two can share a window.** Tabs reorder by dragging or with Ctrl+Shift+PageUp and
  PageDown, go to another window or a window of their own from their menu or by being dragged out, and keep
  the page as it was. Two tabs can be shown side by side or stacked, made by dragging a tab to a page edge,
  from a tab's menu or "Open Link in Split View", with a divider that resizes and a pane that follows the
  click.
- **Profiles and private windows.** A profile is a separate browser with its own bookmarks, history,
  permissions and apps, made and managed at `orivon://profiles`; each runs as a process of its own, and a
  second start of one already open hands over to it. A private window (Ctrl+Shift+N) starts empty on a
  directory of its own, keeps no history, statistics or identity, asks for every permission again and is
  deleted when its last window closes. `ADR-0042`.
- **A native addon reaches the app's files from a forked child** of a cross-origin isolated app,
  each call blocking on the page's `orivon.fs`; that child's `fs.readFileSync` works too
  (ADR-0040).
- **A native addon loads as its WebAssembly build**: `process.dlopen` and `createRequire` take
  the `.node` path and load the build beside it through Node-API for WebAssembly; the `.node`
  machine code never runs (ADR-0040).
- **`child_process` works for ported apps**, every child in a Web Worker: `spawn`/`exec` run a
  WASI program from the app's bundle and `fork` an app module with IPC, both under the app's
  grants; a native program refuses by name (ADR-0040).
- **A WASI program runs inside an app's tab** through Node's `wasi` module, its every file call an
  `orivon.fs` call under the app's grant; native modules and child processes will come as
  WebAssembly too, never as machine code (ADR-0040).
- **An app can show a website inside its own page** (`web.embed`, ADR-0039), each shown page
  sandboxed in the app's own session; a manifest can also ask for cross-origin isolation, which
  turns on `SharedArrayBuffer` for WebAssembly threads.
- **A welcome screen on first launch**, and its picture behind the new-tab page. Nothing loads
  from the network.
- **`ipfs://` and `ipns://` addresses load, shown as themselves**, with every block checked;
  protocols register through one function in `src/protocols/` (ADR-0038).
- **`.eth` names load, with every byte checked on this machine**: a light client proves the name,
  IPFS blocks are hashed against their CID (ADR-0030, ADR-0031).
- **The identity seed survives a restart** in the OS keyring, and a granted app can encrypt its
  own secrets with `orivon.secrets`.
- **The Web3 Score shield shows the site's Website level**, coloured by level, with a Web2 /
  Web2.5 / Web3 mark; the Web3 Score page leads with the same level.
- **A site can publish its bundle hash tree (DDOC)**, and the Web3 Score page shows whether it
  matches; a local origin serving one is Level 2 in developer mode.
- **A Website Level 4 site's grants are shown without warnings** on every consent surface
  (ADR-0037), and every permission row carries an icon for what it grants.
- **A per-site permissions popover** in the address bar: one switch per capability, and the
  site's storage.
- **App tabs route `fetch()`, `XMLHttpRequest`, `EventSource` and WebSocket to granted hosts**,
  under the broker's grant and local-network checks.
- **Installed apps can compile WebAssembly and use `eval`**, and load `data:` and `blob:`
  resources.
- **Fullscreen, pointer lock and keyboard lock from a click**; Escape always gives the window
  back (ADR-0025, ADR-0026).
- **External links and site notifications ask the person first** (ADR-0027, ADR-0028).
- **`window.open()` returns a real window**; a page guarding unsaved work asks Leave or Stay;
  right-click works; tabs identify as Chrome.
- **The Node shim covers much more of Node**: more modules, one virtual root, closing `fs`
  streams, Node's error shapes, and a `Buffer` global in app tabs.
- **Ported apps reach self-signed and private-CA TLS servers**; turning verification off never
  widens what a grant reaches.
- **A manifest with unknown top-level fields installs**, with a warning; `web.context`'s
  `evaluate` takes a per-call timeout.
- **A global Orivon installs on an app's window can be replaced by the app** (ADR-0021), and
  `check:page-globals` enforces it.
- **An app tab that dies on load says so** in the shell's own output.
- **The capability broker** (build step 2): grants that survive a restart, per-origin
  enforcement, per-app `session` partitions, TCP, TLS, UDP, fs and name resolution.
- **`orivon-node-shim`** (build step 3): `net`, `dgram`, `fs`, `dns.lookup`, `http` and `https`
  in Node's shapes over the capabilities.
- **The app loader** (build step 4): a discovery hint, a hash-pinned cache, one consent dialog
  before the app's code runs, and a CSP narrowed to what was granted.
- **The browser shell** (build step 1): tabs, toolbar, address bar with DuckDuckGo search, and
  two preloads at two privilege levels.
- **`src/contracts/`**: the complete `orivon.*` interface as types, the durable asset (ADR-0002).
- **The subsystem registry, the parallel-work system and the human entry path**: README,
  ARCHITECTURE, CONTRIBUTING and a README in every directory.
- **AGPL-3.0-only licence.**
- **`npm run dev` starts on a fresh profile every launch** and deletes it at the end, so it behaves as a first run and runs
  beside an open Orivon; `npm start` keeps your real profile. `npm run dev -- --user-data-dir=<dir>` keeps one across launches.

### Changed

- **A new window opens at once**, from the New window button, `Ctrl+N` or the dock, as a torn-off tab does; a start
  of an open profile from the dock or a command line hands over in about half the time.
- **An extension added from now on is not put on the toolbar**; "Pin new extensions to the toolbar" (Settings > Apps) turns it back on.

### Fixed

- **A run from source keeps the sign-ins an installed package made**: its binary encrypts cookies as a package's does
  (`npm run install:electron`, and the source launcher on a cold start), so cookies in the profile they share are readable by both.
- **An `ipns://` key opens, in a tab and as the Web3 Score provider**: its record was asked of one gateway at a time,
  and one that hangs held the lookup past the 25 s a name may take. Sources are now raced, and a gateway that hangs
  cools down, so the default provider loads in about 5 s instead of failing.
- **A second click on the side panel's view picker closes its list**: the list lost the focus to the button, closed, and the
  click opened it again.
- **The first letter typed into the address bar is no longer lost**: the dropdown's page joins the window once loaded, and
  a window refocus no longer selects the text. A new tab starts with the keyboard in the bar; the first click selects the
  address and a first press that drags keeps its range.
- **A tab on an `ipfs://` or `.eth` page shows the page's icon on a slow connection**: the icon was fetched with a 5 s budget
  and the globe stayed for good when the gateways took longer; icons on those hosts now get 60 s.
- **Installing from the Chrome Web Store page no longer takes the browser down**: the store page keeps its own store API
  through every extension load, and a private window's store page refuses installs.
- **An extension's popup opens inside the window**, under its toolbar button or the Extensions button, at the size of its page;
  after it opens a tab it stays until the next click elsewhere, and one opened while the page behind it is still
  navigating stays through that page's commit.
- **Three ways the whole browser could quit are closed**: an app's helper page failing to load, a light-client
  checkpoint the disk refuses to keep, and a profile file holding `null`.
- **The light client switch applies at the next start, as Settings says**: switching it mid-run no longer changes the
  status line at once while `.eth` pages keep verifying, nor takes effect when the verifier next wakes.
- **Restart Orivon no longer reopens the page Orivon was started with**, and Email link says so when no mail program
  opens.
- **Looking for updates works once a day as it says**: a check made offline is tried again at the next start, the
  setting applies when switched on, and a browser left open checks again the next day.
- **A private session no longer renews the light client's checkpoint on its own**, so it reaches no Ethereum server
  unless a `.eth` name is opened; an installed `.eth` app served from its pin no longer keeps the verifier running.
- **Picture in picture finds a video inside a page's own element**, from the menu and from a right-click; a QR code
  is not offered for an address too long to carry, and a screenshot whose save dialog fails says so.
- **A closed reader view reopens on its article's page**: Reopen and a restored session bring back the page it was
  read from, not an empty reader.
- **Closing the tab in front leaves a collapsed group collapsed**: the nearest tab still shown comes to the front,
  when a tab closes or the front tab goes to sleep.
- **Closing the last tab keeps it for next time**: the session file holds that tab, not an empty window; on macOS the
  last window closed can be reopened once another window opens.
- **Sleeping tabs act like tabs**: the tab menu's Reload wakes one, Duplicate copies the pages behind it, and moving
  a group to a new window wakes only the tab put in front, the one that was in front before.
- **Dragging a tab out no longer leaves a process behind**: the floating preview's page closes with the drag, and closed
  tabs and windows are no longer kept in memory by the tab-visibility reports.
- **A second crash keeps the first one's windows**: windows still waiting to be restored stay in the session file until
  they are restored or the browser quits.
- **Two local servers keep their own tab icons**: an icon is kept under the host and its port, not the host alone.
- **Site rules and saves act on the right thing**: Save image or link as is never held as a page-started download, a
  CDN stylesheet's images follow the page's Images setting, and clearing site data also clears what sites cached.
- **Removing an extension forgets what it stored**: its `chrome.storage` and its pages' localStorage and IndexedDB are emptied, so
  installing it again, even in the same session, starts clean.
- **A permission you allow an extension with a background page applies without waiting for a restart**, and taking a permission
  back reloads the extension's open tabs instead of leaving them without its APIs.
- **An extension's right-click items show on pages**: what `chrome.contextMenus` adds (a translator, a block-element tool) is in
  the page's right-click menu, not only the toolbar icon's; Options focuses the options tab that is already open.
- **Extension popups and notifications behave with several windows and events**: a link opened from a popup, and
  `chrome.search.query`, use the popup's own window; two notifications without ids no longer replace each other.
- **A new version starts from the rulesets its manifest enables**, and an extension update keeps its install date, so a shortcut
  two extensions both suggest does not move to the other one.
- **Two windows keep their own tabs apart for extensions**: `tabs.query({ currentWindow: true })` and each toolbar icon use the
  window they belong to, a tab opened in the background does not become the active tab, a tab moved to another window keeps
  its window id and badge, a page coming back into a window is its active tab again, and a tab an extension closes is reported once.
- **Updating or reloading a disabled extension keeps it disabled**: "Update", Developer mode's "Reload" and a newer `.crx` or `.zip`
  write the new version and leave the extension switched off, as it was set.
- **Extension events can be unsubscribed**: removing a `chrome.tabs`, `windows` or `webNavigation` listener really stops it,
  repeated removals no longer silence the extension's other listeners, and `hasListener` answers instead of throwing.
- **A failed save of an update check no longer quits the browser**: a store extension's check result that cannot be written is logged.
- **A page's prompt() gets what was typed**: an `undefined` default is empty, a long answer or default comes back whole,
  and an app's child process start fails with an error instead of waiting for ever when its host is refused.
- **Popups and questions behave**: Enter right after typing in a page's prompt() answers it, F7 works again after its
  question was left in another tab, prompts follow the address bar on resize, and text boxes in popups have Cut/Copy/Paste.
- **Data the browser keeps stays kept**: the identity seed is saved on a fresh profile, clearing history clears Recently closed,
  a failed save is retried, re-importing adds no duplicate bookmarks, and an early star is not lost at start-up.
- **The browser's own pages keep up**: removing the default search engine gives the built-in default back, Clear data
  empties the site-data list, History and Import notice history turned on, and Profiles and Extensions keep the keyboard.
- **The keyboard goes to the page after Enter or Escape in the address bar**, a tab switch with the bar focused shows that
  tab's address, and "Leave" in a page's leave question runs Ctrl+Shift+R and the page menu's Back and Forward again.
- **The address bar opens what is an address and searches what is not**: `münchen.de`, `nas:5000`, `LOCALHOST:3000` and
  `[::1]:8080/api` open; `python3.12` and `3.14` are searched (no blank page, no IP address); `git ` with a space completes nothing.
- **A slow click on the downloads, tab search, extensions or address-bar chip buttons closes their popup**, as on the
  main menu, instead of closing it on the press and opening it again on release.
- **A page that fails to load says so**: a sheet over the tab names why (no such server, refused, offline, blocked),
  with the address, the error's name and Try again, instead of an empty white page.
- **A tab that keeps changing its title no longer keeps the browser busy**: the session file is written off the main thread
  and a change of titles alone at most every 30 s, history keeps five titles per page, and the tab strip redraws only what changed.
- **The Ethereum light client runs only while `.eth` is in use**: it starts when a `.eth` address is typed or opened and
  stops ten minutes after the last one; menus and panels left closed give their memory back after a minute.
- **A background tab's page is told it is hidden**, as in Chrome, so a web app that slows down out of sight now does.
- **uBlock Origin no longer grows its storage until the browser takes gigabytes of memory**: an extension's
  `chrome.storage.managed` is now an empty, read-only store, as in Chrome, instead of a second name for its local storage.
- **A page with no icon of its own shows the globe again**, as in Chrome, instead of an icon the tab or history remembered
  for its site; a remembered icon still comes back on a return after a blank or failed page.
- **A port bundled against a pnpm-installed checkout gets a working `crypto`**: the shim bundler now finds its own
  dependencies by their real paths, so The Lounge's server no longer crashes on `createHash is not a function`.
- **`npm run check:advisories` runs on Windows**: it spawns `npm audit` through the same `.cmd`-aware launcher.
- **`npm run dev -- <switch>` passes the switch to Electron**, as `npm run dev -- --password-store=basic` needs; it was dropped.
- **`npm run dev` and `npm start` start on Windows again**: Node refuses to spawn an npm `.cmd` shim without a shell, so the
  launch and build scripts exited 1 with nothing on screen; they now run the shim through cmd.exe and print a failed launch.
- **An app opened from `ipfs://` or a `.eth` name asks for its grants again over slow gateways**: its install gave up when a
  file took over 20 seconds to start arriving, so no consent prompt ever appeared. A refused install now logs its reason.
- **An app that shows pages it serves itself is granted `web.embed` again**: a local pattern (`http://*.localhost:<port>`) or an exact
  `http://` origin was read as a `host:port` pattern, which it is not, so no manifest declaring one was ever allowed to grant it. The
  subset check now compares any whole-origin pattern exactly.
- **Page zoom scales the page in every tab**: a tab's zoom now resizes what is drawn, where before only the percentage
  changed.
- **Shrinking a window with the main menu open no longer ends the browser.**
- **A tab title no longer loses the bottom row of its descenders** (g, p, y): its line box was shorter than the text.
- **A burst of short-lived sockets no longer brings the browser down.** The broker's socket streams no longer go
  through Node's `Duplex.toWeb`, whose teardown could throw where nothing could catch it.
- **A program a forked child spawns can use the app's files and network.** Every `orivon.*` call from it failed
  before, which a WASI program saw as an I/O error on its first file call.
- **A WASI program that listens on an IPv6 address no longer aborts when it reads its own address.** A
  listener reports the address it bound, and every reported address is of the socket's own family.
- **A middle, ctrl, shift or ctrl+shift click on a link no longer closes the browser.**
- **An extension's sandbox page gets no extension APIs**, as in Chrome, so untrusted code an extension runs there
  cannot act with the extension's permissions.
- **New tabs, internal pages, the window and every toolbar panel open in the theme's colour**, with no white
  flash, and the main menu opens without being rebuilt.
- **An extension's popup closes** on a click elsewhere in Orivon, a tab switch, a navigation, a window move or
  Escape, and opens in the theme's colour.
- **An extension popup's first `chrome.*` call no longer fails** with "unknown extension context", and Electron
  no longer warns that a permission Orivon serves is unknown.
- **A crash while bookmarks or a profile are being saved leaves the previous file whole.**
- **A second start with no window open shows a window only once it is drawn**, on its new-tab page
  when no address was given.
- **History search answers at once on a long history**, whether most pages match or almost none do.
- **A private window keeps the keyboard shortcuts** of the profile that opened it.
- **Settings, History, Profiles and a private window's first page load under `npm run dev`**; they were blank.
- **The main menu shows every entry with no scroll bar**, and a new split shows both panes painted at once.
- **A `.eth` or `ipfs://` site can be framed only by a page of its own origin**, so another site cannot
  lay it under its own page to steer the person's clicks; an app granted `web.embed` for it still shows it.
- **A native addon built with napi-rs loads**: its WebAssembly build gets Node-API and memory the way
  napi-rs's own loaders provide them, which a real napi-rs 3 addon needs.
- **An app that listens for TCP connections receives them**: the broker now hands each accepted
  connection's port over by transfer alone, which Electron requires.
- **The toolbar no longer creates a session partition for every website visited.**
- **An OIDC sign-in that leaves an app's tab and returns can complete.**
- **Entering fullscreen keeps the page's keyboard focus.**
- **An installed app keeps its app-tab setup after a restart.**
- **Large bundles install and stream from disk**: 512 MiB per bundle, 64 MiB per asset, Range
  requests included.
- **Real static hosts work**: lazy chunks survive an update, client routes reload, a corrupted
  cache recovers, and redirecting hosts install.
- **A declined or revoked capability is not asked for again at every launch.**
- **An unchanged app costs one conditional manifest request an hour.**
- **Chunked file I/O no longer hits the control channel's rate limit**, and a dozen socket and
  fs edge cases behave as in Node.
- **Subresources from granted hosts behave like a browser's**: queued, redirect-capped, with
  real content types.
- **A page can open and save one file through the File System Access API** (ADR-0024).
- **A routed `fetch()` to a dead host names the real failure**, and is replaceable like the
  platform's own.
- **The window appears under `npm run dev`.**
- **The chrome view and its popups expose their bridge only at their own URL**; an isolated
  context is locked before its first load, and a refused navigation is logged.
- **Favicons survive a hash change or a same-origin page**, a failed icon fetch no longer holds a
  socket, the icon cache is bounded, and an SVG entity bomb behind a quoted DOCTYPE literal is
  refused.
- **`.eth` pages keep their gateways through a lost race, a cooldown and a hostile answer**: the
  verifier host no longer crashes on a 999 status or stalls on a 101, and every run certificate
  parses.

### Security

- **Every panel, bar and sheet Orivon draws over a page shares one sandboxed bridge**, and each can reach only its own
  handler, checked by frame and exact address on every call (ADR-0048).
- **A site's permissions work only from a page that committed in that site's own session**: a page
  a link or redirect reached before its tab moved, a page an app shows or a web context is `denied`.
  A grant or revoke never strands an open page; a site's handles close when its last tab goes.
- **The file picker needs a click or key press**, names the site, opens once per site at a time, and
  refuses the browser's own data, the home folder, disk roots and system folders.
- **`orivon.net` refuses to open sockets or resolve names while a system proxy applies** (T20).
- **Consent dialogs belong to the tab that asked**: shown over its window, dropped if it left, one
  at a time per site, lists capped; `app.requestGrant` does not re-ask what the person declined.
- **An fs quota holds against sparse positional writes**, an app's files sit in their own root apart
  from its code, and a widened curve list, quota or socket count asks again.
- **The verifier caps the memory one page can hold**, dials CCIP-Read at a checked address on
  port 443, validates and caps its IPNS records, checks its host's messages, and stamps shown
  pages.
- **Packaged builds turn off RunAsNode, NODE_OPTIONS and `--inspect`**, encrypt cookies and check
  `app.asar`; the address bar hides userinfo, and a `magnet:` link must parse before it leaves.

### Resolved

- **The week-0 spike**: gates 0, 1a, 1b and 2 pass; see `docs/planning/spike-verdict.md`.
- **Handle contracts**: WHATWG streams are the durable interface (ADR-0008).

### Notable reversals

- **Protocol encryption is available**: `mse.js` ships a pure-JS RC4 fallback.
- **Transferable `ArrayBuffer`s are no rescue**: renderer to main they never arrive, and
  structured clone is fast enough.
- **The telemetry metric counts `activeSec`**, not time the app was open.
- **There is no flagship app**: build step 5 ports existing desktop apps as test cases (ADR-0001).
- **Judged Web3 Score levels are in**, each naming its provider (ADR-0006).
