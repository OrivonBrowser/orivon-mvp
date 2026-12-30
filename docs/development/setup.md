# Setup

## Prerequisites

- **Node.js `>=22.19.0`.** CI runs Node 24; either works. (An older one builds Orivon, but the unit tests fail before
  22.16, whose `node:sqlite` is the first of 22 with FTS5, and a dependency asks for 22.19.)
- **git.**

That is the whole list. **No compiler, no Python, no CMake, no Visual Studio Build Tools.**
On Linux, the unit tests of the one-line installer also need `python3` or `jq`, which most desktops have, and packaging needs
`ar` ([`packaging.md`](packaging.md) section How to build).

That is not an accident, and it is worth understanding before you add a dependency: Windows and
macOS run from source as well as from the release packages, which are not signed with a bought
certificate, and a run from source needs no installer trust at all. If `npm install` ever needs
`node-gyp`, run-from-source becomes a worse wall than the certificate it was meant to avoid, and
the release runners, which package with no compiler step, stop packaging. So
**no native modules in Orivon's own dependencies** ([`CLAUDE.md`](../../CLAUDE.md) Rule 8), enforced
automatically;
see `check:natives` below.

## Install and run

```bash
git clone https://github.com/OrivonBrowser/orivon-mvp.git
cd orivon-mvp
npm ci
npm run dev
```

`npm ci` installs what `package-lock.json` says and leaves that file alone; `npm install` rewrites some of its flags,
which differ between versions of npm.

A window should appear. If it does not, read the next section on Linux, and section The `ELECTRON_RUN_AS_NODE` trap on
any system, before debugging anything else.

## No window on Ubuntu: the sandbox helper

On Ubuntu 24.04, and wherever a program may not make a user namespace, `npm start` prints this and ends with exit code 0
and no window:

```
The SUID sandbox helper binary was found, but is not configured correctly. Rather than run without sandboxing I'm aborting now.
```

Chromium then needs its sandbox helper to belong to root, which an install without `sudo` cannot do. `npm start` and
`npm run dev` print the two commands, with the full path, before they open the browser. CI runs the same two on its
Ubuntu runners:

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

Run them again after each `npm ci`, and after an `npm install` that brings another version of Electron: both put the
file back as it was. The installed `.deb` needs none of this.

## Enable the pre-commit hook, once

```bash
git config core.hooksPath .githooks
```

It blocks a commit that would put a credential into this repository. This repo is public, so a
token that reaches a commit and gets pushed is scraped within minutes, and the only correct
response is rotating it. Deleting the line does not help, because the value stays in the object
store and in every fork.

The hook is one of three layers, and none is sufficient alone: the hook runs before the commit
exists (and is bypassable with `--no-verify`), CI's `check:secrets` runs after push but before
a merge, and branch protection on `main` asks for a pull request whose `check` passed.

---

## The `ELECTRON_RUN_AS_NODE` trap

**Read this even if nothing has gone wrong yet. It is the single most expensive thing in this
repository to discover by debugging.**

If `ELECTRON_RUN_AS_NODE=1` is set anywhere in your shell environment, the Electron binary runs
as **plain Node**: no window, no renderer, no `MessagePortMain`. And it **does not fail
loudly**: the process starts, exits cleanly, prints nothing unusual. Tests hang, or pass
against nothing at all.

*(Check `~/.bashrc`: that is where it is set on the machine this project is developed on.)*

Check yours:

```bash
echo "${ELECTRON_RUN_AS_NODE:-not set}"
```

**Never launch Electron directly.** Use [`test/support/launch-electron.mjs`](../../test/support/launch-electron.mjs),
which strips the variable and verifies the launch is real. `npm run dev` and `npm run smoke` are
already safe.

Background: [`.claude/skills/orivon-electron/SKILL.md`](../../.claude/skills/orivon-electron/SKILL.md).

---

