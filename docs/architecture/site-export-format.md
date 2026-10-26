# The site storage format

**Audience: anyone reimplementing this outside this repository.** A tool that reads or writes the browser storage
part of a site's export, an independent auditor, a port. If you are working inside this codebase, read
[`ADR-TBD`](../decisions/ADR-TBD-one-sites-browser-storage-is-copied-through-a-hidden-document-of-its-own-origin.md)
for *why*; this document is the *what*, precise enough to write a reader that refuses what Orivon refuses.

This page describes the files that carry a site's browser storage (its cookies, local storage and IndexedDB), and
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
