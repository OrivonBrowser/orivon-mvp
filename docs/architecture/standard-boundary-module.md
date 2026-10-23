# The Standard boundary module

A **Standard boundary module** says what one standard code means: which functions it has, in which
groups the person grants them, how risky each group is, how a payload is explained in plain words, and
what a correct implementation returns. The core reads it and enforces it; an integration implements the
standard it describes and never gets to redefine it.

A module is one JSON document of the format `orivon-standard/1`. Orivon's own modules ship in the
browser and a third party's comes inside its integration; both go through the same validator
(`src/standards/validate-module.ts`) and the same rules below.

## Standard codes

A code names one standard at one version: `NAME_MAJOR_MINOR`, then an optional `_PROFILE`, then an
optional `@definer`.

| Part | Rule |
|---|---|
| NAME | Segments of upper case letters and digits joined by `_`, each starting with a letter, ending before the first all-digit segment. `BTC`, `BTC_NET`, `DATA_GATHERING` |
| MAJOR, MINOR | Whole numbers 0 to 999 with no leading zero |
| PROFILE | Upper case letters and digits, starting with a letter. A profile is a code with fewer functions: `BTC_NET_0_1_READONLY` |
| definer | A lower case `.eth` name or DNS host of at least two labels: `TRADE_0_1@bisq.eth` |
| Length | At most 96 characters |

`BTC_0_1` and `BTC_NET_0_1_READONLY` parse; `ETH_01`, `Monero_V1` and `XMR_5_2a` do not.

**Which code serves which.** A provided code serves a requested one when name, definer and MAJOR are
the same and: at MAJOR 0 the MINOR is equal (MAJOR 0 is provisional, any change may break), above it the
provided MINOR is at least the requested one. A code with no profile serves the codes that name one of
its profiles; a profile serves only itself.

**Who may define a code.** A bare code only from Orivon's own registry. `CODE@definer` only from an
installer whose https origin is the definer: `TRADE_0_1@bisq.eth` from `https://bisq.eth`, never from
`https://evil.eth`, a subdomain, another port, `http://` or an `ipfs://` address. A code reaches MAJOR 1
only when a second, independent integration implements it.

## The module

```jsonc
{
  "format": "orivon-standard/1",
  "code": "BTC_NET_0_1",            // no profile
  "kind": "network-node",           // crypto | network-node | web3-score | name-resolution | data-gathering | core
  "title": "Bitcoin network",
  "waitWords": "Asking your Bitcoin node",   // the status line while a call is out
  "description": "...",
  "browserOnly": true,              // optional flag
  "coreAnswered": true,             // optional flag
  "keyedBy": { "arg": "namespace", "kind": "namespace" },   // optional
  "profiles": { "READONLY": ["read"] },                      // optional: profile -> groups it keeps
  "groups": { "read": { "words": "...", "risk": 2, "section": "read", "learns": "...", "privacy": "..." } },
  "functions": { "getBlockHeight": { "group": "read", "args": [], "result": { "kind": "integer", "min": 0, "max": 100000000 }, "deadlineMs": 10000, "effect": "network" } },
  "decoder": { "kind": "builtin", "id": "bitcoin-send" },   // optional
  "behaviour": { "text": "...", "vectors": [ { "fn": "getBlockHeight", "args": [], "expect": { "kind": "shape" }, "live": true } ] }
}
```

**Groups.** A group is what the person grants together, with a plain-words line (`words`), a risk from
0 to 10, a `section` (the kind of grant it is), what the integration answering learns (`learns`) and
what the site learns about the person (`privacy`). Every group has at least one function and every
function belongs to a group. A group id is lower case letters, digits and hyphens (at most 32
characters) and is never one of the reserved names below, because pages name groups in
`UseOptions.groups`. A module has at most 16 groups and 16 profiles; a profile name is upper case
letters and digits, at most 32 characters.

**Text.** Every line a person reads (`title`, `waitWords`, `description`, a group's `words`, `learns`
and `privacy`, a decoder fact) is refused when it holds a control character, a format character (the
bidi overrides and isolates, the zero-width characters, the byte order mark) or a line or paragraph
separator, so a module cannot reorder or hide words of a consent prompt.