## The scripts

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app in developer mode, on a fresh profile each launch (below), building first only when something the build reads has changed. This is the one you want |
| `npm run dev -- --hot` | The same with hot reload of `src/renderer/` from a dev server, for editing a page. It starts slower and every page and popup opens slower, because the server sends each module on its own |
| `npm run build` | Builds `main`, `preload` and `renderer` into `out/` |
| `npm start` | Runs the built output, without the dev server, on your real profile, as a packaged build does |
| `node scripts/run/launch-from-source.mjs install` | Linux: adds "Orivon (source)" to the dock and the app list (below); `remove` takes it away |
| `npm run typecheck` | `tsc --noEmit`. The compiler is the primary correctness check here |
| `npm test` | Vitest, `environment: 'node'`. Unit tests only, no DOM |
| `npm run check:natives` | **Rule 8.** Fails if any dependency needs a compiler. Also runs automatically on `postinstall` |
| `npm run check:contracts` | Fails if `src/contracts/` is incomplete or references anything outside itself |
| `npm run check:secrets` | Fails if a credential is in a git-tracked file. With the hook enabled (section Enable the pre-commit hook, once) it also runs before every commit |
| `npm run smoke` | Builds, then drives the **real** shell with real clicks. Slow, and the only check that proves a window appears |

What to run before opening a pull request, and how to read `npm run smoke`:
[`CONTRIBUTING.md`](../../CONTRIBUTING.md) section Before you open a pull request.

---

## The dev profile

Every `npm run dev` launch starts on a new, empty profile in the system temp directory, as a
first run of the browser would, and deletes it when the launch ends (closing the window, or
Ctrl+C). Nothing a dev launch does reaches the profile `npm start` and a packaged build use,
and a dev launch runs beside an open Orivon instead of handing over to it. The console names
the directory at start. Other profiles the launch makes live inside it, so while one of them
is still open the directory is kept, and the next `npm run dev` deletes it.

A new profile, in `npm run dev`, `npm start` or a package, starts with the five bookmarks of the bar (`src/main/default-profile/`) and uBlock Origin
installed and pinned to the toolbar, added from the files of the packet `orivon.extensions` the build carries (`src/packages/extensions/`); only a profile Orivon has
never run on gets the bookmarks (no `history.db` or `bookmarks.json` when it starts), so removing
one is never undone and an existing profile, even one with no bookmarks, keeps what it has. `npm install`, `npm run dev` and
`npm start` fetch uBlock Origin's release file into `resources/default-profile/extensions/` (git ignores it) when
it is missing, and every build fetches it first: a build that cannot find the file fails and names `node scripts/build/fetch-bundled-extensions.mjs`, which retries.
`ORIVON_DEFAULT_PROFILE=off` starts a profile with no bookmarks and no extension a packet carries:

| `ORIVON_DEFAULT_PROFILE` | Behaviour |
|---|---|
| `on` (or unset) | A new profile gets the bookmarks and the extensions the packets carry. What `npm run dev`, `npm start` and a package do |
| `off` | No bookmarks and none of the extensions the packets carry; the packets' other integrations are added all the same. `test/support/launch-electron.mjs` sets it for every smoke and e2e launch unless a test asks otherwise |

To keep a dev profile across launches, name one: `npm run dev -- --user-data-dir=<dir>`. A
named directory is never deleted. To test on your real profile, use `npm start`.

---

## The local nodes' files

The IPFS node, the Swarm node, the Nym tunnel and Gnosis Chain's light client are WebAssembly builds pinned by
CID in a manifest, `resources/<name>/<name>.json` (`src/packages/helios/gnosis-light-client.json` for the light client the Helios package carries). `npm install`, `npm start` and the dev launch fetch each build's files from
the IPFS gateways listed in `src/packages/ipfs/integration/declaration.ts` into that folder (git ignores them), the builds side
by side, and keep a file only when its size and sha256 match the pin. A request that receives no byte for 20
seconds is dropped, so a gateway that is down costs seconds and one that keeps sending is never cut off.

When no gateway gives a build's first file, the fetch of that build stops there and prints one line: the node, the
CID, what each gateway answered, and how to provide the files by hand. The browser starts with that node off. The
failure is noted in `.fetch-failed.json` in the node's folder, and a launch within six hours with the same CID skips
the node with a line saying so; a changed CID is asked at once, and `node scripts/build/fetch-local-nodes.mjs --retry`
asks at once whatever the stamp says. To provide a build yourself, put its files in a folder and set
`ORIVON_<NAME>_DIR` (`ORIVON_IPFS_NODE_DIR`, `ORIVON_SWARM_NODE_DIR`, `ORIVON_NYM_TUNNEL_DIR`,
`ORIVON_GNOSIS_LIGHT_CLIENT_DIR`); every file is still checked. The `package:*` scripts ignore the stamp and fail
when a build's files cannot be fetched.

