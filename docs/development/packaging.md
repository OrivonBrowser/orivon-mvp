# Packaging

Orivon is packaged for three systems by [`electron-builder`](https://www.electron.build) from
[`electron-builder.yml`](../../electron-builder.yml) at the repo root:

| System | Package | Signed |
|---|---|---|
| Linux (x64) | `orivon_<version>_amd64.deb` and `Orivon-<version>-x86_64.AppImage` | no (Linux packages are not) |
| Windows (x64) | `Orivon-Setup.exe`, a small program that downloads the installer and starts it, once it is committed (section The Windows setup program) | no: SmartScreen warns on first run; what it downloads is checked against a signed list |
| Windows (x64) | `Orivon-Setup-<version>-x64.exe`, an NSIS installer (the offline installer) | no: SmartScreen warns on first run |
| Windows (x64), Microsoft Store | `Orivon-Store-<version>-x64.appx` | no: the Store signs it after upload (section The Microsoft Store package) |
| macOS | `Orivon-<version>-arm64.dmg` (Apple silicon) and `Orivon-<version>-x64.dmg` (Intel) | yes on a release: Developer ID and notarized (ad hoc in a pull request's build and in `npm run package:mac`) |

The three systems are equal, and Linux is supported on X11 and Wayland both. Each GitHub release
builds all of them and attaches them to itself (section Releases), except the Store package, which
the workflow submits to Partner Center instead (section The Microsoft Store package). No Windows certificate is bought, so Windows does not trust the
installer out of the box (section Windows and macOS). Running from source stays supported on every system ([`setup.md`](setup.md)); its users
and the package users count the same, and their telemetry works identically.

> **Status.** CI builds every package on its own system, installs or mounts it, and launches it
> until the shell page renders (section Releases). **Not yet checked against a real build:** the
> desktop-entry contents, the `MimeType=`/`Categories=` composition, and the `xdg-settings`
> registration flow. section Known gaps lists what is and is not confirmed.

## `deb` is the primary artefact

Not a coin flip between two equally good options. The success metric is measured in
daily-driver hours, and only an **installed package**
can put a `.desktop` file where `xdg-settings` looks for it. `xdg-settings
set default-web-browser` walks `/usr/share/applications/`, not the filesystem in general, and a
bare AppImage never places anything there on its own, and electron-builder's own docs say plainly
that since electron-builder 21, AppImages do not automatically create desktop files, associate
file types, or register with the application menu.

So:
- **`deb`** is what makes "set Orivon as your default browser" reachable at all.
- **`AppImage`** is for trying Orivon without installing anything. It still carries the same
  `.desktop` metadata internally (electron-builder generates one for every Linux target from the
  shared `linux:` config), but nothing copies it into `~/.local/share/applications/` for you. The
  one-line installer (the Linux one-line install paragraph of section Windows and macOS) does that from outside the app, without sudo; a
  first-run "install desktop entry" flow inside the running app is not built.

The `.deb` also carries what lets the browser install its own updates without a password:
`/opt/Orivon/resources/orivon-install-update`, the public key it checks them with, and the polkit
action in `/usr/share/polkit-1/actions/` that lets the person at the computer run it
([`src/main/self-update/install/`](../../src/main/self-update/install/README.md)). They are `deb.fpm`
entries, so no other package has them.

## How to build

`electron-builder` (`^26.15.3`) is a `devDependency` of this repository; run `npm install` and
it's there.

```bash
npm run package:linux   # on Linux
npm run package:win     # on Windows
npm run package:mac     # on macOS: both architectures
```

The `.deb` needs `ar`, which a plain Ubuntu does not have (`sudo apt install binutils`): without it the AppImage is made and
the `.deb` then fails with `Need executable 'ar'`.

Each first runs `node scripts/build/fetch-bundled-extensions.mjs --required`, which downloads the extensions a new profile starts with
(uBlock Origin, pinned to a release and its sha256 in `resources/default-profile/bundled-extensions.json`) and fails the
package when one cannot be fetched or does not match, and unpacks it into a folder beside it, so a release never ships
without them. `electron-builder.yml` copies `resources/default-profile/` into the package's resources folder, the unpacked
folders and their records and not the `.crx` files: the installer writes the extension's files, and a first start writes none. Each then runs the ordinary build (`scripts/build/build-ordinary.mjs`: `out/main`, `out/preload`,
`out/renderer`, with the developer-only grant path stripped), then `electron-builder` for that
system with `--publish never`. `electron-builder` does not build the app itself: it packages
whatever is in `out/`. Build each system on that system: a Windows installer can be built
elsewhere only through Wine, and a dmg only on macOS. Output lands in `release/` (gitignored).

To check a package starts, launch it on a throwaway profile:

```bash
node scripts/run/run-headless.mjs node scripts/release/smoke-packaged.mjs release/linux-unpacked/orivon
```

It passes once the shell page has rendered from inside `app.asar`, and prints the app's output
when it does not.

To time how long a package takes to show the browser, `scripts/qa/first-start-probe.mjs` launches it the same way and
measures a first start and a next start; the release workflow runs it on each package, and
[`scripts/ci/README.md`](../../scripts/ci/README.md) section Timing a start says how to read the numbers and to time
a published release beside them.

## Releases

[`.github/workflows/release.yml`](../../.github/workflows/release.yml) builds the packages.

1. Tag the release `v<semver>` (`v0.1.0`, `v0.2.0-beta.1`) and publish it on GitHub, as a release
   or a pre-release. A saved draft builds nothing until it is published.
2. The workflow sets each package's version from the tag (`package.json` stays `0.0.0` in git),
   builds on `ubuntu-latest`, `windows-latest` and `macos-latest`, then installs the deb and runs
   the AppImage, installs the Windows installer silently, and mounts each dmg, checking its
   signature, and launches each one with `scripts/release/smoke-packaged.mjs`. The Windows leg also installs
   the Store package and launches it (section The Microsoft Store package). The Mac leg runs on Apple silicon, where the
   Intel package is translated and starts several times slower, so the `intel-mac` job installs and launches that package
   on an Intel Mac too, at the ordinary limits, and times its start.
3. When every system passes, a separate job attaches the packages to the release and writes its
   description (section Release notes). If one system fails, nothing is attached: re-run the failed
   job from the Actions tab, and the attach job follows. Re-running replaces assets of the same name.
   After it, two jobs offer the release to the places people install from: `store` (section The Microsoft
   Store package) and `aur` (section The Arch User Repository). `winget` (section winget) runs by hand only. Each
   writes a warning and succeeds while the secret it needs is empty, so a release is never red for a
   route that is not set up yet.
4. Before any of that, the `preflight` job ([`scripts/release/release-preflight.mjs`](../../scripts/release/release-preflight.mjs))
   refuses, in seconds and naming every reason, a tag that is not `v<semver>` and an `.eth` light-client checkpoint
   (`src/packages/helios/integration/mainnet-checkpoint.json`) over 7 days old (`MAX_CHECKPOINT_AGE_DAYS` in the workflow): the app
   rejects one over 14, and an install of a release past that has to fetch a fresh one from two beacon servers, which
   it cannot when they are unreachable or disagree. `refresh-eth-checkpoint.yml` proposes a fresh one twice a week;
   merge it before tagging ([`release-checklist.md`](release-checklist.md)). It also warns when `CHANGELOG.md` has no
   section for the version. `node scripts/release/release-preflight.mjs --tag v0.1.0` on `main` says the same before
   publishing. A re-run cannot fix a release it refused, since the tag stays on the same commit: fix `main`, then
   take the release back to a draft and publish it again on a tag at the new `main`, which starts a new run:
   `gh release edit <tag> --draft`, then `gh release edit <tag> --tag <new tag> --target main --draft=false`
   (to keep the same tag name, delete the tag first: `git push origin :refs/tags/<tag>`).

The Windows leg also attaches `packaging/windows-setup/Orivon-Setup.exe` unchanged, after checking it against its
`.sha256` (it says so in a notice and adds nothing while the file is not committed), so it is in the release, in
`ipfs.json` and in the release's IPFS folder. winget, the one-line installer and the browser's own updater keep using
the versioned installer. The standing `windows-setup` release (section The Windows setup program) is published by hand
and builds nothing: the workflow skips it.

A pull request that changes `electron-builder.yml`, `build/`, `scripts/release/smoke-packaged.mjs`, the start probe or the
workflow runs the same build and launch, and keeps the packages for seven days as workflow
artifacts instead of attaching them (the Store package, 30 days, in every run). Actions > Release > Run workflow does the same on demand.

The job that writes to the release only downloads the packages (the artifacts named `orivon-*`) and the description
the `notes` job made, and uploads them. The jobs that run `npm ci`, Kubo or the repository's own scripts hold a read-only
token, so no dependency's install script can alter a release.

**Offering a published release again.** Actions > Release > Run workflow takes an optional `tag`. With one, the run builds
nothing and runs only `winget`, `store` and `aur` for that already published release: the way to offer a release that was
published before a secret existed. The `store` job takes the package from the newest Release run of that tag, which
GitHub keeps for 30 days; past that the package is built again by re-running the release's run, or uploaded by hand.
Re-running only a failed job of the release's own run works too, within the same 30 days.

### Tagged packages

A release carries the plain packages only. A package tagged for an app is a copy of the release's Windows installer or
AppImage renamed for one entry of [`resources/flavours.json`](../../resources/flavours.json):
`Orivon-Setup-<version>-x64.<id>.exe` or `Orivon-<version>-x86_64.<id>.AppImage`. It is the same bytes under another name,
made outside the release workflow when one is wanted, and it is not attached to the release or added to its `ipfs.json`.
The workflow's `flavours` job fails the release if an entry's `app` is not the `domain` in `apps/<port>/orivon.json` of the
ports repository's `main`, since the allowlist ships in every package. The deb, the dmg, the Store package and winget carry
no tag.

What a tag does is in [`ADR-0093`](../decisions/ADR-0093-an-installer-file-name-or-switch-selects-an-apps-first-run-presets-from-an-allowlist.md). The Windows
installer writes the name of the file it was started from to `installer-name.txt` beside the program (`build/installer.nsh`,
removed on uninstall) and the app reads it on its first run; the AppImage's name is read from `$APPIMAGE`; the macOS script takes
the id as an argument (`curl ... | bash -s <id>`) and passes `--orivon-flavour=<id>` to the first launch it starts. Adding an app
is a line in the file, an app that opens by name from its port, and the id never reused.

### On IPFS

Every release is also one folder on IPFS. Its `ipfs://<cid>` is in the release's description,
under "On IPFS", which the workflow writes, and in the `ipfs.json` attached to it:

```json
{ "cid": "bafy...", "add": "ipfs add -r --cid-version=1 ...", "files": [{ "name": "orivon_0.1.0_amd64.deb", "sha256": "..." }] }
```

- **The workflow** computes the CID with [`scripts/hosting/pin-releases.sh`](../../scripts/hosting/pin-releases.sh)
  `manifest`, using Kubo at a pinned version and checksum, in a job with a read-only token. It
  only hashes: nothing is uploaded to IPFS from CI.
- **A pinning node** runs `pin-releases.sh sync` on a timer. It reads the public releases list,
  downloads the files of the newest three releases and of the newest full release, checks each against its SHA-256, adds them
  with the same flags, and refuses a release whose files add up to any other CID. An add that
  does not finish (Kubo's client gives up, the connection drops) proves nothing about the files:
  the release is tried again on the next run, and a pin Kubo makes meanwhile is kept. It pins what
  it keeps as `orivon-release-<tag>` and unpins the older releases it pinned; a pin without that
  name is never touched. With `LATEST_KEY` set it also points that IPNS key at the newest full release
  it keeps (a release not marked pre-release on GitHub; the newest release when it keeps none), so one
  `ipns://` address, and a `.eth` name whose contenthash is that address, always opens the newest full
  release, the one the update check offers; each release's own CID stays in its description. That address opens
  the release's files, the same blocks, plus an `index.html` that starts the download of the
  package for the visitor's system (`Orivon-Setup.exe` on Windows when the release has it, else the
  versioned installer, the Apple silicon or Intel `.dmg` on
  macOS, the `.deb` on Linux) and lists every file; on a phone, an unknown system or without
  JavaScript it is only the list. The page asks search engines not to index it. Each file is also
  there under its name with `latest` in place of the version (`Orivon-Setup-latest-x64.exe`,
  `Orivon-latest-arm64.dmg`, `orivon_latest_amd64.deb`, and so on), the same blocks again, so a link
  to it opens the newest full release whatever its version; the page lists only the real names. The
  release's `ipfs.json` is there too, with the SHA-256 of each file and the release's CID, and so
  are `orivon-update.json` and `orivon-update.json.sig` when the release is signed (section Signed
  updates). `orivon-setup.txt` is there too when the release carries it. The pinner downloads all three on every
  run, so the name moves once more when a release is signed after it was pinned, and leaves a list out,
  saying so in its log, when its hashes are not those of `ipfs.json` or a file is over 64 KiB. The
  pinner composes that folder in the node's MFS and pins it as `orivon-latest-release`, so its
  CID differs from the release's.
- **Anyone can pin a release too.** The CID depends only on the files and the flags in
  `pin-releases.sh`, so `pin-releases.sh sync` (or `ipfs add` with those flags) on any Kubo node
  reproduces it. Changing the flags changes every CID from the next release on.
- **An additional pinning service** can hold the same releases: `scripts/hosting/pin-extra.mjs` pins the CIDs
  of the newest releases, and any `name=cid` lines in a file passed with `--extra`, on a service that
  speaks the IPFS Pinning Service API. It reads `PINNING_ENDPOINT` and `PINNING_TOKEN` from the
  environment and only adds what is missing; `--prune` also removes pins under the `orivon-` prefix
  that are no longer listed.

The Orivon node runs it from a systemd timer every 15 minutes:

```ini
# orivon-release-pinner.service
[Service]
Type=oneshot
User=<a user that can reach the Kubo API>
# The downloads and the refused list; the script takes no folder another user owns.
StateDirectory=orivon-release-pinner
Environment=IPFS_API=/ip4/127.0.0.1/tcp/5001 KEEP=3 LATEST_KEY=latest-release
ExecStart=/path/to/pin-releases.sh sync

# orivon-release-pinner.timer
[Timer]
OnBootSec=5min
OnUnitActiveSec=15min

[Install]
WantedBy=timers.target
```

`journalctl -u orivon-release-pinner` shows each run: a line per release pinned, refused or
unpinned, and each move of the latest key. `ipfs key gen --type=ed25519 latest-release` creates the key
once. A refused release is not downloaded again until its `ipfs.json` names another CID.

**Filebase holds the live versions only.** `scripts/hosting/filebase-sync.mjs`, run from a timer on the pinning
node, pins on Filebase the version each IPNS key of the node's Kubo points at (the newest full release is
among them, through the `latest-release` key's start page), the CIDs in a keep file, and the live pins
of the DecentraWiki relay, and unpins everything else once it is two hours old: the version a key
moved past, the per-file pins a folder upload leaves behind, the releases that are no longer the newest.
Removal stops for a run when a key cannot be read or most of the keys seen last time are gone, and a
version that fails to add is tried again after an hour, then two, up to a day. Filebase refuses a file
or a block holding phrases a phishing page uses ("Authentication is required", "password to continue",
and others it does not list) with an empty 403 on an upload, and never finishes pinning such a block by CID, so the
script imports a CAR, which it does not filter; only a version over 300 MB goes by CID. Do not run
`pin-extra.mjs` against the account this script prunes: it would pin the older releases again. The
settings are in the script's header and the unit is:

```ini
# orivon-filebase-sync.service
[Service]
Type=oneshot
EnvironmentFile=/etc/orivon-filebase-sync/secrets.env   # FILEBASE_KEY=<IPFS RPC key>, root 0600
Environment=KEEP_FILE=/etc/orivon-filebase-sync/keep.txt PROTECT_FILE=/var/lib/decentrawiki-relay/pins.jsonl
Environment=STATE_FILE=/var/lib/orivon-filebase-sync/state.json SUMMARY_LOG=<the node's summary file>
StateDirectory=orivon-filebase-sync
ExecStart=/usr/local/bin/node /path/to/filebase-sync.mjs

# orivon-filebase-sync.timer: OnBootSec=10min, OnUnitActiveSec=30min
```

It runs as root because the relay's state directory is private to the relay's user.

#### Orivon's sites on Swarm

`scripts/hosting/swarm-feeds.mjs` publishes each of Orivon's own sites to a Swarm sequence feed and keeps the feed
current. It runs on a machine that runs a [Bee](https://docs.ethswarm.org) node and can reach the pinning
node's Kubo RPC, directly or over ssh. The pinning node keeps the IPNS keys, stays the trigger (a key that
moves to a new CID is a new version) and keeps its own copy of every site. A run reads the names file (one
line per site: the IPNS key's name, then the ENS names it serves), and for each site that moved uploads the
version to Bee and appends an update to the site's feed. The feed's owner is one secp256k1 key that never
holds funds; Bee's wallet pays. `swarm-feeds.mjs list` prints each site's `bzz://` feed manifest, the address an
ENS name's contenthash points at, and it does not change when a version does. It prints each site's **Score id**
too: the Web3 Score identifier of the version in the Swarm reference column, `cid:` and the CIDv1 of that reference
(codec swarm-manifest, keccak-256 multihash), so it always starts `cid:bah5acgza`. It is the id to add to the site's
Web3 Score evaluation, and it changes with each version, as the reference does; a site with no version uploaded yet
shows `-`.

Postage is two **immutable** batches, because an immutable batch refuses a chunk it has no room for instead of
overwriting an older one, so what was published stays readable until the batch expires:

| Batch | Holds | Policy |
|---|---|---|
| Pointers (`POINTER_DEPTH` 18) | One small update per version, and the feed manifests | Never replaced: it is bought for `POINTER_TTL_TARGET_DAYS` (240) and topped up when under `POINTER_TTL_MIN_DAYS` (120). At `POINTER_DILUTE_AT` (0.75) fill its depth grows by one, then it is topped up again, since dilution halves the time left. Fill is the fullest bucket's share of its slots, only 4 at depth 18, so a lower threshold dilutes after a few hundred chunks; a bucket that does fill only refuses an upload, which dilutes the batch and retries |
| Content (`CONTENT_DEPTH` 22) | The site versions | Bought for `CONTENT_TTL_TARGET_DAYS` (35), topped up under `CONTENT_TTL_MIN_DAYS` (21), and replaced at `ROTATE_AT` (0.75) fill or when Bee answers 402 to an upload: every site's current version is uploaded again into the new batch, and the old batch is never topped up, so old versions leave the network when it expires |

A role with no batch in the state, or whose batch Bee no longer knows (expired), first takes up a batch the node
already holds under the role's label (`orivon-pointers`, `orivon-content`; the job buys under the same labels) that is
immutable, usable and not expired, and for content not at the rotation fill, the longest-lived if there are several;
it buys only when there is none. A batch bought by hand under the label is used as it is, and a lost `state.json`
buys nothing twice. A pointer batch that is new to the state is filled again from `socs.jsonl`, the journal of every
signed update, so the feeds read as before. Sites are
handled one at a time: the version is streamed from Kubo through `tar` into a folder in `WORK_DIR`, packed
into one tar, the folder removed, and the tar streamed to Bee, so the disk holds one site (twice, for a moment)
and memory holds none. `WORK_DIR` defaults to `work` under `STATE_DIR` and is never a folder another
user owns or every user can write. Keep it on a disk with room for twice the largest site. A site whose upload has
not finished syncing within `SYNC_TIMEOUT_MIN` gets no feed update that run, and the next run takes up the same
upload. A run after days off finds the same state and carries on; one that starts while Bee is still starting or
has no peers exits 1 and spends nothing.

`MAX_SPEND_BZZ` (100) limits what one run may pay for purchases, top-ups and dilutions together: a step over it
is refused and logged, and the run exits 1. When the wallet is short the run says which address to fund and
buys nothing, never half of a purchase. At 196,236 PLUR per chunk and block, the first run costs about 50 xBZZ
for the content batch and about 21 xBZZ for the pointer batch. `sync --dry-run` reads Bee and Kubo and
prints what it would buy and upload; it spends and writes nothing.

Build the one-file bundle (it carries `viem` and `multiformats`) and copy it to the machine that runs Bee; the script needs
Node and GNU `tar` there:

```sh
npx esbuild scripts/hosting/swarm-feeds.mjs --bundle --platform=node --format=esm --outfile=swarm-feeds.mjs
```

Create the feed's key once, then read the two addresses to fund and to publish from:

```sh
mkdir -p ~/.config/orivon-swarm-feeds && (umask 077 && openssl rand -hex 32 > ~/.config/orivon-swarm-feeds/feed-signer.key)
node swarm-feeds.mjs address     # the feed owner, and Bee's wallet (xBZZ and a little xDAI go there)
```

The job refuses a key file that group or others can read. Losing the key loses the right to update the feeds:
an ENS name would then have to point at a new manifest. `STATE_DIR` (`$XDG_STATE_HOME/orivon-swarm-feeds`) holds
`state.json` (batch ids, per-site progress), `socs.jsonl` (the journal, appended before each upload) and
`status.json`; back up the first two. Without `state.json` the job finds its batches again by label, and
without `socs.jsonl` it cannot put the updates back onto a pointer batch it has to replace.

Where the machine reaches Kubo over ssh, `IPFS_API=ssh://<user>@<host>[:<port>]` runs each RPC call as
`ssh -o BatchMode=yes <user>@<host> curl -sS --fail -X POST '<IPFS_SSH_RPC>/api/v0/<path>'`
(`IPFS_SSH_RPC` is the RPC address as the node sees it, `http://127.0.0.1:5001` by default), and
`NAMES_FILE=ssh://<user>@<host>/<absolute path>` reads the names file there with `cat`. ssh never asks a
question, so the machine needs a key the node accepts without a passphrase prompt (an `IdentityFile` in
`~/.ssh/config` for that host). Both settings also take a plain path or an http(s) URL. The unit and timer, as
user units on the machine that runs Bee:

```ini
# ~/.config/systemd/user/orivon-swarm-feeds.service
[Service]
Type=oneshot
EnvironmentFile=%h/.config/orivon-swarm-feeds/settings.env
# settings.env: BEE_API=http://127.0.0.1:1733  IPFS_API=ssh://<user>@<host>  NAMES_FILE=ssh://<user>@<host>/<path>
#               WORK_DIR=<a disk folder>  SUMMARY_LOG=<optional>  FEEDS_FILE=ssh://<user>@<host>/<path>
ExecStart=/usr/bin/flock -n %t/orivon-swarm-feeds.lock /usr/bin/node %h/.local/lib/orivon-swarm-feeds/swarm-feeds.mjs

# ~/.config/systemd/user/orivon-swarm-feeds.timer: OnBootSec=10min, OnUnitActiveSec=10min
```

Two runs at once would both write `state.json`. systemd never starts a unit that is still running, and the
`flock` covers a run started by hand: start one the same way, with the same lock file.

`FEEDS_FILE` (optional; a path or `ssh://<user>@<host>/<absolute path>`, the forms `NAMES_FILE` takes, and never the
names file itself) is where a sync leaves the feed manifests for the tools that check an ENS name against its site:
a comment line, then one line per site that has a manifest, in names-file order.

```
# <ipns-key> bzz://<feed manifest>, one line per site. Written by swarm-feeds.mjs: do not edit.
explore bzz://<64 hex>
web3score bzz://<64 hex>
```

It is written after a sync that is not a dry run and replaced all at once (over ssh as `cat > <path>.tmp && mv
<path>.tmp <path>`, every value single-quoted, the text on stdin). It is written only when its text differs from what the
job wrote last to that place (`state.json` keeps the SHA-256), so a timer that finds nothing new never reaches the
host: the job does not notice a file removed or edited on the host, and a `feedsFile` entry deleted from `state.json`
makes the next run write it again. It is also written when `FEEDS_FILE` names another place, and, with no site holding a
manifest yet, as the comment line alone. A file the job cannot write is an error of the run (exit 1, in `status.json`'s
`errors`) and the sites are still published; the next run writes it. The status page reads it (section The status
page).

`NAMES_FILE` and `FEEDS_FILE` may not name the same file (the check normalises the path and spells out ssh's default
port): the job would overwrite the list of names.

`status.json` is what each run leaves: `ok`, the wallet, each batch (`ttlDays`, `fill`, `usable`), and per site
the feed manifest, the newest index, the IPFS CID and Swarm reference it carries, and `uploadPending`; its
`errors` hold the reasons of a failed run. `journalctl --user -u orivon-swarm-feeds` shows the run's log lines.
`SKIP_KEYS` leaves keys out of a run. The settings are listed in the script's header.

#### Keeping the node reachable

Kubo's resource manager keeps counting some inbound connections after they close (on Kubo 0.43.1, about
one a minute, while the swarm's own opened and closed totals stay level), so its count climbs until it
reaches the system limit. From then on every new dial is refused, and content only this node holds (a new release) cannot be fetched
although it is pinned. A restart resets the count. [`scripts/hosting/ipfs-node-watchdog.sh`](../../scripts/hosting/ipfs-node-watchdog.sh)
`check` restarts Kubo when the count is at least `LEAK_PCT` percent of the limit and exceeds the real
connections by `GAP_PCT` percent of it, or when the API has not answered `API_FAILS` runs in a row. It
waits while the release pinner is running and keeps `MIN_INTERVAL` seconds between restarts. A crash
is left to systemd. `status` prints the numbers and never acts; `DRY_RUN=1` says what `check` would do.

```ini
# orivon-ipfs-watchdog.service
[Service]
Type=oneshot
User=root
Environment=IPFS_API=/ip4/127.0.0.1/tcp/5001 STATE_FILE=/var/lib/orivon-ipfs-watchdog/watchdog.json
# SUMMARY_LOG=/path/to/summary.md also gets a line for each restart
ExecStart=/path/to/ipfs-node-watchdog.sh check

# orivon-ipfs-watchdog.timer
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
```

It runs as root because it restarts the Kubo service. The state file records each check and the last
ten restarts.

#### Keeping the names alive

Every `<name>.orivonstack.eth` name points at an IPNS key of the node's Kubo, and opens only while that key's
record is valid and some peer holds it. Two things end that. Kubo's own republisher publishes the keys one
after another, with no deadline, so one lookup that never ends (measured on Kubo 0.43.1: 47 hours) leaves
every other key unrenewed until its record runs out. And `ipfs name publish` signs for 48 hours unless told
otherwise, whatever `Ipns.RecordLifetime` says: that setting only drives Kubo's own republisher, so
[`scripts/hosting/pin-releases.sh`](../../scripts/hosting/pin-releases.sh), which moves `latest-release`, makes 48 hour
records. A DHT keeps a record for about 36 to 48 hours only, so a record valid for years must still be put
again regularly. And the node's DHT client can wait for ever on one peer: on Kubo 0.43.1 a write to a peer
that had stopped reading never returned, and every later lookup that reached that peer waited behind it, so
the keys whose lookups pass that peer could not be put into the DHT through the node at all.

[`scripts/hosting/ipns-republish.sh`](../../scripts/hosting/ipns-republish.sh) `run` does that without Kubo's republisher.
For every key of the node except `SKIP_KEYS` (comma-separated, default `self`) it reads the record the node
holds. With fewer than `RENEW_DAYS` (30) days left it signs the record anew for the same value, to last
`LIFETIME` (`87672h`: 3653 days, ten calendar years whatever the leap days). Otherwise it puts the record on
the network exactly as signed, which changes no value and so cannot race another publisher. Every record goes
out by two routes: over HTTP, PUT to each delegated routing endpoint of `DELEGATED_PUT` (comma-separated,
default `https://delegated-ipfs.dev`, where Kubo also publishes; empty for none), which puts it into the DHT
from its own nodes, and into the DHT through the node. A key is handled once one route took its record. Each key gets
`TIMEOUT` seconds (300) and up to `PARALLEL` (8) run at once, so a lookup that never ends costs that key one
run and no other key anything. It waits while the release pinner (`PINNER_UNIT`) runs, up to `PINNER_WAIT`
seconds (3600), so a record is never signed anew while `latest-release` moves. `DRY_RUN=1` says what each
key would get and changes nothing. Exit 0 when every key was handled, 1 when one failed, 2 on a usage or
configuration error. Set `Ipns.RecordLifetime` to `87672h` (`ipfs config Ipns.RecordLifetime 87672h`) as
well, so that Kubo's own republisher, when it runs, signs the same lifetime.

```ini
# orivon-ipns-republish.service
[Service]
Type=oneshot
User=<the user that runs the release pinner>
Environment=IPFS_API=/ip4/127.0.0.1/tcp/5001
ExecStart=/path/to/ipns-republish.sh run

# orivon-ipns-republish.timer
[Timer]
OnBootSec=10min
OnUnitActiveSec=4h

[Install]
WantedBy=timers.target
```

`journalctl -u orivon-ipns-republish` shows one line per key: `[ipns-republish] <name> <id>: re-announced
through <routes>`, `re-signed until <date>, announced through <routes>`, or `failed: <reason>`. A handled
key that one route failed for ends in `; failed: <route>: <reason>`: a `DHT: no answer in 300s` on every run
means the node's DHT client is stuck, and only delegated routing carries those keys until Kubo restarts. A
key the node holds no valid record for (never published, or expired) fails with the command that publishes
it again by hand: `ipfs name publish --key=<name> --lifetime=87672h /ipfs/<its CID>`. A signing that times
out has still stored the new record on the node, which then goes out over HTTP. A key a tool such as
`pin-releases.sh` has just signed for 48 hours is signed anew by the next run.

#### The status page

[`scripts/hosting/ipfs-status.sh`](../../scripts/hosting/ipfs-status.sh) answers "is everything served?" on one page. It
lists every IPNS key of the node with its `ipns://` address, the build it points at, whether that build
is pinned, whether the IPNS record and the node as a provider are on the network, and whether public
gateways hand back what the node holds, byte for byte: a site's whole `index.html` and 1 KiB at a random
offset of its largest other file, or 1 KiB of every file of a folder with no page (a release). A random
offset deep in a large file is rarely in a gateway's cache, so the gateway has to fetch it from the network;
every sample is a range request, because a gateway behind a CDN can rewrite a whole HTML answer. It lists
the newest releases with their `ipfs://` CID, which are kept and pinned here, and the same samples. It runs
on the pinning node, so it cannot say whether a page opens in a person's own browser. For each IPNS key it reads the `.eth` names that should point at it from
`NAMES_FILE` and checks their contenthash on Ethereum (and, unless `ETH_LIMO=0`, that `<name>.limo`
loads). Below them it shows the node's version, uptime, inbound connection budget, storage and the last
runs of the pinner and the watchdog. A banner at the top is green when nothing is wrong and otherwise
lists each problem in plain words; one gateway failing while another serves shows in the table but is not
a problem. With `LATEST_KEY` set it also says which release that key opens: the one whose files it holds, leaving aside what the pinner adds (the start page, `ipfs.json` and the `latest` names). `status.json` holds the same
data for agents; `STATUS.md` is the page as Markdown.

`NAMES_FILE` has one line per IPNS key, the key name first and then the names, with `#` starting a comment:

```
# IPNS key   .eth names whose contenthash should be ipns://<that key>
website      example.eth www.example.eth
docs         docs.example.eth
```

A key without a line is shown as "none expected"; a line whose key is not in the node's keystore is an error.

The page names every key and the node's health, so it is served privately: the Orivon node's web server
serves `OUT_DIR` over HTTPS behind a password. The script itself publishes nothing.

A site that is also on Swarm (section Orivon's sites on Swarm) may have its names point at its feed
instead. `FEEDS_FILE` (optional, a local path on the pinning node) is the file the Swarm job writes, `<ipns-key>
bzz://<64 hex>` per line, `#` starting a comment; the job's own `FEEDS_FILE=ssh://<user>@<node>/<that path>` puts it
there. A name is then right when its contenthash is its key's `ipns://` address or its key's feed: the page shows the
feed beside the key's address and says "points at its Swarm feed" under a name that points at it, and a name that is
wrong or empty is told to point at the feed, or at the `ipns://` address for a key with no feed. A `FEEDS_FILE` that
cannot be read is a warning, and every name is then judged against the `ipns://` address alone, except that a name
pointing at a Swarm address is a warning rather than an error, since the feed it should match is unknown.

```ini
# orivon-ipfs-status.service
[Service]
Type=oneshot
User=<the user that runs the release pinner>
Environment=IPFS_API=/ip4/127.0.0.1/tcp/5001 OUT_DIR=/path/to/status NAMES_FILE=/path/to/names.conf
Environment=WATCHDOG_STATE=/var/lib/orivon-ipfs-watchdog/watchdog.json LATEST_KEY=latest-release
# Optional, for a site that is also on Swarm: Environment=FEEDS_FILE=/path/to/feeds.txt
ExecStart=/path/to/ipfs-status.sh run

# orivon-ipfs-status.timer
[Timer]
OnBootSec=5min
OnUnitActiveSec=15min

[Install]
WantedBy=timers.target
```

A run takes one to three minutes, most of it waiting on gateways; `TIMEOUT` caps each network check.
The page reloads itself every five minutes; if the job stops, it shows "This page is stale" once it is
three intervals old.

## winget

A GitHub release can offer its Windows installer to [winget-pkgs](https://github.com/microsoft/winget-pkgs), the
repository behind `winget install`. winget's default source is trusted, and winget marks an installer it downloads from it
as coming from a trusted zone, so a winget install is not met with SmartScreen. That comes from reading winget's source,
not from a run of Orivon's own installer (*provisional*: the first install of a merged Orivon package settles it).

| Release | Package identifier |
|---|---|
| marked pre-release on GitHub | `Orivon.Browser.Preview` |
| a full release | `Orivon.Browser` |

The `winget` job of `release.yml` runs by hand, for a published release (Actions > Release > Run workflow, with its tag):
Komac copies the licence of the version before, and the last manifest says AGPL-3.0, so a manifest with
`License: BUSL-1.1` has to be submitted once before the job may follow every release again. It never
checks out the repository or runs npm; the one program it downloads is [Komac](https://github.com/russellbanks/Komac),
at the version and sha256 pinned in the workflow's `env`, and only its last step holds the token. It takes the version from
the tag without its `v`, looks the installer up among the release's assets (`Orivon-Setup-<version>-x64.exe`) and runs
`komac update`, which downloads the installer, reads its product code and uninstall entry, copies the previous version's
descriptive fields and opens a pull request to `microsoft/winget-pkgs` from the fork it creates in the token's account.

It succeeds with a warning, or a notice, and submits nothing, when:

- the repository secret `WINGET_TOKEN` is empty;
- winget-pkgs holds no version of the identifier yet, because Komac only adds a version to a package that exists (the
  first version of each identifier is submitted by hand, [`release-checklist.md`](release-checklist.md) item The winget package);
- winget-pkgs already holds that version, or has an open pull request for it;
- the release has no such installer asset.

Any other failure (Komac itself, the network) fails the job and only that job: the release and its packages are already
published. Komac's own check for an open pull request is a prompt that ends a run with `CI=true` without submitting, so the
job passes `--skip-pr-check` and does the check itself.

**What the owner does once.**

1. Create a classic personal access token with the `public_repo` scope, in the account the pull requests should come from
   (GitHub > Settings > Developer settings > Personal access tokens > Tokens (classic)). Komac documents this scope; a
   fine-grained token can write the manifests but cannot open the pull request.
2. Add it as the repository secret `WINGET_TOKEN` (Settings > Secrets and variables > Actions).
3. Have the first version of each identifier accepted by hand (`Orivon.Browser.Preview`, and `Orivon.Browser` with the first
   full release): the job only adds versions to a package winget-pkgs already holds
   ([`release-checklist.md`](release-checklist.md) item The winget package says how).

From then on every release is submitted by the job. A release published before the secret existed is submitted by running
the workflow with its tag (section Releases). Once winget-pkgs has accepted a version, set `winget` to `true` in
[`packaging/release-routes.json`](../../packaging/release-routes.json), so the release notes list the command (section
Release notes).

## The Microsoft Store package

The Windows build also writes `Orivon-Store-<version>-x64.appx` (the `appx` target and block of
[`electron-builder.yml`](../../electron-builder.yml)), the same app as the installer wrapped in a package the Microsoft
Store accepts, which signs it itself: nothing signs it here, and a Store install is never met with SmartScreen
([`ADR-0081`](../decisions/ADR-0081-windows-builds-also-ship-to-the-microsoft-store.md)). The installer stays the
only Windows file attached to a release. The package is the workflow artifact `store-msix`, which the
`manifest` and `publish` jobs do not take, so it reaches neither the release nor its IPFS folder. The `store` job submits
it to Partner Center (section Submitting it to Partner Center), and the artifact, kept 30 days, is what the owner uploads
by hand when that job cannot.

- **Identity comes from Partner Center.** `appx.identityName`, `appx.publisher` and `appx.publisherDisplayName` are
  the three values of the "Orivon Browser" product's Product identity page (Package/Name, Package/Publisher,
  Package/PublisherDisplayName), copied verbatim into `electron-builder.yml`. The Store refuses a package with any
  other identity. `applicationId` (`Orivon`) and `displayName` are Orivon's own.
- **The tiles are Orivon's.** `build/appx/` holds the four logos the manifest names and two more tile sizes, cut from
  `build/icon.png` with ImageMagick (`convert build/icon.png -resize 150x150 Square150x150Logo.png`, and likewise for
  the others); without them electron-builder fills the package with its own stock logo.
- **Protocols and file types.** `protocols` becomes `windows.protocol` entries for http and https. The five document
  types the installer registers under Open with (`.html`, `.htm`, `.xhtml`, `.svg`, `.pdf`) are in
  `build/appx-extensions.xml`, read through `appx.customExtensionsPath`, so the installer is unaffected. The
  manifest's other facts: Windows 10 1809 as the minimum, `en-US` as the language, the `runFullTrust` capability
  (electron-builder adds it; a Win32 app needs it), no auto-launch extension.
- **What CI proves.** The Windows job prints the package's `AppxManifest.xml`, signs a copy with a throwaway
  certificate whose subject is the manifest's publisher, trusts it for the run, installs it (`Add-AppxPackage`),
  launches it through its AUMID (`shell:AppsFolder\<PackageFamilyName>!Orivon`, the only way an app gets its package
  identity), asserts an `Orivon.exe` from the package's own folder keeps running for 20 seconds, then starts the
  app inside the package with `Invoke-CommandInDesktopPackage` and a DevTools port and runs
  `scripts/release/smoke-packaged.mjs --attach <port>` against it, and removes the package. No secret is involved.
- **What differs inside the package.** `process.windowsStore` is true. No update check runs and Settings says the
  Store delivers updates. The default-browser read compares the person's handler's `AppUserModelID` with the
  package's own, since a packaged handler has no path (`src/main/os/windows-store.ts`, `default-browser-runner.ts`);
  Make default opens the default-apps page without selecting an entry. The taskbar menu, the process's app user
  model id and a second Orivon started by the first are written for the installer and unchecked inside the package
  (`docs/open-questions.md` A410).

### Submitting it to Partner Center

The `store` job of [`release.yml`](../../.github/workflows/release.yml) runs on a published release, after `publish`, on a
Windows runner. It takes the run's `store-msix` artifact, checks that the package's manifest carries the release's
version, installs the Microsoft Store Developer CLI ([`msstore`](https://github.com/microsoft/msstore-cli), at the version
pinned in the step, through Microsoft's `microsoft-store-apppublisher` action, pinned by commit) and runs
`msstore publish <package> -id 9MXV3FNMFBP4`. That uploads the package to a new submission of the existing product, started
from the last published one, so the listing text, images and pricing are not touched, and commits it for certification.
The job logs the submission's status and writes it to the run's summary. Certification by Microsoft follows and takes
from hours to days; the job does not wait for it.

- **The version.** electron-builder writes the tag's three numbers and a fourth that is always `0`
  (`getVersionInWeirdWindowsForm` in `app-builder-lib`; `v0.0.9` is `0.0.9.0`), which is the form the Store requires. A
  tag with a pre-release suffix (`v0.2.0-beta.1`) would carry the version of the release after it, which the Store takes
  only once and only in increasing order, so the job does not submit it.
- **The identity** (name `OrivonBrowser.OrivonBrowser`, publisher and display name) is in the `appx` block of
  `electron-builder.yml`, copied from the product's Product identity page in Partner Center; the Store refuses a package
  whose identity differs.
- **Nothing happens without the four secrets** `MS_STORE_TENANT_ID`, `MS_STORE_SELLER_ID`, `MS_STORE_CLIENT_ID` and
  `MS_STORE_CLIENT_SECRET`: the job writes a warning naming them and succeeds. They are read in two places only, the
  step that checks they exist and the step that runs `msstore reconfigure`.
- **One submission at a time.** Partner Center allows one submission of a product in review. `msstore publish` replaces
  a draft but not a submission in review, so when it fails with that, the job says so in a warning, naming the tag to run
  again once the first one is published, and succeeds. Any other failure fails the job, and only that job.
- **After the submission.** Microsoft documents that a submission created through the API is changed only through the API:
  one edited in Partner Center can no longer be committed through it. A change to the listing text goes into a new draft
  in Partner Center once the submitted release is published; the next release's `msstore publish` then starts from the
  published one.
- **Not verified here.** The job has not run against Partner Center, which needs the secrets. What was checked is its
  shell logic against a stand-in `msstore`, the version rule in electron-builder's source, and the commands and flags
  against Microsoft's documentation. The `.msix` copy the job makes of the `.appx` (the CLI names `.msix` and
  `.msixupload`; the container is the same) and the wording of the in-review failure that the job matches are the two
  points the first real run settles.

**What the owner does once.**

1. Publish the first version of the product by hand in Partner Center, with its age-rating questionnaire and the steps of
   [`release-checklist.md`](release-checklist.md) item The Microsoft Store package, and wait until it is live. Microsoft:
   `msstore` can only publish updates of a product that has been published once. It supports free products.
2. Have a Microsoft Entra ID tenant associated with the Partner Center account (Microsoft's guide: "Associate an existing
   Microsoft Entra ID with your Partner Center account", or "Create a new Microsoft Entra ID"). The next step needs a
   Partner Center sign-in that has the Manager role and is a global administrator of that tenant.
3. In Partner Center, Account settings > User management > the **Microsoft Entra applications** tab > **Add Microsoft
   Entra application**: **Create Microsoft Entra application** (a name and a reply URL, which can be any address you own)
   or **Add Microsoft Entra application** to take one the tenant already has. In **Roles applicable to developer
   programs** give it **Manager**. Open the application from that list and note its **Tenant ID** and **Client ID**, then
   **Add new key** and note the **Key** at once: it is shown once, and the list shows when each key expires. Note the
   account's **Seller ID**, which Microsoft's guide places under Account settings.
4. Add the four repository secrets: `MS_STORE_TENANT_ID`, `MS_STORE_SELLER_ID`, `MS_STORE_CLIENT_ID` and
   `MS_STORE_CLIENT_SECRET` (Settings > Secrets and variables > Actions). A failing
   `reconfigure` in the job is most likely an expired key: add a new one and replace the secret.
5. Once the Store lists Orivon, set `store` to `true` in
   [`packaging/release-routes.json`](../../packaging/release-routes.json), so the release notes point to it.

## The Arch User Repository

`orivon-bin` on the [AUR](https://aur.archlinux.org) installs the release's `.deb` on Arch Linux and its relatives. The
`.deb` is the source, not the AppImage: it is the package CI installs and launches, it carries the desktop entry with its
two launcher actions and the icon, and it puts `chrome-sandbox` on a filesystem where the SUID bit can be set. The
template is [`packaging/aur/PKGBUILD`](../../packaging/aur/PKGBUILD): it unpacks the `.deb` into `/opt/Orivon`, links
`/usr/bin/orivon`, sets `chrome-sandbox` to `4755`, drops Debian's AppArmor profile, moves the AppStream file to
`/usr/share/metainfo`, links Orivon's licence (`resources/LICENSE.orivon.txt`) into `/usr/share/licenses/orivon-bin/`,
and declares `provides=('orivon')`, `conflicts=('orivon')` and the license `BUSL-1.1`, the license `package.json` and the
README state.

The `aur` job of `release.yml` runs after `publish`. It takes the `.deb`'s sha256 from the release's `ipfs.json`, reads what
the AUR holds now over https, and runs [`packaging/aur/prepare.sh`](../../packaging/aur/prepare.sh) in an Arch container
(`archlinux:base-devel`, pinned by digest). That script fills `_upstream`, `pkgrel` and `sha256sums`, builds the package once
with `makepkg` (which downloads the `.deb` and checks the sha256, so a broken PKGBUILD is found before anything is pushed)
and writes `.SRCINFO` with `makepkg --printsrcinfo`. The last step, the only one that holds the key, pushes `PKGBUILD` and
`.SRCINFO` to `ssh://aur@aur.archlinux.org/orivon-bin.git`, against the AUR's ed25519 host key, pinned in the step.

- **Versions.** `pkgver` may not contain a hyphen. `0.0.9` is `0.0.9`; a pre-release tag drops the hyphen, so
  `v0.2.0-beta.1` is `0.2.0beta.1`, which `vercmp` sorts after `0.2.0alpha.3` and before `0.2.0`, and `beta.10` after
  `beta.9`. A suffix other than a word and an optional `.n` has no such mapping and is not offered. `pkgrel` is 1 for
  a new version, and one more than the AUR's when the same version is pushed with another `.deb`. A version older than the
  AUR's, or the same package again, pushes nothing.
- **Nothing happens without the secret** `AUR_SSH_PRIVATE_KEY`: the job writes a warning and succeeds.
- **Not verified here.** The PKGBUILD and `prepare.sh` were run in the pinned Arch container against a released `.deb`
  (the package builds, `.SRCINFO` is written, the version cases above give the results above). The push has not run,
  which needs the key and an AUR account.

**What the owner does once.**

1. Create an AUR account, and an SSH key pair for it (`ssh-keygen -t ed25519 -f aur-orivon`). Add the public key to the
   account (AUR > My Account > SSH Public Key).
2. Add the private key as the repository secret `AUR_SSH_PRIVATE_KEY`. The first push to `orivon-bin` creates the package.
3. Set `aur` to `true` in [`packaging/release-routes.json`](../../packaging/release-routes.json) once the package is
   listed, so the release notes list it.

## AppImageHub

[AppImageHub](https://appimage.github.io) lists AppImages found on GitHub releases. A listing is one pull request to
[`AppImage/appimage.github.io`](https://github.com/AppImage/appimage.github.io), opened once by the owner; the Hub then
reads the newest release itself. Its rules, as that repository states them: a type 2 AppImage that runs on the oldest
supported Ubuntu LTS and shows a window within 30 seconds without network access, an English interface, a desktop file that
passes `desktop-file-validate`, an AppStream file that passes `appstreamcli`, `appdir-lint.sh`, and X11 (it does not test
Wayland).

- **The AppStream file** is [`build/linux/com.orivonstack.orivon.metainfo.xml`](../../build/linux/com.orivonstack.orivon.metainfo.xml),
  put into the AppImage at `usr/share/metainfo/` by `linux.extraFiles` in `electron-builder.yml`. A built AppImage was
  extracted and both files checked: the desktop file passes `desktop-file-validate`, and `appstreamcli validate --pedantic`
  passes with one pedantic note, that the file lists no `<releases>`. The `.deb` carries the same file under
  `/opt/Orivon/usr/share/metainfo`, where nothing reads it; the Arch package moves it.
- **The data file** is [`packaging/appimagehub/Orivon_Browser`](../../packaging/appimagehub/Orivon_Browser): named after the
  desktop file's `Name` with the space an underscore, and holding one line, the repository's address.
- **Not checked here.** `appdir-lint.sh` and the Hub's own screenshot and offline runs; the Hub's pull request shows them.
  The desktop entry inside a built AppImage says `Exec=AppRun %U`, with no `--no-sandbox`: `AppRun` adds that switch only
  where unprivileged user namespaces are unavailable. The AppImage mounts through FUSE (section Caveats); the Hub's test
  machine settles whether that stops the listing.

**What the owner does once.** Open a pull request to `AppImage/appimage.github.io` that adds only the file
`data/Orivon_Browser`, with the content of `packaging/appimagehub/Orivon_Browser`. One file per pull request: the Hub's
checks fail on any other change. Answer its test comment, and comment `/retest` after a fix is released.

## Release notes

The description of a GitHub release is written by the `notes` job (and attached by `publish`) with
[`scripts/release/release-notes.mjs`](../../scripts/release/release-notes.mjs), which uses Node's built-ins only and is tested in
[`scripts/release/tests/release-notes.test.ts`](../../scripts/release/tests/release-notes.test.ts). It writes, below a hidden marker line:

1. **What changed**: the `Added`, `Changed`, `Fixed`, `Security`, `Removed` and `Deprecated` entries of the tag's section
   in [`CHANGELOG.md`](../../CHANGELOG.md), verbatim, and a link to the file at the tag. `Changed for apps` is left to the
   changelog, and `[Unreleased]` is never used: the section must be renamed to the version before tagging. With no such
   section the description has none and the job shows a warning.
2. **Which file is mine?**: a table with one row for each package the release carries (Windows installer, both macOS
   disk images and the Terminal install, the `.deb`, the AppImage), then a row for the Store, winget and the AUR when the
   route is open in [`packaging/release-routes.json`](../../packaging/release-routes.json), which holds a `true` or `false`
   for each.
3. **On IPFS**: the release's CID, as before.

Whatever a person wrote above the marker stays, and a re-run replaces everything from the marker on. A description written
before the marker existed is converted at its `### On IPFS` heading. The changelog's entries are published as written, so
they follow the same rules as any release text: shipped items only.

## The Windows setup program

`Orivon-Setup.exe` ([`packaging/windows-setup/`](../../packaging/windows-setup/)) is one file whose bytes never change once
released: Windows trusts a file by its hash, and a new installer each release starts from nothing. It reads the signed
list `orivon-setup.txt`, downloads the release's Windows installer, checks its SHA-256 and starts it. A release carries it
once the built file is committed beside its source; without it, people download the versioned installer. The list is
written and signed by [`setup-list.mjs`](../../scripts/release/setup-list.mjs), and its words can gain but never change.
The program asks these addresses for it, in order:

1. `https://latest.orivon.eth.limo/orivon-setup.txt`
2. the GitHub release `latest`
3. the GitHub release with the tag `windows-setup`, a standing pre-release that always holds the last signed list and the
   program
4. `https://orivonstack.com/orivon-setup.txt`

It trusts two Ed25519 keys, built into it:
[`build/update-signing-key.pub.pem`](../../build/update-signing-key.pub.pem) and
[`build/spare-signing-key.pub.pem`](../../build/spare-signing-key.pub.pem). The browser does not trust the spare one.
`node scripts/release/sign-update.mjs` (section Signed updates) signs the list; with the spare key it signs that list
alone. `--upload` attaches it to the release and to `windows-setup`, which it creates when absent (never marked latest),
adds the committed program there when it is missing, and refuses to go on when the one there has another hash. A list
there that is newer than the tag being signed is kept.

## Signed updates

Orivon installs a release by itself only when the list of its packages, `orivon-update.json`, has an
Ed25519 signature that verifies under a public key in
[`build/update-signing-key.pub.pem`](../../build/update-signing-key.pub.pem), over the exact bytes of
the file. The list names each package with its size and SHA-256. Unsigned `electron-updater` is not
used: on Linux it verifies only a SHA-512 fetched from the host that serves the binary, a standing
remote-code-execution channel keyed to a GitHub token. `electron-builder.yml` sets `publish: null` so
that no `latest-linux.yml` or `app-update.yml` ships, since electron-builder would otherwise take a
GitHub publish target from `package.json`.

**Signing.** The private key is held offline by the maintainer, never in a repository or in CI. Once
the Release workflow is green:

```
node scripts/release/sign-update.mjs v<x.y.z> --key <private-key.pem> --upload
node scripts/release/sign-update.mjs v<x.y.z> --verify
```

[`sign-update.mjs`](../../scripts/release/sign-update.mjs) downloads the five packages (into `--dir`,
or a temporary folder), refuses unless each one's SHA-256 is the one in the release's `ipfs.json`,
signs, and attaches `orivon-update.json`, `orivon-update.json.sig` and the setup program's `orivon-setup.txt` (section The
Windows setup program). `--verify` checks the lists on the release and in `windows-setup`. A re-run of the workflow
replaces the packages and leaves the old lists, which then match nothing: sign again. A release
with no list is not installed by itself.

**Serving.** The browser reads the two files and the packages from
`https://latest.orivonstack.eth/`, the folder the pinning node publishes (section On IPFS), and, when
the person allows it, from the GitHub release. It trusts neither: what it installs is what the
signature covers. Adding a key to the `.pem` file, in a release, before the old one is retired
rotates the key.

**Proving it.** [`update-packaged.yml`](../../.github/workflows/update-packaged.yml) packages one test
build as an older and a newer version on Linux, Windows and macOS, installs the older one (the
AppImage, the one-line install, the `.deb`, the Windows installer, the macOS app) and passes when that
copy has replaced itself and starts as the newer one
([`update-packaged.mjs`](../../scripts/release/update-packaged.mjs)). It runs on a pull request that
touches the updater, the installers or the packaging, and on a pushed branch named `update-run/<word>`.

## Windows and macOS

**Windows.** The installer is unsigned. On first run SmartScreen shows "Windows protected your
PC": **More info**, then **Run anyway**. It installs for the current user into
`%LOCALAPPDATA%\Programs\Orivon`, needs no administrator, and lets the person choose another
folder. `Orivon-Setup.exe` passes its arguments to the installer it starts. Silent install:
`Orivon-Setup-<version>-x64.exe /S`. A person who would rather not see the warning installs
from the Microsoft Store instead (section The Microsoft Store package).

**macOS.** A release's apps are signed with a Developer ID Application certificate, run with the
hardened runtime, and notarized by Apple with the ticket stapled to each app, so a Mac opens Orivon
after a download without refusing it (section Signing). [`build/entitlements.mac.plist`](../../build/entitlements.mac.plist)
gives the app and its helpers what the hardened runtime otherwise refuses: executable memory for V8 and
WebAssembly, and the camera and microphone (`extendInfo` carries the reasons macOS shows when a page
first asks). `npm run package:mac:signed` builds that. `npm run package:mac`, and the pull-request
build, sign ad hoc instead (`identity: "-"`, hardened runtime off, no notarization), because
Apple silicon refuses a binary with no signature at all, and packaging rewrites the Electron binary
(its fuses, name and `Info.plist`), so the signature Electron shipped with no longer holds. An ad-hoc
app is refused on its first open: open **System Settings > Privacy & Security** and choose
**Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/Orivon.app`. The Intel dmg
is built on an Apple silicon runner and launched there under Rosetta.

**macOS one-line install.** `scripts/release/install-macos.sh`, run as
`curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-macos.sh | bash`,
installs or updates Orivon with no Gatekeeper prompt. Gatekeeper only checks files that carry the
`com.apple.quarantine` attribute, which a browser adds to a download and `curl` does not; Apple
silicon still wants a signature, and the build's is enough. The script reads the
newest releases from GitHub's API and takes the newest non-pre-release that has a dmg for the Mac's
architecture with a digest, else the newest pre-release that has one (a release whose packages are not
attached yet is skipped). It downloads that dmg, compares its SHA-256 with the digest GitHub reports
for the asset, copies `Orivon.app` into `/Applications` (or `~/Applications` when the first is not
writable; never sudo), checks `codesign --verify`, and opens it. It refuses to run while Orivon is
running. The digest check guards against a broken or swapped download in transit, not against
someone who controls the GitHub repository. It runs on macOS's own bash and tools. Four environment
variables: `ORIVON_REPO` (the repository to read releases from), `ORIVON_DMG` (a local dmg, which
skips the lookup, download and digest check), `ORIVON_INSTALL_DIR` (where `Orivon.app` goes) and
`ORIVON_NO_OPEN=1` (do not open it). The release workflow installs the package it just built through
the script and launches the result with the packaged smoke check; on pull requests and manual runs
it also installs the newest published release through it, which exercises the lookup, download and
digest check.

**Windows one-line install.** `scripts/release/install-windows.ps1`, run in PowerShell as
`irm https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-windows.ps1 | iex`,
installs or updates Orivon with no SmartScreen warning. SmartScreen only inspects files that carry the Mark of the
Web (a `Zone.Identifier` stream), which a browser adds to a download and `Invoke-WebRequest` does not. It picks the
release and checks the download exactly as the macOS script does (the newest non-pre-release with an x64 installer
and a digest, else the newest pre-release), runs the installer with `/S`, and starts Orivon unless the installer
already did. It refuses to run while Orivon is running. The digest check guards against a broken or swapped
download in transit, not against someone who controls the GitHub repository. Antivirus software judges the file on
its own and can still flag an unsigned installer. Settings are environment variables: `ORIVON_REPO`,
`ORIVON_INSTALLER` (a local installer, which skips the lookup, download and digest check), `ORIVON_INSTALL_DIR`,
`ORIVON_NO_OPEN=1` and `ORIVON_GITHUB_TOKEN`. The release workflow's Windows leg installs the package it just built
through the script and launches the result with the packaged smoke check; on pull requests and manual runs it also
installs the newest published release through it.

**Linux one-line install.** `scripts/release/install-linux.sh`, run as
`curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-linux.sh | bash`
(or `bash -s <id>` with an app id), installs or updates Orivon for the person alone, with no sudo, on
x86_64, from the release's AppImage unpacked once. It reads the newest releases from GitHub's API and takes the full release with the highest
version, else the pre-release with the highest version, drafts and tags that are not versions (`pre-releases`) skipped, and a release whose AppImage is not
attached yet passed over. It downloads that `Orivon-<version>-x86_64.AppImage`, compares its SHA-256 with the digest
GitHub reports for the asset, and refuses a mismatch or a missing digest before it installs anything. Then it
unpacks the AppImage with its own `--appimage-extract` (no FUSE is involved) and writes, under the home folder only:
the unpacked app as `~/.local/lib/orivon/app/`; a launcher beside it, `orivon`;
`~/.local/share/applications/orivon.desktop` (the packaged entry's name, categories and the
`x-scheme-handler/http`, `https` and `orivon` types, plus New Window and New Private Window, its `Exec` the launcher, so
a desktop's default-browser choice lists Orivon, an `orivon:` link from another program reaches it, and the entry
works wherever the folder is); the icon in
`~/.local/share/icons/hicolor/512x512/apps/`, from the unpacked app (the repository's copy at the release's
tag when it has none); and `~/.local/bin/orivon`, a link to the launcher, only when that folder is already on
`PATH` and holds no other file of that name. The AppImage itself is not kept: nothing reads it, and the download and the
unpacking happen in a working folder inside `~/.local/lib/orivon/`, on the same filesystem as the install and not under
`/tmp`, which is often memory and may refuse to run programs.

**Why it is unpacked.** An AppImage, mounted or unpacked into a temporary folder, costs seconds on every
start beyond what the `.deb` costs (the release workflow times all three on its runner, and `scripts/ci/README.md`
section Timing a start says how to read it), and a click that takes seconds is what a person judges Orivon by. Unpacked once at install
time, the program starts from disk as the deb's does, with no FUSE at all, so it also runs where an AppImage cannot
mount (section Caveats). The launcher starts the unpacked app's `AppRun`, not its `orivon` binary:
electron-builder's `AppRun` sets the search paths the app's libraries need and adds `--no-sandbox` only where
unprivileged user namespaces are unavailable (Ubuntu 24.04 restricts them), which the unpacked tree needs because its
`chrome-sandbox` cannot be setuid root in a home folder. A person is told: the installer asks the same
`unshare -Ur true` and warns, and a packaged Orivon started with `--no-sandbox` shows a bar in each window
(`src/main/shell/sandbox-notice.ts`). The unpacked app has no `APPIMAGE` in its environment: it is
a packaged program in a folder, and what must know it came from an AppImage finds the `AppRun` beside its executable
(`src/main/launch/unpacked-app-image.ts`: a site shortcut's entry names that file, and a problem report calls it the
`appimage` channel).

**Updating and converting.** The new tree is unpacked beside the install and swapped in by renames: the old `app/` is
renamed aside, the new one renamed in, the old one removed, and the next start is the new version. A running Orivon
reads what it had not yet opened (a locale, a library the GPU process loads again when it restarts) from the folder it
started in, so the old tree is removed only when no process's `/proc/<pid>/exe` is under it: a rename keeps the inode,
so the link follows the renamed folder. Otherwise it is renamed to `app.held.<pid>`, the installer says to restart
Orivon, and the next install removes it once nothing runs from it. Nothing is changed when the unpacking fails, and a
swap that was interrupted between its two renames is undone by the next run. An install of the earlier layout, which kept `Orivon.AppImage` and a launcher that
mounted it, is converted by running the command again: its launcher is replaced, its desktop entry and `~/.local/bin`
link keep working, and the AppImage is removed.

**A system without the libraries.** The installer asks `ldd` what the unpacked program cannot find; where something is
missing it names each library and the packages that hold them, and does not start a program that cannot start.

The entry's three `Exec` lines name the launcher as a bare word, as the `.deb`'s do, unless its path holds a character the
Desktop Entry specification reserves (a space, a quote, `&` and the rest of its list, or `%`), and then in double quotes.
The bare word is what makes the entry work on a machine with no desktop environment (a bare window manager such as i3 or
sway, a container, a CI runner): there the generic `xdg-open` takes the first word of `Exec` as the program, quotes
included, so a quoted program fails with `Permission denied` and no link of any scheme, `http` or `orivon:`, reaches
Orivon. A desktop's own opener (GNOME's, KDE's, XFCE's) starts either form. Running the install command again rewrites the
entry, so an entry an earlier version of the script wrote is replaced by the current form.

The desktop entry only lets a desktop list Orivon as a browser. Making it the default is a person's click (the runtime half
in section Making "set as default browser" possible), which registers that entry as it does for a package.

An app id (2 to 24 lower-case letters and digits, refused otherwise) is passed to the launch the installer makes
as `--orivon-flavour=<id>`; `--no-launch` (or `ORIVON_NO_OPEN=1`) installs without starting Orivon, which is what
a test uses, and then the id is not used. The environment variables are `ORIVON_REPO` (the repository to read
releases from), `ORIVON_APPIMAGE` (a local AppImage, which skips the lookup, download and digest check) and
`ORIVON_GITHUB_TOKEN` (lifts the unauthenticated rate limit). Reading GitHub's answer needs `python3` or `jq`;
the script reads either and refuses to guess without one. The digest check guards against a broken or swapped
download in transit, not against someone who controls the GitHub repository. The unit tests
(`scripts/release/tests/install-linux.test.ts`) run it in a scratch home against a stand-in `curl` and a stand-in AppImage;
the release workflow installs the AppImage it just built through it, checks the layout and starts the launcher with the
packaged smoke check, times that launcher beside the plain AppImage, and on pull requests and manual runs also installs
the newest published release.

**Signing.** The release workflow's step "Package, sign and notarize" signs and notarizes the macOS
apps from five repository secrets: `CSC_LINK` (the Developer ID Application certificate with its private
key, as a base64 `.p12`), `CSC_KEY_PASSWORD` (the `.p12`'s password), `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD` (made for this use at account.apple.com, under Sign-In and Security) and
`APPLE_TEAM_ID`. Only a release and a manual run read them, no other platform's step does (`CSC_LINK`
would make electron-builder sign the Windows installer with it), and a pull request builds ad hoc. An
empty secret stops the macOS job before it builds. The step "Check the signature, mount each dmg and
launch it" mounts each dmg and requires the Developer ID signature, the hardened runtime, a stapled
ticket and Gatekeeper's verdict `Notarized Developer ID`. `gh workflow run release.yml --ref <branch>`
signs and notarizes a branch's build without publishing anything, which is how a change to this is
tried; it runs the branch's own build scripts with the secrets, so anyone who can push a branch to the
repository can read them, and an environment limited to `main` and release tags would narrow that.

The certificate lasts five years from its issue. Before it ends, make a new signing request, issue a new
Developer ID Application certificate, and replace `CSC_LINK` and `CSC_KEY_PASSWORD`; releases already
notarized keep opening. The app-specific password stops working when the Apple ID's password changes:
make a new one and replace `APPLE_APP_SPECIFIC_PASSWORD`. A Windows code-signing certificate would remove
the SmartScreen warning; none is bought (the Store package has no warning to remove).

### Verifying the desktop entry

The commands below, inspecting the `.desktop` entry's contents and registering as the default
browser, have **not** been run against a built package. Treat this section as a checklist still
to complete, not a report of those results.

```bash
# Confirm the desktop entry actually says what "Making 'set as default browser'
# possible" below claims it says -- don't assume the protocols composition in
# electron-builder.yml renders the way its comments predict.
dpkg -e release/*.deb /tmp/orivon-deb-control   # control files only, no install needed
dpkg -x release/*.deb /tmp/orivon-deb-inspect   # full contents
cat /tmp/orivon-deb-inspect/usr/share/applications/*.desktop

# Expect a line equivalent to:
#   MimeType=text/html;application/xhtml+xml;image/svg+xml;application/pdf;x-scheme-handler/http;x-scheme-handler/https;x-scheme-handler/orivon;
# and:
#   Categories=Network;WebBrowser;
#   Actions=new-window;new-private-window;
# followed by a [Desktop Action new-window] and a [Desktop Action new-private-window] section whose Exec
# lines run /opt/Orivon/orivon with --new-window and --new-private-window. The AppImage's own entry
# (Exec=AppRun) carries no actions: they sit under `deb:` in electron-builder.yml, and `appImage:` has an entry of its own.
```

```bash
# Try the actual default-browser registration once installed
sudo dpkg -i release/*.deb
xdg-mime default orivon.desktop x-scheme-handler/http x-scheme-handler/https
gio mime x-scheme-handler/https   # the registered handler, and the applications the system lists
xdg-settings check default-url-scheme-handler https orivon.desktop
```

The file name is `orivon.desktop`, from `linux.executableName` and `desktopName` in `package.json`; confirm it
with `ls /usr/share/applications | grep -i orivon`. A file of that name in `~/.local/share/applications` wins
over it: the dock then starts whatever that file names, and a default-browser choice opens links with it. The entry is named "Orivon Browser", as
the window's title is. A run from source has its own entry, `orivon-source.desktop` (`scripts/run/launch-from-source.mjs`),
and names its windows `orivon-source`, so the dock never shows it under the package's icon (ADR-0057). Whether a desktop lists Orivon in its browser list with
only the two scheme handlers is unmeasured (`docs/open-questions.md` A387).

## Making "set as default browser" possible: what's config and what isn't

`electron-builder.yml` handles the packaging half: the top-level `protocols` key
(`schemes: [http, https, orivon]`) is what electron-builder documents as producing the `.desktop` file's
`MimeType=` line (`x-scheme-handler/http;x-scheme-handler/https;x-scheme-handler/orivon;`), and `linux.category` supplies
`Categories=Network;WebBrowser;`. `linux.mimeTypes` lists `text/html`, `application/xhtml+xml`, `image/svg+xml`
and `application/pdf`, which puts Orivon under Open with for those files and opens them as local files; only
as the default browser does it also take `text/html`, `application/xhtml+xml` and `application/pdf` (the
runtime half below), and SVG stays under Open with. Both are freedesktop.org conventions `xdg-settings` and
desktop menus rely on. macOS lists the same types as `mac.fileAssociations` at rank Alternate, and the
installer script lists them under `Capabilities\FileAssociations` and each extension's `OpenWithProgids`,
never taking an extension over; neither is read back on a system yet (A397).

The runtime half is application code in `src/main/os/`: an installed package registers, and only when a person
clicks (Settings > Default browser, or the question the default profile asks). A bare AppImage never registers,
because a registration naming it would point at a file that moves; the one-line install's unpacked copy is an installed
program in a stable folder with its own desktop entry, so it registers like a package. A run from source on Windows or
macOS does not register, because it would register the Electron binary. A Linux run from source registers its own entry,
`orivon-source.desktop`, once `scripts/run/launch-from-source.mjs install` has written it. On Linux the same click also
runs `xdg-mime default` with that entry for `text/html`, `application/xhtml+xml` and `application/pdf`
(`LINUX_DOCUMENT_TYPES` in `default-browser.ts`).

## Launcher actions

A right-click on Orivon's icon offers New Window and New Private Window. On Linux they are the `.deb`'s desktop
actions (`deb.desktop.desktopActions` in `electron-builder.yml`, which run `/opt/Orivon/orivon --new-window` and
`--new-private-window`); they sit under `deb:` and not `linux:`, and the entry's common keys are written under `deb:` and
`appImage:` each, because a `linux.desktop` would reach the AppImage's entry too, where `Exec` is `AppRun` and `/opt/Orivon`
does not exist. A built AppImage's entry has no `Actions` line. On Windows the same two
are jump-list tasks and on macOS dock-menu items, set by the running program (`src/main/os/install-launcher-menu.ts`).
A run from source on Linux gets both from `scripts/run/launch-from-source.mjs install` (`docs/development/setup.md`).

## Windows and macOS: registering as a browser

The release workflow builds and launches the NSIS installer and the dmgs (above). Their registration as a browser,
below, is written from the platforms' documentation and is *provisional* until a built package is seen in Windows'
and macOS' default-app lists (`docs/open-questions.md` A328).

- **Windows.** `build/installer.nsh` writes, under `SHCTX`, the client key `Software\Clients\StartMenuInternet\Orivon`
  with its `Capabilities` (`http` and `https` pointing at `OrivonURL`), a `RegisteredApplications` entry, and the URL
  class `Software\Classes\OrivonURL`, whose command is `"<install>\Orivon.exe" -- "%1"` (the `--` stops a link being
  read as a switch). Uninstalling removes all three. Windows does not let a program set the default browser, so
  Make default opens `ms-settings:defaultapps?registeredAppUser=Orivon` and the person chooses. The installer's
  shortcuts carry the app user model id `com.orivonstack.orivon`, the one `src/main/os/launcher-tasks.ts` sets on
  the process.
- **`orivon:` links.** The Windows installer also writes the class `Software\Classes\orivon` (`URL Protocol`, the same
  `-- "%1"` command), which is not a default-app choice and is removed on uninstall. On macOS and in the Store manifest
  the `protocols` entry carries it (`CFBundleURLTypes`; a `windows.protocol` extension), and on Linux the .deb's desktop
  entry and the one-line install's (`scripts/release/install-linux.sh`) list `x-scheme-handler/orivon`. A run from source
  registers none of them, and the Linux "Orivon (source)" entry does not list the scheme, so a checkout never takes
  the links from an installed Orivon; a bare AppImage does not integrate with the desktop and takes none either. The
  release workflow reads each registration back from the package it built and hands the installed program a link
  through the system (`scripts/release/smoke-orivon-link.mjs`): the registry on Windows, LaunchServices on macOS, and on Linux
  the desktop entry the system names for the scheme, which must start the installed program, with `gio open`, the
  opener a desktop session's `xdg-open` runs, and then with the generic `xdg-open` (forced with
  `XDG_CURRENT_DESKTOP=X-Generic`), the opener of a machine with no desktop environment, to hand the link over. What an
  `orivon:` link may name is in
  [ADR-0094](../decisions/ADR-0094-an-orivon-link-from-another-program-opens-a-eth-name-or-an-ipfs-address.md).
- **macOS.** `protocols` becomes `CFBundleURLTypes`. No HTML document types are declared, so a file dropped on the
  dock icon is refused and logged. Make default calls `setAsDefaultProtocolClient`, which the system confirms.

## Caveats

**An AppImage mounts itself through FUSE.** Its runtime is the static one of
[type2-runtime](https://github.com/AppImage/type2-runtime) (`toolsets.appimage` in `electron-builder.yml`), so it asks
the computer for no library, but it does need `/dev/fuse` and a setuid `fusermount3` or `fusermount` (package `fuse3` or
`fuse`). Without them, as in many containers, it prints `Cannot mount AppImage`, exits 127 and names
`--appimage-extract-and-run`, which unpacks it into a temporary folder and runs it from there;
`APPIMAGE_EXTRACT_AND_RUN=1` does the same. The one-line install (the Linux one-line install
paragraph of section Windows and macOS) unpacks the AppImage once and never mounts it.

**The program inside an AppImage is not compressed.** The mount unpacks what it is asked for on one thread, and keeps
nothing for the next start. Electron's program file is about 230 MB and most of what a start reads, so
`scripts/build/appimage-program.mjs` packs the image again with that one file left as it is. A start then takes about
0.5 s less when the file is already in memory, as it is from the second start on, and the same as before when it is
read from the disk: there is more to read and less to unpack. The file is about 140 MB larger, near twice its size,
and the one-line install downloads it as well. Leaving more files uncompressed gains little more. To go back, remove
the `artifactBuildCompleted` line of `electron-builder.yml`.

**The `chrome-sandbox` SUID error.** Chromium's sandbox needs a small helper binary,
`chrome-sandbox`, owned by `root` with the SUID bit set (`4755`), so it can set up an
unprivileged renderer's namespaces before dropping root. AppImages mount as a **read-only**
FUSE filesystem at run time; there is no install step that could `chown root` and set a SUID
bit on a file inside it, so the sandbox helper inside an AppImage cannot be SUID-root the way a
normally-installed binary can. Electron notices and refuses to start rather than silently
running unsandboxed. The common workaround is launching with `--no-sandbox`, which is a real
reduction in the process-isolation guarantee, not a cosmetic flag, and worth surfacing to a user
who hits it rather than quietly baking it into a launcher script. **This is a second, concrete
reason `deb` is the artefact that should carry any daily-driver usage**: an installed `.deb`
places `chrome-sandbox` on a normal read-write filesystem where `dpkg` can and does set its
permissions correctly at install time, so the sandbox works as intended without extra flags. The one-line install's
unpacked tree is in the same position (a home folder cannot hold a setuid-root helper): its launcher starts electron-builder's
`AppRun`, which gives Chromium the namespace sandbox where unprivileged user namespaces work and adds `--no-sandbox` only
where they do not. The AppImage itself starts through the same `AppRun`.

**The oldest Linux it runs on is Electron's, not the build machine's.** A binary compiled
against a newer glibc fails to launch on an older system (`version 'GLIBC_2.xx' not found`).
Packaging compiles nothing here (`npmRebuild: false`, and Rule 8 keeps native modules out), so
the only binaries in the package are Electron's own, built against an old baseline, and building
on `ubuntu-latest` does not raise the floor. A native module added to the shell's dependencies
would change that, and would have to be built on the oldest LTS Orivon supports.

**Of the Linux artefacts only `deb` can register as the default browser.** Covered above at length; restated here
because it is the caveat that most directly shapes the "primary vs. trial artefact" framing at
the top of this document, and it's easy to read past once and forget while skimming for build
commands.

## Files shipped, and why the list is short

`electron-builder.yml`'s `files:` key is an **allowlist** of the app's own sources: `out/**/*`
and `package.json`. An allowlist cannot pick up `test/`, `scripts/`, `devlog/`,
`.claude/`, `docs/` or root-level markdown the way a blocklist subtracted from `**/*` would have
to remember to keep excluding. webtorrent and every app-side library are not shell dependencies:
they are app assets fetched into `userData` (`ADR-0005`). `build/icon.png` is copied beside
`app.asar` as `resources/icon.png`, for the window icon, and `LICENSE` as `resources/LICENSE.orivon.txt`: the
Business Source License asks every copy to display it. The sites the build pre-installs travel inside `out/` too:
each has a folder of its own, `out/main/packets/<store>/`, which the main process reads from `app.asar` and checks
against the bundle hash the main build embeds (`src/main/preinstalled/README.md`), so the list needs no line for them.

### Bundled dependencies

`package.json` lists no `dependencies`: electron-vite bundles every library the main process, its utility
hosts, the preloads and the pages use into `out/` (`electron.vite.config.ts`: `externalizeDeps: false` for the main
build, which leaves only `electron` and the Node builtins external), so `app.asar` carries `out/` and `package.json`
and no `node_modules/`. A package a build needs is a `devDependency`, which electron-builder never copies, and
`scripts/build/tests/bundled-dependencies.test.ts` fails when a `dependencies` entry returns. A `devDependency` can therefore
ship: it does when a build bundles it. The process reads a handful of files at start, where a tree of packages
would have it resolve several hundred modules from disk.

A library that reads its own files by path at run time (a `.wasm` beside its code) cannot be bundled that way: it is
embedded as text or bytes by the bundler (`@a16z/helios` and `undici` embed their WebAssembly, and the reader's two
library files come in as `?raw` imports), or copied into `out/` by the build. A builtin a library asks for lazily
stays a `require` call where it asks (`build.commonjsOptions.ignore` in the main build holds `node:sqlite`, which
undici loads only when its SQLite cache store is made), so a host does not load it at start. The Node shim is the
package `orivon-shim`, a `devDependency` like the rest, and the packages it stands on are its own dependencies.

The builds write their JavaScript in ASCII alone, with every other character escaped: V8 keeps a source text at one byte
a character only while it has nothing outside Latin-1, and the main bundle loads at every start
([`scripts/build/bundles/`](../../scripts/build/bundles/README.md)).

### Compiled code cache

The main bundle is one large script that V8 would compile from scratch at every start. A package ships its compiled
form, and every other build keeps one of its own.

**In a package.** While electron-builder packs, `beforePack` (`scripts/build/shipped-code.mjs`) runs the installed
Electron as Node over `out/main/index.js` and writes `index.js.v8-data` (V8's cached data of the outer code) and
`index.js.v8-data.json` (the SHA-256 of the source and of the data) beside it, inside `app.asar`.
`src/main/launch/shipped-code.ts` compiles with that data only after both hashes match, since V8 checks no more than the
source's length and the data carries no checksum (ADR-0123).

- **Only for the packing machine's own system and processor.** V8's data is made by the Electron that will load it, so
  a package for another one gets none, and the build says so. A macOS release packs Apple silicon and Intel on one
  machine: only that machine's kind has the data.
- **Only in a package.** `npm run build`, `npm run dev`, the end-to-end build and a run from source have none, and
  every build first removes what a pack left in `out/`.
- **The fallback.** With no data, silently; with data that cannot be used (a hash that differs, data V8 refuses, as
  under some `--js-flags`), after one `[orivon] shipped compiled code not used` line: the start loads the bundle through
  Node's compile cache, below. A start that uses the data does not turn that cache on.
- The start-up line says which it was, in `compiled`: `shipped`, `folder` or `none`.

**Everywhere else.** `src/main/start.ts` turns on Node's compile cache before it requires the bundle
(`src/main/launch/compile-cache.ts`), and the next start reads the compiled form back. It is kept in `compiled-code-cache/` in the data directory the default profile uses, one folder for
every profile and private session, since compiled code is the same for all of them. It holds compiled code only, no
personal data, and deleting it costs one slower start.

- **Keyed on path and contents.** A new build makes new entries, and a program that runs from a path that changes at
  every start (an AppImage's mount, a macOS app that Gatekeeper moved) has no cache.
- **Written out and trimmed 15 seconds after the start.** Node writes its entries at a clean exit, which a killed or
  crashed start never reaches, and a write costs main-process time the first window must not wait for. A folder over
  32 MB loses its oldest entries down to 16 MB.
- **Only a folder of the user's own.** On Linux and macOS the folder is made mode `0700`, and each start uses it only if
  it is a real folder (not a link) owned by the running user that no group or other user can write. On Windows it sits
  under the user's own profile path and inherits its user-only ACL, so nothing more is checked. A process running as
  the same user is not defended against (`docs/architecture/security-model.md` T24).
- **Never stops a start.** A cache that cannot be opened or trusted is one `[orivon] compile cache not used` line,
  with the reason, and a start that compiles as before; `NODE_DISABLE_COMPILE_CACHE=1` switches it off.
- **Not covered by the integrity check on `app.asar`**, unlike a package's own data. A same-user process that can write the folder can have the main
  process run code of its choosing; that risk is accepted, provisionally (`docs/architecture/security-model.md` T24).

The shell scheme and the internal scheme are registered with `codeCache`, so V8 also keeps the compiled scripts of the
browser's own pages: the shell's session is stored in the profile (`Partitions/orivon-shell/Code Cache`, and `Code Cache`
for the new-tab page), and the internal pages' session is in memory, so what it keeps lasts the run at most. The hosts
the main process forks start when something asks for one, never at every start, so they have no cache of their own.

### Licence notices

A bundled package's folder is not in the package, so its licence text travels in `resources/THIRD-PARTY-NOTICES.txt`.
`scripts/build/bundles/licence-notices-plugin.ts` runs in the main, preload and renderer builds and in the builds they start
(the page buffer and the page scripts of the built-in integrations); each adds the npm packages and the `vendor/` folders it loaded to one
set, and the renderer build, the last of the three, writes `out/THIRD-PARTY-NOTICES.txt` from it.
`extraResources` copies that file beside `app.asar`, and `files` keeps it out of `app.asar` so it is not there twice.

- **The shim's Worker runtime** is one prebuilt string ([`src/shim/worker/runtime.generated.json`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/worker/runtime.generated.json) of `orivon-shim`), so
  the plugin sees one module for it. The file's `packages` field lists the package folders inside it, which the
  generator writes from the bundler's metafile; the plugin finds each by its names, from the shim's folder, as Node
  does, since an install lays the shim's dependencies out its own way. It adds them, and a package that is not
  installed fails the build.
- **The built-in integrations' page scripts** (the AI agent's and the `web3://` integration's, `scripts/build/bundles/page-script.ts`)
  are bundled by builds of their own, and the main build embeds each result as text, so the packages inside them
  ship. The agent's curated set (`preact`) is read from `node_modules` and embedded as text, never loaded as a
  module, so `scripts/build/bundles/agent-build-data.ts` names its package folders itself (`noteEmbeddedPackage`).
- **A program carried as files under a licence of its own** (a pre-installed site, NymVPN) is loaded as no module, so
  `scripts/build/bundles/carried-program-notices.ts` names it: its licence, the address of its source, the licence text
  and the `THIRD_PARTY_LICENSES.txt` of its served tree.
- **A package with no licence file** takes the standard text of the SPDX licence its `package.json` declares
  (`scripts/build/bundles/licence-texts.ts`: MIT, ISC, BSD-2-Clause, BSD-3-Clause), with its `author` as the copyright holder, or
  the project its `repository` names when it has none. For `A OR B` it reproduces the first alternative that has a
  text (the licensee picks one). A licence with no text there fails the build until its text is added.
- **Provisional.** Whether shipping a generated notices file is the right answer is an owner question
  (`docs/open-questions.md` A291); the file is the recommended option there.

## Known gaps

What a real build leaves open. None of them blocks a build.

- **The `MimeType=` and `Actions=` composition (`protocols.schemes` -> `MimeType=`, `deb.desktop` ->
  `Actions=` and the two action sections) is documented behaviour, not observed.** Verify it against
  `release/*.deb` with the `dpkg -e`/`-x` commands above.
- **`StartupWMClass`/`executableName` (`orivon`) is a reasonable guess, not a confirmed match.**
  Nothing in `src/main/*.ts` currently calls `app.setName()` or sets an explicit window/app
  identifier, so Electron's runtime default may not agree with the
  string baked into the `.desktop` file until someone sets one explicitly. A mismatch here means
  taskbar/window-manager icon grouping can misbehave even though the app itself runs fine, so it is
  worth checking against the built `.deb`, not a launch blocker.
- **`linux.maintainer` reuses the fallback contact address already public in
  [`SECURITY.md`](../../SECURITY.md)**, because `package.json` has no `author` field and a
  `.deb` control file requires *some* `Maintainer:` entry. Revisit if the project ever wants a
  dedicated packaging/releases address instead.
- **`electron-builder` is pinned at `^26.15.3`** in `package.json`, npm's actual `latest` tag.
  v27 exists only as alpha prereleases and some of its documented behaviour does not hold for
  26.x; see section Version notes below.

## What this document does not cover

**Code signing with a bought certificate.** Not configured; section Windows and macOS says what a
person sees without it, and what adding it takes.

## Version notes: 26.x, not v27

Current electron-builder documentation describes **v27**, which exists only as alpha
prereleases; `npm install --save-dev electron-builder` installs **26.15.3**. The two generations
differ in ways that matter for this exact config, so write it from neither the v27 docs nor
memory (the `orivon-workflow` skill's tooling table: training data is stale here):

- **`asar` and native-module options are flat, top-level keys in 26.x**, not nested under a
  `nativeModules:` object as in v27. The 26.x schema rejects the nested form outright (see the
  `npmRebuild` key's comment in `electron-builder.yml`).
- **Three v27 behaviours are unverified against 26.15.3:** a generated Linux launcher script that
  any custom `.desktop`/AppArmor/MIME override must reference instead of the raw binary,
  `productName`/`executableName` being hard-validated rather than silently sanitized, and
  publishing requiring an explicit `--publish` flag. Re-check each live before relying on it.