**Functions.** Each has its group, named positional arguments (at most 8; trailing ones may carry
`"optional": true`, and a required argument never follows an optional one; a `keyedBy` argument is
required), a result, a deadline in
milliseconds and an effect: `none`, `local`, `network` or `account`. The deadline is the browser's and
never exceeds the longest a call may take (`USE_LIMITS.maxCallMs`).

**Names.** A function, argument or object field name starts with a lower case letter, holds letters and
digits only and is at most 64 characters. These are refused whatever their shape, because a handle or
a copied object would treat them as more than data: `then`, `catch`, `finally`, `constructor`,
`prototype`, `toString`, `valueOf`, `toJSON`, `code`, `hasOwnProperty`, `isPrototypeOf`,
`propertyIsEnumerable`, `toLocaleString`, `__proto__`.

**Types.** Arguments and results use a bounded language: `boolean`, `number`, `integer` (with `min` and
`max`), `string` (`maxLength`), `bytes` (`maxBytes`), `enum` (up to 64 distinct strings), `nullable`,
`array` (`items`, `maxItems`) and `object` (`fields`, optional `optional` list). A string, byte string or
array with no bound, or a bound above what one result may carry, is refused, as is nesting deeper than
6 containers.

**Behaviour.** Prose plus vectors: a function, its arguments, and what it must give (`equals` a value,
match the result `shape`, or fail with a named `error`). A vector marked `live` needs the real network
and runs only when a conformance run asks for live vectors.

## Flags

| Flag | Meaning |
|---|---|
| `browserOnly` | Only internal principals (the wallet, the passwords store, payments) use it. A site's ask for it is treated exactly like an unknown code. At group level, the group is browser-only and the rest is not |
| `coreAnswered` | The core answers it; no integration may provide it. At group level, the core answers that group and an integration providing the code implements only its other groups (for example the page-visible fetch group of `DATA_GATHERING_0_1`) |

A module that is routed by an argument says so with `keyedBy` (`arg`, and a `kind` of `namespace` or
`record-type`): the router picks providers by that argument. Every function a page can call carries
it, as a string or enum argument. Functions of browser-only groups need not, because internal callers
name their provider.

## Floors the module cannot lower

The core enforces, whatever a module says:

| Section | Risk floor | Every call confirmed |
|---|---|---|
| `read` | 2 | no |
| `write` | 3 | no |
| `addresses` | 3 | no |
| `account` | 8 | yes |
| `crypto-access` | 1 | no |
| `payments` | 1 | yes |
| `name-resolution` | 2 | no |
| `data-gathering` | 2 | no |
| `score` | 2 | no |
| `integration-list` | 10 | no |
| `resource-sharing` | 4 | no |

The risk shown and asked at is the module's, raised to the floor of its section, never lowered. Any
function with effect `account` is confirmed on every call, in any section.

## Decoders

A decoder turns a payload into the plain facts the confirmation shows ("25 USDC to 0x12..ab, fee 0.40").
It is either:

- **builtin**: `{ "kind": "builtin", "id": "..." }`, one of the decoders that ship in the browser; or
- **wasm**: `{ "kind": "wasm", "file", "sha256", "export", "vectors" }`, a WebAssembly file in the
  module's bundle, pinned by SHA-256, with at least one vector (`payload` as hexadecimal, and the
  `facts` it must produce).

A decoder has no network, no storage and a time limit, and a third party's never runs in the main
process. The WebAssembly ABI:

- it imports nothing;
- it exports `memory` (at most 256 pages), `alloc(length)` returning a pointer, and the function named
  by `export`: `decode(pointer, length)`, returning a pointer to a 32-bit little-endian length followed
  by that many bytes of UTF-8 facts.

A `coreAnswered` module, or a module with a `coreAnswered` group, cannot carry a wasm decoder: the core
answers it, so nothing third-party may explain it.

## What validation refuses

A different format; a code that does not parse or names a profile; an unknown field anywhere; a reserved
or malformed name; a group no function uses; a function in a group that does not exist; a risk outside
0 to 10; a deadline above the longest a call may take; a string, byte string or array with no bound;
nesting beyond 6; a `keyedBy` argument missing from a page-visible function; a wasm decoder without a
SHA-256 or without vectors, or on a core-answered module or group; a decoder file outside the bundle; a
vector naming a function the module does not have or a number of arguments outside what the function
takes; a required argument after an optional one; a group id that is a reserved name.