---

## The no-focus switch

`npm run dev`, `npm run smoke` and `npm run test:e2e` open a real Electron window without taking
OS keyboard focus, so a build or test run does not interrupt whatever you are typing in another
window. If a window flashes on screen but your cursor and keystrokes stay wherever they already
were, that is this working as intended, not a bug.

**It only ever applies to a launch's own first window.** A new window, a tab torn off into one of
its own, a tab moved to a new window, and the macOS `activate` recreation all take focus at once
regardless of the switch -- there is no "second window" case the unattended-launch switch is for.

Mechanism: `src/main/shell/window-frame.ts`'s `showWhenReady()` calls `win.showInactive()` instead
of `win.show()` when `ORIVON_WINDOW_NO_FOCUS=1` is set **and** the window is the one
`index.ts` opened at `firstOfLaunch: true` (`src/main/shell/window-options.ts`'s own doc on
`ShellWindowOptions.firstOfLaunch`). It is **never** set for a real user's own launch
(`npm start`, or a packaged build). Only:

- `npm run dev`, via `scripts/run/dev.mjs`;
- every Electron launch made through [`test/support/launch-electron.mjs`](../../test/support/launch-electron.mjs),
  which both `npm run smoke` and `npm run test:e2e` go through, so this holds even running a
  single e2e file directly (`npx vitest run --config test/vitest.e2e.config.ts test/<area>/<file>.test.ts`), bypassing the npm scripts below entirely.

`npm run smoke` and `npm run test:e2e` go a step further on Linux:
[`scripts/run/run-headless.mjs`](../../scripts/run/run-headless.mjs) runs them under a fresh virtual
display (`xvfb-run -a`) automatically, whenever `xvfb-run` is on `PATH`, so nothing appears on a
real screen at all, not even briefly. **On macOS, on Windows, or a Linux box that never installed
`xvfb-run`, they still run**, just directly, relying on the no-focus switch above instead of a
virtual display. Either way, typing a plain `npm run smoke` or `npm run test:e2e` with no wrapper
is safe to do while you are working.

Under the virtual display, `run-headless.mjs` also gives the command a D-Bus session bus of its own
(`dbus-run-session`, started inside `xvfb-run`, with
[`scripts/run/private-session-bus.conf`](../../scripts/run/private-session-bus.conf), which starts no service
on demand). A window on a virtual display can still reach the real screen over the desktop's bus: a
file picker through the desktop portal, a notification, a media control in the top bar. On a machine
someone may be at, which is anywhere but CI, that bus is the default; without `dbus-run-session` the
command gets a bus address nothing listens on instead, never the desktop's. `ORIVON_PRIVATE_BUS=0`
keeps the desktop bus for a run someone means to watch, and `ORIVON_PRIVATE_BUS=1` asks for the
private bus on CI too, refusing to run if it cannot have one. The launches pass
`--password-store=basic`, so no suite needs the desktop keyring, as on CI. The notification phase
of `test/sites/e2e-site-permissions.test.ts` runs only on a private bus.

### `npm run dev -- --hot` deliberately does not pass `--watch`

`electron-vite dev` only rebuilds the main process and the preloads when `-w`/`--watch` is
passed (confirmed in `node_modules/electron-vite/dist/cli.js`, which sets a build `watch`
config on that flag and not otherwise). `scripts/run/dev.mjs` does **not** pass it.

The flag makes the app **restart on every `src/main/` or `src/preload/` edit**, and a restart
destroys and recreates the window. `ORIVON_WINDOW_NO_FOCUS` stops that window taking the
keyboard; nothing stops it *appearing*. With an agent editing main-process files while a dev
server is running, that is a window popping back onto the owner's desktop every few seconds.
The convenience is not worth the interruption.

