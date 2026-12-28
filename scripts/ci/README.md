# `scripts/ci/`

How CI decides which end-to-end specs to run and how it splits them, and how to run Orivon on Windows and macOS
from any machine. Each script is an exported pure function
with a CLI block, unit tested in `tests/`; they import `node:*` and sibling guard scripts, nothing from `src/`.

| Script | Does |
|---|---|
| `select-e2e.mjs` | Prints a plan: `none`, `impacted` (the specs the changed files reach) or `full`, and the shards. The `scope` job of `ci.yml` runs it with the event, the base ref and the labels. Run it yourself to see what CI would run for your branch: `node scripts/ci/select-e2e.mjs --base origin/main` (`--explain` lists each changed file's rule, `--json` the shards). It enforces nothing |
| `check-impact-map.mjs` | The guard behind `npm run check:impact-map`: every directory directly under `src/` and `src/main/` has a rule in `test/impact-map.json`, every rule names real areas and matches real files, every area folder of `test/` has a rule for edits to its own specs |
| `electron-version-changed.mjs` | Prints `changed=true` when the branch moves the Electron range in `package.json` or the version `package-lock.json` resolves, against `--base <ref>`; the `scope` job's output decides whether `ublock-gate` runs ([`testing.md`](../../docs/development/testing.md) section Electron upgrades). A base it cannot read counts as changed |
| `refresh-weights.mjs` | Rewrites `test/spec-weights.json` (seconds per spec file) from the log of a CI e2e job: `gh api repos/<owner>/<repo>/actions/jobs/<job id>/logs \| node scripts/ci/refresh-weights.mjs`. The weights only balance the shards |
| `cross-os.mjs` | Starts `.github/workflows/cross-os.yml` (or `release.yml` with `--packaged`) on the pushed branch, waits, downloads what each system saw and prints a summary (section Other systems). Its `--matrix` mode is the workflow's own list of systems |
| `fetch-release-package.mjs` | Downloads a published release's package for the system it runs on (the deb, the Windows installer, the dmg of the Mac's architecture), checks its SHA-256 against the digest GitHub reports and prints the path. `release.yml` runs it to time a baseline release (section Other systems) |
| `live-session.mjs` | Starts `.github/workflows/live-session.yml` and drives Orivon on one runner step by step from a terminal (section Live sessions) |
| `linux-distros.sh` | Run by [`linux-distros.yml`](../../.github/workflows/linux-distros.yml), weekly and on a change to the Linux packaging, inside the bare image of a distribution: installs the package, fails on a library nothing brought in, and opens a `.eth` site in it |
| `eth-canary.mjs` | Runs the live `.eth` spec once per setting a computer can have (clock, time zone, language, profile path) and writes the table of what opened; `eth-canary-packaged.mjs` opens one `.eth` site in an installed package over Chromium's DevTools port; `eth-canary-sites.mjs` is the list of sites (section The eth canary) |
| `eth-canary-profile.mjs` | Opens a `.eth` site over each state a profile can be left in: an older release's, weeks old, damaged, on a full or read-only disk, held, or in use |
| `install-package.mjs` | Installs a package the way a person does (the NSIS installer, the dmg, the deb) and prints the program's path |
| `eth-canary-network.mjs` | Opens a `.eth` site once on each bad network (servers blocked, lines slow or lost) and on a weak computer, each in a network namespace of its own, and writes the table (section The eth canary); `eth-canary-probe.mjs` shows from inside that a row's blocks took, `eth-canary-ipv6.mjs` makes the network with only IPv6, `eth-canary-weak.mjs` the weak computer |
| `eth-canary-network-table.mjs` | The words of that table |
| `eth-canary-sleep.mjs` | The bad-network rows where the computer sleeps and wakes |
| `eth-canary-proxy.mjs` | The rows of a system with a proxy; `eth-canary-proxy-server.mjs` is that proxy |
| `eth-canary-system-proxy.mjs` | The setting where Windows' or macOS's own proxy is a program on the computer |
| `eth-canary-network-rules.mjs` | What a network row does to the network, and whether it took |
| `eth-canary-ports.mjs` | The rows of a network that lets out only DNS and the web's two ports |
| `eth-canary-cap.mjs` | The rows of a national network that freezes long answers, alone and with names and servers blocked too; `eth-canary-ranges.json` holds the hosting networks' address ranges |
| `eth-canary-inspect.mjs` | A program that inspects HTTPS with a root of its own, for the network rows; `eth-canary-probe.mjs` checks from inside a row's namespace that the network is as asked |
| `live-host.mjs` | The runner's side of a live session: launches Orivon, runs the caller's Playwright code, opens the tunnel |