Validation does not decide who may define the code (above) or whether an integration implements it
correctly; installation checks the first and conformance the second.

A function that only passes data through, as a mixer or a proxy would, cannot be told from a useful one
by looking at a module. Review, the conformance run and the Web3 Score judge it; Orivon's own modules
define none.

## Principals

Every call and every grant names who is acting, as one string:

| Principal | Form | Who it is |
|---|---|---|
| A site | its origin, `https://bisq.eth`, or the key of a local file | a page the person opened |
| An integration | `integration:<origin>#<declarationId>` | one integration an origin offers, acting on its own |
| The browser | `internal:<name>` | a part of the browser itself: the wallet, the passwords store, payments |

An integration never acts as its offering site: a grant given to the site does not reach it, and the other
way round. Only the main process builds a principal other than a site's, from what it has verified, and
every parser refuses what merely looks like one: an origin containing `#`, or a string starting
`integration:` or `internal:`, is never read as a site's origin; a declaration id is a lower case
identifier of at most 64 characters; an internal name is a lower case word of at most 32. The principal of
an extension (`chrome-extension://<id>`) is reserved and parses as nothing until extensions hold grants.

## Checking a call

Before a call reaches an integration, its arguments are checked against the function's declared types, and
before an answer reaches the page, so is the result. A value passes only if it is plain data the type
language describes: no field the type does not name (hidden or not), no accessor, no symbol key, no prototype other than
`Object.prototype` or none for an object and `Array.prototype` for a list, no property on a list but its
items, no hole in a list, a string within its length, bytes within their size. A call may leave out
trailing arguments the function marks `optional`; an `undefined` there counts as left out. Bytes are
counted as they are read, including what carries no content (a string costs its bytes plus one, a field
its name, a list item one): all the arguments of a call together may not pass `USE_LIMITS.callPayloadBytes`,
a result `USE_LIMITS.resultBytes`. A call that fails the check is refused `'invalid'` and goes nowhere.

## Calls inside calls

An integration that needs another's work calls it through the browser, and the call carries a context:
who is calling, whom the whole chain serves (kept for the status line), how deep it is and when it must be
over. A page's call is depth 1 and its deadline is the function's `deadlineMs`. A nested call is one level
deeper, serves the same party, and gets what is left of its caller's deadline less 250 milliseconds for the
answer to come back. A chain deeper than 4 is refused `'limit'`, and a call with no time left `'timeout'`;
the install-time check that refuses a cycle in what integrations declare is separate, and this limit stops
whatever it missed.

## Routing keys

A keyed module (`keyedBy`) lets a call be answered by different providers depending on one argument of it:
the namespace of a name (`ens`, `dns`), or a record type. The registry reads that argument from the call, and
the router picks among the providers that serve it. A function of a browser-only group names its provider
directly and carries no key.

## The registry

The standard registry holds the validated modules and answers: which module serves a requested code
(a profile of a code is served only when the module defines that profile), which groups and functions the
code covers, the effective risk of a group, whether a call needs a confirmation each time, whether a call and
its result have the declared shape, whether a code or one of its groups is browser-only or core-answered,
and the routing key of a call. Most of the browser holds only the read side. Installing a module validates it
again and replaces any module of the same code; a module that fails leaves the registry as it was.

## Conformance

A conformance run takes a module and a way to call an implementation, and runs the module's behaviour
vectors against it. Bytes in a vector are written as hexadecimal; the implementation is handed bytes, and its
byte answers are compared as hexadecimal. A vector passes when the answer matches its expectation (an
exact value, the declared shape, or the named error) and the answer also has the declared shape. Vectors
marked `live` are skipped unless the run asks for them, and so are the vectors of a core-answered module or
group, which an integration does not implement. The report says how many vectors ran, how many passed and
which failed with why.

A vector's arguments are checked against the declared shape first, exactly as the core checks a page's
call, and a vector that breaks it never reaches the implementation: it passes if it expects `invalid`
and fails otherwise. So an integration does not have to re-check what the core refuses. Each call is
held to the function's `deadlineMs`: a call that has not settled by then counts as rejected with
`timeout`.
