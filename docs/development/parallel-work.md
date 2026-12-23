# Working in parallel

How several people, or several agent sessions, work in this repository at the same time
without corrupting each other's work.

If you are working alone and sequentially, you need only section The merge protocol. The rest costs
you nothing. An agent reads section If you are an agent, which names the parts it needs.

---

## Why parallelism has to be manufactured

The build is dependency-ordered:

```
spike -> shell -> broker -> shim -> app loader -> Node.js apps -> ENS and IPFS
```

Step 3 cannot begin before step 2 exists. So parallelism here is not *discovered* by finding
independent work; there is very little. It is **manufactured**, by freezing the interfaces in
[`src/contracts/`](../../src/contracts/) so that a stream can build against a **contract and a
stub** instead of against another stream's half-finished code.

That is the entire trick, and it is why the contracts package exists at all. Everything else on
this page is bookkeeping around it.

---

## The ownership map

Each stream owns a disjoint set of paths and **writes nowhere else**. If your change needs a
file another stream owns, that is a signal: either the boundary is wrong (raise it), or the
change belongs in their stream.

| Stream | Owns | Build step | State |
|---|---|---|---|
| `shell` | `src/main/index.ts`, `src/main/shell/window.ts`, `src/main/shell/tabs.ts`, `src/main/browsing/omnibox.ts`, `src/main/shell/chrome-ipc.ts`, `src/renderer/`, `src/preload/shell.ts`, **`scripts/qa/smoke.mjs`**, **`test/` except `test/apps/`** | 1 | **done**, maintenance only |
| `contracts` | `src/contracts/` | n/a | **change-controlled**, see below |
| `shared` | `src/shared/` | n/a | **change-controlled**, same rules as `contracts`. Nearly empty by design; see its `README.md` |
| `broker` | `src/broker/` and its seven directories (`policy/`, `grants/`, `handles/`, `capabilities/`, `transport/`, `adapters/`, `route/`), `src/preload/app.ts`, `src/preload/surface/orivon.ts`, `src/preload/ports/socket-bridge.ts`, `src/preload/ports/socket.ts`, `src/preload/surface/main-world-socket.ts` | 2 | critical path |
| `shim` | the `@orivon/shim` pin in `package.json`, the `renderer.resolve.alias` map in `electron.vite.config.ts`; the shim's source is its own repository, [`orivon-shim`](https://github.com/OrivonBrowser/orivon-shim) | 3 | |
| `loader` | `src/loader/` | 4 | **done** |
| `ports` | nothing here: the ports and their harness live in `orivon-ports` (`ADR-0020`). A gap a port finds is fixed by the stream that owns the path | 5 | under way |
| `ens-ipfs` | `src/protocols/` (the registry, `resolution/`, `ens/`, `ipfs/`, `verifier-host/`), `src/main/verifier/` | 6 | **done**, maintenance only |
| `packages` | `src/packages/`, `src/renderer/pages/package-gui/` | none | the built-in packages' own code and the page that draws it; `src/main/` and `src/protocols/` stay with their streams |
| `fixture-app` | `test/apps/` | testing | the e2e fixture (also app #3 and the dev-mode example) and the Orivon-native demo |
| `trust` | `src/trust/` | 7 | first to cut if the schedule slips |
| `nostr` | `src/packages/coin-lib/nostr/` | none | owned by the `broker` stream, as `src/wallet/` is |
| `telemetry` | `src/telemetry/` | 8 | independent of the critical path |
| `packaging` | `electron-builder` config, `scripts/` **except `smoke.mjs`** | 10 | independent of everything |
| `docs` | `docs/`, root markdown, **`.github/`**, **`.claude/`** | n/a | always available |

> **`.claude/` is owned by `docs` for want of a better home, and the fit is imperfect.** It holds
> agent instructions and the project skill, read by tooling rather than shipped, so it belongs to no
> build step and has no natural stream. It still needs an owner, because a path nobody owns is a
> path two streams edit on the same afternoon without either noticing. If a session is editing
> `.claude/skills/`, say so before starting.

> **`src/preload/` outside `app.ts` is `broker`'s too, not unowned.** `surface/orivon.ts` is
> `window.orivon`'s surface, and `ports/socket-bridge.ts`, `ports/socket.ts` and
> `surface/main-world-socket.ts` are the main-world stream-building surface for its `net`
> capability (`ADR-0014`). All four files are `broker`'s, as the table says; see
> `src/preload/README.md` for what each one does.

Every directory above carries its own `README.md` stating what it depends on and **what it must
never import**. Those are the real boundary; this table is the index.

**Why `scripts/` is split.** `scripts/` holds two unrelated things. The guards
(`check-no-*.mjs`) and the release tooling are packaging's. `smoke.mjs` and `test/` are the
shell's own regression check: they exist to catch shell regressions, they change when the
shell changes, and a packaging change never touches them.

**Why `docs` owns `.github/`.** Its contents are process and
documentation infrastructure (the pull request template, the issue templates) and `docs` is
the stream that is always available. **`ci.yml` is the awkward exception**: a change to it is far
likelier to come from `packaging`, or from whichever stream adds the check it runs. Treated as a
borrow rather than a split, on the same terms as a `backlog-NN` branch: name it in the PR.

### `backlog-NN` branches

Not every task belongs to a build step. Maintenance and follow-up work runs on
`stream/backlog-NN-<slug>` branches, which own **no paths of their own**. A backlog branch
borrows the paths of whichever stream the work belongs to, and its PR body must name that
stream. If the work would touch two streams' paths, it is two branches.

### Concurrent right now

`broker` · `packaging` · `telemetry` · `docs`: four streams, no path overlap.

---

## Prevention: four rules

### 1. One worktree per stream

Two sessions in two directories physically cannot write the same file.

```bash
git worktree add ../orivon-broker -b stream/broker
cd ../orivon-broker
cp -al <repo>/node_modules node_modules   # hard links: instant, no extra disk
```

A new worktree starts without `node_modules`. A hard-linked copy of the main checkout's is the one to use. A symlink to
it, or a `node_modules/node_modules` link left inside a copy (what `ln -s` makes when `node_modules` already exists),
makes a bundle resolve some packages in the other checkout, so it differs from CI's (in the
shim's own repository, [`runtime-bundle.test.ts`](https://github.com/OrivonBrowser/orivon-shim/blob/main/src/shim/worker/tests/runtime-bundle.test.ts) refuses such a bundle). Never `npm install` into a copy: npm rewrites its
files in place, in every checkout that shares them. Install in the main checkout, then copy again.

**Run `npm run install:electron` in a checkout after syncing `main` once.** It sets the fuses a package
sets in that checkout's Electron binary, so a run from source stores and loads as a package does: the
file-protocol fuse off (ADR-0059) and cookie encryption on (ADR-0057). A checkout's binary keeps Electron's own fuses until the
script runs there; `npm install` runs it too, `npm start` runs it (`--fuses`) before every launch and
on Linux launches nothing unless they are set, and `scripts/run/launch-from-source.mjs` runs it when nothing runs
the binary. A worktree whose
`node_modules` is a hard-linked copy (`cp -al`) shares the binary's inode with the checkout it came from:
the script writes a new file and renames it over its own path, so the other checkout's binary is never
changed, and a symlinked `node_modules` is refused (the flip would change the target's binary). A spec
that needs the fuse off fails with a clear message until it has run.

Branch naming: `stream/<name>`, matching the table above.

**A PR stacked on another branch** starts from that branch, not from `main`:
`git worktree add <path> -b <branch> <base>`. An agent's built-in worktree tool cannot do this,
because it only branches from `origin/<default>` or the current HEAD.

When the stream is merged and done:

```bash
git worktree remove ../orivon-broker
```

Or let the script find every finished one: `node scripts/ai/worktree-gc.mjs` lists the worktrees whose branch is merged
into `origin/main`, and `--remove` removes the clean ones. Work stacked on a long-lived branch counts as merged once
that branch has it: name each such branch with `--base <ref>` (repeatable, alongside `--base origin/main`).
`--branches` also lists the merged local branches that no worktree holds, and with `--remove` deletes them. Run
`git fetch origin --prune` first, because a stale ref finds fewer.

### 2. Stay inside your owned paths

See the table. This is the rule that makes the others unnecessary most of the time.

### 3. Contracts and shared changes are their own pull request, merged first

A change to `src/contracts/` touches every stream at once, so it is where coordination is
genuinely required.

- A contracts change goes in **its own PR**, with no implementation in it.
- It merges **before** any stream builds on it.
- Other streams then rebase onto `main` and pick it up.

**Never modify `src/contracts/` in the same PR as an implementation.** If you find you need to,
split the PR. The contract change is almost always the more consequential half and deserves to
be reviewed alone.

**[`src/shared/`](../../src/shared/) follows the same three rules**, for the same reason: one
edit there can break every stream that imports it. It holds pure helpers needed on both sides of
a trust boundary, it is empty by design, and the bar for putting something in it is
in [its `README.md`](../../src/shared/README.md). See
[`code-guidelines.md`](code-guidelines.md) Rule 3 for why it exists.

### 4. Append at the append points; never edit them

Two files exist purely so that streams can register themselves without editing shared logic:

| File | What you append |
|---|---|
| [`src/main/subsystems.ts`](../../src/main/subsystems.ts) | One import, one array entry |
| `electron.vite.config.ts` → `preload.build.rollupOptions.input` | One key |

Git merges appends at different positions of a list cleanly. It cannot merge two edits to the
same conditional. **Do not add logic to `subsystems.ts`**: if a subsystem needs conditional
behaviour, that belongs inside the subsystem.

---

## Repair: for when prevention fails

### `package-lock.json`: regenerate, never hand-merge

**This is the most common parallel-work conflict and the most dangerous.** A hand-merged
lockfile can look entirely correct and install a different dependency tree than either side
intended, and nothing will tell you.

```bash
git checkout --theirs package-lock.json   # or --ours; it does not matter which
npm install                               # regenerates it against package.json
git add package-lock.json
```

**Never resolve it hunk by hunk.** `package.json` is the source of truth; the lockfile is
derived, so derive it again.

### `merge=union` on the changelog

[`.gitattributes`](../../.gitattributes) sets `merge=union` on `CHANGELOG.md`. Git resolves it
automatically by keeping both sides, instead of stopping the merge.

This is correct **only** where every change is an append and order does not matter. It must
never be extended to source files, because union-merging code produces something syntactically valid
and semantically wrong, which is strictly worse than a conflict you can see.

**The driver is local. GitHub does not apply it**, so two branches that both appended to
the changelog show as conflicting on the pull request while `git merge` here reports nothing to
resolve. The PR is not broken and there is nothing to hand-resolve: merge `origin/main` into the
branch locally, where the driver runs, and push the merge commit. GitHub then has no divergence
left to compute and the PR goes clean.

Read the merged file afterwards rather than trusting the driver. Union keeps both sides blindly,
so two branches that each opened the same heading get it twice.

### Open-question numbers: renumber yours, never main's

`open-questions.md` is the one shared file every stream files into, and its entries are
**numbered**, with numbers shared with `decisions/resolved-questions.md`. Four streams branched from the same main, each read "A14 is the highest", and
each filed its finding as A15. On 2026-08-27 that produced three separate claims to A15, three
to A16 and two to A17, across four branches.

**A number allocated on a branch is provisional until that branch merges.** So on a conflict:

- **main's numbers win**, always. They are already merged, and other documents cite them:
  `smoke.mjs` names A16 in an assertion label, `ADR-0010` and `capability-api.md` cite A17.
  Renumbering a merged question silently breaks every one of those.
- **Your branch's questions take the next free numbers**, above everything on main *and* above
  anything claimed by a branch merging ahead of you.
- **Never renumber to fill a gap.** Numbers are permanent identifiers, not an ordering. A4 and
  A10 are already absent because they resolved.

**Renumbering is not a table edit.** Grep the number before you finish, because a question is cited
from section headings further down the same file, from source comments, and from other
documents. A renumber that stops at the table leaves code pointing at a stranger's question,
which is worse than the collision, because it looks right. This happened for real:
`origin.ts` cited `open-questions.md A16` for a rule about persisting loopback grants, and by
the time it merged, A16 was "what should closing the last tab do".

Cheapest prevention, if you are about to file one: take the next number above what **main**
has, not above what your branch has:

```bash
git fetch origin
git show origin/main:docs/open-questions.md origin/main:docs/decisions/resolved-questions.md |
  grep -oE '^(### |\| )A[0-9]+' | grep -oE 'A[0-9]+' | sort -V | tail -1
```

### CI is the semantic check

A textual merge can succeed while the result does not compile or does not pass. That is the
class of conflict git cannot see, and CI is what catches it:

| Check | Catches |
|---|---|
| `npm run typecheck` | Two streams' types no longer agree |
| `npm test` | Behaviour regressed |
| `npm run check:natives` | A dependency that needs a compiler (Rule 8) |
| `npm run check:contracts` | `src/contracts/` grew an edge out of the directory |
| `npm run build` | The bundle no longer builds |

With no dedicated code reviewer, **CI is the reviewer**, so a PR whose `check` or selected e2e shards are red does not
merge, ever. The e2e shards are the specs the changed files can reach (`test/impact-map.json`; `node
scripts/ci/select-e2e.mjs --base origin/main` prints them). A change at a boundary (broker, contracts, preload,
loader, a new pin of `@orivon/shim`) takes the `ci:e2e-full` label, so the whole suite runs before it merges.

---

## The merge protocol

1. **Branch** from `main` (or from the branch you are stacked on), in a worktree:
   `stream/<name>`.
2. **Work.** Stay in your paths. Commit often; a small PR is reviewed in seconds and a large one
   is not reviewed at all.
3. **Bring the branch level with `main`** (rebase it, or merge `main` in) before opening the PR,
   and run the full gate locally:
   ```bash
   npm run typecheck && npm run test:changed && npm run check:natives && npm run check:contracts
   npm run smoke     # only if you touched src/main/
   ```
4. **Open the PR**, titled and described per
   [`pr-blueprint.md`](pr-blueprint.md). GitHub pre-fills the form, so in practice this is
   filling in what is already there. Its `## Stream, paths and merge order` block is the part
   this page cares about: the stream, the paths and whether the PR is independent or stacked on
   another. **Its labels are how you see which streams are open at once**.
5. **CI must be green**: `check`, and the e2e shards it selected. A shard that fails on a spec your change
   cannot reach is a flake: rerun that shard and say so in the PR.
6. **Merge once green.** The author merges its own PR once `check` and the selected e2e shards
   pass and there is no conflict ([`CLAUDE.md`](../../CLAUDE.md) Rules 11 and 13); the owner
   decides only when the choice is critical. Branch protection is `strict`, so merging PR N+1
   always needs a fresh merge of `main` into its branch first, even when it touches none of PR
   N's files.

The pull requests are also the public record of the work. Someone arriving in six months reads
them to find out not just what was built, but what was tried and why it is shaped this way.

---

## Syncing `main` with `origin`

Never a bare `git pull`: it refuses to run on a dirty tree, and the obvious recoveries
(`git checkout -- .`, a badly resolved rebase) destroy the uncommitted work silently. Check first:

```bash
git fetch origin --prune
git rev-list --left-right --count main...origin/main
```

- **Clean tree: sync, without asking first.** `git merge --ff-only origin/main`. Never a merge
  commit, never `--force`.
- **Dirty tree: report, do not act.** Say which files are dirty locally **and** changed upstream;
  that is where conflicts come from. If told to go ahead, back the tree up outside the repository
  first: `git diff > <scratch>/uncommitted.patch` **plus** a tarball, since no stash captures
  untracked files. Then stash, `git merge --ff-only origin/main`, `git stash pop`. A conflict
  keeps the stash, so nothing is lost.

Afterwards run `npm run typecheck` and `npm run check:contracts`, plus `npm install` if
`package-lock.json` moved. **Re-read anything that auto-merged**: it can be textually clean and
semantically stale on its new base.

---

## If you are an agent

This section is what you read before starting any build step; the rest of the page is reference, and the bullets name the parts you need. Then:

- Work in a worktree on `stream/<name>`, with `node_modules`; base it on the branch you are
  stacked on, if any (rule 1 above).
- Stay inside your owned paths.
- **Ship your own work, in as many PRs as its changes need.** Only the session that wrote a
  change can fix its failing checks in line with what it meant, so it opens the PR, fixes every
  red check, merges once green (section The merge protocol, step 6), and syncs local `main`.
- Never modify `src/contracts/` or `src/shared/` in the same PR as an implementation. That change
  goes alone as its own PR and merges first.
- Append at the append points rather than editing shared logic.
- Sync `main` only as section Syncing `main` with `origin` says: never `git pull`, and on a dirty tree
  report rather than act.
- Surface contradictions rather than smoothing them over, filing them in
  [`open-questions.md`](../open-questions.md) in its fixed shape ([`CLAUDE.md`](../../CLAUDE.md)
  Rule 3).
