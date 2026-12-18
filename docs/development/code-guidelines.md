# Code guidelines

How code is written here. [`parallel-work.md`](parallel-work.md) covers where it is written and
by whom.

Eight rules:

1. **Comments earn their place**, and rationale goes in a `DESIGN.md` beside the directory's README, not the file header.
2. **No source file over 500 lines**, or 800 for tests.
3. **One implementation per idea**: everything that does a task calls the same code, and
   everything that shows a thing loads the same asset. Search before writing a helper.
4. **One home per fact**: a fact lives in one page and is linked from the others.
5. **Cost follows change and use**: work per event is in proportion to what changed, and a
   feature costs nothing before it is used.
6. **Node-shaped APIs behave exactly like Node** wherever possible: the same results and error
   codes.
7. **Node-shaped, never browser-shaped**: an app meets Node, and a port bundles for Node.
8. **A gap a port finds is fixed generically in Orivon**, never patched in the port.

Written for a human contributor arriving cold and for a smaller model working here without
holding the whole tree in its head. Both are served by the same five things: short files,
honest comments, one implementation per idea, one home per fact, and a browser that stays
light on the machine it runs on. Rules 6-8 serve a third reader: an app written for Node, which
should run here unchanged.

**Read section Rules 1-8 to write code here. Everything below them is background**: why each rule is
shaped the way it is, and what is still open. It is there so a settled argument is not reopened,
not because you need it to start.

> The eight rules and every exception stated with them are settled. section Status is what is still
> open. Rules 1-5 have no ADR: none of them is architecture, and the one structural piece,
> `src/shared/`, is freely reversible while it is small. Rule 7 rests on ADR-0073.

---

## Rule 1: Comments earn their place

**Be as short as possible and as complete as necessary, in language a newcomer can follow.**

A comment passes two tests. The first asks whether it says anything; the second asks whether it
belongs in the source at all.

### Test 1: does it say what the code cannot?

**A comment explains *why*; the code already says *what*.** If it restates the line beneath it,
delete it.

```ts
// Bad — restates the code, costs a line, teaches nothing.
// Set the length to the byte count.
out.setUint32(0, bytes.length, false)

// Good — says the thing the code cannot.
// UTF-8 BYTE count, never value.length. They differ for every non-ASCII
// string, and swapping them changes the derived key.
out.setUint32(0, bytes.length, false)
```

### Test 2: is it a trap, or is it rationale?

> **A comment that stops a maintainer breaking the line in front of them belongs in the source.
> A comment that explains why the file has the shape it has belongs in a `DESIGN.md` beside
> the directory's `README.md`, or in an ADR.**
>
> Ask: *would someone editing this line get it wrong without this comment?*
> Yes, it stays. No, it is rationale, and it moves.

The README stays the map (what is here, what it may depend on, what it must never import), and
`DESIGN.md` is read only when changing a decision there. `npm run check:size` fails a `src/**/README.md`
a change makes larger than 12 KB, or grows while already over it.

Worked example: how the comments of one 29-line file header sort (7 lines stayed in the file):

| Comment | Verdict |
|---|---|
| "Undefined, not zero, when byte accounting was not available — zero is a real observation" | **Stays.** A maintainer would get this wrong. |
| "Do not drop these to simplify the shape: an app exfiltrating files over many short connections grades at the *best* available grade" | **Stays**, moved next to the fields it protects. A trap, with a name. |
| "Splitting them into three entry types would force every consumer to merge three arrays back together" | **Moves.** It argues with a reviewer about a design already chosen. |
| "ADR-0006's amendment found the connection ladder was cheaper to fake than to earn…" (9 lines) | **Moves.** Real, and worth keeping, but in the README. |

**The tell is arguing with a reviewer in the source**: naming a design you did *not* choose,
justifying the shape against alternatives, pre-empting an objection. That is PR-body content,
and it ages badly in a file.

### Test 3: could a name carry it instead? *(provisional)*

Before writing a comment, try to make it unnecessary: a named constant instead of a magic number,
a named predicate instead of a commented condition, a named helper instead of a narrated block.
If the rename lands, delete the comment it replaced.

**One exception.** Keep a trap comment even after a good name, when the mistake it guards
against is *deleting or "simplifying" the code*, not misreading it. Worked case:
[`bundle-hash.ts`](../../src/broker/policy/bundle-hash.ts)'s `compareUtf8Bytes`, where the name
already says what the function does; the comment survives because a default
`Array.prototype.sort()` would pass the entire test suite, and only the comment stops someone
"simplifying" it away.