## The rules

| Event | e2e |
|---|---|
| push to `main`, the nightly run, the `ci:e2e-full` label, a dispatch with `areas=all` | every spec |
| a pull request from this repository | the specs its changed files reach |
| a pull request from a fork | none, until a maintainer adds the `ci:e2e` label; then as above |
| only documentation, devlog, history or unit-test files changed | none |
| a changed file the map does not know, or one that wires everything | every spec |

`test/impact-map.json` holds the rules. The most specific prefix wins; `*` at the end of a prefix is a name
prefix. A rule runs `@core` (the app core: every spec the catalogue names as proof, plus `capabilities`,
`app-loading`, `node-runtime` and the adversarial QA spec), `@full`, or area folders of `test/`. The broker,
contracts, preload and loader map to the app core, so a change there always runs every proof of what an
app relies on. So does a new version of the Node shim (`orivon-shim`) when it is the only change to
`package.json` and the lockfile moves only the shim's own entries (the package, those nested in it, and its
value in the root entry); any other change to either, a hoisted dependency of the shim included, runs every
spec. A new `src/` directory fails `check:impact-map` until it has a rule.

## Shards

The selected specs are packed, longest first, onto the lightest of at most fourteen shards of about four minutes each
(`TARGET_SECONDS`, `MAX_SHARDS` in `select-e2e.mjs`), by the weights in `test/spec-weights.json`; a file with no
weight counts as the median. Each shard runs on its own runner. Refresh the weights when the suite's shape
changes enough that shards drift well apart.

## Other systems

[`cross-os.yml`](../../.github/workflows/cross-os.yml) runs Orivon from source on GitHub's Windows and macOS runners,
the way a person on that system runs it: `npm ci`, whose `postinstall` runs the Rule 8 guard over that system's own
dependency tree, the build `npm start` makes, `smoke`, then e2e specs, by default the QA
states spec, which saves a screenshot of every state it reaches, and the address-bar copy spec, which reads the
real clipboard back on Windows and macOS. It runs every night on `main`, on a pull request that
changes the install, the launch scripts, `package.json` or `src/main/os/` (install and `smoke` only), and on demand:

```bash
git push                                         # the runners test the branch as it is on GitHub
node scripts/ci/cross-os.mjs                     # Windows and macOS, smoke and the QA states
node scripts/ci/cross-os.mjs --systems windows --specs "test/window/e2e-launch.test.ts"
node scripts/ci/cross-os.mjs --systems macos --specs "test/tabs test/window" --shards 6   # folders, six runners
node scripts/ci/cross-os.mjs --specs none        # install, build and smoke only
node scripts/ci/cross-os.mjs --packaged          # release.yml: build, install and launch each package, and time its start
node scripts/ci/cross-os.mjs --packaged --baseline v0.1.0   # ... and time that release's package beside it
node scripts/ci/cross-os.mjs --run latest        # read main's last nightly run, start nothing
```

It polls quietly, so it can run in the background; a run takes about five minutes. A folder stands for every spec under
it, and `--shards` splits each system's specs across that many runners by their recorded seconds
(`test/spec-weights.json`), as CI splits its e2e shards; a Windows or macOS runner takes two to three times as long as
a Linux one, so give each runner about five minutes of recorded seconds. Each run's name carries a tag, so runs started
at once on one commit each find their own. The summary names each failed step
and smoke check; the evidence lands in `qa-artifacts/cross-os/<run id>/<system>/` (`<system>-<shard>/` for a shard): `smoke.out`, `install.log`, the
failed job's `job.log`, and `qa-artifacts/latest/` with the screenshots and `inspect.md`, read as the `orivon-qa`
skill says. Pixel baselines are never compared there (`CI=true`): read the screenshots, do not diff them.