What this costs you, and the failure it looks like: **a main-process or preload edit does not
show up until you restart it.** The renderer still hot-reloads, so a change that
spans both halves goes half-applied: the 2026-09-15 collapsing bookmarks bar rendered as a
dead 28px band of chrome, because the renderer had hidden the row while main was still
reserving space for it. That reads as a bug in the feature. Restart before believing it.

Related: `.claude/hookify.electron-launch-headless.local.md` blocks an agent from starting any
Electron process that is not wrapped in `scripts/run/run-headless.mjs`. Starting a dev server is the
owner's action.

**An external `xvfb-run` around these commands is still harmless.** An automated run may wrap
every launch from outside, as a process-hygiene guarantee that does not depend on the code under
test; `xvfb-run -a npm run test:e2e` around a command that also wraps itself just opens a second
virtual display on top of the first.

Debugging: `echo "${ORIVON_WINDOW_NO_FOCUS:-not set}"` inside whatever launched `electron-vite` or
`test/support/launch-electron.mjs` tells you whether it is active for that run.

---

## Developer origins

A page served from your own static server on loopback (`127.0.0.1`, `[::1]` or a `localhost`
name) needs neither variable below: in every build, `npm start` and a packaged one included, its
`<link rel="orivon-manifest">` hint raises the consent prompt, and the origin is granted without
being installed (`src/main/install/grant-without-install.ts`). The grants last the session.

Three environment variables, all off unless you set them. `npm run dev` sets the first; nothing
sets the other two for you.

| Variable | What it turns on |
|---|---|
| `ORIVON_DEV_ORIGINS=1` | Developer mode (`src/main/dev/dev-mode.ts`): a `.eth` name from the file below may be granted capabilities **without being installed**, over `http:` only, and Inspect Element appears in the context menu. A loopback origin or such a `.eth` name that serves a readable `/.well-known/orivon-ddoc.json` is marked DDOC, so Website Level 2, since a local address has no domain record to anchor its tree; the Web3 Score page says it is marked only because of developer mode (`src/main/dev/local-ddoc.ts`, `ADR-0029`). It is also the master switch for the two rows below. `src/main/index.ts` additionally turns off Chromium's HTTP cache for the whole session (`src/main/shell/dev-switches.ts`), so a code change to how a `.eth` response is served is never masked by a stale disk-cached response across a restart -- `npm start` keeps a real browser's caching |
| `ORIVON_ETH_NAMES_FILE=<path>` | A JSON file of `{"name.eth": port}` (a name may carry several labels, such as `thelounge.orivonstack.eth`) that `src/main/dev/eth-resolver.ts` reads and `src/main/verifier/` turns into Chromium DNS overrides, ahead of every other `.eth` name, so `http://name.eth` reaches `127.0.0.1:<port>`; typing such a name in the address bar opens it over `http:`. Ignored unless `ORIVON_DEV_ORIGINS=1` is also set. `orivon-ports`' `orivon-port names` writes this file, and its `serve` and `run` rewrite it from every recipe on each start; nothing points the shell at it for you, and the shell reads it once, at its own startup |
| `ORIVON_SCORE_LEVELS_FILE=<path>` | A JSON file of `{"https://origin": {"website": 1-4, "delivery": 1-3}}` that `src/main/dev/score-levels.ts` reads: forces the Web3 Score shield's displayed Website level and/or Delivery level for that origin, for previewing Level 3/4 before a real Web3 Score provider or peer-to-peer fetching exist (`ADR-0006`, `ADR-0037`). Either field may be omitted. Ignored unless `ORIVON_DEV_ORIGINS=1` is also set; a bad entry is dropped and logged, never thrown. Every accepted override is logged loudly on startup, the same way the names file above is |

A name in that file is also declared a **secure context**, which is not cosmetic. Its origin is
plain `http:` on a non-loopback host, and Chromium judges trustworthiness by the origin, not by
where the name resolves -- so without that declaration the page loses `crypto.subtle`,
`crypto.randomUUID`, service workers and `navigator.clipboard` outright, while the identical
bundle at `127.0.0.1` keeps all four because loopback is exempt by host. Only names the resolver
also mapped are declared, so a malformed entry is dropped from both.