### Describe the code, not the change that produced it

Git history holds the change. A comment that names a branch, a PR or a moment cannot be resolved
by anyone reading after the merge, and one that names a temporary constraint becomes false the
moment that constraint lifts.

| Do not write | Write instead |
|---|---|
| "a duplicate this PR does not reach into" | "Consolidating these is a behavioural decision, tracked as A39" |
| "not deduplicated because this task may not touch that file" | "`policy/` may not import `loader/`", naming the boundary rather than the task |
| "a sibling commit added this" | nothing; delete it |
| "already existed", "nothing had ever wired this up" | nothing; describe what the code does now |

Keep the durable half: write the **constraint**, not the episode.

### The budget

**A source file may open with at most 25 lines of comment**, enforced in CI by
`npm run check:comments` ([`scripts/guards/comments.mjs`](../../scripts/guards/comments.mjs)).
Only the *leading* block is measured; comment density is not. CI workflows
(`.github/workflows/*.yml`) and root `*.config.ts` files also hold **every** comment block to 10
lines: each states the constraint its step or option enforces, and its history stays in git.

**What you can and cannot do:**

| You want to | Allowed | How |
|---|---|---|
| Explain why one line is the way it is | **Yes** | One or two lines, next to that line |
| Keep a long trap explanation next to the code it protects | **Yes** | `derive.ts`'s surrogate-pair note is the example |
| Explain why the *file* has the shape it has | **Not in the source** | `DESIGN.md` beside the directory's `README.md` |
| Write a long doc comment on an exported declaration in `src/contracts/` | **Yes, always** | Exempt: those comments *are* the product's API documentation |
| Write a long narrating comment inside a function body | **No, nowhere** | Not exempt anywhere, contracts included. Split the function |
| Open a file with more than 25 lines of comment | **Only with a written reason** | `// orivon:comment-budget -- <why>` (below) |
| Reference a PR, branch or commit | **No** | Write the constraint, not the episode |
| Cite a per-review finding ID (`F2`, `B-F8`, `P-F13`) | **No** | Same problem as a PR/branch/commit reference: it resolves to nothing once the review round that produced it closes |

**The finding-ID row is provisional**, added because the sweep
that produced this table found ~25 such citations in one directory alone, all as unresolvable as
the PR/branch/commit references the row above already bans, for the identical reason.

**Long comments stay possible. They stop being free.** If a block genuinely cannot be shortened,
say why, in the file:

```ts
// orivon:comment-budget -- three strings once derived the same key through
// unpaired surrogates; the vectors below are what proves that closed.
```

The reason is required (the guard rejects a bare pragma), and
`npm run check:comments -- --exemptions` lists every exemption in the tree with its reason, so
the set stays small enough to review. Long comments are allowed when they are genuinely
necessary and not shortenable, but never silently.

**Not checked:** `src/contracts/` (the carve-out above), test files (Rule 2 already gives them a
higher budget for the same reason), and `vendor/` (third-party source kept in its upstream shape,
patched as its `UPSTREAM.md` lists).

---

## Rule 2: No source file over 500 lines

**A file at 500 lines is at its limit. Split it.**

| | Limit |
|---|---|
| Source | **500** |
| Test files (`*.test.ts`, anything under [`test/`](../../test/) except [`test/apps/`](../../test/apps/), and [`scripts/qa/smoke.mjs`](../../scripts/qa/smoke.mjs)) | **800** |
| A `README.md` under [`src/`](../../src/), in bytes: one over it may not grow | **12 KB** |

Everything else in `scripts/` is source and gets 500
([`parallel-work.md`](parallel-work.md) section Why `scripts/` is split). So are the apps under
[`test/apps/`](../../test/apps/): the suites serve them, which makes them app code sitting
beside the tests, not test code.

Two reasons, and the second is easy to underrate:

1. A file that long has almost always stopped being one thing. The limit forces the split the
   organisation needed anyway.
2. **A smaller model can hold a 300-line file and reason about it confidently. It cannot do that
   with 900 lines**, and it will make confident wrong edits instead of asking. Human contributors
   get the same benefit; they are just politer about the failure.

**Split by concern, never by line count.** `derive-part2.ts` is worse than the 600-line file it
came from: same coupling, plus a new lie in its name. If a file cannot be split along a real
seam, that is a design signal; raise it rather than cutting arbitrarily.

