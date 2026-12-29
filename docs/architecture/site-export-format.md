# The site export format

**Audience: anyone reimplementing this outside this repository.** A tool that reads or writes a site's export or the
browser storage part of it, an independent auditor, a port. If you are working inside this codebase, read
the ADRs ([storage](../decisions/ADR-0151-one-sites-browser-storage-is-copied-through-a-hidden-document-of-its-own-origin.md),
[archive](../decisions/ADR-0149-a-web3sites-data-leaves-as-one-archive-and-its-permissions-are-asked-again-on-import.md))
for *why*; this document is the *what*, precise enough to write a reader that refuses what Orivon refuses.

## The archive

An export is one zip file, `<domain>-<yyyy-mm-dd>.orivon-site.zip` by default. It holds three parts, told apart by the
first folder of an entry's name:

| Path | Holds |
|---|---|
| `orivon-export.json` | The manifest (below). Always present |
| `files/<relative path>` | The files the site keeps in its own folder, byte for byte |
| `storage/...` | A copy of the site's browser storage, the paths of the next part. Present only when the manifest says so |

Entry names use forward slashes and are relative. A name is refused when it is empty, absolute, starts with a drive
letter, holds a backslash or a control character, is longer than 1024 bytes, or has an empty, `.` or `..` segment. A
folder is not an entry. The archive holds at most 1 GiB of entries before compression (the manifest's room is kept out
of that), at most 100000 files, and no entry that is a link. A file in the site's folder that is a link, a device, a pipe
or a socket is not written.

### `orivon-export.json`

```json
{
  "format": "orivon-site-export/1",
  "origin": "https://example.ipfs.orivon",
  "name": "Example",
  "exportedAt": "2026-10-26T10:00:00.000Z",
  "orivonVersion": "1.2.3",
  "files": { "count": 2, "bytes": 1024 },
  "storage": { "cookies": 1, "localStorageItems": 5, "databases": 1, "records": 120, "bytes": 52000 },
  "permissions": {
    "capabilities": [{ "capability": "fs", "patterns": [] }, { "capability": "https.connect", "patterns": ["api.example.com"] }],
    "declined": ["id"],
    "linkSchemes": ["magnet"],
    "codeGrants": [{ "code": "WEB3_SCORE_0_1", "groups": ["read"] }]
  },
  "keptOffline": { "version": "1.0.0", "root": "cid:bafy...", "bundleHash": "...", "pinnedAt": 1790000000000 }
}
```

- `origin` is the canonical origin of the site (`new URL(origin).origin === origin`, scheme `http` or `https`).
- `name` is what the site calls itself, with control characters replaced and at most 200 characters. It is data, shown
  as text, and never used as a path.
- `files.count` and `files.bytes` count the entries under `files/`. `files.skipped` is present only when a file was left
  out because its name cannot be an entry name.