A Windows job runs in the hosted runner's default `TEMP` (`C:\Users\RUNNER~1\AppData\Local\Temp`, 36 characters), so a spec's
profile folder (`orivon-test-` and six more characters under it) is 55. Windows makes a path of at most 259 characters and Electron's binary
declares no long-path support, so a service worker whose cache has no room for its deepest file fails its install without a word, and a page
it should answer is not answered. With a session folder named from 32 digits of a hash, that file
(`Partitions\app-<32 hex>\Service Worker\CacheStorage\<40>\<36>\index-dir\the-real-index`) is 234 characters deep there, and 242 in the
longest session folder name, a sealed integration host's (`integration-<32 hex>`). `test/app-loading/e2e-app-service-worker-cache.test.ts`
fills such a cache, and a spec that fills one on Windows says how long its path is (`test/web3/reask-support.ts`). That the default `TEMP`
leaves room is arithmetic, provisional until a Windows run passes those specs; they fail by name when it does not.

The macOS runner's screen is 1024x768 and AppKit keeps a window's height inside the screen less the menu bar and the
Dock, so the workflow hides the Dock before `smoke`: a window gets the height a Mac without a Dock gives it, not 677 px.
The screen's visible frame is in `cross-os/screen.txt` of the evidence.
A launch of the test build, the one the specs make, also lets the window pass the screen (`ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN`,
which `launchElectron` sets on macOS), so the 1280 by 800 window `prepareWindow` asks for is held there as on Windows and Linux; `smoke`
runs the ordinary build, which has no such seam and keeps the real cap.

### Timing a start

`--packaged` also times how long each package takes to show the browser. After its smoke, each leg runs
[`scripts/qa/first-start-probe.mjs`](../qa/first-start-probe.mjs) on the package it installed, three launches per series
(five for the Linux deb): the deb on Linux, the installed program on Windows and the copy the one-line installer made on macOS
(Apple silicon). The Linux leg also times what the one-line installer makes, through its launcher
(`linux-oneline.json`: the AppImage unpacked once at install time and started from disk with no FUSE, which is what a person
who pastes the install command runs), and for comparison the plain AppImage as it is without the install: unpacked at every
start (`APPIMAGE_EXTRACT_AND_RUN`, which is what a person does where it cannot mount:
`linux-appimage-extract-and-run.json`), then mounted (`linux-appimage-mounted.json`). Read the three
beside the deb's `linux-current.json` from the same run: the install should cost what the deb does. A first start
is a new profile, as a first click gets; a next start is that many launches on one profile after one that is not counted.
The leg uploads `start-probe/<system>-current.json` as the artifact
`start-probe-<linux|win|mac>`, and `cross-os.mjs --packaged` downloads them to
`qa-artifacts/cross-os/<run id>/start-probe/` and prints a table (median, minimum and maximum, in ms) per file. A
launch that fails is named in the table.

One of these steps is a gate, the Linux deb's: it runs with `--bare` (the Electron of `node_modules`) and `--budget`,
and fails the job when the first window is over `max(1000 ms, bare median x BUDGET_FACTOR_PACKAGE)` in two runs of a
series ([`testing.md`](../../docs/development/testing.md) section A slow start). The others (AppImage, one-line install,
Windows, macOS, baselines, profiles) are evidence and cannot fail the job.