Each new file lands inside the owning stream's paths
([`parallel-work.md`](parallel-work.md) section The ownership map), and each directory's `README.md`
already states what it may import.

**Why tests get 800.** Table-driven tests grow with their vector tables, and that growth is
legitimate: a golden vector is data, not logic, and splitting a vector table across files makes
it harder to review, not easier. If a test file approaches 800, move the vector table into a
sibling data module before splitting the tests themselves. That keeps the assertions short and
makes the vectors reviewable on their own, which
[`scripts/guards/vectors.mjs`](../../scripts/guards/vectors.mjs) already wants.


### Where a test file lives

**Every test lives in a `tests/` folder inside the directory whose code it covers**, not beside
that code, and not pooled into one directory at the root. `src/loader/index.test.ts` is
`src/loader/tests/index.test.ts`; `src/broker/handles/handles.test.ts` is
`src/broker/handles/tests/handles.test.ts`. End-to-end specs are the exception: they live under `test/`, one
folder per area ([`test/README.md`](../../test/README.md)), and `check:test-paths` enforces that.

The reason is what a directory listing is *for*. Before this, `src/broker/` held 83 files of
which 40 were tests, interleaved alphabetically, so roughly half of what a reader scrolled past
was not the code being read. Grouping by directory rather than pooling at the root keeps the
locality that made colocation attractive in the first place: a directory still shows its own
tests and nobody else's.

This applies to test helpers and test-only fixtures too (`*.test-helpers.ts`, a vector table
imported only by a test). It does **not** apply to an artefact that a guard verifies
independently: [`src/broker/policy/derive-vectors.json`](../../src/broker/policy/derive-vectors.json)
stays beside the code it freezes, because
[`guards/vectors.mjs`](../../scripts/guards/vectors.mjs) and `ADR-0010` treat it as a
specification rather than a fixture.

**Nothing enforces this.** The line-limit and comment guards classify by filename suffix, not by
directory, so a stray `foo.test.ts` beside its source still gets the 800-line budget and still
passes CI. Filed with the other unenforced layout rules as `A85`.

---

## Rule 3: One implementation per idea

**Everything that does a task calls the same code, and everything that shows a thing loads the
same asset.** A task done two ways has two sets of bugs: a fix reaches one and the other stays
broken, and the two behave a little differently for the person using them.

- **A task has one code path.** Where the tree already checks a path, resolves a name, reads a
  setting or formats a size, the new place calls that code. If that code sits inline in its
  first caller, move it out and have both call it.
- **A thing has one asset, loaded one way.** An icon, a logo, a font or a label that stands for
  one thing is one file or one definition, loaded by the same code wherever it appears: never a
  second copy of the file, and never a second loader for it.
- **It holds for everything written here**: constants, types, styles, UI components, test
  helpers, scripts and build steps, as for functions.
- **A second way found in the tree is a defect.** Move its callers to the first one, in the same
  change when that is small and in its own PR when it is not.

**Do not rewrite a function that already exists. Find it and reuse it.**

Before writing a helper, search for it: `grep -rn "function <name>" src/` costs seconds. The
same applies to near-misses: if the function you want is the one that exists plus one
parameter, add the parameter.

The failure mode is not someone deciding to duplicate. It is someone, or an agent working
inside one stream's paths, not knowing the helper exists, writing a second one, and both being
correct. Nobody notices, because nothing is broken. Then one gets a bug fix and the other does
not.

**The counterweight, so this rule does not become its own problem.** Two functions that happen
to look alike today but answer to different requirements are not duplicates, and merging them
creates a coupling that has to be undone later. [`CLAUDE.md`](../../CLAUDE.md) Rule 7 already
says not to build abstractions for elegance alone. **Extract when the *reason* is shared, not
when the shape is.**

### Where a shared helper lives

Most duplicates are fixable inside their own directory, which is the ordinary case, and it needs
no special home.