- `storage` is either the inventory of the copy under `storage/` (the counts of the copy's `index.json`) or
  `{ "leftOut": "<why>" }` and no `storage/` entry. A writer says `open` (a tab of the site was open), `background` (a
  worker of the site was still running), `too-large` (the copy did not fit the archive's room) or `shared-storage` (the
  site uses the browser's own storage, shared with other sites). A tab opened while the copy ran also means `open`.
- `permissions.capabilities` is what the site holds, one entry per capability with the patterns granted (all of them,
  merged). `declined` is the capabilities the person declined for it. `linkSchemes` is the kinds of link it was
  chosen to open. `codeGrants` is optional and present only when the site holds some: for each standard code (the
  `orivon.use` kind, such as `WEB3_SCORE_0_1`) the groups of it the site itself was given and keeps. Only remembered
  grants of the site are written: not an Only this time grant, and never a grant of an integration the site offers. A
  reader accepts at most 64 codes, each once, with 1 to 16 distinct group names; an entry whose code is not well formed
  as a standard code or whose group is not a group name makes the manifest malformed, and the archive is refused. A well
  formed code that the reader's build does not define is kept for the question to name.
- `keptOffline` is a reference to the offline copy: its version, where it came from (`cid:<cid>`, or `null` for a site
  kept from a plain address), its bundle hash and when it was kept. It carries no code, and nothing is fetched from it
  until a person asks.

### What an export never holds

Files the site was given access to by a pick, approved devices, the tunnel choice, session storage, Cache Storage and
service workers, the code grants of an integration the site offers, and a code grant that lasted only for a visit.

### Reading an archive, and growing the format

The major version is part of `format`. These rules let a writer add things without breaking a reader that exists:

1. A reader refuses any `format` other than the ones it implements, and says which it found. `orivon-site-export/2` is
   not read by a `/1` reader.
2. Within `/1`, a writer may add top-level members of the manifest, lists inside `permissions`, entries to a
   permissions list, and top-level folders in the archive.
3. A `/1` reader ignores a member or list it does not know and reports it as not understood. It never grants, installs or
   runs anything because of it.
4. An entry under a folder the reader does not know passes the same name and size checks as every other entry and is then
   skipped.
5. Every permission in an archive is put to the person again as a question when the archive is imported. Nothing is
   granted from the file, and a list added later inherits that rule.
6. A reader checks the whole manifest, every entry name and every size against its limits before it changes anything.

Orivon reads a capability name it does not know as one that is not understood: it is left out and reported, and the
site is not given the permission by an upgrade of the reader.

### Importing an archive

What a reader of this version does, in order, with an archive a person chose for the row of one site. Nothing of the site
changes before the last check passes.

1. **The file and its entries.** A file longer than the archive limit, a file that is not a zip, an archive with more than
   `MAX_EXPORT_ENTRIES` entries (the files an export may list, the manifest and the most storage pages), or one whose declared sizes break the unpacking bounds (the
   total, the total against the file's own length, a ratio per entry, a stored entry whose two sizes differ, two entries
   sharing a header) is refused. Every entry name passes the name rules above and the check a zip entry passes when an
   extension is unpacked; a link entry and a name that appears twice are refused. A file name this computer cannot hold
   (on Windows, a reserved or forbidden name, a device name among them: `CON`, `PRN`, `AUX`, `NUL`, `CONIN$`, `CONOUT$`, and `COM` or `LPT` followed by a digit 1 to 9 or a superscript 1, 2 or 3, with or without an extension) is refused with the name.
2. **The manifest.** `orivon-export.json` is at most 1 MiB and is parsed as data. A `format` of another major version is
   refused as made by a newer version, a file with no manifest or no `format` as not an export. The `origin` must be the
   origin of the row the import was started from; an export of another site is refused with that site's address. The
   manifest's count of files must be the number of `files/` entries.
3. **What it does not know.** Top-level members, lists inside `permissions`, capabilities and top-level folders this
   reader does not know are reported to the person as parts that need a newer version, and are not applied.
4. **The storage.** A manifest that lists browser storage must have `storage/indexeddb/index.json`; the storage files are then
   read whole and checked by the storage format below, and nothing is asked until they pass. A manifest that says the
   storage was left out is imported without it, whatever else the archive holds under `storage/`.
5. **The question.** The person is told the file's name, the files, the storage and the date, and answers Replace or Cancel.
   The storage line states the counts of the storage files checked in step 4, not the numbers the manifest claims.
6. **The files.** They are written into a folder beside the site's own, which is swapped for it only once whole; a failure
   keeps the files the site had. The site must still be closed: it is asked again once the files are staged, right before
   the swap, and a site in use then keeps its files and loses nothing.
7. **The storage.** Written only if no tab or worker of the site is running right before the old storage is emptied.
8. **The permissions.** Asked about only for a site that has been opened since Orivon started, so its current manifest is
   known. One switch is offered for each permission in the archive that the current manifest still declares, with the
   words of the key popup; the person's answer grants those left on, through the same path as the switch in Settings, and
   never more than the current manifest allows. Declines in the archive are recorded as declines only after the person pressed Give; when no switch is offered, nothing is recorded. The kinds of link a site
   opened are not restored. The code grants (`permissions.codeGrants`) join the same question, after the permissions:
   one switch for each archived group of a code the reader's build defines, that the site does not hold already, in the
   words and with the risk level of the question a page's first `orivon.use` opens, each on to start with. Give
   waits for a second press while a high or severe row is on. The person's answer remembers the groups left on, through
   the call the Allow on this site button makes, and never more groups than the archive named. A code the build does
   not define, or none of whose archived groups it defines, is named under the message as "not described by this
   browser" and has no switch; when nothing at all is offered, nothing is asked.
9. **The offline copy.** The reference is read for one thing: whether to tell the person the site was kept offline where it
   was exported and is not here. Nothing is fetched.

A plain folder is not an archive: it fills the site's files folder with its regular files and nothing else. A link, a
device, a pipe, a socket, a name the computer cannot hold, more than 50000 entries or more than 1 GiB refuses it.

## The storage format

This part describes the files that carry a site's browser storage (its cookies, local storage and IndexedDB), and
`orivon-structured/1`, the encoding of the values in them. The code is
[`src/main/site-storage/`](../../src/main/site-storage/): `site-storage-format.ts` (the checks, pure),
`structured-codec.ts` (the encoding), `site-storage-runner.ts` (the copy).

**A copy is logical, never the browser's own files.** It holds what the web platform returns for the site's origin
(`indexedDB`, `localStorage`, the cookie jar), so it does not depend on the Chromium version that wrote it, and every
file can be validated before anything is written.

## What a copy holds

Paths are relative to the root of whatever carries the copy (a folder, an archive). Every file is UTF-8 JSON.

| Path | Holds |
|---|---|
| `storage/indexeddb/index.json` | The format names, the origin, the counts and the schema of every database. Written last |
| `storage/cookies.json` | A list of cookies |
| `storage/local-storage.json` | A list of `[key, value]` pairs of strings, in the order `localStorage` lists them |
| `storage/indexeddb/<d>/<s>/<n>.json` | Page `n` of store `s` of database `d`: `{ "pairs": [[<key>, <value>], ...] }` |

`d`, `s` and `n` are decimal numbers without leading zeros, counted from 0, in the order `index.json` lists the
databases, the stores of that database and the pages of that store. A name never appears in a path, so no name a site
chose can reach a path. A reader reads only paths of these four shapes under `storage/`.

### `index.json`

```json
{
  "format": "orivon-storage/1",
  "codec": "orivon-structured/1",
  "origin": "https://example.ipfs.orivon",
  "cookies": 2,
  "localStorageItems": 5,
  "databases": [
    {
      "name": "app", "version": 3,
      "stores": [
        {
          "name": "items", "keyPath": "id", "autoIncrement": false,
          "indexes": [{ "name": "byTag", "keyPath": "tag", "unique": false, "multiEntry": false }],
          "records": 120, "pages": 2
        }
      ]
    }
  ]
}
```

- `format` and `codec` are versioned on their own: a reader refuses any value but the ones it implements, and names the
  value it found. A member it does not know is ignored.
- `origin` is the canonical origin (`new URL(origin).origin === origin`, scheme `http` or `https`) whose storage this
  is. A reader importing into another origin refuses the copy.
- `keyPath` is `null`, a string, or a non-empty list of non-empty strings. A string is empty or identifiers joined by
  dots. An index's `keyPath` is never `null`. A store with `autoIncrement` has a `keyPath` that is `null` or a
  non-empty string. An index over a list of paths is not `multiEntry`. These are the rules IndexedDB itself enforces,
  checked early because the database refuses a bad schema only after the old storage is gone.
- `records` is the number of pairs over all the pages of the store; a reader refuses a copy whose pages hold another
  number. `pages` is the number of page files; a store with no records has none.
- `version` is an integer of at least 1.

### Cookies

Each entry has `name`, `value`, `path`, `secure`, `httpOnly`, `sameSite` (`unspecified`, `no_restriction`, `lax` or
`strict`) and `expirationDate` (seconds since the epoch), and `domain` when the cookie is not host-only. A cookie
belongs in a copy of an origin only if it is host-only or its `domain` (without a leading dot) is exactly the origin's
host, and its `path` starts with `/`. A reader refuses the whole file on one cookie that is not so. Session cookies,
which have no expiry, are never written. A cookie belongs to a host, not to a port, so the copy of a site on
`127.0.0.1:4000` holds the cookies of every site on `127.0.0.1`. A host-only cookie is read
as one whose domain is the bare host, so a cookie of a subdomain is never in the copy.

### What a copy does not hold

Session storage, Cache Storage, service workers, file system handles, and any value that structured clone cannot
carry (a `CryptoKey`, a function, a file handle). The last is written as `skip`, and the writer counts it.

## Limits

| Limit | Value |
|---|---|
| Databases | 64 |
| Stores, over all databases | 256 |
| A page ends once its records reach (characters of JSON) | 4 MiB |
| One page file | 32 MiB: a page ends after the record that reaches the limit, so one very large record overshoots it |
| Pages of one store | 128 |
| Cookies | 1024 |
| `index.json`, `cookies.json`, `local-storage.json` | 16 MiB each |
| All files of a copy | 256 MiB |

A writer that would pass a limit stops and writes nothing more. A reader checks the limits, every file, the counts and
every encoded value of the copy before it changes anything, and refuses the copy whole if one fails.

## Writing a copy back

A reader replaces the origin's storage; it does not merge. It clears the origin's local storage and IndexedDB and
removes its cookies (only those of exactly the origin's host, session cookies included, and none of its parent domain
or subdomains; sites on other ports of that host share them, so they lose them too), creates each database at its `version` with its stores and indexes, writes the pairs of each store in page
order, writes local storage, then sets the cookies. A cookie whose expiry has passed, or that the cookie jar refuses,
is skipped and counted. The caller guarantees that no page of the origin is open: an open page holds its databases
open, and the clearing would close them under it.

A store whose `keyPath` is not `null` holds its key inside the value, so the key of its pair is read but not used on
the way back.

## `orivon-structured/1`

The encoding of an IndexedDB key or value, a lossless image of what structured clone carries, as JSON. A writer
produces a root; a reader decodes it without evaluating anything.

**Plain values.** A string or a boolean is itself. A finite number is itself. `null` is `null`.

**Objects.** A plain object is a JSON object whose keys that begin with `$` get one more `$`. The one key `$t` marks a
tagged value, so nothing a page stored can pass for one. A reader refuses an object key that begins with a single `$`.

**Tagged values** are objects with a `$t`:

| `$t` | Other members | Decodes to |
|---|---|---|
| `undef` | | `undefined` |
| `skip` | | `undefined`: a value that could not be carried |
| `num` | `v`: `"NaN"`, `"Infinity"`, `"-Infinity"` or `"-0"` | that number |
| `bigint` | `v`: decimal digits with an optional minus | a `BigInt` |
| `date` | `v`: milliseconds, or `null` for an invalid date | a `Date` |
| `re` | `s`: source, `f`: flags | a `RegExp` |
| `ab` | `b`: base64 | an `ArrayBuffer` |
| `typed` | `k`: kind, `buf`: a value, `o`: byte offset, `n`: length in elements | a typed array over the decoded buffer |
| `dv` | `buf`, `o`, `n`: length in bytes | a `DataView` |
| `blob` | `type`, `b`: base64 | a `Blob` |
| `file` | `type`, `b`, `name`, `modified`: milliseconds | a `File` |
| `map` | `e`: a list of `[key, value]` | a `Map` |
| `set` | `e`: a list of values | a `Set` |
| `arr` | `n`: length, `i`: `[index, value]` for each present index, `p`: `[name, value]` for each other property | an array with holes or properties |
| `ref` | `id` | the object numbered `id` |

A dense array of ordinary values is a JSON array. A typed array's kinds are `Int8Array`, `Uint8Array`,
`Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `Float16Array`, `Float32Array`,
`Float64Array`, `BigInt64Array` and `BigUint64Array`.

**Shared values and cycles.** Every array, plain object, `date`, `re`, `ab`, `typed`, `dv`, `blob`, `file`, `map` and
`set` is numbered from 0 in the order a depth-first walk meets it, where a typed array or a view is numbered before the
buffer under it and a map entry's key is walked before its value. A second visit to the same object is
`{ "$t": "ref", "id": <number> }`. A reader numbers the nodes the same way as it decodes, and refuses a `ref` to a
number it has not reached.

**Views of one buffer** share it: the buffer is written once and each view carries its own offset and length.

**Reader rules.** A reader never evaluates code. It allocates only after it has checked a size: a length must be an
integer in range, a view must lie inside its buffer and be aligned to its element size, base64 must match the
alphabet. It refuses an unknown tag and a nesting deeper than 500 levels. A writer writes nothing but a `skip` at that
depth, so what it writes always decodes. A property named `__proto__` is an ordinary property.
