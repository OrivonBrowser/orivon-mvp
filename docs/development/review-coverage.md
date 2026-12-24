# Review coverage

Which pull requests have been independently reviewed, and by what, used to exist in **no label,
no field and no document**, only in prose inside fleet ledgers kept outside this repository
(`docs/open-questions.md` A126). The owner had to reconstruct the gap by hand and hand the list
over; it could not be derived from the repository at all. This is that record, moved in-repo.

## What belongs here

Not every merged PR gets a row. An ordinary PR merges on its own author's testing, as this
repository has always allowed, and that is not a gap this document exists to close.

An entry belongs here when an **independent** review pass ran over a PR or a range of them,
independent meaning a second reader, human or agent, checking work that was not their own:

- a conductor's hand-review of a diff (the standing carve-out for `src/broker/` and `src/main/`,
  from `.claude/unattended-run-protocol.md`'s "Which model runs what": those two
  directories are hand-reviewed personally, never trusted from a lane's own report alone);
- an `adversarial-reviewer` or `named-persona-adversarial-review` pass (the `orivon-workflow` skill's
  review shape: run at the end of a build step, on the broker and the app loader at minimum);
- a `/claude-security` scan (the `orivon-workflow` skill's tooling table: end of build step 2, and before
  packaging);
- a clean-checkout verification: a fresh clone and install, run to catch what a shared
  `node_modules` symlink across worktrees cannot.

Record the range, what ran, who or what ran it, and the outcome in aggregate, not a
re-narration of each individual finding, which belongs in `open-questions.md` or in the PR
itself.

## Where the record starts

**Nothing before PR #163 is recorded here.** That is not a claim that earlier PRs went
unreviewed: `docs/planning/audit-2026-08-25.md` records five independent audits that predate
this document, and the tooling table (now in the `orivon-workflow` skill) has required `adversarial-reviewer` and
`/claude-security` at named points since 2026-08-25. It is only that no one brought the record
inside the repository before now, so the honest state of everything earlier is **unrecorded**,
not **unreviewed**. Do not read an absence above this line as a finding.

## Log