With `--baseline <release tag>` the run also gets the input `baseline_release`: each leg downloads that release's package
for its system with `fetch-release-package.mjs` (SHA-256 checked), puts it where it cannot touch the branch's
(Linux installs its deb over the one just timed; Windows installs into a folder of its own, which still uninstalls the
branch's package, so its step runs last; macOS copies the app out of the dmg) and times it the same way into `<system>-baseline.json`, so one run answers "faster or slower than that
release" on all three systems. The same program times any package by hand, an installed one or an unpacked build:

```bash
node scripts/run/run-headless.mjs node scripts/qa/first-start-probe.mjs /opt/Orivon/orivon --runs 5 --json start.json
```

A run on a developer's own machine is not representative: time packages on the runners, or on a machine nothing else uses.

Each leg also runs the probe once more with `--runs 1 --profile start-probe/profiles` (`<system>-profiled.json`): one first
start and one next start, each asked for a CPU profile of the main process's start (`ORIVON_STARTUP_PROFILE`). It is a run of
its own because a profiled start is slower, so the timed series stay clean. The profiles go up with the timing JSON
(`start-probe/profiles/first-1.cpuprofile`, `next-1.cpuprofile`), `cross-os.mjs --packaged` brings them back and says where, and
`<system>-profiled.json` holds the start-up lines of the same two launches: read a window of a profile with
`node scripts/qa/startup-profile-summary.mjs <file> --from-ms <mark> --to-ms <mark>`, taking the marks from that file's
`first.runs[0].record.marks` or `next.runs[0].record.marks`. The from-source smoke of `cross-os.yml` writes one more, of its
single launch, as `cross-os/startup.cpuprofile` in each system's artifact.

### Live sessions

When one run's screenshots do not settle a question, [`live-session.yml`](../../.github/workflows/live-session.yml)
keeps Orivon running on one runner and takes Playwright code from a terminal one call at a time, as a local e2e
session does:

```bash
git push                                                   # a branch, never main: the runner builds it as it is on GitHub
node scripts/ci/live-session.mjs start --system windows    # about five minutes; says when it is live
node scripts/ci/live-session.mjs eval --system windows "app.windows().map((p) => p.url())"
node scripts/ci/live-session.mjs eval --system windows --file probe.js --timeout 120000
node scripts/ci/live-session.mjs shot --system windows     # the whole screen; `shot <url part>` for one view
node scripts/ci/live-session.mjs log --system windows      # the main process's last 300 lines
node scripts/ci/live-session.mjs restart --system windows  # a fresh launch; --options '<launchElectron options>'
node scripts/ci/live-session.mjs status                    # every session this machine started
node scripts/ci/live-session.mjs stop --system windows
```

The code is the body of an async function that sees `app` (Playwright's `ElectronApplication`), `chrome` (the
shell's page), `page(urlPart)`, `shot(target, name)`, `log(...)` and `helpers` (`test/support/smoke-helpers.mjs`); a
lone expression is returned. One call runs at most 90 seconds, because Cloudflare ends a response at 100; split
longer work into several calls, which run one at a time. Pictures land in `qa-artifacts/live/<run id>/`;
`shot('desktop')` is the only one that shows the system's own window buttons and menu bar. The code may run a
command on the runner through `process.getBuiltinModule('node:child_process')`: on macOS, `osascript -l JavaScript`
posting a `CGEventCreateMouseEvent` moves the real pointer, as when revealing the bar macOS slides down in full
screen. The runner is reached through a Cloudflare quick tunnel. It is given only the SHA-256 of a token made on
the caller's machine
and kept in `qa-artifacts/live/<system>.json`, and it refuses every request without that token. Whatever the session
prints, Orivon's own log included, is uploaded with the run's evidence, which anyone can read. A session ends on
`stop`, after `--minutes` (60 by default, at most 300), or after 20 minutes without a request. A pull request that
changes the live session's files starts one on each system and drives it once through the tunnel.

## The eth canary

[`eth-canary.yml`](../../.github/workflows/eth-canary.yml) runs every night (in the official repository only), on demand, and on a pull request that changes
the workflow, the live spec, these scripts or the default servers' test. It is not a required check. Six kinds of job:

- **default servers**: `src/packages/helios/integration/tests/live-default-servers.test.ts` with `ORIVON_LIVE_ETH=1`: every server
  in the defaults resolves on Quad9 and answers. The job reads the `Tests` line, because a skipped test exits 0.
- **from source**, one job per system: the e2e build, then `eth-canary.mjs`, which runs
  [`src/packages/helios/e2e/e2e-eth-live.test.ts`](../../src/packages/helios/e2e/e2e-eth-live.test.ts) under each setting in turn, each on a fresh
  profile. The table of seconds or failures is in the run's summary; each setting's `result.json`, screenshots, the
  words of the page, report's text and the verifier's log lines are in the artifact. A try that did
  not open also keeps the address bar, every page's address and words, their pictures and the last 200 lines of the log,
  and the table says how many first tries failed, which a second try that opens would otherwise hide.
- **network**: one job builds once and uploads the build, the local nodes' files and the bundled extension; then up to
  eight runners at a time each take at most two rows of `eth-canary-network.mjs`, one real load a row on a fresh
  profile, with no retry and nothing pressed. A last job puts every row in one table. It uses a named network
  namespace joined to the runner by a veth pair rather than slirp4netns, because a runner has passwordless sudo and
  nftables and `tc netem` on that pair never meet the runner's own connection to GitHub. A blocking row first shows
  from inside that its hosts cannot be reached while another can; if not, the row is `not applied`. A job is red for
  a row that should open and did not, or could not be tried. A row marked `known` in the script says why it fails
  today and does not turn a job red; when one opens, the table says to remove the mark.
- **newest release**, nightly and on demand: the published package installed and started, opening one site.
- **package of this commit**: the deb and the Windows installer built from the commit, installed by
  `install-package.mjs` and opening one site, so a fault only a package has shows before a release is cut.
- **installed**, on demand with `package_run`: the packages of one `release.yml` run installed on every Windows and
  macOS runner image. Release 0.1.1 is used once and then updated in place, keeping its profile; fresh profiles follow,
  under a system proxy, a folder path with letters outside ASCII and wrong clocks (`eth-canary.mjs --package`). On a
  Mac, a dmg signed ad hoc (a pull request's `release.yml` run) asks the keychain's permission for the key a signed
  release wrote, which blocks every page, so the job removes that item first; a signed run's dmg tests the update as a
  person gets it.

```bash
gh workflow run release.yml --ref main                                  # build the packages, note the run id
gh workflow run eth-canary.yml --ref <branch> -f package_run=<run id>    # -f package_platform=win or mac for one system
```

A clock that jumps hours or days forward makes Windows start every overdue task (Defender's update among them), which
fills a runner's processors and disk for a minute or more and is nothing a person with a wrong clock meets. So on
Windows the row after such a jump (into `clock-2d-ahead`, or back from a clock hours behind) starts only once the
processors have been under 15% busy for 10 s, at the earliest after 20 s and at the latest after 8 minutes, and its
note says how long it waited. Those rows are the last ones, so nothing else starts into that work.

The `system-proxy` setting (`eth-canary-system-proxy.mjs`) sets Windows' or macOS's manual proxy to a program on the
computer, the network left open; it fails if that proxy is asked for a `.eth` name, or for none of
the servers Orivon asks. `system-proxy-sign-in` is the same with a proxy that wants a username and password.

The clock, time zone, language and proxy rows change the computer, so they run only on a GitHub runner. Anywhere else the
script runs the rest and says which it left out:

```bash
node scripts/build/build-e2e.mjs
node scripts/ci/eth-canary.mjs --settings default,profile-non-ascii,profile-long
```

The `registry-tools-off` settings (Windows runners) put the policy that blocks `reg.exe` in place for their row, and `proxy-leftover`
the values a proxy program leaves when it stops badly.

To run some bad-network rows alone, give their ids as the workflow's `rows` input (`all` for every row the
nightly run has; an `onDemand` row runs only when named; the other jobs are then skipped), and `repeat` to run each several times on different runners, for a before and after:

```bash
gh workflow run eth-canary.yml --ref <branch> -f rows=drop-quad9,rate-512 -f repeat=3
```

The table gives when each page was readable (its title and text there) and when it was whole (every file in, which is
what opening means), how much of the page's files had arrived, and how old the blocks the light client was given were.
A row on a slowed line waits 300 s for the whole page. A `known` mark is removed only once its row opens repeatedly.

The rows script runs only on a Linux GitHub runner; anywhere else it refuses.

A `proxy-` row (`eth-canary-proxy.mjs`) sets a proxy as the system's own, in GNOME's settings in a folder of the
row's (or in `http_proxy` and `https_proxy`), and runs it outside the namespace (`eth-canary-proxy-server.mjs`: HTTP
with CONNECT, SOCKS5, and a proxy script). Every other connection out is recorded in `direct.json`, and refused unless
the row is `-open`; `proxy.jsonl` is each host and port the proxy was asked for. A row fails, known or not, if the proxy
was asked for a `.eth` name (security-model T90); on the open network it also fails if anything went round the proxy, but for the question secure DNS asks
Quad9 as the browser starts, which its note names.

An `only-web-ports` row (`eth-canary-ports.mjs`) lets out DNS and TCP 80 and 443 alone, as a hotel or office
firewall does: everything else is dropped, UDP to 443 too, and in the `-reject` row TCP is answered with a reset.

A `cap-16k-` row (`eth-canary-cap.mjs`) lets every connection to some hosting networks begin and freezes it once 16 kB
have come in, as some national networks do: Cloudflare's ranges, those and Hetzner's, OVH's and DigitalOcean's, or
every connection. The ranges are in `eth-canary-ranges.json` with the day they were read; a range a network took since
is not capped. Before the load a long answer from those networks must be cut, and the table counts the connections that
froze by the servers Orivon asks (some share an address, and are named together). `strict-dns-first` drops every
DNS-over-HTTPS server, answers some names wrongly and resets the first beacon server and the first IPFS lookup
service; `strict-all` is that and the freezing together.

An `ipv6` row's namespace has no IPv4 route; one dummy adapter holds 172.17.0.1, as a container bridge does. Its DNS server (unbound) answers every name with an address
inside `64:ff9b::/96`, and a translator outside (tayga) carries the connections on. A runner has no IPv6 of its own, so
the servers Orivon is known to ask keep their own IPv6 address, mapped to their IPv4 one; a peer's IPv6 address cannot
be reached. `connect.txt` in the row's evidence is every `connect()` of the browser, and the table lists what was
dialled with no way there.

A `limit` row puts Orivon, and nothing else, in a cgroup: half a processor core's worth of time, 3 GB of memory, or a
disk of 30 MB and 120 operations a second. `cpu.json` says what each process used, second by second, and the table
names the processor, since half of a runner's core is faster than half of an old laptop's. `measured` limits nothing
and is what the others are read against.

A `sleep-` row (`eth-canary-sleep.mjs`) puts the computer to sleep with the first page open, or while it loads: every
process of the browser is stopped, the namespace's link goes down, and on waking every connection from before has its
packets dropped for good. Then a second name opens in a new tab and the first is reloaded, each to be readable within
20 s of what the first load took; `idle-second` leaves the browser alone as long instead, to tell a slow site from a
slow waking. Both clocks move during the sleep, as on Windows: no runner can be made to stand its
monotonic clock still, as a suspended Linux or macOS machine does. The 40 minute and 5 hour rows and `idle-second` run only when named:

```bash
gh workflow run eth-canary.yml --ref <branch> -f rows=sleep-40m,sleep-40m-late,sleep-5h
```

A `filtered` row gives the namespace a provider of its own, `eth-canary-filter.mjs`: its DNS server at 10.213.0.1 answers
the names in `FILTERED` wrongly and passes the rest to the runner's upstream, and the names it takes to its own server
meet a certificate for another name.

A row's namespace is made by `setUp` in `eth-canary-network.mjs`, once per row, and removed after it:

| Piece | What it is |
|---|---|
| `ethnet` | The namespace the spec, Xvfb and Orivon run in (`inNamespace` enters it as the runner's user). Its `resolv.conf` is `/etc/netns/ethnet/resolv.conf`, naming the runner's upstream DNS server |
| `veth-eth`, `veth-ns` | The pair joining it to the runner: `veth-eth` (10.213.0.1) outside, `veth-ns` (10.213.0.2) inside, offloads off. All the row's traffic off loopback crosses it, forwarded and masqueraded |
| `table inet ethnet` | nftables, outside, on the `forward` hook (`ruleset`): the blocks and their counters |
| `netem` | On `veth-ns` for what leaves, on `veth-eth` for what arrives (`slowDown`) |

A capture or a counter goes on `veth-eth`, from outside, after `setUp` in `runRow` and read before its `tearDown`:
`tcpdump -i veth-eth -w <folder>/row.pcap` sees each server's address before masquerading, and a chain added to
`table inet ethnet` counts by address. The table's `link carried` is `veth-eth`'s transmitted bytes: everything sent
into the namespace, the page's files and all else.

Before publishing a release, run it on the release candidate's branch (Actions > Eth canary > Run workflow).
