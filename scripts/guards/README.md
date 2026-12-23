# `scripts/guards/`

**What lives here.** The rules CI enforces. Each guard is an exported pure function over a root directory, plus a
CLI block guarded by `isInvokedDirectly`, so `tests/` runs it against temp fixtures without running the build.
`npm run check:<name>` runs each; CI runs every one, and `tests/scripts-in-ci.test.ts` fails a `check:*` script no
CI step runs.

**What it depends on.** `node:*` builtins and [`../lib/cli.mjs`](../lib/cli.mjs), plus `typescript` (its
`unstable/sync` API) for `floating-promises.mjs` only. [`vectors/`](vectors/) holds the independent implementations
`vectors.mjs` checks the derivation tables against.

**What it must never import.** Anything under [`src/`](../../src/). A guard that depended on the code it guards
could be disabled by the change it exists to catch.

| Script | Enforces |
|---|---|
| `no-native-modules.mjs` | **Rule 8.** No dependency may require a compiler at install time. Runs on `postinstall`, so it fires on every `npm install` |
| `contracts-pure.mjs` | `src/contracts/` is complete and references nothing outside itself |
| `standards-pure.mjs` | The files of the conformance runner (`src/standards/` and the standard code rules) import only each other, `src/contracts/` and `src/broker/policy/standard-code.ts`: no Electron, broker or loader. A listed file that is gone fails too, and so does one Node's type stripping cannot run (a parameter property, `enum`, `namespace`, `import x = require(...)`) |
| `no-secrets.mjs` | No credentials in git-tracked files |
| `vectors.mjs` | The golden derivation table `src/broker/policy/derive-vectors.json` matches an independent `node:crypto` implementation. A verifier: no mode writes the table. It also runs every `vectors/*-vectors.mjs` (`src/packages/coin-lib/keys/key-vectors.json` today): an append-only list of the modules that must exist, each with a floor of rows, and a module may import only `node:*` and files of `vectors/` |
| `manifest-parity.mjs` | Every field `src/contracts/manifest.ts` declares is in the loader's manifest allowlist, and the allowlist names no field the contract lacks. Both sides are read from their source text |
| `dev-grant-absent.mjs` | The developer-only grant path is absent from `out/` as it stands and from a fresh ordinary build, so only the e2e build carries it |
| `advisories.mjs` | No dependency carries a high or critical advisory; a registry that cannot be reached fails the run rather than passing it |
| `size.mjs` | **Rule 2.** No source file over 500 lines, no test file over 800. **Rule 1:** a change may not make a `src/**/README.md` larger than 12 KB, nor grow one already over it, judged against `--base <ref>` or `CHECK_SIZE_BASE` (CI passes the pull request's base), and with neither against the merge base with `origin/main`; where that ref is missing it warns and passes. CI runs it in the `check` job |
| `comments.mjs` | **Rule 1.** No source file opens with more than 25 lines of comment, and no comment block in `.github/workflows/*.yml` or a root `*.config.ts` runs over 10 lines. `--exemptions` lists every file that opted out and why |
| `page-globals.mjs` | **ADR-0021.** A global Orivon installs on an app's window carries the platform's own descriptor, so an app can replace it. Reads an omitted `writable` as the lock it is; `// orivon:locked-global -- <why>` opts one out |
| `native-dialogs.mjs` | A question to the person is asked through `askQuestion`, in the tab's own window. Fails on `dialog.showMessageBox`, `showMessageBoxSync` or `showErrorBox` in `src/` (bracket, destructured and aliased forms included) outside the question panel's fallback and the start-up failure box, and on any use of Electron's `Notification` (`new Notification(`, an import, a destructure or a member of the module) with no exception; the OS file pickers are not matched |
| `egress.mjs` | The tunnel only holds if no path to the network is added around it ([T84](../../docs/architecture/security-model.md)). Every file in `src/` that imports `net`, `tls`, `http`, `https`, `http2`, `dgram` or `dns`, the `socks` package or the broker's socket adapters, calls `net.request`, `net.fetch`, a session's `fetch`, `setProxy` or `globalThis.fetch`, or calls the global `fetch` without declaring one, must be a row of [`docs/architecture/egress.md`](../../docs/architecture/egress.md) (what it reaches, what for, how it takes the tunnel); a row for a file that is gone fails too. Renderer and preload code is not scanned for `fetch` |
| `no-domain-rules.mjs` | No top-level domain a proxy or tunnel is found to resolve itself is named in `src/` or `test/`: no rule, list, sentence, keyword or fixture of the core, since a carrier resolves its own names. The labels are in `no-domain-rules.labels.json`; the one file allowed to carry one for its own format is in the guard's `ALLOWED_FILES` |
| `integration-code.mjs` | **CLAUDE.md Rule 25.** No service code is added to core: a file under `src/` (outside `src/packages/`, test files and the baseline's `folders`, each one service that moves as a whole) may name a service no more often than `integration-code.baseline.json` says, and fails when it names it less often, so a move locks its lower count in. The services are the lower-case terms of `integration-code.terms.json`, counted as whole tokens split at camelCase and letter/digit boundaries. `--init [--folder <dir>...]` writes the baseline, `--update` lowers it, `--accept <path>...` raises a file that must still gain a name before its move |
| `floating-promises.mjs` | No promise is floated in main-process code. `src/main/start.ts` ends the browser on any unhandled rejection, so `void p`, a bare `p` and `p.then(cb)` with no rejection handler are each a crash waiting for a user. Scans the files the main entries import (tests excluded, renderer and preload never reached) with the type checker; `.catch(...)`, `.then(a, b)`, `await`, a returned or stored promise and Electron's `loadURL`/`loadFile` pass; `// orivon:floating-ok -- <why>` opts one out. Needs `typescript`'s API, the one guard that does |
| `questions.mjs` | No question ID is used twice across `docs/open-questions.md` and `docs/decisions/resolved-questions.md`, no open entry runs past 12 lines, and no ADR number or decision-log id is used twice (two ADR files with one number never conflict in git) |
| `test-paths.mjs` | Every `test/...` path a tracked file names exists (a spec, a helper, a folder, a glob that matches something, a `../test/` link that resolves from its own folder), so a moved spec cannot leave a dead mention. History (CHANGELOG, decisions, devlog, most of `docs/planning/`) is exempt |
| `app-behaviours.mjs` | Every row of [`catalogue.md`](../../test/app-behaviours/catalogue.md) names an e2e spec that CI runs, and that spec has a test titled `[app:<id>]` as a plain string, with no skip, narrowing or interpolation. A spec gated on the ordinary build must be run by the `e2e-ordinary` job, and a test gated to Linux is accepted only for a row that says ``Holds on `linux` only``. No spec names an id the catalogue lacks. Every capability kind in `src/contracts/manifest.ts` has a line under **Capability coverage**, and every official Standard code (the `code` of each JSON module in `src/standards/official/`) has one under **Standard code coverage**. A line names proven rows or says `not covered: <reason>`. With `--base <ref>` (the pull-request step) a rewritten, removed or downgraded row needs a line under *Changed for apps* in `CHANGELOG.md` |
| `contracts-surface.mjs` | `test/app-behaviours/contracts-surface.txt` is `src/contracts/` without its comments. `--update` rewrites it; `--base <ref>` fails a changed file section with no line naming `` `contracts/<file>` `` under *Changed for apps* |
| `tests/pin-coverage-parity.test.ts` | Not a script: a type-level assertion that the loader's `PinCoverageSnapshot` and the trust ladder's `PinCoverageEvidence` stay one shape. It lives here because importing both from inside either folder would cross the boundary their READMEs forbid |

`spec-source.mjs` is no guard: it reads a spec's source for `app-behaviours.mjs`, so a quote in a comment, a string, a template or a
regular expression cannot hide a test.

`app-behaviours.mjs` and `contracts-surface.mjs` are the guards behind
[`test/app-behaviours/`](../../test/app-behaviours/README.md); CI runs their `--base` forms on pull requests only.