This is a development convenience layered over the capability boundary, never part of it. An
installed app needs none of it: its origin is really `https:` (`ADR-0007`).

---

## `.eth` names and the light client

Every other `.eth` name is served by the verifier (`ADR-0030`): a utility process that proves the
name with an Ethereum light client and checks every IPFS block it serves. The light client starts
once the first page has loaded and contacts the servers `src/packages/helios/integration/endpoints.ts` lists;
Settings shows what it is doing.

| Variable | What it does |
|---|---|
| `ORIVON_ETH_LIGHT_CLIENT=on` | Read by the test launcher only (`test/support/launch-env.mjs`): a smoke or e2e launch starts with the Helios package's rows off, so the run contacts no Ethereum server and every real `.eth` name fails closed, unless a test passes `on`. A normal run reads nothing of it: the light client is switched in its row of the Helios package |
| `ORIVON_TEST_ROWS_OFF` | A test build only: packages (`orivon.<name>`), or one type of a package's rows (`orivon.<name>/<type>`, and `<type>:<row>` for a load row), whose rows a start turns off. `test/support/launch-electron.mjs` gives every smoke and e2e launch the Ethereum light client's rows and the IPFS node's (its node and the row that reads it, so no real node starts and a fixture address is answered by the gateways at once); `ORIVON_ETH_LIGHT_CLIENT=on` and `ORIVON_TEST_REAL_IPFS_NODE=on` leave them on, and a spec that stands a node in with `ORIVON_TEST_IPFS_NODE` leaves the IPFS node on |
| `ORIVON_UPDATE_CHECK=off` | Stops the daily look for a newer release (on by default), so the run asks GitHub nothing. `test/support/launch-electron.mjs` sets it for every smoke and e2e launch unless a test asks otherwise |
| `ORIVON_SECURE_DNS=off` | Replaces the default secure DNS (Quad9, with this computer's DNS as the fallback) with off, so the run asks no DNS provider; a profile that names its own choice keeps it. Set for every smoke and e2e launch like the one above |
| `ORIVON_VERIFIER_LOG=1`, `ORIVON_DECODER_HOST_LOG=1` | Writes everything that host prints to the browser's log, where it is otherwise held to 60 lines a minute and a line printed again and again written once with a count. Read when the browser starts (`src/main/diagnostics/README.md`) |
| `ORIVON_LIVE_ETH=1` | Runs `src/packages/helios/integration/light-client/tests/live-ens.test.ts`, which resolves real names through the light client against mainnet, and `src/packages/helios/integration/tests/live-default-servers.test.ts`, which asks each default execution server to resolve on Quad9, to say it is mainnet and to prove an account with no key (`--reporter=verbose` shows each server's line). Skipped otherwise |
| `ORIVON_OG_LIVE=1` | Runs `src/packages/og/e2e/e2e-og-domains-live.test.ts`, which opens real `.og` names in a tab through the light client, the default Ethereum servers and the IPFS network, and prints what each tab showed and how long it took. Run it after `node scripts/build/build-e2e.mjs`, through `node scripts/run/run-headless.mjs`; it skips, and exits 0, without the variable |
| `ORIVON_TEST_ETH_FIXTURES`, `ORIVON_TEST_DOH` | Test builds only (`npm run test:e2e` builds one): `.eth` names mapped to content with no light client, and the DNS-over-HTTPS endpoint to fetch it from (the IPFS reader's gateways are remapped by `ORIVON_TEST_INTEGRATION_SERVERS`). A name maps to its contenthash as a string (`"a.eth": "ipfs://<cid>"`), or to an object of its records: `contenthash` and the text keys `content.ipfs`, `content.bzz`, `content.arw`, `content.magnet`, `content.https`, `content.http`, `content.ddoc` and `url`, each in the form an ENS text record has it. A malformed entry fails the launch. An ordinary build contains none of this (`npm run check:dev-grant-absent`) |
| `ORIVON_TEST_ETH_PROVEN_BLOCK=<n>` | Test builds only: the fixture node's `eth_getCode` and `eth_getStorageAt` answers read as proven at block `n` (a whole number of at most 15 digits), so a spec can have a contract rated by its code with no light client. Needs the fixture node (`ORIVON_TEST_ETH_RPC`), whose answers it marks, and changes no other method or network. An ordinary build contains none of this (`npm run check:dev-grant-absent`) |
| `ORIVON_TEST_NODE_RPC=<json>` | Test builds only: a JSON object of module codes, each with the loopback origin of a JSON-RPC node (or `{"endpoint", "provenBlock"}`), that answers every call of the code before any row of the person's, so a suite serves a chain with no light client and no row. `test/support/launch-electron.mjs` builds it from `ORIVON_TEST_ETH_RPC` (a bare origin for mainnet, `<network>=<origin>` for another) and `ORIVON_TEST_ETH_PROVEN_BLOCK` when a suite sets neither it nor a value of its own. Needs `ORIVON_TEST_ETH_FIXTURES` too. An ordinary build contains none of this |
| `ORIVON_TEST_NAMES_IN_PLACE_OF=<row id>` | Test builds only: the registry row (`<origin>#<declaration id>`) whose turn in a group of name resolvers the names of `ORIVON_TEST_ETH_FIXTURES` take, as the resolver the build ships for the group would answer them; a row above it answers first and a row below it is never asked for a name the suite maps. Unset, they take the turn of the group's last row. |
| `ORIVON_TEST_RECORD_URLS_ON_LOOPBACK=1` | Test builds only: a `content.https` or `content.http` record may name a server on this computer, so a suite can serve it from a fixture. Needs `ORIVON_TEST_ETH_FIXTURES` too. An ordinary build contains none of this |
| `ORIVON_TEST_INTEGRATION_VALUES=<json>` | Test builds only: a JSON object of values lent to an integration's page by the package's name, read through `orivonIntegration.testValue`. The Helios package's (`orivon.helios`) holds `beaconApis` (loopback origins asked for a fresh Ethereum checkpoint in place of Orivon's), `shippedCheckpointAgeDays` and `gnosisClockMs`: the instant, in milliseconds since 1970, that Gnosis Chain's light client reads as the time, and the checkpoint it is handed ages by it too, so a suite can replay answers recorded from the chain (`src/packages/helios/e2e/e2e-gnosis-net-lying-server.test.ts`) while every check that compares against the time is still made. Needs `ORIVON_TEST_ETH_FIXTURES` too |
| `ORIVON_TEST_IPFS_NODE`, `ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS` | Test builds only: an endpoint the host reads IPFS from as it does from Orivon's own node (always ready, no process started; the IPFS package reads it, `src/packages/ipfs/main/test-seam.ts`), and the wait before a block it could not give is asked for again, in place of the real node's 32 s. Needs `ORIVON_TEST_ETH_FIXTURES` too |
| `ORIVON_TEST_DEFAULT_BROWSER=can-set\|default\|declined` | Test builds only: stands a recording host in for the operating system's default-browser calls, so Settings and the default-browser question can be driven with nothing reaching the machine (`src/main/os/default-browser-test-seam.ts`). An ordinary build contains none of this |
| `ORIVON_TEST_UPDATE_RELEASE=<tag>` | Test builds only: stands a release of that tag in for GitHub's answer to the update check, and exposes `__orivonDevUpdateCheckNow()` to run one look although `ORIVON_UPDATE_CHECK=off`, so the notice that tells the person of a newer release can be driven with nothing reaching GitHub (`src/main/self-update/update-test-seam.ts`) |
| `ORIVON_TEST_LOCAL_POINTER=1` | Test builds only: treats the pointer's screen position as unknown, as on a native Wayland session, so a tab drag is the browser's own drag and drop on a virtual X display (`src/main/shell/local-pointer.ts`). An ordinary build contains none of this |
| `ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN=1` | Test builds only: opens the window with Electron's `enableLargerThanScreen`, so on macOS a window can be taller than the display's visible frame, as it already can on Windows and Linux (`src/main/shell/window-frame.ts`). `launchElectron` sets it on macOS, because a runner's display is 768 high and a window asked for 800 would otherwise be cut to about 737; `=0` in a launch's `env` keeps the real cap. An ordinary build contains none of this |

Each release ships a checkpoint for the light client, and one for each test network behind Settings, Developer
(`node scripts/data/refresh-eth-checkpoint.mjs --network sepolia --write`, and `--network hoodi`; they write
`src/packages/helios/integration/sepolia-checkpoint.json` and `hoodi-checkpoint.json`, and the browser asks the same servers,
`TESTNET_ENDPOINTS`). The Ethereum package's page asks those servers for an agreed fresh checkpoint each time a test network's light client starts or starts again, because Sepolia's consensus server bootstraps only a checkpoint finalized minutes ago; the shipped file is
the fallback, and one over 14 days old with no fresh one at hand leaves that network `unavailable`, with the reason. `node scripts/data/refresh-eth-checkpoint.mjs --write`
refreshes it and refuses unless two beacon APIs agree on the block at the first slot of the newest finalized epoch whose bootstrap the light client's consensus server serves (publicnode, or the API `--consensus <url>` names); the scheduled workflow
`.github/workflows/refresh-eth-checkpoint.yml` runs it every Monday and Thursday and opens a pull request
when the file changed. The Release workflow refuses a checkpoint over 7 days old. An install keeps a newer
one of its own after every sync, and refuses any checkpoint older than 14 days. When the release's and the stored
one are both past that, the app asks the two beacon servers in `DEFAULT_ENDPOINTS.checkpointBeaconApis` (the same two
this script asks) for a finalized header when the verifier host starts, and keeps it if they agree
([`ADR-0092`](../decisions/ADR-0092-when-no-checkpoint-is-recent-enough-two-beacon-servers-that-agree-supply-one.md)),
the same way when the light client reports that the beacon server has no bootstrap for the checkpoint it started
from ([`ADR-0098`](../decisions/ADR-0098-a-checkpoint-is-the-first-block-of-a-finalized-epoch-that-the-consensus-server-bootstraps.md)).
The script and `src/packages/helios/integration/checkpoint-fetch.ts` hold the same rule, and a unit test compares them.

---

## Profiling a start

Every start records its own timeline as the `[orivon][startup]` line (`docs/features.md`, Start-up timing). When the marks
do not say what a stretch between two of them was spent on, a CPU profile of the main process does. It works on any
build, a package included, and costs nothing unless asked for:

| Variable | What it does |
|---|---|
| `ORIVON_STARTUP_PROFILE=<file>` | Runs V8's sampling profiler (every 250 us, through `node:inspector`) on the main process from the first statement of `src/main/start.ts`, and writes a `.cpuprofile` (Chrome DevTools' format) to that file when the start-up line prints, or after 20 s if it never does. A failure is one `[orivon][startup-profile]` line in the log and the start goes on. A profiled start is slower than an unprofiled one: read its profile, not its times. The file holds function names and the paths of Orivon's own files (which include the home folder's name), and goes nowhere but the file asked for |