### PRs #163-#182: build step 4 landing and hardening pass (19 PRs, 2026-09-13/14)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review | Every diff in this range touching `src/broker/` or `src/main/`, applied PR by PR as each one merged | Caught issues before merge within this range: for example three rationale comments ("nothing calls this yet") that had gone stale between being written and tonight, fixed conductor-authored in PR #177 before they could mislead a later reader |
| Three-reviewer adversarial pass | The 93-file, ~7400-insertion step-4 landing (PRs #163-#177) as a whole, once it was complete, split by axis rather than by file count: adv1 (the consent and grant path), adv2 (the loader and pinned-bundle serving), adv3 (the seams between PRs, the axis no single-PR review can see) | 10 issues found. 8 fixed in the same run (PRs #179-#181); 2 filed open and still unresolved: `open-questions.md` A157 (partially) and A158 (fully) |
| Clean-checkout verification | Main after the adversarial fixes (PR #181, 18 PRs): a fresh clone from the GitHub remote (not the local repository, so it also proved `origin/main` reachable), its own `npm install`, the full gate suite, full e2e, `npm run build`, `check:dev-grant-absent` | Passed completely against a genuinely fresh `out/`. Also surfaced an unrelated leak (`scripts/smoke.mjs` never removing its temp profile), fixed as PR #182, the last PR in this range |

Per-finding detail is in `open-questions.md` (A153-A158) and this run's own fleet ledger, kept
outside this repository. This row records that the review happened and what it found in
aggregate, not a re-narration of each finding.

### PRs #183-#198: the post-step-4 range (16 PRs, 2026-09-15)

Reviewed as one range rather than per PR, because the prior entry stops at #182 and nothing
independent had run over anything after it. 100 files, +7572/-587; 40 of those are non-test source
files at +2254/-345.

| Mechanism | Scope | Outcome |
|---|---|---|
| Four adversarial review lanes, split by axis rather than by file count | Consent and grants; loader, pinned-bundle serving, CSP and third-party reach; the Node shim's named refusals, the window/launch path and CI tooling; and the seams between PRs plus alignment against `scope.md`, the ADRs and the build queue's exit criteria | 10 findings. The axis split is what earned them: the seam lane found a defect no single-PR review can see, and the two tooling reviewers independently found different holes in the same CI gate |
| Conductor hand-review | Every diff in the range touching `src/broker/` or `src/main/`, per the standing carve-out in `unattended-run-protocol.md` | 3 findings, one of them the range's most serious. Also caught, in review of a fix, a regression test that never awaited the async call whose behaviour it was asserting: it was passing on scheduling order rather than on the contract |
| `/code-review`, high effort | The whole range diff | 5 findings, plus six areas explicitly checked and cleared, which is the half of a review that usually goes unrecorded |
| `ca:security-reviewer` | The range, against `.codearbiter/security-controls.md` | PASS: no critical or high findings. One medium, pre-existing and already tracked, neither introduced nor worsened here. Independently re-derived the pinned-manifest hydration chain and confirmed it never trusts an unverified disk read |
| Named-persona adversarial review | The range, through three documented engineering and product philosophies | Two findings promoted by concurrence with other mechanisms, and three that no other mechanism produced, all three from lenses the others did not have: compatibility treated as a contract, and the person's own experience of the consent surface |

**The mechanisms disagreed, and that is the argument for running more than one.** The controls-based
security review passed the range clean while the most serious defect in it (a live handle
surviving the revocation that was supposed to tear it down) went unseen there, because a handle
lifecycle bug is outside what a controls review looks at. It was found by an adversarial lane and
confirmed by hand.

Per-finding detail is in `open-questions.md` (A168-A182). This row records that the review happened
and what it found in aggregate, not a re-narration of each finding.


### PRs #21, #22 and #24: the chrome-view lock, favicons, `.eth` gateway reliability (2026-09-28)

Reviewed after #22 and #24 had merged and while #21 was open. The fixes are #29 (the verifier)
and #30 (the shell).

| Mechanism | Scope | Outcome |
|---|---|---|
| Adversarial personas (`adversarial-reviewer`) | All three PRs | Findings pooled with the next three rows: 32 in all, 5 of them HIGH, listed below the table |
| `/code-review`, high effort | #24 and #21 | Pooled, as above |
| Named-persona adversarial review | #21 and #22 | Pooled, as above |
| STRIDE and DREAD model | #24's direct gateway route | Pooled, as above |
| `/security-review` methodology, "exploitable, not denial of service" bar | All three PRs | No HIGH or MEDIUM vulnerability newly introduced. It reproduced the SVG DOCTYPE bypass and the 999-status crash independently and classed both as denial of service, confirmed the direct route cannot be steered at a non-public address, and noted that #22 closed an older gap: favicon redirects had no per-hop address check |

The HIGH findings: an abandoned hedge attempt cooled an honest gateway down; an aborted direct
attempt reset the DNS-tamper route; a gateway answering 999 or 101 crashed or wedged the verifier
host; a failed favicon request was never torn down; and a same-document URL change dropped the
tab's icon. Eleven of the 32 were reached by two passes independently and treated as settled
rather than as one reviewer's opinion. Owner calls went to `open-questions.md`: A262-A267 on the
direct gateway route, A269 on the popups' sender check, A270 on SVG favicons. Fixing found two
more: A258's cause was the certificate serial's DER padding, and Electron's own `net.fetch`
throws uncaught on a status outside 200-599 (A268).

Not run: `ca:review` and `ca:security-reviewer`, which need an initialised `.codearbiter/`, and
`claude-security`, which was not installed.

**The strict bar and the correctness passes disagreed, usefully.** The security methodology,
asked only for exploitable vulnerabilities, passed all three PRs; the defects it set aside as
denial of service are the ones that would have failed `.eth` pages and favicons for real users.

### The browser-grade shell branch: Settings, profiles, history, zoom, tabs, split view, private windows, DevTools (2026-09-28)

Reviewed once the branch was complete and before it merged. The fixes are in the same PR.

| Mechanism | Scope | Outcome |
|---|---|---|
| Correctness review by a subagent, read-only, with throwaway probes for the findings it could reproduce | The tab, split and window code | 10 findings, none a crash in main: a listener leaked per tab per redraw, a split's survivor left half-size, a fullscreen claim that outlived its tab, a close reported twice, a joined pair split by a move. All fixed with a test each |
| Adversarial security review by a subagent, read-only | The new IPC, internal-page, launch and history surface | 9 findings and a dev-only nit, none a way for a page to reach a domain it should not. Availability and privacy: a failed peer start ended the browser, a failed prune ended it at every start, the visit list of IPNS names was copied into private sessions, history could grow without bound and kept cleared addresses in its file, DevTools' question was asked by address and not by session. All fixed with a test each |

## Adding an entry

When an independent review event finishes (a hand-review, an adversarial pass, a security
scan, a clean-checkout run) add one row naming the PR or range it covered, what ran, and the
outcome. This is not filled in per ordinary PR; most PRs here merge on their author's own
verification, and recording that would not tell a later reader anything they could not already
see in the PR itself.

### `stream/wasi-host`: the WASI host (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort, run by a forked reviewer | The branch against `main`: `src/shim/wasi/`, the `wasi` module row, its tests and e2e, and the docs | 10 findings, with no verify pass. Eight were correctness defects: a kill that could not end a pending read or sleep, a handle leaked by a kill, a reactor whose memory was never bound, a reactor's files closed after `_initialize`, a sleep over 24.8 days firing at once, a readdir cookie at or above 2^63 trapping, a path decoded from shared memory, and a window in `path_remove_directory`. The other two were a Rule 2 phrase in `scope.md` and serial stats in `fd_readdir`. Nine fixed in the same PR, with a test where one applies; the window needs a broker change and is filed as A273 |

### `stream/child-process`: `child_process` over Web Workers (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort, run by a forked reviewer | `src/shim/worker/` and `src/shim/child-process/` against the WASI-host branch | 10 findings, all fixed in the same branch with a test each: the stdout sink transferred the buffer the WASI host then measured, so `fd_write` reported 0 bytes and a real libc would rewrite forever (the hand-assembled test programs ignored the count); a forked child never ended on its own; `kill()` emitted `exit` synchronously and `kill(0)` threw; a Worker that could not be created was an unhandled rejection; a load failure after a kill emitted a second `error`; held IPC deadlocked a top-level `await` on the first message; a handle's `closed` lost its `platformCode`; `execFile(file, undefined, options)` dropped its options; and `#` was not refused as a shell comment |

### `stream/native-addons`: native addons through emnapi (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort, run by a forked reviewer | `src/shim/addon/`, the `module` target, and the WASI host's synchronous imports | 10 findings, all fixed in the same branch, with a test where one applies: a concurrent preload could instantiate an addon twice; `createRequire(import.meta.url)` misread an https URL; a command build crashed inside emnapi instead of refusing; addon output bypassed a forked child's stdout and a line without a newline was lost; the synchronous `fd_write` answered NOSYS for a bad descriptor; a preload's errors were not wrapped; the cache key was not normalised; every host built the synchronous imports eagerly; and the polyfills README missed the new module |

### `stream/addon-files`: an addon's files through a Worker's synchronous calls (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort, run by a forked reviewer | The WASI host's effect generators and drivers, `src/shim/worker/sync-channel.ts` with the server and client changes, and the addon loader's synchronous fs | 9 findings, all fixed in the same branch with a test where one applies: a refused synchronous reply left what it opened open on the page; a reply that failed to encode left the Worker waiting forever; `fd_renumber` became a suspending import; one revoked call disabled an addon for good; the reply writer pinned the last reply; an invalid reply channel threw on the page; stdin read end of input silently under the synchronous driver; sub-millisecond `poll_oneoff` waits began yielding; and the limit retry and the driver loop existed twice |

### The whole-repository review: `main`, the WASI stack, the shell, and their fixes in #36 and #38 (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conventional review lanes, one per area, triaged by hand | `main`: `src/broker/` (two passes), `src/main/` with `src/preload/` and `src/protocols/`, `src/loader/` with the shims, and telemetry, trust, nostr, contracts, CI and dependencies; the WASI stack #31-#34; the shell branch; `stream/security-hardening` | On `main`, a `web.embed` `"*"` grant reached private and loopback hosts through any host name (fixed in #36, d-0182, residual A286); the fs confinement race (filed as A283, see below); an app tab's flag surviving an in-place navigation (fixed in #38); smaller fixes in #36. `stream/security-hardening` is superseded by `main` and was not merged |
| `security-review` skill | The stack; the shell branch | No finding at its bar on either |
| `adversarial-reviewer` skill | The stack; `main`'s broker and loader | The `"*"` embed finding above; one LOW on the stack, fixed |
| `named-persona-adversarial-review` skill | The shell branch | ADR-0041 and ADR-0042 held; a reused pid after a reboot kept a private directory unswept, fixed |
| Alignment and privacy lane | All pending work | Stack and shell aligned; their colliding ids resolved by renumbering the shell |
| `/code-review`, high effort, run by the verify lanes | #36's diff; #38's whole branch | #36: the first fs fix refused in-root symlinks, so it was reverted and A283 records the fix it needs. #38: a DevTools teardown crash, a split at the tab limit, and a private window that lost the sandbox switch in CI; all fixed |
| Gate, smoke and e2e, headless | #36 and #38 | Typecheck, unit, the 12 guards, smoke and e2e pass; the two FreeTube e2e files fail on `main` as well (the network) |

### `stream/wasi-p2`: a WASI 0.2 host for spawned components (2026-09-28)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort, run by a forked reviewer | `src/shim/wasi-p2/`, component resolution in `child_process`, the Worker's component path | 12 findings, all fixed in the same branch with a test where one applies: the glue check failed open, so a fallback page made a missing program ENOEXEC; a late connect, listen or bind after drop leaked its handle; a listener leaked queued connections and could hang; an empty write while busy trapped; a shared address sent the wrong resolved name; error codes crossed interfaces; lookup failures had the wrong code; a revoked grant did not stop the component; a mapped address was accepted; clocks, randomness and the path checks existed twice; two docs lines were false; and several finish, send and shutdown edges departed from the spec |
| Real programs built outside the repository, run against the hosts (opt-in tests) | A Rust `std` program and a tokio program for `wasm32-wasip2`; a napi-rs 3 addon | Four gaps no fixture showed, each fixed or recorded: UDP's stream resource classes were missing, so no such program instantiated; a napi-rs build's imported memory and registration exports were unsupported, so none loaded; `finish-listen` and UDP `finish-bind` answered `would-block`, which fails every tokio listener and UDP bind; tokio's own name resolution traps for want of a thread, which the WASI 0.2 README now states with the workaround |

### `stream/napi-rs-packages`: published napi-rs packages, `worker_threads` and `vm` (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Self-review, with a bundling probe | The two new module targets, as an ESM default import and as a CommonJS `require()` bundled by esbuild | Found that `require()` gets a shim module's namespace, where an unbuilt member is `undefined` rather than refused by name, in every shim module: A287, and the shim README corrected |
| Negative run of the opt-in e2e | `test/node-runtime/e2e-napi-rs-package.test.ts` with `crossOriginIsolated: false` | Fails, so the check depends on the isolation Orivon serves |
| Review before merge, inline | The branch against `main` | No defect in the branch's own code. CI's one failure was a flake in `setImmediate`'s tests, which waited a fixed 10 ms for a MessageChannel task; they now wait on a sentinel immediate |

### `stream/extensions`: Chrome extensions (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort | The branch against `main`, `vendor/` limited to Orivon's patches | Ten findings, all fixed: a URL-policy check that never refused, a `.crx` able to take another extension's id, library channels trusting the named extension id, a refused store install reported as success, same-version reinstall, a corrupt registry being overwritten, and comments telling history |
| `security-review` skill, each finding verified separately | The same diff | Three HIGH, all fixed: a manifest `version` that walked the install directory out of the extensions folder, `chrome.cookies` with no permission or host check, tab URLs and titles reaching extensions without `tabs` or host access |
| Gate, smoke and e2e, headless | The branch | Typecheck, unit, the 12 guards and smoke pass; e2e passes except the three files whose fixture ports the unrelated local server holds, which fail identically on `main` |
| Five review agents in parallel, each finding verified before a fix | This branch in three slices (install path, runtime boundary, docs and licences) | Install path, three major: a PEM-armoured manifest `key` loaded one extension under another's id, a folder install followed symlinks out of its tree, registry writes raced. Runtime, five major: `chrome.windows.*` leaked every tab's URL, an id-less `crx-msg` reached the toolbar-only handlers, a listener error exited the browser, `insertCSS` needed no host access, `tabs.create` handed out a granted app's tab. Eight minor, the docs' measured claims and the vendored licence notices. All fixed, each with a test |
| Opt-in real-extension e2e, after the fixes | uBOL, Dark Reader, Bitwarden, MetaMask | Caught one of the fixes gating the worker preload on `location`, which a worker's preload realm lacks: every extension worker lost `chrome.*` and Dark Reader stopped styling pages, with CI green. Fixed; the toolbar e2e now fails if an extension preload cannot load. All pass |

### `stream/rf-security`: served-content framing, `web.embed` attach pairing, the sync-reply fallback (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review of each diff under `src/main/`, `src/shim/` and `src/protocols/` | The branch against `main` | `hardenGuest` forces a guest's partition and drops any `session`, so looking an attaching guest up by its session cannot credit it to another app; no defect |
| `/code-review`, high effort | The same diff | Nine findings, all acted on: a refused successful reply kept its handles; the fallback error said retryable; a 304 let a copy cached before the change stay frameable; a redirect carried a directive browsers ignore there; a decision id in the security model and history in test comments (Rule 2); two tests left ports open; no end-to-end check that Chromium enforces the header, now `test/web3/e2e-eth-framing.test.ts`; plain-text replies stay without it, and the decision says which responses carry it |
| Security review (the `security-review` method, applied to the branch diff by an agent) | The same diff | No exploitable finding. Fixed a leak of the same class (a successful reply that fails to encode kept its handles); scoped "only its own origin" to what the verifier serves, a `web.embed` grant still showing the site; filed A295 (whether a `<webview>`'s own `webpreferences` attribute reaches the guest) |
| Gate, smoke and e2e, headless | The branch | Typecheck, unit, the 12 guards and smoke pass; e2e passes, 64 of 65 files with 4 opt-in skipped, the files on ports the unrelated local server holds run as port-swapped copies; the one failure is FreeTube's live playback, which reaches the real network |

### `stream/rf-shell`: shell follow-ups from the whole-repository review (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review of each lane's diff under `src/main/` and `src/broker/`, with a measurement | The branch against `main` | Found a relaunch with no address opening a window with no tab (fixed); measured the first FTS5 search join 15-40 ms slower than the old scan for common terms, which led to searching the index only when few pages match |
| `/code-review`, high effort | The same diff | Ten findings, eight fixed: a forgotten page's words left readable in the search index (FTS5 secure-delete); a three-character rule that counted UTF-16 units; two search paths folding case differently; two windows from a second start during startup; DevTools on the shell's own views gated only at one call site; an extra open and a stray temp file in the atomic writer. Not changed, with reasons in the PR: the search probe's second lookup (under 2.5 ms) and the atomic writer's home (the broker may import nothing outside contracts) |
| `/code-review`, high effort, second pass over the fixes | The same diff | Nine findings, all fixed: clearing a full history taking ~40 s through per-row secure deletes (now one bulk path, ~0.3 s); the automatic trim rebuilding the index on the navigation path; a single forgotten page left in the write-ahead log; a count scanning every page; startup never marking itself started after a failed first window; a temp file name two processes could share; a close error hiding a write error; no test through the real writer; a redundant gate |
| Gate, smoke and e2e, headless | The branch | Typecheck, unit, the 12 guards and smoke pass; e2e passes, the files on ports the unrelated local server holds run as port-swapped copies |

### `stream/security-audit-fixes`: fixes for a whole-repository security review (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Security review in five areas (loader, shell, transport, verifier, policy) by reviewer agents, with unit proofs of concept and runtime probes kept outside the repository | `main` at `82d2d3d` | About forty findings. Two high: a granted origin's live network document was served its grants in whatever session a link had left it in, and a picked folder holding the browser's data let a page read other apps' storage and plant grants. Eight medium, the rest low or informational. All fixed in this branch except what `A299`-`A301` hold and the aggregate cache cap `ADR-0012` decided against |
| Conductor review of each fix branch before merge | The fix branches | Caught a CCIP fix that went around a configured proxy, a verifier budget one page could hold for every site, a magnet grammar that refused BitTorrent v2 links, a loader check that missed apps at version 0.0.0, and finding IDs in comments; all fixed |
| `/code-review`, high effort, forked reviewer | The branch against `main` | 10 findings, all fixed: the session check, applied per call, stranded open pages after a grant or revoke and raced a reload after `app.requestGrant` (now decided when a document commits); a queued grant dialog could show after its caller timed out, and one answer was shared across tabs; the picker's protected folders were a startup snapshot and missed `/proc`, `/sys` and `/dev`; IPNS floors could roll back across a host restart and were not flushed at quit; a missing pin at version 0.0.0 read as a first visit; the data-root migration ran on every call; the proxy cache and a verifier buffer reservation had no bound |
| Gate, smoke and e2e, headless | The branch | Typecheck, 8399 unit tests, the 12 guards and smoke pass; e2e 66 files pass and the four opt-in files skip. `e2e-freetube-real`, run by hand with the ports checkout, fails identically on `main` (the watch page's metadata fetch fails upstream) |

### `stream/ext-sessions`: granted apps in the default session, and the `window.orivon` filter (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review`, high effort | The branch against `stream/extensions` | Ten findings, all fixed or stated: the filter calling built-ins a page could patch, the routed `fetch`/XHR/WebSocket giving extension code an app's `net` grant, a fallback exposing `window.orivon` unfiltered, a site's popup keeping its opener into a granted app, orphaned app partitions, a listener with no filter on every request, the developer-tools prompt; bound methods planted in page-called slots are stated in ADR-0045 |
| `security-review` skill | The same diff | One MEDIUM, fixed: a same-origin `<object>` document got no granted-app CSP (webRequest reports it as `object`), reopening the inline-script route; `object-src 'none'` added. Service-worker-served documents getting no Orivon CSP is stated in T22, T52 and ADR-0045 |
| Gate, smoke and e2e, headless | The branch | Typecheck, unit, the 12 guards and smoke pass; e2e passes except the three port-collision files and `e2e-freetube-live-origin`, whose live-network playback check also fails on `main` |
| Two review agents in parallel (session change, `window.orivon` filter), each finding verified before a fix | This branch against `stream/extensions` | The filter credited a call to the page by its eval origin, which a `//# sourceURL=` comment forges at any eval depth: extension code run from a timer passed with the app's grants. Attribution now reads a real script's URL only; the reviewer's own one-line fix was shown bypassable first. Also: a cache-served app's network document got no CSP in the default session (A296 files the wider question), the one-time partition cleanup could clear installed apps' data when the pin listing failed, and developer tools and a popup's opener survived a move between two granted apps. All fixed with tests |
| Headless e2e | `test/extensions/e2e-extensions-orivon-filter.test.ts`, with both forged-sourceURL shapes and a `CallSite`-patching extension added | Pass. V8 refuses to replace `CallSite` methods from the main world at all |

### `stream/shell-ext-fixes`: link opens, paint, live pages, tab-capture extensions, popups, sandbox pages (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Three review agents in parallel (shell correctness, extensions correctness, security), each finding traced end to end before it was reported | The batch after the `stream/ext-sessions` merge | About thirty findings, all fixed with a test: a modifier-click inside a cache-served app opening it in the default session with its grants (HIGH); the tab-capture `media` carve-out granting microphone and camera (HIGH); an extension forging its own toolbar invocation; an offscreen window keeping the app alive and opening raw windows; per-extension capture bookkeeping; a popup closed by any iframe navigation; a regex a manifest could make backtrack on the main thread; a recursive profiles watcher; Settings and History redraws losing state; the dashboard's dark background under plain sites |
| A verification agent over every fix | The fix commits | Found a crash on closing a captured tab or one an extension was clicked on (fixed, e2e now strict), a doubled-slash sandbox-path bypass, desktop capture through an extension iframe, a geometric shift-click window loop, History losing "Show more" past 500 entries; all fixed with tests. A doubled-slash sandbox page still answers `chrome.tabs.query` from a source outside the vendored library (A303) |
| Opt-in real-extension e2e, and the owner's Volume Master copy | `test/extensions/e2e-extensions-real.test.ts`, `test/extensions/e2e-extensions-offscreen-capture.test.ts` | Pass; the MetaMask popup check failed in 2 of 6 runs, the contention flake the test already retries |
| Gate, smoke and e2e, headless | The branch after merging `main` | Typecheck, 8840 unit tests, the 12 guards and smoke pass; e2e 72 files pass with the opt-in real extensions and Volume Master, the 4 failing are the files on ports the unrelated local server holds and FreeTube's live-network playback |

### `stream/natives`: threads, synchronous calls in Workers, the child host, safer sockets (2026-09-29)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review of each lane's diff, with measurements for the child host (two Electron probes) | The branch against `main` | Found and fixed: a thread's `terminate()` never resolving after exit; the child host answering only `https`; an orphaned child's output never acknowledged, freezing it at its next write; the host preload failing to load after a merge (a duplicate `Buffer` binding, no `process.nextTick`, no `getOrivon()`); every preload's output wrapped where only the host's needed it |
| A real P2P daemon run as a WASI 0.2 component under the branch | The branch's host | Found the main-process crash in Node's `Duplex.toWeb` (the broker now uses its own socket streams) and that `*:*` never reaches a reserved port (A82; filed as A304) |
| Correctness review of `src/shim/` (an agent, with Node 24 reproductions) | The same diff | Twenty findings, nineteen fixed with tests: threads now stay with whatever started them, so shared memory reaches them; Node's `DataCloneError`, `ETIMEDOUT` and `spawnSync` shapes; the temp directory for every sync call; `fs.write` strings; refusals compared against named exports. Left, documented: a thread's last `parentPort` message can arrive after `'exit'` |
| Security review (the `security-review` method, applied to the branch diff by an agent) | The same diff | Six findings, all fixed with tests: the host's connection moved off `window.postMessage` into `contextBridge` closures (T17); the host closes when its app's grants change; TLS sockets on the broker's own streams; a queued connection reset before accept no longer crashes the main process (it did on `main` too); host failures handled; one connection per page |
| Adversarial review (`adversarial-reviewer`, three personas) | The privileged side of the diff | No grant escape. Its three criticals were the security review's TLS, host-rejection and queued-accept findings; of its warnings, the host's proxy that broke a child's WebSocket, the missing host logging, a path check that failed under a `tests` directory, and ADR-0046's wrong account of `window-all-closed` are fixed |
| Conductor hand-review of the fixes made after merging `main`, each against the full end-to-end suite | `src/preload/` (the children bridge's caller check, the host's exemption from it), `src/shim/worker/orivon-client.ts`, `src/shim/wasi-p2/` | Found and fixed: the bridge's caller check read a slot the fetch-route step had already released, refusing every child of a real tab; `window.orivon`'s caller check refusing the child host's own calls; a program spawned by a forked child unable to reach `orivon.*`; a listener on an IPv6 address reporting an IPv4-tagged address; the close-race test waiting a fixed time |

### `stream/embed-schemes-contracts`: `web.embed`'s local pattern and its popup and download events (2026-09-30)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at high effort (an agent) | The branch against `main`: `src/contracts/` and the pages that state it | Ten findings, all acted on before merge. The pattern now reaches only a listener the app itself holds, and its grammar is fixed (`http` only, a port written out); the cookie sharing under `<name>.localhost` is stated; `"*"` may be listed with any other entry; `EmbedPopup` gains `referrer` and `method`; both events' addresses are bounded (`LIMITS.embedEventUrlBytes`); `EmbedEventMap` types the two names; the limits of each event are written into the contract; `ADR-0039` carries an amendment; and the specification says the loader and the shell do not build either yet |

### `stream/embed-local`: the local pattern, the popup and download events, the loopback listen scope, `http.createServer` (2026-09-30)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review of each lane's diff before it was merged | `src/broker/` (the bind scope, the listener registry, the embed policy), `src/main/embed/`, `src/main/sessions/permission-gate.ts`, `src/preload/embed-event-relay.ts` | Added, with tests: a bound on the notices one shown page sends its app, and a cancelled download that names no page. Found that the shim's own notes still refused a loopback host after the scope was built |
| `/code-review` at high effort (an agent) | The branch against `main` | Ten findings, all fixed with tests. The one that mattered: Chromium tries IPv6 loopback first for a `localhost` name, so a program on `[::1]` was shown in place of an app's own listener (measured, then closed with a resolver clause and an end-to-end test). In the shim's HTTP server: an unbounded backlog of pipelined requests, a silent connection never timed out, no error answer after the first request, uncapped trailers, and a `listen()` that dropped a pending `close()` |
| Security review (the `security-review` method, applied to the branch diff by an agent, from reading) | The privileged side of the diff | No network-reachable socket under a local grant and no real window from a shown page. Four findings, all fixed with tests: a shown local page outlived its listener and could reach whatever took the port; a notice could reach a tab that had left the app's origin; the consent line could hide a private origin behind "any website"; a bind call with no argument threw from the preload |

### `stream/compat-coverage`: the compatibility matrix as enumerations (2026-09-30)

| Mechanism | Scope | Outcome |
|---|---|---|
| Row-by-row verification against the code (eleven agents, one or two sub-tables each, plus one for the rows a merge on `main` changed) | Every row of Tables 1, 2, 3 and 5 and the Table 8 corrections, at `802cae01` | Roughly one row in four corrected before merge: overstated "works" claims, counts off by one or two, substitutes nobody had measured, and rows the loopback scope and HTTP server on `main` had made wrong |
| Coverage check against 1,156 needs from scans of 80 Electron apps, 56 Node apps and the ports' own ledger (an agent) | The assembled rows | Five needs had no row, now added |
| `/code-review` at medium effort | The pull request | Three findings: a stale cross-reference to the resolved A148 and a Table 4 paragraph that did not mention the new rows, both fixed; a claim that rows 12 and 13 never existed was wrong (both were deleted when resolved) |

### `stream/b1-tabs-tools`: tab state, closed tabs and sessions, start-up, find, page tools, page menus, tab search, crashed tabs, the overlay host (2026-09-30)

| Mechanism | Scope | Outcome |
|---|---|---|
| Code review by area, by Opus agents, each finding then attacked by a second agent trying to refute it | The branch against `main`, split into the overlay host, tabs with sessions and start-up, page tools, and the chrome and Settings pages | 32 findings, all confirmed. Each was fixed with a test before merge, one in part (a kiosk's own `window.open`, `docs/open-questions.md` A319) |
| A designer's review of screenshots of every new surface, light and dark, at 1280 and 700 pixels wide | The strip with pinned, audible, muted, crashed and loading tabs, the menus, find bar, tab search, sheets, toasts, cards, the restore bar, Settings and a private window | 22 findings, all confirmed, on contrast, alignment, overflow and lifetimes; all fixed or answered (one proposed surface change was declined after a screenshot showed it was not needed) |
| The whole end-to-end suite in chunks, with the unit suite and every guard | The merged branch | One regression and one crash, both fixed with a test; the rest green, or held by ports another process owned |

In all, 54 findings, 54 confirmed, none refuted.

### `stream/compat-readable`: the compatibility matrix in readable form (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | The pull request | Two findings, both fixed: the page had lost the legend the detail pages rely on (status symbols, the four ways a gap shows, the "Web platform:" rows, the app-scan counts), and Table 1's Broker column pointed at `index.ts` alone although the broker is split. Its spot checks of summary rows against the detail pages (crypto, zlib, `Buffer`, `events`, `util`, `assert`, `process`, the Electron and Node counts) all matched |

### `stream/b2-library`: downloads, bookmarks, history, the address bar, import, search engines, About and the task manager (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| Code review by area, by Opus agents, each finding then attacked by a second agent trying to refute it | The branch against `main`, split into downloads, bookmarks, the address bar and its dropdown, and history, information pages and import | 32 findings, all confirmed. All were fixed with tests, two in part: the list of types Orivon may open stays a block list (A322), and a stored site icon is capped but not resized |
| A designer's review of screenshots of every new surface, light and dark | The Downloads page and bubble, the bookmark bar, manager and bubbles, History, the address dropdown, import, About, the task manager and the Settings rows | 24 findings, all confirmed and fixed; one with a different wording from the one proposed |
| The unit suite, every guard, smoke and 39 end-to-end files in three chunks, after the merge and again after the fixes | The merged branch | One timing regression in a test, fixed without weakening an assertion; the rest green |

In all, 56 findings, 56 confirmed, none refuted.

### `stream/b3-sites-privacy`: per-site permissions, passwords, privacy controls, sign-in and certificates, site data and OS links (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| Code review by area, by Opus agents, each finding then attacked by a second agent trying to refute it | The branch against `main`, split into permissions and the prompt, passwords and forms, privacy and network controls, and sign-in, certificates and OS links | 37 findings, all confirmed. 34 were fixed with tests, two in part (a confidential marker for a copied password, which Electron 44 cannot set (A327), and a duplicate rule in the form watcher), and one was accepted as a cost and written into the directory's README |
| A designer's review of screenshots of every new surface, light and dark, at 1280 and 700 pixels wide | The prompt and chip, the password prompts and chooser, the Passwords page, the sign-in and certificate sheets, the HTTPS sheet, Settings, site info and the cookie lists | 24 findings, all confirmed on contrast, alignment, wording, overflow and lifetimes; 23 were fixed and one was answered with no change, since the rectangle was a native tooltip a screen grab had picked up |
| The unit suite, every guard, smoke and 45 end-to-end files in chunks, after the merge and again after the fixes | The merged branch | Three regressions in test expectations (a search box count, a download rate window, the key button on an ordinary https page), each fixed to follow the product; the rest green, or held by ports another process owned |

In all, 61 findings, 61 confirmed, none refuted.

### `stream/lounge-tls-errors`: Node's error for a refused certificate, and The Lounge over TLS (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | The branch against `main` | No findings |
| The new TLS checks run against the bundle built before the fix | `test/ported-apps/e2e-the-lounge-real.test.ts` step j | The trusted-only check failed with the old text, as reported; the rest passed |
| `/code-review` at medium effort | The Settings switch redraw fix | One finding, fixed: the control a redraw refocuses was unsettled, so it held later pushes; a new `e2e-settings-live` spec fails without the fix |

### `stream/b5-extensions`: the Extensions menu and pinning, optional permissions, command keys, the library APIs, `declarativeNetRequest` (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| Code review by area, by Opus agents, each finding then attacked by a second agent trying to refute it | The branch against `main`, split into optional permissions and the extension sheet, and command keys with the bookmarks, history, search and `declarativeNetRequest` APIs | 16 findings, all confirmed. All were fixed with tests, none declined or deferred |
| A designer's review of screenshots of every new surface, light and dark | The Extensions button and menu, the toolbar badge and letter tiles, the permission sheet, the extensions list, the details page and the shortcuts page | 18 findings, all confirmed and fixed |
| The unit suite, every guard, smoke and 19 end-to-end files in three chunks, after the merge and again after the fixes | The merged branch | All green; one end-to-end spec failed once in a batch and passed on its immediate rerun and in the final batch, its cause not captured |

In all, 34 findings, 34 confirmed, none refuted.

### `stream/b4-layout-access`: tab groups, sleeping tabs, reader view, the side panel, keyboard access and caret browsing (2026-10-01)

| Mechanism | Scope | Outcome |
|---|---|---|
| Code review by area, by Opus agents, each finding then attacked by a second agent trying to refute it | The branch against `main`, split into the side panel and tab groups, sleeping tabs, reader view, and keyboard access | 16 findings, all confirmed and fixed with tests, one in part: nothing yet marks a tab that uses a granted camera or microphone, so the memory saver cannot see it (A330) |
| A designer's review of screenshots of every new surface, light and dark, at 1280 and 700 pixels wide | The strip with groups and sleeping tabs, the group bubble, the side panel on both sides, reader view, the focus rings and the Settings rows | 20 findings, all confirmed and fixed, two in part: a heading role the panel's list does not allow was refused, and the power-source row stays apart from the energy saver's help line |
| The unit suite, every guard, smoke and 19 end-to-end files in three chunks, after the merge of `main` and again after the fixes | The merged branch | Two compile errors that the merge caused, fixed; the rest green |

In all, 36 findings, 36 confirmed, none refuted.

### `stream/windows-launch`: the launch scripts start on Windows (2026-10-02)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | The branch against `main` | No findings |
| The unit suite on Windows, on this branch and on `main` | Both trees | The same 36 test files fail on both, none caused by this branch; one more failed only under a parallel run and passed three times alone |

### `stream/shim-pnpm-layout`: the shim bundler under a pnpm install, and the advisories guard on Windows (2026-10-02)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at low effort | The branch against `main` | No findings |
| `src/shim` unit tests on Windows, on this branch and on `main` | Both trees | The two bundler tests that failed on `main` pass, and three Express/websocket bundling tests with them; five other files fail the same on both |
| The Lounge's real end-to-end spec, its build rebuilt against this plugin | A real window on Windows | Every check passes but the relaunch status read, a timing race the change does not touch |

### `stream/ipfs-favicon`: the icon budget on verifier-served hosts, and IPFS score providers (2026-10-05)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | PR #100 against `main` | One finding, confirmed and fixed: the slow-gateway spec waited the default 8 s for a page that needs two 3 s blocks in turn |
| Reproduction with the fixture gateway and a page loading large files from its own host, at 800 ms per block | The 5 s build and this branch | 5 s: the icon fetch fails at 5001 ms and the tab keeps the globe; this branch: the icon shows at 14.3 s |

### `stream/screen-share`: screen sharing, the app media door and the shim's `desktopCapturer` (2026-10-06)

| Mechanism | Scope | Outcome |
|---|---|---|
| Conductor hand-review of the gate lane | `src/main/display-capture/` and the tab preload | One race closed: a page's legacy request sent just before the preload's call could sit alone past the quiet window, which counted from its arrival; the window now counts from the later of the last arrival and the preload's called message, with a 50 ms early-arrival slack measured over 140 real shares |
| `/code-review` at high effort | PR #112 against `main` | Nine findings, all fixed with a test that failed first: a tab share ended by the shown tab's own navigation, a refusal wiped by a navigation that never commits, two disagreeing "is an app" predicates, a picked tab detached before its share registered, a listener leak, duplicated ticket state, a registry bind that relied on install order, a triple read of every window's tabs, a stale README file name |
| Security review (read-only, Opus) | The branch's diff | Four findings: a page's own pending request could take the preload's ticket, since Blink queues a frame's media requests, fixed; the indicator follows only the tracks the preload handed out, documented in A401; a declined origin escaped the person's content rules (a regression of the previous fix), fixed; the ticket nonce reached the page's world, fixed |
| `adversarial-reviewer` (read-only, Opus) | The security boundary, newest code first | CONCERNS, no confirmed critical: the rule that ended a renderer on a ticketless request ran on a clock, so it could crash honest tabs (an extension's content script, a shim app's callback-form `getUserMedia`) and miss a late request, replaced by the preload's confirmation of its own call; a stored site Block was ignored for a registered origin holding no grant, fixed; five smaller notes, fixed |

### `stream/ipns-key-lookup`: an IPNS key lookup raced like a block, and a gateway that hangs cooled (2026-10-06)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | The branch against `main` | One finding, confirmed and fixed with a test that failed first: with no source left to ask, the race started nothing and waited for ever, where the sequential lookup failed at once |
| The real verifier host against live gateways, for the default provider's key | `main` and this branch | `main`: 502 after 25 s, the two gateways holding the record never asked; this branch: `provider.json` in 4.8 s |
| The new signed-key provider spec, run against `main`'s code | `main` with this branch's tests only | Fails: the shield keeps Level 2, the provider unreachable; passes on this branch |

### `stream/cookie-fuse`: a checkout's binary encrypts cookies as a package's does (2026-10-06)

| Mechanism | Scope | Outcome |
|---|---|---|
| `/code-review` at medium effort | PR #131 against `main` | No findings: fuse indices and state bytes, the yml parser in the agreement test, the launcher's cold-start path, the shared keyring entry (both run as `orivon`), and `--password-store=basic` on test launches checked |
| `/code-review` at medium effort | PR #138 against `main` | No findings: the `favicon-fetch.ts` split moves code unchanged except the per-hop session, the T12 gate still runs before the cache and on every redirect, `oneIcoImage` bounds-checks every entry, and the verifier-host early return still records the origin; the URL-keyed icon cache shared across sessions predates the PR |
| `/code-review` at medium effort | `stream/default-profile` against `main` | Three findings, fixed: seeding keyed on each store's missing file reached existing profiles with no bookmarks or extensions, and a corrupt registry moved aside looked new; one boot-time new-profile decision replaces both checks |
| `/security-review` | `stream/default-profile` against `main` | No findings: `installBundled` is reachable only from boot on a new profile, the fetched `.crx` is checked against its pinned sha256 before it is written, and the featured tiles write text only under the unchanged CSP |
| `/code-review` at high effort (a reviewer agent reading the worktree's diff) | `stream/tunnel-web3-sites` against `main` | Ten findings, the actionable ones fixed: the light-client dispatcher handed an unmatched address to the first client's fetch (now refused), a tunnel-profile website's own-request session fell back to the default one when the profile was missing (now an error), a CONNECT error listener was never removed, pooled streams had no total cap or idle close, an IP literal was sent as SNI; a front closed mid-run is not followed until the host restarts (documented) |
| `/security-review` (a reviewer agent reading the worktree's diff) | `stream/tunnel-web3-sites` against `main` | Seven findings: CCIP-Read through the tunnel could name a single-label or local-suffix host for the far end to resolve (refused now); an unmarked session reaches the verifier on the direct route (documented in T84: apps, temporary routed tabs); the rest are the findings above |
| `/code-review` at high effort (a reviewer agent reading the worktree's diff) | `stream/tunnel-profile-extensions` against `main` | Ten findings, the actionable ones fixed: a failed first attempt to make a profile session ready was never retried and a second view woke the extensions before the route was held, a background tab became an instance's front tab, closing the last direct-profile site cleared every extension's tab-capture grants, the pins bookkeeping of profile copies was never set, and a service-worker recovery reload could outlive the switch; run-time rules, history, bookmarks and `onInstalled` stay one per process and are named in T84 |
| `/security-review` (a reviewer agent reading the worktree's diff) | `stream/tunnel-profile-extensions` against `main` | Seven findings, fixed: a page that shows an extension kept the direct profile's copies running, an uninstall left the data of a profile not used this run and the settings of a copy that was off, a reload outside the switch; the toolbar script and the session name `openTrusted` takes were found sound (no page or extension chooses either) |
| `/code-review` at high effort (a reviewer agent reading the worktree's diff) | `stream/tunnel-profile-idle` against `main` | Two findings, fixed: a tab-icon or score lookup of a tunnel website woke the idle profile's extensions for 15 s each time (a lookup now holds the session on its route and wakes nothing), and a unit test passed without the open-page path it named; one unconfirmed point (the service-worker recovery runs once per extension id per process) left as it was |
| `/security-review` (a reviewer agent reading the worktree's diff) | `stream/tunnel-profile-idle` against `main` | One finding, fixed: the copies could load while a new tunnel session was not yet pointed at its front, since a page opening activated them before the shell's wake (they now wait for the first wake); the lookup finding above |
| `adversarial-reviewer` (an Opus reviewer reading the merged diff of the per-site tunnel work) | the per-site tunnel work (#312-#318) against its base | Eleven findings, fixed in two follow-up changes: a tunnelled website's name was resolved by this computer's resolver with the browser-wide setting off, an unreadable list left Nym-picked origins direct, Orivon's own requests about a website on the other tunnel left by the default one, a failed folder rename left proxy-era cookies in Nym's profile unannounced; the rest are lower findings listed with their tests in the second change |
| `/code-review` at high effort (an Opus reviewer agent reading the worktree's diff) | `stream/light-client-clock-offset` against `main` | Nine findings, all fixed with a test: a failed re-measurement used up the clock jump, so a wrong lead was never checked again; a lead lent before a backoff was never lowered, and a measurement of 0 did not take it back; a clock set behind while no lead was lent was never measured; "the clock is behind" was shown when the servers said it was right; raising the lead from a verified head could never fire and was removed; two answers from one operator out of four servers asked could set the lead; Settings judged head age by the uncorrected clock; the lead crossed into main unvalidated; and the README misdescribed a bundled Helios |
| Opus reviewer agents reading the branch's diff (two rounds) | `stream/helios-rpc` against `main` | Round one, two findings, both fixed with a test that failed before: the host's re-check let a loopback or LAN server spelled in a form the literal check rejects (IPv4-mapped IPv6, `localhost.`, `*.localhost`, link-local, `0.0.0.0`, carrier-grade NAT) travel as an internet server, and one attempt's execution-server trouble was named again in the next attempt's failure. Round two, two low findings: a config the host refused logged nothing and Settings said only "Not running", and an error about the execution lane could name a server the client no longer asked; both were fixed on `stream/helios-rpc-setting` with a test each, and a later review of that branch found them closed |
| Opus reviewer agents reading the branch's diff (three rounds) | `stream/helios-rpc-setting` against `main` | Round one, five findings, all fixed (nine of the new tests failed with the fixes reverted): the person's beacon address, key included, was saved in `checkpoint.json`, which is copied into new profiles and private sessions (high); one unit test could not pass and the local-beacon route had none; the scrub blanked every `/eth` in every log line; a new beacon server inherited the old one's failure and back-off; and a name that resolves to a private address passes a check made by spelling, now written down as a residual of T12 rather than claimed closed. Round two, five low findings: an address typed with a trailing slash shown unmasked, a bare `?` or `#` accepted in a beacon address, the settings-file parse warning outside the scrub, and two READMEs missing imports. Round three, on the merge with `stream/helios-rpc`, five more low findings (the "check your servers" words put on any failure, a re-noted secret keeping its old age in the scrub's eviction order, a host restart with the light client off, a missing README import, the T38 wording); rounds two and three were fixed, with a test wherever behaviour changed |
| Opus reviewer agents reading the branch's diff (four rounds) | `stream/update-notice` against `main` | Round one, six findings, all fixed: a retry timer's floating promise that could end the browser on an unhandled rejection, a new installer left out of the test that pins the installer list (CI already red), a version recorded as told when the panel never drew, the hourly look waiting behind an open question, a Check now result overwritten by an older answer, and a README out of step. Round two, one medium and three low: the told mark fired when the overlay was handed the question, before it drew anything (fixed with tests seen red first); overlapping writes of the state file, Check now bypassing the never-moves-back rule and a stale dependency list were fixed in the next two rounds. Round three: the `latest.orivonstack.eth` download was the one button outside the click guard, so a click meant for the page could open a tab and count the version as told (fixed with a test), and the state file's writes now queue (a test that failed before). Round four: after a release the person was told about was pulled back, the older release still on offer was asked about again every ten seconds because the told version never moves back (fixed with a test), plus a stale compatibility-matrix row and a header that named the wrong file |
| Opus reviewer agents reading the branch's diff (three rounds, then a check of the third round's fixes) | `stream/tunnel-newtab` against `main` | Round one, nine findings with CI red at the time (two high: a typecheck error in a new test and two failing cases in the new end-to-end spec), all handled: an assertion that could not pass, a failed save of the visit record that could throw inside the tab's commit handler and skip the session move, four ways of opening a tab from a tunnel tab (the blocked-popups panel, Reader links, site-info links, "Open link in private window") that dropped the choice so the first request went direct, an installed app looked up through the tab's tunnel, and a file header and two READMEs out of step; the behaviour ones were fixed with tests that fail without the fix, and the one that found visited origins listed in `routes.json`, against what the ADR said, was settled by stating in the ADR what a visit leaves (provisional, with what would settle it) and by skipping origins that live in memory only. Round two, two findings, fixed with tests and a new end-to-end case: an address typed in the address bar and opened in a new tab, or as view-source, lost the tab's choice, and a failed move left the page live in its old session while the tab claimed the tunnel. Round three, three findings: a private window held to Nym could be given a direct or SOCKS5 tab choice, sending its sites outside Nym (fixed at every entry point and in the main-frame guard, 11 new tests failing before, plus an end-to-end case); a tab on one of the shell's pages came back from reopen or restore without its choice, and two READMEs lacked imports; the check after found those two still open and fixed them with tests that fail with the fix reverted |
| Opus reviewer agents reading the branch's diff (two rounds, then a check of the second round's fixes) | `stream/tunnel-newtab-ui` against `main` | Round one, five findings (three medium), all fixed with tests: the panel and the button could say different things (an unreadable `routes.json`, a page-opened `about:blank` popup that got the new-tab look, a page in an app's or a temporary session opening the tab's panel, a "direct" tab showing a site that has its own tunnel), and the installed-app exception was decided from a URL the chrome sent, not from the tab's record. Round two, two findings: a blank popup that a page in the shared session opens with `window.open('about:blank')` kept the new-tab button, whose choice could not move that page (fixed with unit tests and a new end-to-end case), and "Set for this tab" showed on an installed app whose tunnel happened to match the tab's choice; the check after found the medium closed, the low open and two test-hygiene lows, and all three were fixed (the main process now tells the chrome whether the tab's choice decides the page) |
| An Opus reviewer agent reading the branch's diff (one round) | `stream/tunnel-always` against `main` | No blockers; the acting origin is read in main and every field is validated. Two medium findings, both fixed with tests: "Always" claimed the lit tunnel was the saved one when the tab's choice overrode a different entry, so turning it off silently deleted an entry the person never saw (the line now names both), and turning Always off unregistered the page's service workers in the session the tab still ran it in (the route switch is told a tab stays). Low findings fixed: every tab command waited for the full info before acting and could be carried out out of order, a failed entry change after the entry had changed rolled the tab back against it, a held switch promised a kept choice, a stale comment and test title, and a racy assertion in the end-to-end spec. Left as designed: a row on a website the popup was not drawn for sets only the tab, and a tab on a page of this computer has no list for its choice |
| Opus reviewer agent reading the branch's diff (one round) | `stream/site-update-checks` against `main` | Five findings, none in a core path. Fixed with tests: an open offer refetched its manifest or whole bundle at every check, the throttle exempted more than an unread manifest, a failing name ignored its retry delay and a round of checks could hold every mount slot, a check started a second mount beside a first one running, and a cut-short version string read as the same version. The key's note now says update. Left and named in the PR: a Swarm feed name reads its kept update first, so a move is found one check later; fixing it needs a new argument on the gatherers' `mount`. |
| Opus reviewer agent reading the branch's diff (one round), then CI | `stream/newtab-and-site-updates` against `main` | Four findings, three fixed with tests: a view made for a Back step had no first-load mark, Forward failed after a tunnel was chosen on the returned new tab, and a command that closes an empty new tab closed one with pages ahead of it. The fourth, sleep dropping the page, was already so and is named in the PR. The full e2e run then caught what the review did not: refusing to carry a list moved every page of it out of a tab that became an app, so the list now carries without the new-tab entry alone. |
| A reviewer's read of the branch's diff (one round) | `stream/link-status-bubble` against `main` | Six findings, all verified against the code and fixed with the tests written first: the bubble showed the raw address, so a name before an `@` read as the host and an IPFS site's link as the serving host (now the address bar's reading, before the cut); a long host was cut at its end by CSS, hiding the part that names the site (now the page cuts the path, then the middle of the host, in a unit-tested function); the layout close never fired for a split opening, closing or swapping, so the bubble stayed over the wrong place (the tabs' state push now has it check its pane); the front tab's address changing closed a bubble that may be another pane's, and a page rewriting its address while scrolling took it down (that close is off; its own tab's navigation still ends it); a link report from a tab with no pane took down another pane's bubble; the corner it dodged to was lost when the next link took longer than the hide delay, flickering between corners (held for a short grace). Also fixed: the signal ended a bubble for a view no longer the tab's, and an unused bottom inset went to the page |
| A read-only security reviewer agent reading the branch's diff, then `/code-review` on the PR (two rounds) | `stream/webgpu-grant` against `main` | Six security findings and thirteen review findings, all verified against the code and fixed with tests written red first, or reworded where the code was right: a restart reopened a tab's page outside its own tunnel, a failing wrapper handed the page the native adapter, a WebGPU default of Block did not refuse an origin holding grants, secrets in the reopened page's address reached the command line, an AppImage restart started a binary from a mount already gone, a local file lost WebGPU, the restart offer ended on the game's own redirect, and an opaque origin could skip the question. Left as documented limits: frames, workers, embeds and a page that tampers with its own globals are not asked |
| A read-only reviewer agent reading the branch's diff (one round) | `stream/app-partition-short-names` against `main` | No data-loss, overwrite or traversal defect. One finding fixed: a folder Windows refused for a second was left under its long name while its app filled the short one, so the retry now runs about four seconds; the stranded case is named in the ADR and covered by tests. Four low findings: untested branches (tests added), the path budget of the other two kinds (stated), wording |
| `/code-review` on the PR and a read-only security reviewer agent reading the branch's diff (one round each) | `stream/first-visit-page-first` against `main` | No finding above low from the security read. Fixed with tests: the download stayed at two files for its whole life, which halves the speed of an app of many small files (it now asks for four once the app's pages have gone quiet); a read waiting its turn was hedged to a second gateway as if the first were slow, and one let out of the queue and outrun was counted against that gateway; a page could mark its own read as background; two provisional numbers were written as settled |
| `/code-review` at high effort on the branch's diff against `origin/main`, read from the worktree (one round) | `stream/tls-broker` against `main` | Six findings, none above nit. Fixed: the security model said a handshake's deadline runs from the connection's arrival where the adapter starts it with the handshake (the page now says so, and that a connection waits raw for a free place), a handler kept the listener's credentials alive for its life (a boolean now, and the broker's closure empties its hold once the adapter has them), and the internal TLS server had no `'error'` handler. Not reproduced and left: a reset in the middle of a handshake destroying the TLS socket too early (200 resets before and after the deadline, in Node and in the shell, counted every one and crashed nothing). Left and named in the PR: a listener torn down by its server's own error never closes its port (the plain listener's code has the same early return), and two edits in `main-world-socket.ts` that keep it at its 500-line limit |
| `/code-review` (medium) on the branch's three commits, read from the worktree's diff (one round) | `stream/tls-shim-pin` against `stream/tls-broker` | Six findings, five fixed and one answered. Fixed in the spec: it checked `SNICallback` and one `addContext` where the docs and the rows named more (now every refused option and method, on both servers); a plain-HTTP request that hung until its timeout passed (now it must be ended); the two ports could be the same number; the echo handler assumed one chunk. The ✅ marks of the compatibility row are layers (spec, broker, page), not systems, so they stand, and the row says the measurement is one Linux launch on loopback. The lockfile's text diff is the one package, version 0.1.4 with its published integrity |
| A read-only Opus reviewer agent reading the branch's diff (one round) | `stream/og-joined-read-cut` against `main` | Six findings, none that changes the fix. Fixed: the early-timer path of the new wait was untested (a test now runs a session clock a millisecond behind the timers: it fails with the wait removed and with the clock level), and three comments were inexact (the turn's doc said a later answer is always kept, the `TimeRanOut` and wait docs said the call always begins the read itself, the wait's doc assumed the clock moves with the timers). Left and named in the PR: a joiner whose read is still running at its cut lets it go like a call that comes after the cut, so an answer that arrives later is dropped and the scan may stop at the cut when the time left cannot take another read; a manual clock that never moves keeps a joiner waiting on a hung read past its own deadline; a rate-limit refusal still uses the call that began the read's time. |
| A read-only reviewer agent reading the branch's diff against `origin/main`, read from the worktree (one round; its report quoted the diff) | `stream/tls-listen-harden` against `main` | Seven findings. Fixed with tests: a routed `connectSecure` loaded its bundle on the main thread without the probe (found while the review ran); a dial opened its bundle once per address it tried, now once per call and handed to every address; bundles that each fit the deadline could still keep the main thread busy, now charged to a shared budget; the probe's deadline counted module loading in the worker, now from the worker's readiness, and a worker that never reported was not terminated; the e2e silent-connections case read a reset before the client had seen it. Reworded: the resumption cases now say what they prove, which differs by runtime (Node issues a ticket the server refuses, Electron's issues none). Measured and named in T11d: quitting waits for a runaway derivation, the worker cap and budget are shared by every app, and a `local` listener's eight pending connections are its whole bound. Left: the contract comment on `authorizationError` still says the string is Node's own (a contract wording change goes alone), and a killable process for the credential check |
| `/code-review` (medium) on the branch, and a read-only Opus reviewer agent reading the branch's diff against `origin/main` from the worktree for security (one round each; the reviewer quoted the diff) | `stream/proof-failover` against `main` | Nothing above medium. Both found the same cost of the rule: a server that would answer only after the attempt time is no longer waited for once every other has failed, and one server in the list that fails at once is enough to cause that. Kept, since waiting on such a server is the fault being fixed, and stated in the design notes and the pull request. Fixed: the doc comment and the design notes did not say that a silence the fetch itself reports earns no second pass. Left: a silence now earns the second pass in the older give-up case too (intended), a half-second re-check that runs as long as its attempt, and the fixed 25 s of a history read, which a tunnel's stretched attempt time can exceed |
| `/code-review` (medium) on the branch's diff against `origin/main`, read from the worktree (one round) | `stream/first-visit-address` against `main` | Three findings, checked against the code. Fixed with a test written red first: a tab already showing a page of the origin could have been reloaded at that page when Allow landed before the requested document committed (the tab's address is now followed only after a commit). Reworded: the changelog line claimed more than an address keeps. Left and named in the pull request: a page that writes a route whose last segment has a dot reloads onto the denied page, as any reload of it does |
| A read-only reviewer agent reading the branch's diff against `origin/main` from the worktree, the deleted files apart (one round; its report quoted the diff) | `stream/remove-spike` against `main` | Three wording findings, all fixed: the verdict page claimed every `spike/` path names a file of the removed tree and did not mention the `address()` cache the contracts point at it for, and a webtorrent note's "built renderer bundle" no longer said whose. No dependency on a deleted file and no unintended guard or config change found |
| A read-only reviewer agent reading the branch's diff against `origin/main` from the worktree (one round; its report quoted the diff) | `stream/shim-0-3` against `main` | Nothing high; five medium and nine low findings, all fixed. The `closeSync` check now closes behind a write that has not finished, the escape check tries relative links and a climb through a link to a parent folder as well as an absolute target, the timer checks wait on a timer that must run instead of on the clock, and the docs no longer say `setTimeout('code')` runs on an app's page or that a `Dir` yields plain objects |
| A read-only reviewer agent reading the branch's diff against `origin/main` from the worktree, which ran the page entries under Node 24.11.1 to check the expected values (one round; its report quoted the diff) | `stream/shim-0-4` against `main` | Nothing high; five medium and some low findings, all fixed. The rows now claim only what their tests assert: an IPv6 `BlockList` range, `link`'s argument checks, every `fs.constants` key, `dns.resolve`'s callback form and the Node-made zlib payloads are asserted, each case makes the files it reads, and the docs say `resolve` for A or AAAA records uses the browser's resolution. Left: the matrix's `net.Socket` row keeps the package's note that a socket lacks Node 24's stream members, which the reviewer read against the `stream` row; the package's two notes are reported to it |
| A read-only reviewer agent reading the branch's diff against `origin/main` from the worktree and `@orivon/shim` 0.6.0's own tables (one round; its report quoted the diff) | `stream/shim-0-6` against `main` | Ten findings, all fixed but one left to the WASIX docs pull request (the matrix's `child_process` row). A row and an entry said a named `import { mock } from 'node:test'` does not bundle, which 0.6.0 fixes; two matrix rows said a `createRequire` of a page's `import.meta.url` loads the app's files, which the new spec disproves; the changelog, features and Table 5 left out that a second `node:sqlite` connection from another Worker corrupts the file, and checking that row showed two others still saying there is no write-ahead log. Two WASIX cases could pass without seeing what they claim: the processes are now read while forked children are held alive, and a forked child dials the loopback listener nothing outside reaches |
| A read-only reviewer agent reading the branch's diff against `origin/main` from the worktree, which measured the effect of the buffer on a loopback socket (one round; its report quoted the diff) | `stream/udp-receive-buffer` against `main` | No blocker; six low findings, all fixed. The changelog line and a comment claimed the whole 4 MB on every Linux, the catalogue row gave the wrong bound, a comment said every socket where one of the Nym host's does not ask, the unit test compared the size with itself, and a failed send in the end-to-end case could leave the main process held |
| A read-only reviewer agent given the boundary's rules and the branch's diff against `origin/main` from the worktree (one round; its report quoted the diff) | `stream/node-proxy` against `main` | Nothing high; five medium and three low findings, all fixed with a test but one constant lookup left as it is (`ipv4only.arpa`, asked only on a network with no IPv4 route and only for a connection the system sends direct). A proxy named by a Chromium switch was gone around; an edited script or exception list, and a script that sends ordinary addresses direct, ended no connection or were seen late; an answer from before the proxy moved was still dialled; a private answer that came after 1.5 s lost to DNS-over-HTTPS in the CCIP-Read check; an onion name with two root dots reached the system's script |
| A read-only reviewer agent given the boundary's rules and the branch's diff against `origin/main` from the worktree (one round; its report quoted the diff) | `stream/proxy-sign-in` against `main` | Three high, five medium and four low findings, all fixed, each with a test: a node tried a new password on every connection at once and went on sending a refused one while the person was asked again; how a proxy is reached was asked of a script that may answer twice in two ways; a question stayed with the tab it was raised over, so a second window or tab waited for nothing; the address bar could keep a page that was left; a node never heard that the password changed; a refused password was still given to a page that is no tab; a page that loads itself undid a cancel; a node could raise a sheet for each realm it made up. Five of the guards were then broken on purpose; the one no test noticed got one |
| A read-only reviewer agent given the boundary's rules and the branch's diff against `origin/main` from the worktree (one round; its report quoted the diff) | `stream/review-proxy` against `main` | No blocker; two medium and five low findings, all fixed, five with a test and two in the words. A question that got no answer made the mirror deaf to a new proxy for a minute; a proxy that came during the first read was taken for none; the changelog claimed more than the ten seconds give; the read after a move closed the proxy's sign-in sheet; a trial outlived a move of the proxy, looked at the way before a wait, and two at once ended each other; a script that gives way to other settings is heard only when they are read, which the ADR now says. |
| Two read-only Opus reviewer agents, one on the network half and one on the file half, each given the threat model and the branch's diff against `origin/main` from the worktree; they ran the branch's sources against real sockets and files (one round; both reports quoted the diff), then a probe on a Windows 11 computer | `stream/additions-trial` against `main` | No way out of an app's folder and no missing grant. Fixed, each with a test: an IPv6 bind could sit beside another program on 127.0.0.1 (macOS and Windows) or beside another site's listener; a paced `fs.open` ran after its page had gone and left the file open; a clock set back held up an origin's listings; an IPv6 `ttl` on Windows was reported sent and not applied; a folder's mode on Windows could not be set back; one device used up a TLS listener's places for its whole network; three contract comments; five things no test would have noticed. Left, and written in `ADR-0129` and `ADR-0132`: a site with `udp.send` to every address reaches this computer through its global IPv6 address, and a listing's price does not count links |
| A read-only Opus reviewer agent given the threat model and the branch's diff against `origin/main` from the worktree; it ran the branch's broker code in plain Node (one round; its report quoted the diff) | `stream/additions-2` against `main` | No way past a grant and no other site's handle. Two high, two medium and two lower findings, all fixed, each with a test seen failing: messages on the synchronous file channel that do not wait for an answer held the main thread for 13 s; closing a hundred thousand open files at once held it for 3 s; the bound on waiting file calls did not see the buffer behind a small view; a tunnel switched on while a call waited did not stop a datagram, nor a TCP or TLS connection or a DNS question; behind a system proxy a chosen address told whether the computer has it; one site's outgoing ports could make another's `listen` on any port fail. Read by hand on the way: a listener for this computer only opened every interface for a moment on Windows and macOS |
| A read-only Opus reviewer agent given the claim and the branch's diff against `origin/main` from the worktree; it drove the real relay, handle table and adapters of both in plain Node, counting open sockets (one round; its report quoted the diff) | `stream/real-reset-pr` against `main` | One high and two low findings. High, fixed with a test seen failing: a connection cut in the turn after its own side ended was never closed, since libuv refuses a reset then and Node drops the handle, and the handle table did not count it. Fixed: a unit test that depended on the peer having read in time. Kept: an abort after `close()` leaves the ordinary end its 30 s to drain, as the contract says. Found on the way and older than the branch: taking a permission away does not reach a connection that is already in `close()`, which may hand the app what arrives until it has drained |
| A read-only Opus reviewer agent given the claim and the branch's diff against `origin/main` from the worktree (one round; its report quoted the diff) | `stream/bugs-1224` against `main` | No pattern widens without a yes. One high, one medium and three low findings; four fixed, each with a test seen failing. High: a local page that dropped a held permission from its manifest lost that permission's storage quota or socket limit with no question. Medium: one network permission allowed and another refused brought the same question back after every yes. Low, fixed: a refused limit took effect when the permission was switched off and on; a UTF-16 text file was still downloaded. Low, kept: the question about a raised quota, curve or socket count does not say the number. Read by hand on the way and older than the branch: a page opened as a local file takes a raised limit with no question |