**`src/shared/` exists only for helpers needed across a trust boundary**, where Rule 3 otherwise
has no legal answer: [`src/broker/`](../../src/broker/README.md) and [`src/preload/`](../../src/preload/README.md)
must never import each other, so a helper both need has nowhere else to go. The Node shim is the package
[`@orivon/shim`](https://github.com/OrivonBrowser/orivon-shim), built in its own repository: it cannot import this directory, and a helper it
shares with the broker is a copy in each. `src/contracts/` cannot be the answer either, because
`npm run check:contracts` fails the build if anything there references code outside itself, and
runtime helpers are not contracts.

Two rules travel with it, both borrowed from contracts because the failure mode is the same (one
change touching every stream at once):

- **It imports nothing from `src/`.** Pure, dependency-free helpers only. If it needs `electron`,
  a broker type, or anything stream-owned, it does not belong there.
- **A change to it goes in its own PR and merges first**, never mixed with an implementation
  ([`parallel-work.md`](parallel-work.md) section 3).

**It is not a dumping ground.** A helper earns its place by being needed on both sides of a
boundary. One caller means it stays where it is. See
[`src/shared/README.md`](../../src/shared/README.md).

---

## Rule 4: One home per fact

**A fact lives in one page and is linked from the others.** Rule 3, applied to prose. When a
README, an ADR, the decision log and a PR body each restate one fact, a change updates one copy
and the others go stale while still reading as true.

- **Before writing a paragraph, find the page that already holds the fact and link it.** If none
  does, write it once, where a reader would look first.
- **A directory README** says what the directory is for, what it may and must never import,
  whether it is tied to Electron, and the traps a reader would otherwise walk into. It links an
  ADR rather than restating it, and does not walk through the files one by one. The rationale
  behind its shape goes in `DESIGN.md` beside it.
- **A change is recorded once per audience**: the page it governs states the behaviour, the
  decision log says who decided it (owner decisions and reversals only), `CHANGELOG.md` gives it at most three lines, and the PR
  body carries the rest.
- **A page states how things work now** ([`CLAUDE.md`](../../CLAUDE.md) Rule 2): no "what changed
  since", no "the first version did", no PR numbers, no struck-through rows. The one status it
  still carries is *provisional*, on a call nobody has confirmed: a recommendation presented as a
  decision is how a project ends up defending a choice nobody actually made.

## Rule 5: Cost follows change and use

**Work done per event is in proportion to what changed, and a feature costs nothing before it
is used.** A tab event, a network request and a frame each happen hundreds of times a minute, in
every window, all day; a cost paid on each one is the browser's cost. What breaking this did,
measured: [`performance-audit-2026-10-03.md`](../planning/performance-audit-2026-10-03.md).

- **Per-event work touches what changed**, never every tab, window or bookmark: patch the one
  element, send the one value, look up the one row.
- **Nothing is written that has not changed.** Compare before a store write or an upsert.
- **A feature the person has not used starts no process, timer or `webRequest` handler**, and
  one that stops being used stops. A `webRequest` handler is registered through the owner's
  handle (`src/main/sessions/web-request-owner.ts`) only while a setting or an extension needs it.
- **A view out of sight is detached from its window**, never hidden with `setVisible(false)`: an
  attached hidden view keeps painting.
- **A change to a hot path runs `npm run perf:probe` before and after**, and its PR gives both
  numbers.

## Rule 6: Node-shaped APIs behave exactly like Node

**Wherever possible, a Node-shaped API gives the results and error codes Node gives**, so a
ported app needs no change: `writeFile` into a missing parent fails with `ENOENT`, as it does
under Node.

- **A deliberate difference is documented where the API lives**, in its module or its directory
  README, saying what differs and why.

## Rule 7: Node-shaped, never browser-shaped

**A port bundles for Node, and Orivon's Node layer presents to an app as Node**, so a library
takes the path it takes under Node and Electron
([ADR-0073](../decisions/ADR-0073-apps-see-a-node-process-on-linux-x64.md)).

- **A port's original behaviour is the target**: where Node gives it, Orivon gives it too.

## Rule 8: A gap a port finds is fixed generically in Orivon

**The fix lands here, never as a patch in the port**; the port stays upstream plus a bridge.

- **Tests are generic and named after the behaviour.** The app that inspired one is named only
  in a code comment. The catalogue row and the spec it needs:
  [`test/app-behaviours/README.md`](../../test/app-behaviours/README.md).

---

# Background

**Nothing below is a rule.** It is where the rules came from and what the codebase's current
state is, kept so a settled argument is not reopened. Skip it unless you are changing a rule or
wondering why one exists.

## Why the rules are shaped this way

**Rule 1: density is not the signal.** Some files are correctly dense:
[`src/contracts/handles.ts`](../../src/contracts/handles.ts) is 75% comment and
[`src/broker/policy/derive.ts`](../../src/broker/policy/derive.ts) 67%, and both are right, because
nearly every line documents a trap. What goes wrong is a comment that restates the code (Test 1)
or argues a decision that belongs in a `DESIGN.md` (Test 2).

**Why the destination test exists alongside the restatement test.** A file-header essay passes
the restatement test: every line of one explains a decision, a trap or a non-obvious
consequence, exactly as Test 1 asks. An agent following Test 1 faithfully can still write a
90-line preamble. Test 2 asks *where* the comment belongs, which is what separates the two
cases, and the budget holds it.

**Why the budget is 25.** The files this document defends as correctly dense open with 14-21
lines of leading comment (`derive.ts` 20, `globals.ts` 21, `contracts/manifest.ts` 14); an essay
opens with 26 or more. Density cannot separate them, since a correct file and an essay can both
sit near 70%; what separates them is where the comment sits.

**Rule 2: a split can need a design decision, not a mechanical move.** Splitting
[`handles.ts`](../../src/broker/handles/handles.ts) turned the methods acting on one origin's
state into a real `OriginTable` class (`handle-store.ts`) rather than free functions taking a
table parameter, so the ownership check that lived in `#`-privacy did not quietly disappear. A
good split also pays for itself: [`canonical-path.ts`](../../src/broker/policy/canonical-path.ts)
let [`pin.ts`](../../src/broker/policy/pin.ts) drop a dependency on the hashing half of
`bundle-hash.ts` it never used.

**Verify a split by more than a passing test count.** Several suites loop over path arrays
inside one `it()`, where a dropped row is invisible to a count.

**Rule 3: duplicates happen inside one directory, not across boundaries.** The typical pair sits
in the same directory, owned by the same stream, with no boundary in the way: the first copy was
simply never looked for. That is why the first line of defence is a `grep` rather than a
process.

**The dangerous duplicate is a wire format.** [`bytes.ts`](../../src/broker/policy/bytes.ts)'s
`frame()` is the length-prefix framing (a big-endian `uint32` byte count followed by the bytes)
that both `derive.ts` and `bundle-hash.ts` depend on. Two drifting copies would make two
subsystems disagree about an encoding that hashes and keys depend on, and both frozen
golden-vector tables are what prove they agree.

**Rule 7: a browser shape costs every port.** A library that sees a browser takes its browser
path, and every port met the gap that left: one library switched off its stream API, another
threw on an unknown platform, and a port had to compile Electron's values into its bundle to get
the paths upstream takes. [ADR-0073](../decisions/ADR-0073-apps-see-a-node-process-on-linux-x64.md)
has the cases.

## Status

**Enforcement.** Rules 1 and 2 are enforced in CI, by `npm run check:comments` and
`npm run check:size` (`scripts/guards/size.mjs`) respectively. **Rule 3 remains unenforced**:
nothing mechanically detects a second implementation of an idea. Comment **quality** is not
checkable either; a comment **budget** is, and the guard never judges quality.

**No formatter or linter.** There is no `eslint`, `prettier`, `biome` or `.editorconfig`, and the
conventions have already split once (function declarations written both `function name(args)`
and `function name (args)`). They were normalised, but nothing stops a second split. If it
happens, that is the signal to add a formatter.

**Open: a Rule-3 duplicate.** A lowercase-hex encoder
([`bundle-hash.ts`](../../src/broker/policy/bundle-hash.ts)'s `toLowercaseHex`, inlined again in
[`handle-store.ts`](../../src/broker/handles/handle-store.ts)'s handle-id generation and in
[`grant-ledger.ts`](../../src/broker/grants/grant-ledger.ts)'s grant ids). It is a real violation
and is not fixed.

**Open: whether every hookify rule fires** ([`open-questions.md`](../open-questions.md) A55). A
rule whose `file_path` pattern is anchored at the repository root never matches the absolute
path `Write`/`Edit` pass, and dies silently.

---

## See also

| | |
|---|---|
| [`parallel-work.md`](parallel-work.md) | Who owns which paths, and a split under Rule 2 must respect it |
| [`testing.md`](testing.md) | What is tested here, and why so little is |
| [`CLAUDE.md`](../../CLAUDE.md) | section Rules 6 and 7: prefer mature components, and no abstractions for elegance alone |
| [`.claude/skills/orivon-comments/`](../../.claude/skills/orivon-comments/SKILL.md) | The working method for applying Rule 1 while writing code: this document is the policy, that skill is how |