```bash
ORIVON_STARTUP_PROFILE=/tmp/start.cpuprofile ./Orivon          # or any package, or `npm start`
node scripts/qa/startup-profile-summary.mjs /tmp/start.cpuprofile  # the whole profile
node scripts/qa/startup-profile-summary.mjs /tmp/start.cpuprofile --from-ms 900 --to-ms 1500
```

`--from-ms` and `--to-ms` are on the start-up line's clock, milliseconds since the system created the process, so the marks of
the same launch (`afterWindowDone` to `storesLoaded`, say) bound the window directly. The summary lists the functions that
ran longest by themselves and with what they called, with their file and line, and the files and packages that spent the
time; `(idle)` is the event loop waiting, not working. The profile also opens in DevTools (Performance, Load profile)
and in speedscope. `scripts/qa/first-start-probe.mjs --profile <folder>` asks each counted launch of a package for one
(`scripts/ci/README.md` section Timing a start), and the Release and Cross-OS runs keep one per system.

---

## The welcome screen

A launch can open on a full-window welcome screen ("The browser Web3 deserves.", an "Enter
Orivon" button) over the dashboard; clicking through reveals the dashboard. `ORIVON_INTRO`
picks when, and an unset variable means `once`.

| `ORIVON_INTRO` | Behaviour |
|---|---|
| `once` | Shows until the person has clicked through, then never again for that profile: the click writes `<userData>/intro.json`. What `npm start` and a packaged build do |
| `always` | Shows on every launch, and never writes `intro.json`, so a launch on a profile that has passed it still shows it. What `npm run dev` does, which matters only on a profile named with `--user-data-dir`: its own fresh one has not passed it |
| `off` | Never shows. `test/support/launch-electron.mjs` sets it for every smoke and e2e launch unless a test asks otherwise |

Any other value is treated as `once`, with a line on the console.

`npm run dev -- --skip-intro` sets `off` for that launch. `npm run dev --skip-intro` does the same
today, but npm warns that it will stop working, so use the first form. An `ORIVON_INTRO` already
in the environment is used as it stands, and the flag beats it. To see the `once` showing again
on a profile that has passed it, delete `intro.json` from the profile directory.

While telemetry is undecided (`ORIVON_TELEMETRY=on` in development), "Enter Orivon" opens the telemetry popup over
the blurred browser before it lets the person in; when only a changed notice is due, on a screen already seen, the
popup shows alone.

---

## Starting a window from the dock or the taskbar

A second start of a running browser opens a new window (no address, or `--new-window`) or a private session
(`--new-private-window`); an address opens in the window in use. The installed `.deb`'s icon menu carries both
as actions.

On Linux, `node scripts/run/launch-from-source.mjs install` gives a run from source the same: an "Orivon (source)" entry
(`~/.local/share/applications/orivon-source.desktop`) with New Window and New Private Window. Its start builds, as
`npm start` does, only when nothing runs this checkout's Electron (any profile or private session); with one open,
a click reaches it at once and `out/` is never rebuilt under it. Once the entry is installed, Settings > Default browser can make that run from source
the default browser. `remove` deletes the entry. Never name an entry of your own `orivon.desktop`: in
`~/.local/share/applications` it hides the installed package's entry, its actions and its default-browser choice.

A run from source and an installed package are two programs (ADR-0057). A run from source keeps its data in
`<appData>/orivon-source` (`~/.config/orivon-source` on Linux) with a lock of its own, names its windows
`orivon-source` and titles them "Orivon (source)", so the dock shows it under its own warm-coloured icon beside the
package's "Orivon Browser". `npm start` and the entry's own start rewrite an installed entry that an older checkout
wrote. A start with `--user-data-dir` uses that directory instead. To give a run from source the data of the package's
profile, copy or move `~/.config/orivon` to `~/.config/orivon-source` while neither runs: both binaries store it alike. On Windows and macOS a run from source never
registers as the default browser, and on Windows its taskbar button has an identity of its own
(`com.orivonstack.orivon.source`).

---

## Platform notes

**Every GitHub release packages all three systems** ([`packaging.md`](packaging.md)): a deb and
an AppImage, an NSIS installer, and a dmg each for Apple silicon and Intel. On Linux `deb` is the
primary artefact, because only a `.desktop` file registered by an
installed package can become the default browser (`xdg-mime`, or `xdg-settings` for the same two
schemes), and the success metric is
measured in daily-driver hours.

**Windows and macOS are also supported via run-from-source.** Those users count toward
the metric and their telemetry must work identically. Two constraints follow, and neither is
optional:

1. No native modules in Orivon's own dependencies (above).
2. **No platform-specific paths.** All storage goes through `app.getPath('userData')`, never a
   hardcoded XDG path ([`ADR-0003`](../decisions/ADR-0003-local-first-storage.md)). A hookify
   rule warns on hardcoded storage paths.

**`safeStorage` differs per platform:** Keychain on macOS, DPAPI on Windows, and on Linux it
needs an available keyring, and `isEncryptionAvailable()` returns false otherwise. A documented
fallback is required, and the seed must never be silently written in plaintext. Test it with:

```bash
npm run dev -- --password-store=basic
```

---

## Editor

Nothing is required. TypeScript is the only language ([`ADR-0002`](../decisions/ADR-0002-capability-api-is-the-durable-asset.md)),
`tsconfig.json` is strict, and any editor with a TypeScript server will do. `.vscode/` and
`.idea/` are git-ignored, so bring your own.
