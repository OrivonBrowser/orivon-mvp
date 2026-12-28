# The bundle hash

**Audience: anyone reimplementing this outside this repository.** A third-party Web3 Score
provider, an independent auditor, a future port. If you are working inside this codebase, read
`ADR-0009` for *why*; this document is the *what*, precise enough to reimplement bug-for-bug
without reading a line of TypeScript.

The bundle hash is an Orivon app's **content identity**. Two bundles have the same hash if and
only if they contain the same files at the same paths with the same bytes. It is what
`ADR-0006`'s attestation model signs over (*"provider P asserts: bundle `sha256:ab12…` is Site
Level 4"*), what `security-model.md` T6/T19/T21 pin against, and what `decideUpdate()`
(`src/broker/policy/update.ts`) compares to decide whether an update installs silently, needs
re-consent or a wider capability grant, or (2026-09-04, `ADR-0013`) is a below-floor rollback the
user is warned about and asked to choose on.

**This construction is a one-way door** (`ADR-0009`). Changing anything below invalidates every
pin already persisted and orphans every attestation issued against the old root.

## What is hashed

**Leaf set** = the app's manifest (`/.well-known/orivon.json`, exact fetched bytes) plus every
frontend asset in the app's code cache. Never the app's mutable file storage (`files/`,
`ADR-0003`): that is user data, not app identity.

A bundle is **rejected before hashing**, with no root computed, if any of the following hold:

- It contains zero entries.
- No entry's canonical path is `/.well-known/orivon.json`.
- Two distinct canonical paths share a **collision key** (defined below).
- Any canonical path fails the rejection table (defined below).
- It exceeds a stated leaf-count or byte cap (see *Caps*, below).

> **Not in this list, deliberately:** *"no entry's canonical path equals `Manifest.entry`"*.
> Checking it means JSON-parsing the app's own manifest (untrusted bytes from a possibly
> hostile host) inside what is otherwise a pure byte-level function with no parse step and no
> interesting failure modes. **The check still happens; it belongs to the app loader**
> (the app loader), which must parse the manifest anyway. A reimplementer of *this*
> document is not expected to perform it, and an implementation that skips it is conformant.

## Canonical path

The canonical path for an asset is `new URL(assetUrl).pathname`: the WHATWG URL Standard's
path-percent-encoded, `/`-prefixed pathname, computed from the URL the asset was fetched from,
**never from a local filesystem path**. Filesystem paths differ by separator on Windows and
case-fold on macOS/APFS; both are supported run-from-source targets, and deriving the canonical
path from the filesystem would make the hash depend on which OS installed the app.

Percent-encoding is preserved, not decoded: `/a%2Fb` and `/a/b` are distinct canonical paths. This
keeps the hashed string byte-identical to what a request line actually carries, which is what
lets the fail-closed membership check (`security-model.md` T21) compare like for like. (They are
nonetheless *colliding* for storage purposes and cannot appear in the same bundle; see
*Collision key*. Distinct-for-hashing and colliding-for-storage are different questions.)

**A note for whoever builds the publishing tool.** These rules *reject*, they never repair, so a
build step that percent-encodes more aggressively than the WHATWG URL Standard produces a bundle
that is refused outright and can never be pinned. `new URL(...).pathname` leaves `@`, `~`, `(`,
`)`, `,`, `=`, `+`, `$`, `&` and `'` **unencoded**, so `/img/logo@2x.png` is canonical and
`/img/logo%402x.png` is not, even though a server would serve either. Derive asset paths by
running the fetch URL through a URL parser. A tool that starts from filenames follows
section Writing one from a static folder, below, which says exactly which characters to escape first.

**Only `https:` and `http:` URLs yield a canonical path.** Every other scheme returns nothing.
A `file:` URL parses perfectly well and has a `pathname` that reads exactly like an asset path,
since `file:///etc/passwd` gives `/etc/passwd`, and must never be able to produce one. App assets are
fetched over https at the app's real origin (`ADR-0007`); `http:` is admitted only for the
localhost dev fixture (the app loader).

Verified empirically (Node 24.11.1, 2026-08-26; see `ADR-0009`'s coordination notes for the
Electron-context caveat):

