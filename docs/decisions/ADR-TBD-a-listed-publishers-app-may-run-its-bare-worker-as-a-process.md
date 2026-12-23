# ADR-TBD: A listed publisher's app may run its Bare worker as a process of the person's computer, behind three gates, beside the WebAssembly worker

- **Status:** accepted (2026-12-22; 2026-12-23: kept beside the WebAssembly worker for now). It amends
  [ADR-0040](./ADR-0040-native-shaped-node-features-run-as-webassembly.md) as
  [ADR-0046](./ADR-0046-an-app-s-children-live-until-its-last-page-closes.md) did. Everything it builds stays provisional.
- **Date:** 2026-12-21
- **Type:** security / architecture
- **Decided by:** owner (who is asked, and that a listed key is not asked; that a loopback page always is; the list's
  timing; that the whole is temporary; the loopback prompt's wording and this record; that it is kept beside the WebAssembly
  worker for now, for listed apps that need its speed or an add-on that one lacks); AI recommendation accepted with it (the
  mechanism, and four calls: a developer's key is the IPNS key their app is published under, the runtime ships in the installer,
  Pear's own updater is off, Linux and macOS come first)

## Decision

An app may start its Bare worker as an operating-system process, under a Bare runtime that Orivon ships and pins, when
its manifest declares the capability `bare.worker` and one of two things is true of the page's origin:

- **The page is published under an IPNS key on the allow-list** (`https://<label>.ipns.orivon`). The capability is
  granted with no question, on the first start and after every update of the app. The person may switch it off in the
  site's permissions, and the list never switches it back on. In a private window it is off for every app until the person
  switches it on there, for that window's life: the program can leave files on the computer that the window does not delete.
- **The page is on a loopback address.** The person is asked (at each session, and again once the origin's last page has closed or its worker declaration has changed), under a warning level above any Orivon
  shows today, and allowing takes two presses. Whether the developer's key is listed makes no difference.

Any other origin is refused with no question. Starting is refused too while a tunnel or proxy route applies to the app,
and where the platform has no pinned runtime or the runtime fails its size and hash. The process runs as the person,
with no broker rule applying to it, and Orivon stops it whenever what authorised it ends.

The allow-list is one IPNS file the owner publishes, read again every hour, whose last good copy stands for 24 hours.
**The whole of it is temporary and provisional**: the member `orivon.bare`, the capability, the three limits and the
list. It stands beside the WebAssembly worker a site ships for itself ([`ADR-TBD-a-site-brings-its-own-bare-as-a-webassembly-program`](./ADR-TBD-a-site-brings-its-own-bare-as-a-webassembly-program.md)),
which any site may use with no list and no question and which the shim starts wherever the site ships one. The process is
for a listed app that needs a real process's speed, or an add-on the WebAssembly program lacks, and it is removed when no
listed app needs either. This version never reaches
the person's ordinary use of an app that is not from a listed publisher.

## Context

Pear desktop apps are Electron apps whose peer-to-peer backend is a Bare worker, a separate process running
Holepunch's `bare` runtime and loading native add-ons: of the 530 npm packages Holepunch publishes, 117 declare one, and
only a real Bare runs all of them on the first day. The owner wants those apps to keep their behaviour when a developer
ports one to Orivon, and to ship a way for developers to do it soon. A WebAssembly worker that a site ships itself runs in
the page's own sandbox and needs no vouching, but its JavaScript is interpreted, many times slower than under native Bare,
and it loads only the add-ons linked into its program.

ADR-0040 says Orivon never starts an operating-system process for an app and offers no grant that means everything the
computer's user can do, and `security-model.md` requires an ADR before one exists.
[`child-process-design.md`](../planning/child-process-design.md) section 8 keeps a checklist for reopening
`subprocess`. The owner chose, knowing the cost, a native tier for this one feature as a short-term step, and amended
the consent the same day: a page published under a listed key gets the permission with no question, and a loopback
page is always asked, under the highest warning Orivon shows.

## The gates

Main checks these on every `orivon.bare.run`, and the ones that apply to a folder on every `orivon.bare.paths`; each
refusal names its gate in the error's message. The person is asked only after everything that would refuse the start
anyway has passed.

1. **The origin decides whether the person is asked.**
   - *A listed key:* granted. The pre-grant is derived from the list at each start and never written to the grant
     store, so a key that leaves the list loses it and nothing stored needs cleaning. A person's "off" is stored and wins
     over the list.
     A listed key says whose app it is, and only the reader of its address says which files are that key's. An
     integration the person installs may serve `ipns` addresses in place of the one Orivon carries, and Orivon checks no
     block of what a reader hands it. So the pre-grant covers only files that a package the browser itself carries read:
     the reader the pin of the app's files names (`src/main/bare/reader-gate.ts`), whatever serves the address now, and
     the reader of the asking page when that page is served live. Files read through a server another integration brought
     are left out too, since the pin does not say which reader read that server then. Such an app is refused `'denied'`, and
     opening it again from Orivon's own reader mends it. Asking the person instead was rejected: the question would name a
     publisher that nothing shows wrote the program.
   - *A loopback origin* (`127.0.0.1`, `localhost`, `[::1]`): asked, at gate 5. It carries no key Orivon can verify, so
     the list is never read for it. A yes covers the pack folder and entries the question showed and ends when the
     origin's last page closes (a reload keeps it); a no stands until the page that asked is loaded again.
   - *Anything else* is refused `'denied'`: an IPNS key not on the list, an ENS name (even one whose content hash is a
     listed key), an https site, a local file. A developer's key is the IPNS key their app is published under, which is
     the one publisher key Orivon already verifies.
2. **No tunnel or proxy route applies to the app.** The process dials the network itself, outside the broker and the
   tunnel (`check:egress` names it), so a start under a tunnel would show the person's address (T84). It refuses
   `'unavailable'` with a sentence saying why, for a listed key too.
3. **The platform is supported and the pinned runtime verifies.** Elsewhere the call refuses `'unavailable'`. Linux and
   macOS are the first targets; the Windows binary is pinned and the code path is built for it, untested. A Microsoft
   Store install refuses until the execution-alias question that package type raises is answered.
4. **The entry is one the manifest lists**, else `'invalid'`, and the app is under its worker limit.
5. **The person's answer, for loopback**, else `'denied'`.
6. **The pack is sound**, else `'invalid'`. The route, the grant and the listing are looked at again before the process
   starts, and the grant and listing once more after it.

A start that is refused behaves, to the app, as Node does when a program cannot start: its `Sidecar` gets `'error'` and
`'close'`, with the message that names the gate.

## The allow-list

- **What a key is.** An IPNS public key in the form of an `ipns://k51...` name. No new signing scheme is added.
- **Where it lives.** One file at one IPNS name the owner controls. The name is a constant compiled into the build,
  never a setting and never a page-supplied value. A build with no name has the feature off for every IPNS origin.
- **Format.** `{"format":"orivon-bare-allowlist/1","issued":"<ISO date>","keys":["k51...", ...]}`. A wrong `format`, an
  `issued` in the future, a file over 64 KiB, more than a few hundred keys and any entry that does not parse as a key
  are refused; keys are normalised to one encoding before they are compared.
- **Reading it.** Through the same path Orivon reads any IPNS content from main, so the signature check and the floor
  against an older record apply, and only while the reader of `ipns` addresses is the one the browser carries: a list
  that an installed reader served, or that was being read when the reader changed, is not taken.
- **When it cannot be read.** A fresh install with no answer has the feature off. The last good list is kept on disk and
  used for 24 hours, because IPNS answers slowly, or not at all, often enough to matter.
- **When a key leaves the list.** Its apps' workers stop, and its pre-grant goes, at the next fresh read. An install that
  cannot read the list keeps a removed key's no-question grant for up to 24 hours, and that time is never lengthened,
  because a key removed after it leaked keeps working silently until then.

## Starting the process

- **The binary is Orivon's, never the app's.** One pinned file per platform and architecture, shipped in the installer
  for the target platform only, fetched at build time from the pinned package and verified there as the local nodes are,
  and verified again, by size and SHA-256, before every start. **An operating-system `exec` reads the file again after the
  check, so the in-process second check the local nodes get is not available here**: a program that can write the folder
  between the check and the start can replace the runtime. The folder is one only Orivon writes, and that is the whole
  of the protection.
- **The worker pack** is a folder of the app's bundle, written by the port's build: `pack.json`, and the worker entries,
  their dependency closure and the `.bare` add-ons for one platform. Orivon checks it, writes it as regular files under
  a folder of its own beside the app's `orivon.fs` root, and starts only an entry inside it
  (`capability-api.md` section `orivon.bare`).
- **The process.** `[entry, ...args]` under the pinned runtime, four pipes with the fourth overlapped on Windows,
  never detached, a minimal environment that is not Orivon's own, the working directory in the pack.
- **Real paths.** The page computes paths (`os.homedir()`, `userData`, a picked folder) and hands them to the worker in
  its arguments and inside its own messages, which Orivon cannot read; translating arguments alone is not enough. So,
  under this grant, every path the shim hands the app is the real one, and the shim's `fs` maps the real per-app folder
  back onto `orivon.fs`. The page then learns real path names, **the operating system's user name among them**, and only
  under this grant.
- **Pear's own updater is off.** It replaces the app on disk from a `pear://` drive, which a pinned bundle forbids. The
  `pear-runtime` stand-in the shim provides refuses to construct it, and ported apps pass `--no-updates`.

## Stopping

Orivon closes the IPC connection first, so a worker that listens for it can finish, then kills the process and every
process descended from it after `LIMITS.bareStopGraceMs`. It stops a worker when its handle is released (which is the
page that started it closing or navigating away, so no worker outlives the last page of its app), when the grant is
withdrawn, when the key leaves the list at a fresh read, when a tunnel or proxy route is switched on for the app, and
when Orivon quits. No worker outlives Orivon. `handle-contracts.md` section BareWorker is the specification.

## What this version gives up

- **The worker runs as the person: the whole disk and the whole network.** No broker rule applies to it: no host
  pattern, no private-range refusal, no quota (T11), no per-grant revocation short of stopping it.
- **There is no operating-system containment in this version.** The compensating controls are the allow-list and the
  hash pin for a listed key, and the prompt for a loopback page. Containment is the step that could take a native tier
  beyond listed developers.
- **The app supplies machine code.** Its `.bare` add-ons are pinned by the bundle hash for a listed key, and by nothing
  for a loopback page, but Orivon does not inspect or sign them.
- **Listed apps reach ordinary people, and nobody is asked.** Anyone who opens a listed publisher's published app runs
  that app's worker without a question, and every update of the app runs the same way. Nothing in the tab or the site's
  panel shows that a worker is running; the only way to stop one is to switch off the site's permission row.
- **Whoever holds a listed key can ship code that runs with full access on the computer of everyone who opens the app.
  Whoever holds the list's own key can add any key and get the same result on every Orivon that reads the list.** That
  key is the feature's single point of compromise and is kept offline. This is the new threat T-TBD.
- **On loopback, the prompt is the only gate.** Any program on the computer that serves a page there can ask, including
  a local server that relays content from the network, and what it serves is what runs.
- **A yes is for an origin, not for a program.** Another program that takes the same port while a page of the origin is
  still open runs under the earlier yes.
- **A first start of the pinned runtime may raise the operating system's own firewall question** about a program the
  person has never heard of.

## The loopback prompt

The prompt is a new capability kind with its own question, drawn in a style above `QuestionSpec.warning`, which marks
today's top level and which a local file's question already uses. It follows
`src/main/consent/local-file-consent.ts`: warning style, the origin as the header, a message that says what is not
checked, the declared rows and the address as its detail, and a second button that answers only on a double press.
No Web3 Score level softens it, and it is never lowered, nor its second press dropped, to make testing easier.

- **Band above the title:** `Highest risk`
- **Header (the origin):** `http://127.0.0.1:5173`
- **Title:** `Let this page run a program on your computer?`
- **Message:** `This page is not from a developer Orivon knows. The program it starts can do everything you can do on this computer, and no Orivon protection applies to it. Allow it only for code you are writing yourself.`
- **Detail lines:**
  - `Run a program on your computer with everything you can do on it`
  - `Programs it may start: main.js` (the manifest's `entries`)
  - `Its files come from this page's own server, and Orivon does not check them`
  - `http://127.0.0.1:5173`
- **Buttons:** `Don't allow` (also the cancel answer) and `Allow (press twice)`.

The row a listed publisher's app shows in the site's permissions, granted and switchable, reads
`Run a program on your computer with everything you can do on it`, the same sentence as the first detail line.

## `child-process-design.md` section 8: each point, and whether this version meets it

| # | Point | This version |
|---|---|---|
| 1 | A named app with no WASI route | **Met in part.** A Pear desktop app has a WebAssembly route. One that needs an add-on with no WebAssembly build, or more speed than an interpreter gives, has none |
| 2 | A separate kind, never merged, never silenced at Level 4, whose prompt says "Run a program on your computer with everything you can do on it." | **Met for a loopback page, and not for a listed key.** The kind is its own (`bare.worker`) and no level silences the loopback prompt. A listed key is granted with no question, on the owner's decision, so the sentence is a row there and not a question |
| 3 | The binary is a pinned bundle asset | **Met for the runtime, in part for what it runs.** The runtime is pinned and verified before every start, with the limit above. The app's `.bare` add-ons are pinned by the bundle hash for a listed key and unpinned for loopback |
| 4 | Network reach declared as the app's own `tcp.connect`, `udp.send` and listen grants, offered only to an app that holds the unlimited forms | **Not met.** The process dials outside the broker, so nothing the app declares or is granted bounds it; refusing a start while a tunnel or proxy route applies is the only network gate |
| 5 | Operating-system containment where it exists, refusal where it does not | **Not met.** No platform contains the process in this version, and Windows is not refused for want of a sandbox. Containment is the work that would take this beyond listed developers |
| 6 | A supervisor: kill on tab close, revoke and quit, no orphaned daemons | **Met.** The stop sequence above, on every cause named there |
| 7 | An ADR | This one |

## Alternatives considered

- **Only the WebAssembly worker.** It is for everyone and needs no list. It leaves out an app whose worker computes a lot or
  loads an add-on that is not linked into the program, so listed apps keep this one for now.
- **Ask for every start, listed key or not.** Rejected by the owner: a published app from a developer he lists must
  work on first open, and a question about a program the person has never heard of teaches them to press Allow.
- **A Developer setting that lets loopback pages through unasked.** Rejected by the owner: every loopback page is asked,
  because a local server that relays content from the network can serve a page there.
- **A list of ENS names as well as IPNS keys.** Rejected: an ENS name's content hash can be changed by its owner without a
  signature Orivon verifies in the same way, and the IPNS key is the one publisher identity Orivon already checks.
- **Fetch the runtime on first use.** Rejected for this version: a new pattern for a pinned resource, where shipping it
  in the installer reuses the local nodes' (44 to 48 MB more per platform).
- **Contain the process in an operating-system sandbox.** Not built here: it is unsized per platform, Windows has no
  free-standing equivalent, and `child-process-design.md` section 8 point 5 says refusing is the honest outcome where
  none exists. It is the step beyond listed developers.
- **A container or a person-picked program** (`child-process-design.md` shapes D and C). Neither starts the pinned
  worker an app ships.

## Reasoning

The owner's audience is developers who port an app, and what he wants them to see is that it already works. A listed
publisher is a developer the owner knows; the allow-list turns that knowledge into a grant with no question, and the
loopback prompt covers the developer who is writing the app and has no published key yet. Both gates are about who
wrote the code, which is the only thing that bounds what a process with the person's rights does, and neither is
softened for convenience. Everything that can be pinned is: the runtime by hash, the worker's files by the bundle hash
and `pack.json`, the origin by the key. What cannot be, the process's own behaviour, is bounded by who is trusted to
write it and by the person's switch.

The version is built to be removed: one member, one capability, three limits and one list, each marked provisional, and
a shim stand-in that keeps the app's own code unchanged between this and the WebAssembly worker: it starts the one the
site ships, and this one where the site ships none.

## Consequences

- **A new capability kind, `bare.worker`,** with its manifest field `capabilities.bare.worker` (`pack`, `entries`), its
  member `orivon.bare`, its handle `BareWorker` and three limits (`barePackMaxFiles`, `barePackMaxBytes`,
  `bareStopGraceMs`). `src/contracts/` carries them as one new file, `bare.ts`.
- **The docs this ADR names change with it:** `capability-api.md` (section `orivon.bare`), `handle-contracts.md`
  (section BareWorker), the `subprocess` paragraph and a new threat T-TBD in `security-model.md`, `egress.md` (a program
  Orivon starts that dials outside the broker), and `features.md`. ADR-0040's Amendments gain a line when this ADR is
  accepted.
- **Tied to Electron:** the spawner, the allow-list's subsystem, the consent question and the worker pack's folder
  (`src/main/`). **Durable:** the contracts and the docs that specify them, until they are removed with the feature.
- **Every piece shows its state in `orivon://report`** (Rule 19): the running workers, the pinned runtime's state, the
  allow-list's age, size and last error.
- **A start under a tunnel or proxy is refused,** so a person who routes a Pear desktop app through a tunnel cannot run
  its worker. A tunnel cannot carry a process Orivon does not own the sockets of.
- **A guard fails a `child_process.spawn` of app-supplied code anywhere else in `src/main/`,** as one already does for
  utility processes.
- **The release owes:** the contracts change as its own pull request first; the shim change and its pin; a threat
  number for T-TBD; the `### Changed for apps` lines; catalogue rows and their end-to-end spec; the Windows and macOS
  run; and the list's IPNS name, which the build carries as `null` until the owner publishes one.

## Removal

When no listed app needs a process any more, this feature is removed in one change: the member, the capability kind and its
limits, the allow-list, the spawner, the consent question, the pinned runtime and this document's amendment of ADR-0040.
An app that still used it ships its worker as a WebAssembly program first; its own code stays as it is, since the shim's
stand-in starts either. An app whose add-ons have no WebAssembly build is then unsupported until containment exists for a
native tier.

## Reversibility

- **Cost to reverse:** moderate. It is one contracts file, one subsystem and a shim stand-in, and no app contract
  outside Pear desktop apps depends on it.
- **What would make us revisit:** the WebAssembly worker running an app's code fast enough, with the add-ons it needs, for
  every listed app; a listed key's code being used to run
  something on a person's computer that its publisher did not mean (the key is removed from the list at once); or the
  list's own key being at risk (a build that carries a new list name replaces it).