```
new URL("https://x.example/a%2Fb/c.js").pathname     -> "/a%2Fb/c.js"   (encoding preserved)
new URL("https://x.example/ä/🙂.js").pathname          -> "/%C3%A4/%F0%9F%99%82.js"
new URL("https://x.example/App.js").pathname           -> "/App.js"      (case preserved, not folded)
new URL("https://x.example/a b.js").pathname            -> "/a%20b.js"
new URL("https://x.example/%C3%A4.js").pathname         -> "/%C3%A4.js"  (already-encoded input is stable)
```

Both Node and Chromium (and therefore Electron's main and renderer processes) implement the same
WHATWG URL Standard, so this is spec-defined behaviour, not an implementation quirk of one engine.

### Rejection table

A canonical path is rejected (the whole bundle is refused) if it:

- is empty, or does not start with `/`;
- contains a `.` or `..` path segment that survived URL normalisation;
- contains a NUL byte or any C0/C1 control character;
- exceeds **1024 UTF-8 bytes** (this implementation's `MAX_PATH_BYTES`; a reimplementation may
  choose its own bound but must state it, since a bundle accepted by one and refused by the other
  has no single identity);
- contains a percent-escape that does not decode (`/%zz.js`). The URL parser passes such a
  sequence through untouched, so the path is "canonical" by the next rule, but no filename can be
  recovered from it and the collision key below cannot be computed for it;
- **is not itself already in canonical form**, since re-deriving the canonical path from the canonical
  path must be a no-op. **Reject; never normalise.**

That last rule is the load-bearing one and the easiest to skip. It is what guarantees a hashed
path can still be *matched* later: `security-model.md` T21's membership check compares a pinned
path against a freshly derived canonical path by exact string equality. A path hashed in any
other spelling (`/a b.js` where the wire carries `/a%20b.js`, or a raw `ä` where the wire carries
`%C3%A4`) can never equal the request that asks for it. The asset is pinned and then permanently
denied. That fails closed, so it is not a serving bypass; the app simply does not work, on every
platform, forever.

### The decoded form must also be safe

Every rule above tests the canonical path *as written*. **They must all be applied again to its
percent-decoded form**, because that is the string a cache writer turns into a filename, and it has
to decode, or `/fonts/Inter%20Regular.woff2` lands on disk with a literal `%20` in its name.

A canonical path is additionally rejected if its **decoded** form:

- contains a NUL byte or any C0/C1 control character (`/%00.js`);
- contains `\` (a separator on Windows), `:` (opens an NTFS alternate data stream), or `|`;
- has any **empty** path segment (`/a//b.js` is `/a/b.js` on every filesystem there is);
- has a `.` or `..` segment (`/..%2F..%2Fevil.js` decodes to a traversal out of the cache root);
- has any segment ending in a **dot or a space**, because Win32 strips both, so `/a.js.`, `/a.js%20`
  and `/a.js` are one file there;
- has any segment whose name before the first dot is a **Windows reserved device**: `CON`,
  `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, case-insensitively. (`CON.txt` is the
  device; `CONFIG.js` is not.)
- is exactly `/`, which names the cache directory rather than a file.

> **This is the same argument as the collision key, and it is easy to apply in only one of the two
> places.** An implementation that decodes in order to *detect aliasing* but then validates only
> the encoded string treats `/%00.js` and `/..%2F..%2Fevil.js` as "canonical", hashes them, and
> admits them to the pinned asset set.

**Enforced on every platform**, including ones where a given hazard does not exist. A bundle has
one identity or it has none, and a rule that fires only on Windows produces a bundle that hashes
on Linux and is refused after download. This mirrors the stance `src/broker/policy/paths.ts`
takes for the app's own filesystem access, and uses the same device-name list.

### Collision key (the case/Unicode rule)

For every canonical path, compute a **collision key**: **percent-decode**, then Unicode
NFC-normalise, then apply Unicode simple case folding. If two *distinct* canonical paths in the
same bundle produce the *same* collision key, **the entire bundle is rejected**, on every
platform, including ones where the collision would not actually occur.

> **The percent-decode step comes first, and omitting it makes the whole rule inert.** This is
> not a refinement; it is the difference between the rule working and not working at all. A
> canonical path is `new URL(...).pathname`, which is **always pure ASCII**, so every non-ASCII
> byte is already percent-encoded. So on real input, NFC normalisation of the *encoded* string is
> a no-op, and case folding reaches only the ASCII that survived encoding. An implementation that
> folds before decoding will accept every one of these:
>
> | | | collide because |
> |---|---|---|
> | `/caf%C3%A9.js` | `/cafe%CC%81.js` | NFC vs NFD spelling of `café.js` |
> | `/%C3%84.js` | `/%C3%A4.js` | `Ä` vs `ä` |
> | `/%C3%A4.js` | `/%c3%a4.js` | hex-digit case in the escape |
> | `/A.js` | `/%41.js` | escaped vs literal `A` |
> | `/a%2Fb` | `/a/b` | escaped vs literal separator |
> | `/.well-known/orivon.json` | `/%2Ewell-known/orivon.json` | **two manifests, one filename** |
>
> The last row is the one that matters. Both leaves reach the pinned asset set under a single
> root; both decode to one path in the code cache; whichever wins the write is the manifest whose
> capabilities are actually enforced, while the user consented to a root computed over the other
> one. That is a widened manifest inheriting a judged identity, the exact failure `ADR-0006` and
> `ADR-0009` chose manifest-as-leaf to prevent, reintroduced through the spelling of a path.
>
> It is called out at this length because the bug is invisible in testing unless the test data is
> written as `canonicalAssetPath()` output rather than as raw Unicode string literals: a suite of
> raw literals passes against the fold-without-decode version.

Worked examples of the rule firing: `/App.js` and `/app.js`; the six pairs in the table above.
Note that `/a%2Fb` and `/a/b` **still hash as distinct resources** (see *Canonical path*), and both
statements are true at once. They are distinct for hashing and colliding for storage, and a
bundle may therefore contain either but not both.

**Known limits of `.toLowerCase()`, stated so they are not mistaken for coverage.** It is not the
full Unicode Default Case Folding table. The two commonly-cited divergences, German `ß`/`SS` and
the Turkish dotted/dotless `İ`/`i`, are *not* gaps here: NTFS's `$UpCase` table and the simple
case folding APFS uses also leave those pairs distinct, so there is no filesystem on which they
alias and nothing for the rule to catch. The Kelvin sign `U+212A` versus `K` **is** folded
correctly. Separator- and escape-level aliasing is handled by the decoded-form rules below, not
here.

This is deliberate, not a compatibility shim: the on-disk cache on macOS (HFS+ normalised stored
names to NFD; APFS stores names as given but compares them *normalisation-insensitively*, so either
way two spellings are one file) and Windows (case-insensitive filesystems) can hold only one of
two colliding paths, so a bundle that "works" on Linux would silently reconstruct to a different
pinned tree elsewhere. The normalisation *direction* is irrelevant to this rule, which only ever
compares two paths to each other and never uses the key as a filename. **The hash itself is never case-folded or Unicode-normalised**;
only the collision check is. `/App.js` and `/app.js`, when they do not collide with anything else
in the same bundle, hash as the distinct resources they are.

## What is hashed per leaf

Leaf content is the **raw fetched bytes**, unmodified: no line-ending translation, no
minification, no re-serialisation of JSON (including the manifest itself). Any content
normalisation would build a collision into an integrity function by construction: two different
byte sequences a browser could legitimately receive would hash identically.

## The construction

All integers are unsigned, big-endian. `||` is byte concatenation. `len(x)` is the byte length of
`x`.

```
leaf_i = SHA-256( 0x00
                || u32be(len(path_utf8_i))    || path_utf8_i
                || u64be(len(content_i))      || content_i )

root   = SHA-256( 0x01
                || u32be(len(VERSION_STRING)) || VERSION_STRING
                || u32be(n)
                || leaf_0 || leaf_1 || … || leaf_{n-1} )

VERSION_STRING = "orivon-bundle-v1"   (UTF-8 bytes)
```

- `path_utf8_i` is the canonical path (see above), encoded as UTF-8.
- `content_i` is the leaf's raw bytes (see above).
- **Leaves are sorted by ascending unsigned byte order of `path_utf8_i` before being
  concatenated into the root.** This is byte-order comparison of the UTF-8 encoding, explicitly
  **not** a comparison of UTF-16 code units (as `Array.prototype.sort()` performs by default in
  JavaScript). The two orders disagree for any path containing a character above U+FFFF: a
  supplementary-plane character encodes as a UTF-16 surrogate pair (`0xD800`-`0xDFFF`) that sorts
  *before* U+E000-U+FFFF in UTF-16 code-unit order, but its UTF-8 encoding (starting `0xF0`-`0xF4`)
  sorts *after* U+E000-U+FFFF's UTF-8 encoding (starting `0xEE`-`0xEF`).

  > **This cannot currently be reached.** The canonical-form rule requires every path to be
  > `new URL(...).pathname`, which is always pure ASCII, and for ASCII the two orders are
  > identical. So no *legal bundle* can distinguish them, and no test vector can either, because
  > the rejection table refuses raw non-ASCII paths. Specify and implement the byte comparison
  > anyway: it costs nothing, it is correct for any future construction that admits raw paths,
  > and the default-sort trap is real for anyone who relaxes canonicalisation later. But do not
  > spend review effort here: **the collision key above is where the Unicode risk actually
  > lives.**
- `n` is the number of leaves (after sorting; sorting does not change `n`).

### Why each element is present

| Element | Purpose |
|---|---|
| `0x00` / `0x01` prefix | Domain separation. A leaf digest can never be replayed as a valid root preimage, and vice versa. Also means a single-leaf bundle's root is never equal to that leaf's own digest. |
| `VERSION_STRING`, length-prefixed | A namespace, carried the same way `derive.ts`'s `KDF_SALT` carries `"orivon-kdf-v1"`. A future v2 construction changes this string; v1 pins remain valid and distinguishable rather than colliding with v2 ones. |
| Length prefix on every field | Without it, `{path:"a", content:"bc"}` and `{path:"ab", content:"c"}` produce byte-identical input to the hash function. |
| `u32be(n)` | Makes the leaf-list encoding injective by construction (4 bytes), rather than relying on an argument that no leaf list is a byte-for-byte prefix of another. |
| `u64be` for content length | 4 GiB is not a bound this construction wants to assert about a future asset; the extra 4 bytes over `u32be` cost nothing. |

## Encoding the root as a string

`"sha256:" + lowercase-hex(root)`, which is 7 + 64 = 71 ASCII characters, e.g.
`sha256:2ff5baaa794301118be4270755686fd1438501332ab3b1a199af90815ca4c4fd`.

**Lowercase hex only.** `src/broker/policy/update.ts`'s `isSameBundle` already normalises both
sides of its comparison with `.trim().toLowerCase()`, on the stated assumption that this can only
merge two spellings of the *same* digest, never two different ones. That assumption is true for a
single-case alphabet (hex) and false for a mixed-case one (base64): a base64 root would silently
turn that comparison into a bug. The `"sha256:"` prefix is itself lowercase and survives
`trim()`/`toLowerCase()` unchanged.

v0 implementations **must reject** any string not starting with the literal `sha256:` prefix. The
prefix is a namespace reserved for future algorithm agility, not a field to negotiate.

## Empty and single-file bundles

A bundle with **zero** leaves is rejected before hashing (see above), and it is not given the root
the formula would otherwise produce, because every empty bundle would then share one universal
hash matching any other empty response, truncated fetch, or 404-served-as-index.

A bundle with **exactly one** leaf is hashed with no special case. The `0x01` + version-string
prefix on the root computation guarantees the root differs from that single leaf's own digest
(vector V3 below demonstrates this).

## Frozen test vectors

Computed by an independent reference implementation (`node:crypto`'s `createHash`,
not `bundle-hash.ts`), so this table cannot be a recording of that implementation's own bugs. If
a change to `bundle-hash.ts` makes any vector below fail, **the change is wrong**; do not
regenerate the vector. A genuine v2 construction adds a new table under a new version string; it
never edits this one.

> **No row here may be edited, for any reason.** Pins exist on disk, so a changed vector would
> change what an already-pinned bundle's identity means. Every vector uses the percent-encoded
> paths a browser actually emits: the rejection table refuses raw non-ASCII paths, and a vector
> no conforming implementation can produce proves nothing.

### V1: three-file bundle, including the manifest

```
[
  { path: "/.well-known/orivon.json", content: '{"orivonApiVersion":0}' },
  { path: "/index.html",              content: "<!doctype html><title>a</title>" },
  { path: "/app.js",                  content: "console.log(1)" }
]
```
→ `sha256:2ff5baaa794301118be4270755686fd1438501332ab3b1a199af90815ca4c4fd`

### V2: order independence

The same three entries as V1, supplied in the order `[app.js, manifest, index.html]`.
→ `sha256:2ff5baaa794301118be4270755686fd1438501332ab3b1a199af90815ca4c4fd` (identical to V1)

### V3: single-leaf bundle

```
[ { path: "/.well-known/orivon.json", content: "{}" } ]
```
→ root: `sha256:d7cc8d092809e3f091d7f11a7dcccfceba519540a5f5730f80068b371b358e25`
→ that single leaf's own digest (must differ from the root above):
  `4c1f4a74edebb25f62e547b5741793f5f759fdadd631fac073557ef8e78e5deb`

### V4: injectivity of length-prefixing

```
A: [ { path: "/a",  content: "bc" } ]  -> sha256:295023c3aee9987672b4ea79cf418b70355f1ed3fca9c35242a7e9d63a772c65
B: [ { path: "/ab", content: "c"  } ]  -> sha256:cb8d15aeab6efe4cce6370edea69ec60dc5fb8be40cda93f9e9b43f7c0749d26
```
A and B **must** produce different roots.

**These two are *formula-level* vectors and are not legal bundles**: neither carries a leaf at
`/.well-known/orivon.json`, so a conforming implementation rejects both before hashing. They
exercise the length-prefix boundary in isolation. Check them against your `root`/`leaf`
computation directly, not through your bundle validator.

### V5: non-ASCII paths, in the form they actually take

```
[
  { path: "/.well-known/orivon.json", content: '{"orivonApiVersion":0}' },
  { path: "/%F0%90%80%80.js", content: "x" },   // U+10000, supplementary plane
  { path: "/%EE%80%80.js",    content: "y" }    // U+E000, BMP private-use area
]
```
→ `sha256:9aebeec88db79ddc4244d8026f0f93aee26d8bcd686da283c77db35617467af9`

Sorted order is `/%EE%80%80.js`, then `/%F0%90%80%80.js`, then the manifest, because `%` is
`0x25` and `.` is `0x2e`, so **both encoded paths sort before the manifest**, the opposite of
where their decoded characters would put them. That inversion is the clearest demonstration of
the point: once paths are percent-encoded, sorting is plain ASCII sorting and
the UTF-8-versus-UTF-16 question does not arise.

### V6: the per-path leaf table

The same three entries as V1. A root alone cannot answer T21's membership question, so an
implementation must also expose the per-path leaf digests it built the root from; these are
persisted in the pin record and are as much a one-way door as the root itself.

```
/.well-known/orivon.json  -> sha256:612c226ad5f32daa98f31de474342d9f6215339cc7f607b5052bbf57e0422872
/app.js                   -> sha256:fe2c01feec61bdeccff4b903bfca12c534a3c770d053bcdb6e7171ec60a41116
/index.html               -> sha256:e64a531c45ee108a04ea6ba8d43eb74810b50142a6f68d6d37a4f73389cc6975
```
→ root, unchanged from V1: `sha256:2ff5baaa794301118be4270755686fd1438501332ab3b1a199af90815ca4c4fd`

Listed in sorted order, which is the order the root was computed in.

## Caps

Stated so two implementations agree on which bundles are refusable. **A bundle has no largest
size**: how much one may take is a matter of the disk it is saved to, never of its identity. The
path and entry caps are **provisional** (`open-questions.md` A15):

| Cap | Value | Why it exists |
|---|---|---|
| `MAX_PATH_BYTES` | 1024 | Bounds the rejection path and keeps a hostile path out of memory. Provisional |
| `MAX_ASSET_BYTES` | 64 MiB | Bounds memory: before a page is given a file, the browser holds it whole to check it. The download itself hashes each leaf as a stream over the same preimage (`leafPrefix`) |
| `MAX_BUNDLE_ENTRIES` | 4096 | The size of the files does not bound leaf *count*: 200k zero-byte entries cost seconds of hashing, and T21 re-hashes the whole cached tree at **every** load. Provisional |

What a download may take is decided where it runs (`src/loader/fetch/`), and is no part of this format:

- **Once the person has said yes to an app**, what the disk has free, less 1 GiB that is left for the rest of the computer
  (half of what is free, on a disk with less than 2 GiB).
- **Before they have answered**, 512 MiB at most (`UNANSWERED_BUNDLE_BYTES`): opening a page is not an answer, and must not
  fill a disk.
- A download that is still arriving is not cut off for being long: past 30 minutes it goes on while it has come in at
  64 KiB a second or faster.

## Reading a pin record back

Out of scope for computing a hash, in scope for anyone implementing the whole mechanism, and the
place a second implementation is most likely to go wrong.

The pinned asset set is persisted and later **read back from disk as JSON**, and per
`security-model.md` T24 the local filesystem is not a trusted store. **A parser reading a pin
record must refuse everything the bundle validator refuses**: every path rule above, the
collision rule, the leaf-count cap, the requirement of a leaf at `/.well-known/orivon.json`, and
a non-empty asset set. If the reader is the more permissive of the two, then the untrusted input
path is the one deciding what the code cache reconstructs, which inverts the whole design.

Two further properties, learned the hard way here:

- **The record must never throw.** A malformed pin file denies (nothing pinned, nothing runs from
  cache); it does not crash. A crash inside a security decision is itself the failure.
- **Copy the asset list; do not alias it.** A constructor that validates a caller's array and then
  stores it by reference can have every check undone afterwards. In TypeScript, `readonly` is a
  compile-time claim and buys nothing at runtime.

## Where a publisher declares it

A site publishes its own tree (DDOC, `ADR-0029`) at `/.well-known/orivon-ddoc.json`, beside the
manifest. **The file is not a leaf**: a root cannot describe the file that holds it, and a
manifest whose `assets` names it is refused.

```json
{
  "bundleHash": "sha256:<64 lowercase hex>",
  "leaves": {
    "/.well-known/orivon.json": "sha256:<64 lowercase hex>",
    "/index.html": "sha256:<64 lowercase hex>"
  }
}
```

- `bundleHash` is the root, encoded as section Encoding the root as a string says.
- `leaves` has one key per leaf, including the manifest and the entry. The key is the canonical
  path and the value is that leaf's digest, in the same encoding.
- **It is read strictly.** Each field must be an own property of the right type. A digest must be
  exactly `sha256:` plus 64 lowercase hex digits, never repaired. Every key must be a valid
  canonical path. There must be at least one key and at most 4096. The file may be at most
  656,384 bytes: 4096 lines of 160 bytes, plus 1 KiB.
- **A file that fails any of these reads as "not published"**, never as an error, and it never
  stops a load.
- A browser compares the file with what it pinned. It shows DDOC as verified only when the root
  and every leaf match.

### Writing one from a static folder

The rules in section Canonical path reject and never repair. A tool that starts from filenames must
therefore derive each path the way a request would carry it:

1. **Split** the file's path, relative to the folder, into segments.
2. **Escape three characters** in each segment: `%` as `%25`, `?` as `%3F` and `#` as `%23`.
   Nothing else. `encodeURIComponent` over-encodes `@`, `(` and the rest, and its output is
   refused.
3. **Parse** with `new URL('/' + segments.join('/'), 'https://x.invalid/').pathname`.
4. **Check the round trip:** decoding the result must give back `'/' + segments.join('/')`. The URL
   parser silently drops tabs and newlines, trims a trailing space and turns `\` into `/`. A file
   whose name makes it do any of that has no canonical path. Refuse it, rather than publish a
   path that serves a different file.

Then apply section Rejection table and section Collision key.

The manifest's `assets` lists every file except the manifest, the tree and the entry, each as its
canonical path without the leading `/`. It follows these rules:

- Leave the `assets` key out when there are no such files, because an empty array is refused.
- The manifest may be at most 278,400 bytes (`MAX_MANIFEST_BYTES`).
- `assets` may hold at most 4094 entries, because the manifest and the entry take two of the
  4096 slots.
- Write the manifest before hashing, because its bytes are a leaf.

`orivon-ports` implements this recipe as `orivon-port hash <dir>`, and runs it on every tree it
prepares.

## What this document does not define

Signature formats, attestation verification, provider trust, or any second hash algorithm: see
`ADR-0009` for why those are deliberately out of scope. This document defines an identifier and
proves it stable; it says nothing about who may make a claim about that identifier.
