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
its profiles; a profile serves only itself. Where several installed modules serve a code, the one with
the nearest MINOR defines it, so a newer one added beside it changes nothing that was granted; the
providers of the newer ones answer it too, after its own.

**Who may define a code.** A bare code only from Orivon's own registry. `CODE@definer` only from an
installer whose https origin is the definer: `TRADE_0_1@bisq.eth` from `https://bisq.eth`, never from
`https://evil.eth`, a subdomain, another port, `http://` or an `ipfs://` address. A code reaches MAJOR 1
only when a second, independent integration implements it.

## The module

```jsonc
{
  "format": "orivon-standard/1",
  "code": "BTC_NET_0_1",            // no profile
  "kind": "network-node",           // crypto | network-node | web3-score | name-resolution | data-gathering | account | payment | protocol | core
  "nodeKind": "chain",              // optional, network-node only: price | network | chain | other (absent reads as other); groups the Nodes list
  "title": "Bitcoin network",
  "waitWords": "your Bitcoin node",   // completes the status line while a call is out: "Asking your Bitcoin node..."
  "description": "...",
  "browserOnly": true,              // optional flag
  "openToIntegrations": true,       // optional flag, only beside browserOnly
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

**Confirm each call.** A group whose calls cannot be taken back, or spend something of the person's, may declare
`"confirmEachCall": { "functions": ["provide"], "address": "cid" }`. The browser then asks the person, in the tab the call came from,
before a call of a listed function reaches the integration that answers it, whoever the caller is (a site's `orivon.use`, an integration's `use`), with the
group's own `words`, `learns` and `privacy`, the module's title and the address the call names (the argument `address` names, a string). No sends the
integration nothing and the caller is refused `denied`; the person's Yes is kept for the run of the browser for that site, that module's group and that address,
so the same site naming the same address again is not asked twice, and a call that names no address is asked every time. A function of the group that is not listed
(a list, a withdrawal) is answered with no question. The browser reads nothing of what a call publishes: how the content is checked, and what is done with it, is the answering integration's own. At most eight functions are listed, none streams its result, and a group of a section that confirms every call on a sheet of its own (`account`,
`payments`) or a browser-only group cannot carry the mark. A group the core answers itself (`coreAnswered`) may carry it: the core's own answer asks, once, and the
browser's question is not drawn over it.

**Meter.** A group that spends something of the person's, such as a billed model, may declare a `meter`:
`{ "unit": "tokens", "used": ["usage.inputTokens", "usage.outputTokens"], "bound": "request.maxOutputTokens", "boundDefault": 4000, "input": { "arg": "request", "perBlob": 5000 } }`.
`unit` is a word from a short list (`tokens`). `used` lists one to four paths into a function's final value (the value of a
function that does not stream) whose fields, all whole numbers of at least zero, add up to what a call used; `bound` is a path into
the arguments naming the most a call may use, and `boundDefault` (a whole number up to one billion) is that most when the request
leaves the field out. A stream item that holds the `used` fields is a running total of the call so far. The optional `input` names the argument
that holds a call's input and what each run of bytes in it (an image) counts as, whatever its length; a call that ends without a report counts as its
`bound` plus its input, a token for each byte of the argument written as JSON and `perBlob` for each run of bytes, plus what its provider declares it
adds to every call, and never less than the largest running total its stream delivered. Every function of the group counts against the meter unless it says `"unmetered": true`, which is how a
group lists what it offers (the names of its models, say) without spending; a metered group has at least one function that
counts. Each counting function must declare the `used` fields in its final value (optional ones may be left out by a provider),
the `bound` field in its arguments and the `input` argument, and the browser checks all three when it reads the module. The browser, not the provider,
counts: a grant of a metered group carries a daily budget in the unit (below) for a site and an extension, and none for an integration unless the person sets one, and a call that finds the day's budget spent
fails `limit` with the reason `budget` before any provider is asked. A call an installed integration makes inside the chain of a
site is counted against the integration's budget and is also refused, in the same words, once that site has spent the figure its own grant
carries for it (the person sets it in the site's question), or half of the integration's budget when the grant carries none (half of the default budget when the integration has no limit), so one site
cannot spend the day the integration's other sites share.

**Text.** Every line a person reads (`title`, `waitWords`, `description`, a group's `words`, `learns`
and `privacy`, a decoder fact) is refused when it holds a control character, a format character (the
bidi overrides and isolates, the zero-width characters, the byte order mark) or a line or paragraph
separator, so a module cannot reorder or hide words of a consent prompt.

**Functions.** Each has its group, named positional arguments (at most 8; trailing ones may carry
`"optional": true`, and a required argument never follows an optional one; a `keyedBy` argument is
required), a result, a deadline in
milliseconds and an effect: `none`, `local`, `network` or `account`. The deadline is the browser's and
never exceeds the longest a call may take (`USE_LIMITS.maxCallMs`). A result is one type, or a stream
(below). For a function that streams, the deadline is the longest the browser waits for an item, the first
and each after, and never exceeds `USE_LIMITS.streamIdleMs`; the stream as a whole is bound by
`USE_LIMITS.maxStreamMs`, which no module changes.

A function whose effect is `account` and that does not stream may leave the deadline out. The browser
then sets none for a call of it: no timer ends the call, no strike counts it against the integration
and a provider is never told it ran out of time. The person, the page that asked (it leaves or
cancels), the Account (it answers or refuses by its own logic) and the browser closing end such a call,
and nothing else does. The deadline is required for every other effect and for every function that
streams, and when it is present it is bound as above. A function that reads an Account without
asking anything of the person (the lists of its types and of its Accounts) keeps its deadline. The reasons and the rules for a nested call are in
[`ADR-0245`](../decisions/ADR-0245-a-wallet-operation-has-no-browser-deadline.md).

**Names.** A function, argument or object field name starts with a lower case letter, holds letters and
digits only and is at most 64 characters. These are refused whatever their shape, because a handle or
a copied object would treat them as more than data: `then`, `catch`, `finally`, `constructor`,
`prototype`, `toString`, `valueOf`, `toJSON`, `code`, `hasOwnProperty`, `isPrototypeOf`,
`propertyIsEnumerable`, `toLocaleString`, `__proto__`.

**Types.** Arguments and results use a bounded language: `boolean`, `number`, `integer` (with `min` and
`max`), `string` (`maxLength`, and optionally a `format`), `bytes` (`maxBytes`), `enum` (up to 64 distinct
strings), `nullable`, `array` (`items`, `maxItems`) and `object` (`fields`, optional `optional` list). A
string, byte string or array with no bound, or a bound above what one result may carry, is refused, as is
nesting deeper than 6 containers.

**Formats.** A string may be held to one form besides its length: `"format": "quantity"` is a hexadecimal
quantity, the form of a JSON-RPC amount: `0x`, then digits (either case) with no leading zero, `0x0` for zero,
at most 64 digits. `0x`, `0x00`, `0x01`, a decimal string, a number and 65 digits all break it, in an argument
and in an answer alike, and a `quantity` string declares a `maxLength` of 3 to 66. The core checks the form
wherever the string stands, so a provider that answers an amount in another form is refused whatever it
claims, and a refusal names the path and the form, never the value. A format is a key of a string and of no
other kind.

**A key the format does not know.** Every reader of `orivon-standard/1` is a validator that refuses an unknown
field wherever it stands, so a reader that predates a key refuses a module that uses it and never loads it
with the key ignored. That is what lets a key be added to this format without a new version: it is added only
while a reader that does not know it fails closed, as one does for `format`, `meter` and `unmetered`. A rule
that a reader ignoring an unknown key would silently drop would need a new format version instead.

**Streams.** A function whose answer arrives in pieces over time declares
`"result": { "kind": "stream", "item": <type>, "final": <type> }`: each item the provider sends has the
`item` type, and the one value that ends the stream has the `final` type. Both are ordinary types, so a stream
holds no stream, and an argument cannot be one. The page gets a `CodeStream` (capability-api.md, section
`orivon.use`). A stream takes no input once started: a caller with more to say makes a new call. The bounds
at run time are the browser's own, in `USE_LIMITS`: the longest wait for an item (`streamIdleMs`, or the
function's deadline when that is shorter), the longest a stream runs (`maxStreamMs`), the bytes of one item
(`streamItemBytes`) and the bytes of all of it (`streamTotalBytes`). A type that allows an item larger than
`streamItemBytes` is valid; an item that is that large ends the stream `'limit'`. A function that streams
cannot be answered by a WebAssembly component, whose export returns one value (see Conformance).

**Behaviour.** Prose plus vectors: a function, its arguments, and what it must give (`equals` a value,
match the result `shape`, or fail with a named `error`). A vector marked `live` needs the real network or a site's space (the calls an install makes carry none)
and runs only when a conformance run asks for live vectors. For a function that streams, a vector states
`{ "kind": "stream", "items": [...], "final": <value> }` (at most 64 items, exactly these in this order, then
this final value), or `shape` (every item and the final value have their declared shapes), or an `error`
the stream ends with, whether before the first item or after; `equals` is for the other functions and
`stream` is for this one, and a vector that uses the wrong one is refused.

## Flags

| Flag | Meaning |
|---|---|
| `browserOnly` | Only internal principals (the wallet, the passwords store, payments) use it. A site's ask for it is treated exactly like an unknown code. At group level, the group is browser-only and the rest is not. An integration may provide it only when the browser itself calls it on that type: a network node may provide a browser-only module of kind `network-node`, under the grant `browser-calls` |
| `openToIntegrations` | Only beside `browserOnly` on the module: an integration may use the code as it uses any other, on its own grant. A site's and an extension's ask is still treated as for an unknown code |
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
| `protocol` | 6 | no |

The risk shown and asked at is the module's, raised to the floor of its section, never lowered. Any
function with effect `account` is confirmed on every call, in any section. Where no sheet of the browser asks (a code neither the wallet nor the core answers),
the router puts the question itself before any provider is asked: every time, with no answer kept and none given by an agent's mode. An AI agent's own call is already asked about by
the agent's floor. An official standard's function with effect `account` outside those sections signs through the wallet, whose sheet is the confirmation. The router puts no question when every provider that could answer
only reads: a `worker` integration (no document, storage or network of its own, and no `capabilities`) whose every used code is one of reads can do nothing the person would confirm, so its refusal is
told at once. It is read from the pinned declaration (`src/main/standards/only-reads.ts`), and one provider that may do more is enough for the question.

## The kind of a node

A module of kind `network-node` may say what sort of node it defines with `nodeKind`: `price` (a price feed),
`network` (the node of a network the person reaches through their own computer: IPFS, Swarm, EthFS), `chain` (the
node of a chain: Ethereum, Bitcoin, Gnosis, THORChain) or `other` (a language model, a swap service). The Nodes
list is grouped by it. A module that leaves it out reads as `other`; any other value is refused, and so is the field
on a module of another kind. It names a heading and decides nothing about what a group may do, so changing it moves
no grant. Each official network-node module carries it.

## Sharing resources

A network code may define one group, `share`, for seeding, relaying, or providing storage or bandwidth to the
network. The module is refused unless the group follows the convention: its id is `share`, it is the only group of
the `resource-sharing` section (risk floor 4), it is browser-only (the module's flag, or the group's) because a site
never asks for it, and the module's kind is `network-node`.

An integration that answers such a code shows it at install, as a line of its own beside the grant of its type:
"Shares your bandwidth and storage with the network". The line is fixed, not a switch, because nothing in the browser
can tell a node to stop sharing: the node seeds over its own network whatever the answer, so offering a switch would
promise what nothing keeps. It is at the risk of the group raised to the floor of its section (the highest among the
node's codes when it answers several), and it is kept in the grant record under the id `share`. A node whose profile
leaves the group out is not shown it. The functions of the group are for the browser to call on the node, and only
while that grant is on; nothing in this build calls one yet. The line becomes a switch when a caller exists that
tells the node the answer.

## Decoders

A decoder turns a payload into the plain facts a confirmation can show ("25 USDC to 0x12..ab, fee 0.40").
It is either:

- **builtin**: `{ "kind": "builtin", "id": "..." }`, one of the decoders that ship in the browser; or
- **wasm**: `{ "kind": "wasm", "file", "sha256", "export", "vectors" }`, a WebAssembly file in the
  module's bundle, pinned by SHA-256, with at least one vector (`payload` as hexadecimal, and the
  `facts` it must produce: 1 to 8 lines joined by a line feed, each of 1 to 200 characters, written as the host writes them: each character that draws as nothing or as a blank as `\u{...}`, a tab as a space, a carriage return, U+0085, U+2028 or U+2029 as a new line, each run of white space as one plain space, and no space at either end; validation refuses any other form and says how to write it).

A decoder has no network, no storage and a time limit, and a third party's never runs in the main
process. A WebAssembly decoder runs in the decoder host (`src/main/standards/decoder-host/`), a utility
process of its own, in a worker thread per decode; `decodeFacts` in
`src/main/standards/builtin-decoders.ts` answers `unavailable` for one, and `createDecoderRunner`
(`src/main/standards/decoder-runner.ts`) is what runs it. In this build a WebAssembly decoder is run
against its vectors when the integration is installed or updated, and no confirmation shows its facts:
no rule says which bytes of a call it is given, so a third party's call is shown as its arguments.
The WebAssembly ABI:

- it imports nothing, and has no table whose maximum is missing or above 10,000 elements;
- it exports `memory`, declared with a maximum of at most 256 pages, `alloc(length)` returning a
  pointer, and the function named by `export`: `decode(pointer, length)`, returning a pointer to a
  32-bit little-endian length followed by that many bytes of UTF-8 facts.

The file is at most 1 MiB. `checkWasmLimits` (`src/standards/wasm-limits.ts`) reads the sections and refuses
a file that breaks the ABI's limits before anything is compiled. A decode that runs longer than 250 ms is
terminated and refused. Each line of the facts is cleaned before anything is counted: every character that
draws as nothing or as a blank (control, format and bidirectional marks, the variation selectors, the
Hangul fillers, the Braille blank) is written out as `\u{...}` and never dropped, as every confirmation
sheet does, a tab is drawn as a space, each run of white space becomes one space and the ends are
trimmed, so padding cannot push words off the line. A line over 200 characters, counted as drawn, is cut to
200 with `...` counted within them and never inside a spelling, and at most 8 lines are kept; when a later
line is left out, the eighth ends in the same mark, so nothing is cut or left out without it showing. A line
made only of hidden characters is shown as their spelling and counts as a line. The sheet also
shrinks a run of more than three combining marks, which the host counts in full, so it may cut a line the
sheet would have drawn whole, always with the mark. The runner joins the lines with a line feed.

A `coreAnswered` module, or a module with a `coreAnswered` group, cannot carry a wasm decoder: the core
answers it, so nothing third-party may explain it.

## What validation refuses

A different format; a code that does not parse or names a profile; an unknown field anywhere; a reserved
or malformed name; a group no function uses; a function in a group that does not exist; a risk outside
0 to 10; a deadline above the longest a call may take (above `USE_LIMITS.streamIdleMs` for a function that
streams), or a missing one on a function whose effect is not `account` or that streams; a stream with no `item` or no `final`, or that holds another stream; a string, byte string or array with no bound;
nesting beyond 6; a string `format` that is not on the list, or a `quantity` whose `maxLength` is not 3 to 66; a `keyedBy` argument missing from a page-visible function; a wasm decoder without a
SHA-256 or without vectors, or on a core-answered module or group; a decoder file outside the bundle; a
vector naming a function the module does not have or a number of arguments outside what the function
takes; a decoder vector whose facts hold a raw character that draws as nothing or as a blank, a tab, a run
of white space or a space at either end (the host writes none of them); a required argument after an
optional one; a group id that is a reserved name; a `meter` that is malformed, names a
unit not on the list, or names a path that is not an integer field of at least zero in the final value of every function it counts
(or an argument path for its `bound`) or an argument the function does not take (for its `input`); a metered group in which no function counts; an `unmetered` function in a group that is not
metered; a `confirmEachCall` that lists a function the group does not hold, a function that streams its result, an `address` no listed function takes or that is not a string, or a mark on a browser-only group or a group of a section that confirms every call itself.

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

A stream is checked as it goes: every item against the `item` type and `USE_LIMITS.streamItemBytes`, the
final value against the `final` type, and all the bytes of the items and the final value together against
`USE_LIMITS.streamTotalBytes`. An item or final value that breaks its type ends the stream `'invalid'`; one
that is past a bound ends it `'limit'`. Bytes are counted as for a result. The final value is held to what the
items left of the total, not to the size of one item.

## Calls inside calls

An integration that needs another's work calls it through the browser, and the call carries a context:
who is calling, whom the whole chain serves (kept for the status line), how deep it is and when it must be
over. A page's call is depth 1 and its deadline is the function's `deadlineMs`, or none when the function
declares none: the context then holds an infinite deadline, which no timer is armed from. A nested call is one level
deeper, serves the same party, and gets what is left of its caller's deadline less 250 milliseconds for the
answer to come back, or the deadline of its own function when its caller has none; a nested call of a function
that declares none has none, and one inside a call that has a deadline gets what is left of it. A chain
deeper than 4 is refused `'limit'`, and a call with no time left `'timeout'`;
the install-time check that refuses a cycle in what integrations declare is separate, and this limit stops
whatever it missed.

## The router

`src/main/standards/standard-router.ts` sends one call of a code to the provider that answers it. A provider
lists the module codes it answers (never a profile) and, for a keyed module, the keys it serves; it carries no
integration level, because the level of an answer comes from the levels the browser holds
about the provider (rated by Orivon for what it ships, by the Web3 Score provider for a third party's, and "not
rated" otherwise).

- **Order and fallback.** The router asks the providers of the code in the person's order and goes to the next
  only when one answers `'unavailable'` (a provider that throws anything else counts as unavailable). Any other
  refusal ends the call as it is, with one wording per code, so what a page reads never names a provider. A
  provider is told the module's code, so a profile reaches it as the module, and is handed only how deep the
  chain is, its deadline and a signal: never the site, whom the chain serves or the code the page asked for.
  A function a standard says is answered by one provider alone (`NAMES_PAY_0_1.payTo`) goes to the first provider of its key and
  no other: that provider's failure, timeout or an outcome that says not to ask it ends the call as `'unavailable'` or `'timeout'`,
  and `orivon://report` counts the call that ended there. A row of the person's list that cannot answer, because it is revoked, passed over for failing, asking, stopped or without a provider, is that first provider all the same: a stand-in answers `'unavailable'` in its place, and only a row the person turned off is skipped.
- **Keys.** For a keyed module the router reads the routing key of the call: the namespace of a name is its last
  label in lower case with a dot before it (`.eth`), a record type is itself. Only providers that declare that key are asked; a provider with
  no declared keys serves every key.
- **Core-answered.** A code or group the module marks `coreAnswered` is asked of the providers the browser
  registered as its own, and of no one else, however the person ordered the others.
- **Confirm each call.** A call of a function a group's `confirmEachCall` lists is put to the person once the router has admitted it and some provider could answer it, and before any
  provider is asked, for every caller but the browser's own code. A page's call waits for the answer for as long as the page does, and the time its function declares starts at the yes; a call made inside another waits no longer than that call has left. A No or a closed question refuses
  the call `'denied'`, and with nothing installed to ask the call is refused `'unavailable'`. A group the core answers itself is not
  put to the person by the router. `src/main/standards/confirm-each-call/` is the question.
- **Browser-only.** A call from a page, an integration or anything else that comes through `orivon.use` is refused
  `'denied'` for a browser-only function, even when its principal reads as an internal one. The browser's own
  code calls through a separate door, `callInternal`, which takes a principal on the internal list, the
  function's own deadline (none when it declares none, or what is left of a parent call's, if that is less), no grant, and optionally the one provider to ask,
  with no fallback. The router handed to the broker has no such door.
- **Depth, deadline, abandon.** A call deeper than 4 is refused `'limit'`, one with no time left `'timeout'`.
  A provider that outlives the deadline is cut off with `'timeout'`, and one whose caller left with `'closed'`;
  either way the provider's signal fires. A call that stops being waited for does not always stop the provider's
  work, so the router counts each provider call until the work ends: a page's by principal and code, and the
  browser's own by internal principal and code, each at `USE_LIMITS.inFlightPerCode` and refused `'limit'` beyond it.
  A provider that never ends is let go one longest call after the call's deadline, or after its asker left when the
  call has none. A call with no deadline is not cut off while its asker waits, however long the provider takes, and
  a failure it ends in counts as no missed deadline whatever its code. A call the browser makes of such a function that
  carries no signal at all, so that nothing could ever end it, is given the longest a call may take. The built-in providers pass the
  signal on to the verifier host, which stops the work and answers when it has, so a cancelled call frees its place then.
- **Rate.** Each principal has a bucket of 64 calls on each code (128 for `WEB3_SCORE_0_1`, which a page asks about some
  sixty sites at a time) that refills at 8 a second, and a call with the
  bucket empty is refused `'limit'`. The browser's own internal calls that serve a request (`load of
  bisq.eth`, or `fetch for app.example` for a page's fetch of a record) have a bucket of the same size for each principal, request and code, larger for two codes
  that the browser's own work reads in bulk (`DATA_GATHERING_0_1`, a source read a chunk at a time, and `BTC_NET_0_1`, which a payment reads once for each address it may spend from,
  three times, for the sheet, for the plan again at Pay and for the executor: 384, which is 3 x 102); one that serves none is not metered. The 16 calls in flight are counted for each internal principal and code, shared by every request and site
  they serve, so the payment reads of one site (four at a time) leave room for those of three other sites only while no leg read or broadcast is in flight.
- **Streams.** A function that streams is called through `stream` (and `streamInternal` for the browser's own
  code), which resolves with a stream read one item at a time, `next()` giving an item or, at the end, the final
  value, and `cancel()`. A provider answers it with a promise of an async iterable, such as an async generator's
  result: each value it yields is an item and the value it returns is the final value; a provider that returns a plain value for a
  stream function, or an iterable for another function, gives an answer of the wrong shape and the call ends
  `'invalid'`. The provider is read only when the page asks for the next item, so one that is faster than its
  reader waits for it. The asker's signal ends the stream `'closed'`, or `'denied'` when it was aborted with a
  `'denied'` error as its reason, which is how the broker says the grant was taken back. The router also ends the stream when the provider fails or
  goes (`'unavailable'`), an item or the final value breaks its shape (`'invalid'`) or its bytes (`'limit'`; for a provider that is an installed
  integration the browser strikes it and tells the router `'unavailable'` instead, as for a plain answer of the wrong shape),
  `USE_LIMITS.streamIdleMs` (or the function's shorter deadline) passes with no item (`'timeout'`, the first
  item included) or `USE_LIMITS.maxStreamMs` passes in all (`'timeout'`). The provider's signal fires on every
  end but the stream's own finish, and the router then calls the iterator's `return()`, never reads it again
  and drops any item it sends after. **Fallback** is as for a call until the first item: a provider that is
  `'unavailable'` before it has yielded anything is skipped for the next in the person's order, with the same
  walk and the same refusal once none is left; once an item has gone out the stream belongs to that provider,
  and a failure ends it, because another provider's answer would be spliced onto the first's. A stream counts
  as one call in flight for its principal and code until the provider's own work ends, however the stream ended,
  and as one in the status line until it ends.
- **Metering.** A call of a function that counts against its group's `meter` is counted for whoever holds the grant: a
  site, an installed integration or an extension, and never the browser's own principals. Each such grant carries a daily
  budget in the meter's unit (the person's number, else the browser's default), counted per holder, code and group for the
  local calendar day and kept across a restart. After the rate bucket and before any provider is asked, the router opens the
  holder's budget; one already reached fails the call `'limit'` with the reason `budget`. A call counts the usage its answer
  reports (a stream's final value), else the most it could have used (`bound`, or `boundDefault`, plus its `input`, plus what the provider adds to every
  call, and at least the largest running total its stream sent): so an answer without usage,
  one with usage that is not whole numbers of at least zero, a failure after the provider began, a deadline, a cancelled
  stream and a cut-off one all count that most, and a call no provider took up (`'unavailable'` from each) counts nothing.
  A call under way when the budget is crossed finishes; the next is refused. The count is of the module's code, however a
  profile of it was asked, so a profile cannot multiply the budget. What a page sees of any of this is the refusal alone: it
  is never told the budget or the total.
- **Answers.** The router checks the answer against the declared shape and refuses a wrong one `'invalid'`
  without asking another provider; the page reads one wording whatever was wrong, never the value, and
  `orivon://report` counts the refusals by code and function (not the value, the provider or the caller), naming
  only an official standard. An installed integration's answer is checked before the router sees it: one that
  breaks the shape costs that integration a strike and is counted the same way, and the walk goes on to the next
  provider. `ETH_NET_0_1.call` (and the test networks' `call`) must also set exactly one of `data`, `revert` and
  `offchainLookup`, and `GNOSIS_NET_0_1.call` exactly one of `data` and `revert`, which the type language cannot say.
  A function may also have an argument the router refuses before any provider is asked, and an answer it rewrites: `NAMES_PAY_0_1.payTo` refuses a coin type
  that is no coin a name can be paid on, and writes the account in its canonical text or refuses it `'invalid'` (`src/main/standards/call-rules.ts`).
- **The status line.** Each routed call is listed by the call tracker from its start to its end, with whom it
  serves and the module's wait words. A wait the router does not see, such as the verifier host's, is recorded
  from outside and dropped on its own after the longest call a page may make.

## Routing keys

A keyed module (`keyedBy`) lets a call be answered by different providers depending on one argument of it:
the namespace of a name (`.eth`, `.sol`: the last label of the name, lower case, with a dot; one trailing dot of
a fully qualified name is ignored, and a name with no label is refused `'invalid'`), or a record type. The
registry reads that argument from the call, and the router picks among the providers that serve it. A function
that carries no key is routed by the order alone, or to the one provider `callInternal` names.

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
`timeout`. A function with no deadline is held to the longest a call may take, since a vector has no person
at a device to wait for.

A function that streams answers an async iterable. Each wait for an item, and the wait for the iterable
itself, is held to `deadlineMs` and the whole stream to `USE_LIMITS.maxStreamMs`; an item or final value
that breaks its shape or the bytes a stream may carry fails the vector, as does a plain value for a function
that streams. A `stream` vector passes on exactly its items and final value, a `shape` vector on any stream
whose parts have the declared shapes, and an `error` vector when the stream ends with that code, wherever in
the stream it comes.

An integration that runs as a WebAssembly component is refused at install for a code with a function that
streams in a group it provides, because a component's export returns one value. Its publisher declares a
profile of the code that leaves the group out, or runs the integration as a page.

## Official modules

Orivon's own modules are JSON files in `src/standards/official/`, one per code, named after it
(`eth-net-0-1.json` defines `ETH_NET_0_1`). That directory is the only home of an official module: a
change edits the file and a new module is a new file, never a definition in TypeScript. Each file is pinned
in `official/index.ts` by the SHA-256 of its canonical JSON (keys in UTF-16 code-unit order, no whitespace,
`canonicalJson`), so reformatting a file keeps its hash and an edit does not. A test recomputes the hashes
and fails with the new ones; `createLiveRegistry` throws on a module that differs from its pin.

| Code | Kind | Groups | Notes |
|---|---|---|---|
| `WEB3_SCORE_0_1` | web3-score | `read` (score, risk 2): `websiteScore` | wait words "your Web3 Score provider" |
| `IPFS_0_1` | network-node | `read` (risk 2): `get`, `stat`; `store` (write, risk 4): `add`, `pin`, `unpin`, `pins` | decoder `ipfs-store` |
| `IPFS_0_2` | network-node | the functions of `IPFS_0_1`, and in `store` (write, risk 4) `importBegin`, `importChunk` and `importEnd`, which keep a folder the page built as a CAR, and in `preview` (read, risk 2, answered by the integration that answers the code) `previewOpen`, which answers the address of a copy of a kept folder that the site opens, and in `publish` (write, risk 6, the person confirms each marked call, answered by the integration that answers the code) `provide`, `unprovide` and `published`, which announce a kept folder to the IPFS network, stop announcing it and say what is held where, and in `address` (write, risk 6, the person confirms each marked call, answered by the integration that answers the code) `keyCreate` and `namePublish`, which make an IPNS name for the site and point it at a kept folder | decoder `ipfs-store` |
| `IPFS_0_3` | network-node | the functions of `IPFS_0_2`, and every other operation a site's own IPFS node offers: in `read` (risk 2) `nameGet` and `resolve`, which read what an IPNS key points at now (`nameGet(name, path?)` answers the bytes of a file of that content and `resolve(name)` the content id and the sequence of the record), `block`, `providers` and `nameRecord`; in `address` (write, risk 6) `namePut`, `nameKept`, `nameUnkeep` and `keys`; in `publish` (write, risk 6) `peerAddresses` | decoder `ipfs-store`; the name is a key in its canonical base36 spelling, a DNS name is refused, and the record is checked as the address bar checks `ipns://<key>`; `namePut` takes a record its key signed and never signs one |
| `SWARM_0_1` | network-node | `read` (risk 2): `get` | |
| `ETHFS_0_1` | network-node | `read` (risk 2): `fileExists`, `pointerOf`, `readFile`; `write` (risk 6): `uploadFile`, `uploadFolder`, `uploadStatus`, `uploadCancel` | answered by the integration that carries the code, which reads over `ETH_NET_0_1` and has a plan signed through the `plan` group of `ETH_0_1`, after one confirmation |
| `SWARM_0_2` | network-node | the functions of `SWARM_0_1`, and in `publish` (write, risk 7, answered by the Swarm node's page; `feedCreate` is marked for the gate's yes at every call, and `feedUpdate` by the reference it points at) `upload`, which answers `unavailable` in words that send the caller to `SWARM_0_4`, `feedCreate` and `feedUpdate`, which make a feed under a key the page holds for the site and point it at a reference, and `batches`, which says whether there is storage to upload with | the page's answers; `feedCreate` and `feedUpdate` are confirmed by the gate |
| `SWARM_0_3` | network-node | the functions of `SWARM_0_2`, and in `read` (risk 2) `feedGet`, which reads a file of the newest update of a Swarm feed | decoder `swarm-publish`; the update is checked against the feed's owner as the address bar checks it, and nothing is kept from an earlier read, so it is the newest the node has |
| `SWARM_0_4` | network-node | in `read` (risk 2) `get` and `feedGet`; in `publish` (write, risk 7) `uploadBegin`, `uploadChunk` and `upload`, which take a folder as one ustar archive in pieces of at most 983040 bytes (64 MiB in all) under an id the site names and upload it as a collection with `index.html` as its index, `uploadStatus`, which answers what `upload` answers so a site can rejoin an upload still going, `feedCreate`, `feedUpdate` and `batches`; in `keep` (write, risk 4) `pin`, `unpin` and `pins`, which keep a Swarm reference's files on the node that publishes | no content id reaches Swarm: the site hands over the files, or a Swarm reference to keep; `upload` and `feedCreate` are confirmed at every call and a second `upload` of an id already sent is `invalid`, `feedUpdate` is confirmed once for each site and reference, and no integration answers `publish` until a Swarm page provides it |
| `ETH_NET_0_1` | network-node | `read` (risk 2): `chainId` to `getProof`; `broadcast` (write, risk 4): `sendRawTransaction` | profile `READONLY` keeps `read` |
| `GNOSIS_NET_0_1` | network-node | `read` (risk 2): `chainId`, `blockNumber`, `getBalance`, `getTransactionCount`, `getCode`, `call`, `getLogs`, `getTransactionReceipt`; `broadcast` (write, risk 4): `sendRawTransaction` | profile `READONLY` keeps `read`; chain id 100, amounts are xDAI as hexadecimal quantities of wei; `call` follows no CCIP-Read and answers `data` or `revert` |
| `LLM_0_1` | network-node | `respond` (read, risk 5): `models`, `respond` | `respond` streams: items `text`, `reasoning`, a whole `toolCall` and `usage`, then a `stopReason` and the total usage; a call carries 1 MiB in all, images included; `respond` is metered in tokens (the input and output tokens its final value reports, else the most it could have used: the request's `maxOutputTokens`, else 8192, which is also all a request naming none is answered with, plus its input, plus what the provider adds to every call), so a grant of it, a site's or an integration's, carries a daily budget; `models` is not counted |
| `WEB_FETCH_0_1` | core | `read` (risk 5): `fetchText` | `coreAnswered`: only the browser answers it. One GET of an https address (443 only), answered as the final address, the status, the content type and the text of the page, at most 2 MiB read and 100,000 characters answered (`truncated` says either cut it), with `trust` always `untrusted`; the person is asked before the first read of each website, for each caller; a site and an integration are offered it and an extension is not; a site's grant question says the group can send what it sees out through the addresses it reads, and when the asker is an ordinary website and not a registered Web3site it is drawn in the warning style with the words about a page whose server chooses its code (`src/main/consent/website-warning.ts`); wait words "your web page reader" |
| `BTC_NET_0_1` | network-node | `read` (risk 2): `getUTXOs`, `getTransaction`, `getAddressHistory`, `estimateFees`, `getBlockHeight`, `getOutspend`, `addressActivity`; `broadcast` (write, risk 4): `broadcastTransaction` | profile `READONLY` keeps `read` |
| `ETH_0_1` `plan` group | wallet | `plan` (section write, risk 8): `sendPlan`, `planStatus`, `planCancel` | signs a plan of at most 256 storage transactions after one confirmation and sends it; any integration that was given the group may ask, for a site, and the wallet refuses a plan that is not storage alone |
| `ETH_0_1` `series` group | wallet | `series` (section write, risk 8, `coreAnswered`): `sendSeries`, `seriesStatus`, `seriesCancel` | a site may be given it. `sendSeries` takes a `chainId` that must be the browser's and at most eight transactions (`to`, `data`, `value`, an optional `gas`, a `label`, up to four `checks`, each a call and the exact bytes it must answer; never a nonce, a fee or a sender); one confirmation signs all of them or none, and the browser then sends them in order, each after the one before is mined with status 1 and its checks hold at a block that includes it. No answer carries a signed transaction. The core answers the group, so no integration that provides `ETH_0_1` is ever asked for it, and every function of it is `writes` in the reach tables; the wallet's `createWalletCoreProviders` registers that answer beside the Ethereum provider. [ADR-0228](../decisions/ADR-0228-a-site-may-ask-for-a-series-of-ethereum-transactions-with-one-confirmation.md) |
| `BTC_PRICE_0_1`, `ETH_PRICE_0_1` | network-node | `read` (risk 2): `price` | |
| `BOLTZ_NET_0_1` | network-node | `quote` (read, risk 2): `pairs`; `swap` (write, risk 4): `createSubmarine`; `status` (read, risk 2): `swapStatus` | the browser's own payments call it, and a site may ask for it with the usual question; amounts are whole satoshis |
| `THORNODE_NET_0_1` | network-node | `quote` (read, risk 2): `quote`; `status` (read, risk 2): `inboundAddresses`, `depositStatus` | the browser's own payments call it, and a site may ask for it with the usual question; amounts are strings in THORChain's eight decimals |
| `PINNING_0_1` | network-node | `read` (read, risk 2): `name`, `states`; `keep` (write, risk 4): `keep`, `release`; `setup` (write, risk 6): `view`, `connect`, `forget` | `browserOnly`: only the browser asks it, to ask the pinning service the person chose to keep a folder, let it go, say what it holds and set the connection up; a publish asks it for nothing. The token is in no answer; a failure is told by a kind and never by the service's words |
| `SEPOLIA_NET_0_1`, `HOODI_NET_0_1` | network-node | the groups and functions of `ETH_NET_0_1` | `browserOnly`: only the browser's own wallet and payments read a test network through them; `SEPOLIA_NET_0_1` and `HOODI_NET_0_1` are also `openToIntegrations`; chain ids 11155111 and 560048; `call` answers as `ETH_NET_0_1`'s does |
| `BTC_PRICE_0_1`, `ETH_PRICE_0_1` | network-node | `read` (risk 2): `price` | the built-in provider answers `USD` only, as one source |
| `NAMES_0_1` | name-resolution | `resolve` (name-resolution, risk 2): `resolve` | `keyedBy` the `name` argument, kind `namespace` |
| `NAMES_0_2` | name-resolution | `resolve` (name-resolution, risk 2): `resolve`, as in `NAMES_0_1`; `manage` (account, risk 8): `setRecord` | `keyedBy` the `name` argument, kind `namespace`. `setRecord(name, recordType, value)` is the `contenthash` record to an `ipfs://`, `ipns://` or `bzz://` address and nothing else; its answer is a status (`sent`, `seen`, `declined`, `not-manager`, `no-resolver`, `failed`) with the transaction, the value, the value before and the verified block. No shipped integration serves it: a resolver that answers sites holds no key (the ENS resolver reads only and answers `unavailable`), and the change is made by the record page of the ENS package, which answers no code. Its behaviour vectors are refusals only, so a conformance run never sends a transaction |
| `NAMES_0_3` | name-resolution | `resolve` (name-resolution, risk 2): `resolve`, as in `NAMES_0_2` and with the record types `ipv4` and `ipv6` besides the others; no `manage` group | `keyedBy` the `name` argument, kind `namespace`. An `ipv4` value is four decimal numbers with no leading zero and an `ipv6` value is RFC 4291 text with no brackets, zone or prefix length; the standard's words say a resolver that provides the code can send a name to a server it chooses and that the site's own certificate is still checked |
| `NAMES_PAY_0_1` | name-resolution | `pay-to` (name-resolution, risk 2): `payTo` | `keyedBy` the `name` argument, kind `namespace`. `payTo(name, coinType)` answers a `recipient` (an account of the coin, or null) with the provenance of `resolve`. The coin type is an ENSIP-9 number the browser checks before any resolver is asked, and the browser checks the recipient too, so its behaviour vectors are a refusal of a name and one live shape, and hold no refusal of a coin type, which every resolver would then repeat |
| `NAMES_OWNER_0_1` | name-resolution | `owner` (name-resolution, risk 2): `owner` | `keyedBy` the `name` argument, kind `namespace`. `owner(name)` answers an `owner` (the account that controls the name, in the text its namespace writes an account, or null) with the provenance of `resolve`; the answer is not yet routed. Its behaviour vectors are a refusal of a name and one live shape |
| `CRYPTO_ACCESS_0_1` | core | `read` (crypto-access, risk 1): `supported` | `coreAnswered` |
| `PAY_0_1` | core | `request` (payments, risk 1): `request` | `coreAnswered`, and no provider is registered for it: the group is the site's right to ask, drawn by `orivon.pay` through the question `orivon.use` draws, and `orivon.use` hands a page no handle for the code |
| `NOSTR_0_1` | crypto | `public-key` (addresses, risk 3): `getPublicKey`; `sign` (account, risk 8): `signEvent`; `encrypt` (account, risk 8): `nip44Encrypt`, `nip44Decrypt` | decoder `nostr-0-1`; the event's field is `createdAt`, because a name in the type language has no underscore |
| `PASSWORD_0_1` | crypto | `list` (read, risk 4): `listForSite`; `reveal` (account, risk 9): `reveal`; `keep` (write, risk 6): `save`, `remove` | `browserOnly` as a whole; only the browser's password code calls it |
| `ACCOUNT_0_1` | account | `identity` (read, risk 2): `accountTypes`, `accountList`, `accountGetKey`; `operate` (account, risk 10): `accountOperate`, `accountOperateMany`; `cipher` (account, risk 8): `accountCipher` | `browserOnly` as a whole; only the browser's wallet calls it, and the one provider is an installed Account. An account is named by an id in the provider's own words; the browser holds an Account to the key it first gave, and the wallet checks every answer by the rules of its payload type |
| `FACILITATOR_0_1` | payment | `quote` (read, risk 2): `quote`; `prepare` (write, risk 4): `prepare`; `status` (read, risk 2): `status` | `browserOnly` as a whole; only the browser's payments call it, and the providers are the payment facilitators the person installed. `quote` carries the pair and the amount alone; `prepare` is called once the person has paid and carries where the leg's output goes; amounts are strings of base units. `status` is asked with the id of the person's deposit, and the payout it names counts only if it carries that id, in its input or in a log of a contract the quote named. The browser bounds every answer against the quote it asked for |
| `FACILITATOR_0_2` | payment | `quote` (read, risk 2): `quote`; `prepare` (write, risk 4): `check`, `prepare`; `status` (read, risk 2): `status`, `next` | `browserOnly` as a whole. Beside what `FACILITATOR_0_1` carries, a quote may name the gas of each signature, a deposit's least fee rate and the need for a key made for the leg; `check` judges where a later leg pays before the first moves money; `status` may answer `returned` or `step`, and `next` then gives the spend the person signs. No part of the browser calls it in this build |
| `PROTOCOL_0_1` | protocol | `serve` (protocol, risk 6): `canonical`, `mount`, `read` | `browserOnly` as a whole; only the browser calls it, for an address the person opens, and the provider of a scheme is the one active row of it. `canonical(scheme, name)` gives the one spelling of a name or a refusal in words, and `mount(scheme, name, partition)` a mount id with an identity or a problem (`not-found`, `unavailable`, `unsupported`, `refused`); the module format cannot say that exactly one of the two fields of an answer is set, so the browser checks it when it serves. `read(mountId, path, query, offset, length)` answers a status, at most 32 headers, the size when it is known and at most 1 MiB of body from `offset`. Its vectors are five refusals as `invalid`: a scheme the provider does not serve, a mount id it never minted, a negative `offset` and a 2 MiB `length`; a provider that refuses everything passes them, so the install has a hook to add the vectors of one scheme (none is wired in this build) |
| `LINK_PAYMENT_0_1` | link-scheme | `read` (read, risk 6): `read` | `browserOnly` as a whole; only the browser calls it, for a link of the row's scheme the person follows, on the one active row of that scheme that declares `opens: 'payment'`. `read(link)` answers what the link asks to be paid (the request a page would pass `orivon.pay`) or, instead, a few words why it cannot be paid here; the module format cannot say that exactly one of the two is set, so the browser checks it. The row is given the link alone, never the page that held it. Its one vector is a refusal: a link that is not text, as `invalid` |
| `DATA_GATHERING_0_1` | data-gathering | `gather` (risk 2, `browserOnly`): `mount`, `read`, `report`; `fetch` (risk 2): `fetch` | `keyedBy` the `recordType` argument, kind `record-type`; the `fetch` group is `coreAnswered` |

**The amounts of `ETH_0_1.signTransaction`** (`gasPrice`, `maxFeePerGas`, `maxPriorityFeePerGas`, `value`) are strings of at most 66 characters
and do not declare the `quantity` format, which the amounts of `ETH_NET_0_1` do. The Ethereum Crypto holds each to `0x` and one to 64 hexadecimal
digits, and to 256 bits, before it reads the network or reaches an Account, and answers `bad-arguments` for any other; the `window.ethereum` shim holds
the same form before it calls. A wrong amount therefore never reaches a sheet or a signature, and the format would add only a refusal of a leading zero
(`0x00`), which both of those accept. *Provisional*: it holds until an installed Crypto answers `ETH_0_1` and takes the amounts in
a form its own check does not hold, which would make the format worth the new pin of the module.

**Wait words.** `waitWords` completes the status line: a module with `"your Ethereum node"` shows "Asking
your Ethereum node...".

**Names and namespaces.** `NAMES_0_1` is routed by its `name` argument: the registry's routing key is the
name itself, and the router reads the namespace (`.eth`, `.sol`, and others) from the name's last label. A
result holds the owner's default record (null when there is none), up to 16 other records of type
`contentHash`, `ipfs`, `bzz`, `arw`, `magnet`, `ethfs`, `https`, `http` or `ddoc` (`NAMES_0_2` and `NAMES_0_3` also `web3`), and the
provenance: who answered, whether the answer was proven and, when it was, at which block. The `ethfs` type carries the `content.ethfs` key of
an ENS name, written as `eth://` and the pointer of the file. The `contentHash` type of a resolver's answer carries a contenthash as the chain stores
it, `0x` and its bytes in hexadecimal, which the browser decodes as it decodes an ENS name's (the table of what a resolver may answer is in
[`integrations.md`](integrations.md) section Name resolution). The `web3` type carries the `contentcontract` key of an ENS name (ERC-6821):
the contract that serves the name's website, written as `web3://` and its address, with a colon and the chain after it when the contract is not
on Ethereum; `NAMES_0_1` is told of no such record, and `NAMES_0_2` has a `READONLY` profile that keeps its `resolve` group. The `ddoc` type carries the `content.ddoc`
key of an ENS name and the `DDOC=` TXT value of a DNS name.
`NAMES_0_3` adds the types `ipv4` and `ipv6`: the address of a server a name is at, which the browser takes only from a
resolver that provides that code and dials only when it passes the public-address check
(`src/protocols/verifier-host/address-records.ts`). It holds `resolve` alone: changing where a name points stays in `NAMES_0_2`, because a
provider of a code answers every function of it and a resolver of another name system cannot be asked to change a name.
`NAMES_PAY_0_1` holds `payTo` alone and is a sibling of the lookups, not a function of one of them: `provide` refuses an implementation that lacks a function the module defines, so
a function added to `NAMES_0_3` would break every provider of it. `coinType` is a whole number from 0 to 4294967295 in the shape; the browser takes `0` (Bitcoin), `60`
(Ethereum) and `0x80000000` with a chain id from 2 (an EVM chain), and refuses every other number, `0x80000000` and `0x80000001` included. A `recipient` is an account of that coin in the form the browser
checks (`src/standards/pay-accounts.ts`): an EVM account is `0x` and 40 hexadecimal digits, written in EIP-55 case, with the zero account read as `null`; a Bitcoin account is a mainnet address in lower case. `null` is the
answer when the name holds no account for the coin, and nothing fills it from another resolver, coin or chain. The first resolver of the namespace in the person's order answers, and an installed resolver's answer is proven as the resolver says, though a send that moves money keeps its caution for it, since its sheet shows no level beside the answer.
`NAMES_OWNER_0_1` holds `owner` alone, for the same reason: a sibling of the lookups, listed by a resolver beside one of them. `owner` is the account that controls the name, never the holder of a token that stands for it elsewhere, and it is `null` for a name with no owner, which nothing fills from another resolver.

## Built-in providers

The browser answers `CRYPTO_ACCESS_0_1` and the `fetch` group of `DATA_GATHERING_0_1` itself, with core
providers no integration can stand in for, and `PASSWORD_0_1` over the vault Accounts, for the browser's own password code alone. Every other
code is answered by an integration, and the ones the browser ships are integrations of its packages, installed at a profile's first start and ordered like any
other: the Web3 Score provider for `WEB3_SCORE_0_1` (`orivon.attila`), the Ethereum light client for `ETH_NET_0_1` (`orivon.helios`), the ENS resolver for
`NAMES_0_1`, `NAMES_0_2`, `NAMES_PAY_0_1` and `NAMES_OWNER_0_1` (`orivon.ens`), the IPFS node for `IPFS_0_1` (`orivon.ipfs`) and the Swarm node for `SWARM_0_1` (`orivon.swarm`). Each answers in the space
of the caller that asked: an IPFS file a site adds is held in that site's own space, and a read of Ethereum from a website in a tunnel's profile leaves through
that tunnel.

- **`WEB3_SCORE_0_1.websiteScore`** is the same lookup `orivon.trust.websiteScore` runs. The grant of
  `trust.score` stays the broker's check; once it holds, `trust.websiteScore` calls the router, so a score has one
  answer however it is asked.
- **`ETH_NET_0_1`** answers the read group (`chainId` to `getProof`), each function by one JSON-RPC method, with
  amounts as hexadecimal quantities (the `quantity` format) and counts as integers. `sendRawTransaction` of the `broadcast` group sends the
  signed transaction once, to one execution server, and answers its hash: a server that already has it answers the
  same hash, a refusal is `invalid`, and a send that may have reached the network without an answer is `timeout`,
  never `unavailable`, so no other provider sends it again. `call` follows an offchain lookup unless told
  not to. `feeHistory` is answered by the execution servers, unchecked, because the light client has no case for it.
- **`ETHFS_0_1`** is answered by the EthFS node of the package `orivon.ethfs` (`src/packages/ethfs/integration/node-row.ts`), a network node
  that opens no connection and holds no key. It reads the FileStore through `ETH_NET_0_1_READONLY`, as the call it answers was handed that
  code, and stores by handing the wallet a plan through the `plan` group of `ETH_0_1` (`ETH_0_1_PLAN`), so the person's order of Ethereum
  nodes and a site's tunnel apply. `readFile` checks every byte against the pointer that names it and
  answers at most 4 MiB: a filename answers the file as its uploader stored it (base64 undone, gunzipped for `.gz`), a pointer or an
  `eth://` address answers the stored text, or the bytes of its base64 when asked. A name no file holds, a pointer that is not one and
  a chain without the FileStore (Hoodi) are `invalid`; a node that answers other bytes is `unavailable`. `uploadFile` and
  `uploadFolder` plan everything first and hand the plan to the wallet, which draws ONE sheet for the whole plan on the tab that asked, naming the
  integration beside the site, and answers once the person confirmed it. The call then answers the progress, with a step for each transaction
  (`sending`), or `nothing-to-send` at once, with no sheet, when the chain holds it all. The wallet signs exactly the transactions the sheet showed and
  sends them in the background, each after the one before was mined; a rejection signs nothing and answers the upload `cancelled`, every step `skipped`; a closed sheet or a wallet that cannot sign
  signs nothing, and the site is told that the upload sent nothing (`unavailable`, with words that say so). One account holds one plan or series at a time, from its call
  to its last transaction, the wait for the person's answer included, because a plan takes the account's next nonces: the wallet refuses another from that address with `limit`
  before any sheet. A cancel that finds a transaction handed to the node or
  sent leaves the upload `stopping`, with the account still held, until that transaction is mined or its wait ends, and then `cancelled`.
  `uploadStatus` and `uploadCancel` answer to the caller and the site that started the upload only. A folder keeps a `.ethfs-folder.json` beside its entries, for each
  folder. The state of an upload is the wallet's, in memory: a quit loses the record, not what was sent. The node keeps only the files each upload stores, in the page's own storage.
- **`NAMES_0_1`** serves the `.eth` namespace while the ENS row of the person's registry is on: `resolve` reads the name's records as a load of
  the name reads them, so they come through the person's Ethereum nodes with the same CCIP-Read fence, and it answers
  records only: no Ethereum call a page chooses passes through it. The contenthash is `ownerDefault`, with the protocol it
  names (`ipfs`, `ipns`, `bzz` or `arw`); `records` holds the text records that name content (`ipfs`, `bzz`, `arw`,
  `magnet`, `ethfs`, `https`, `http`, `ddoc`), each value written as an address (`ipfs://<cid>`, `bzz://<reference>`,
  `ar://<id>`, `eth://0x<pointer>`, `magnet:?xt=urn:btih:<hash>`, the URL, `sha256:<hash>`). A record this build cannot read, and the `url` link a
  name offers, are left out. `provenance` names the node that answered and whether it proved the answer, at the oldest block
  any record was read at; a name with no record answers none, from `Orivon`, unproven, and a name that cannot be one is
  `invalid`. A test build's fixture names say `fixture` and are never proven.
- **`NAMES_0_2`** answers `resolve` as `NAMES_0_1` does. `setRecord` is served by no shipped integration: an integration that answers sites is refused the person's keys, so the ENS resolver only reads. No question is put for a site's `setRecord` while every resolver that could answer only reads, as this one does: it is answered `unavailable` at once, in fixed words (`src/packages/ens/integration/answers.ts`). A `.eth` name is changed on the record page of the ENS package (`src/packages/ens/records/`), a `dashboard` integration that answers no code: it reads who controls the name and which resolver it has from the person's Ethereum nodes (`manager.ts`), builds `setContenthash` in the form that resolver takes, and asks the person's wallet to sign it as the site it is, on the sheet that reads the call as the resolver's declared one (`contracts` of the resolver's declaration). The signed bytes are compared with the transaction built before they are sent through `ETH_NET_0_1`. A name the account does not control answers `not-manager`, a name with no resolver `no-resolver`, Not now `declined`, each as a value with nothing sent; a name it cannot judge is `unavailable` in one of five fixed sentences (`src/packages/ens/records/manager-words.ts`).
- **`CRYPTO_ACCESS_0_1.supported`** lists the codes of the cryptocurrencies the browser has an active integration for,
  and is empty while it has none. The provider is a core one, so a provider an integration adds under the code is
  never asked, whatever order the person chose.
- **`DATA_GATHERING_0_1.fetch`** reads one file of the content a record names. The page gives the record's type (`ipfs`,
  `bzz`, `arw` or `magnet`: the module's enum, so `https`, `http` and `ddoc` are `invalid` before anything is asked), its value
  and optionally a path and a limit of at most 4 MiB. The verifier host parses the value into a pointer that fixes its content
  (a content id, a 64-character Swarm reference or Swarm content id, a 43-character Arweave transaction id, an info-hash bare or in a
  magnet link, of which only the hash is kept) and refuses a mutable address (an IPNS name, a DNSLink domain, a Swarm feed) before any
  row is asked, so a page cannot make the browser look up a name it chose. It then walks the person's rows for the type as a load of a
  name does, in a profile space of the page's own and never in the space of a site that loaded the same record, with these differences: only a row whose content the
  core could check against the record answers; a row set to Ask is not offered, since a page cannot raise a load question; and
  a yes the person gave a site's own load is not used up. The calls the walk makes to a source that runs as a page are on behalf of
  `fetch for <host>`, the page's site, so they are metered for that page alone, and the host reads at most two files at once for a page's space, so a page
  that holds many slow reads leaves room for a load of a site through the same source. Main refuses a call on that party to a source the person set to Ask,
  whatever the host says. The answer is the bytes, a content type when the
  source typed a path with no extension, and the identity the page supplied; it names no source, because a page that could tell
  a built-in source from an installed one would learn which sources the person installed. The name of the source that answered goes to the site's
  Uses page alone, which the person reads. A failed check, a source that said it loaded
  other content and a row that could not be reached are all `unavailable`.
- **`IPFS_0_1`** and **`SWARM_0_1`** read a file up to 4 MiB with every block checked. `stat` measures a file by
  reading it, so a folder, and a file past the read limit, are `unavailable` here, so a provider after this one in the person's order may measure them. `add`, `pin`, `unpin` and `pins` are
  `unavailable` wherever the node does not keep files. A site has one pin running or waiting at a time: a second is `limit`; a pin or add the space shared by every site cannot hold is `unavailable`, so a provider after this one may take it.
  `IPFS_0_2` is `IPFS_0_1` and an import of a folder: the page names an id of its own choice, says how many bytes the CAR has, sends it in chunks of at most 960 KiB and ends the import. The browser holds the chunks in memory (a site two imports open, which `limit` answers past it; the computer eight and three CARs' worth of declared bytes, which `unavailable` answers past it, so a site is never told what other sites hold open; an import nothing is sent to for two minutes dropped), checks that the header names one root, hands the CAR to the node whole and answers the root only when it is the one the header names and the node serves it. `previewOpen`, the one function of the `preview` group, takes the content id of what the site kept and answers a string of at most 128 characters, the address of a copy of the folder that the site opens as it opens any address. The integration that answers the code makes the copy from files the caller's own space holds, in a space only the address reaches, and lets it go when the site unpins the folder ([`src/packages/ipfs/node/DESIGN.md`](../../src/packages/ipfs/node/DESIGN.md)); one that previews nothing answers `unavailable`. A person allows it apart from `store`. `provide` and `namePublish` are the one place a folder leaves this computer, so their calls go through the order of the checks of the node's page (`src/packages/ipfs/node/announce.ts`) after the confirm-each-call gate ([`src/main/standards/confirm-each-call/`](../../src/main/standards/confirm-each-call/README.md)): a relay is set, the folder (or the key) is the caller's own, the scan passes, the person says yes, and only then the node announces. The check's verdict is the function's value (`ok`, `exclude` with paths, `ask-agent` with kinds, `dismissed`, `declined`, `unscanned` with a reason), and `published` says whether a relay is set, because the words of an error are fixed by its code. Both codes are answered by the same node, since a major version 0 code is satisfied only by its own minor version.
  `SWARM_0_2` is `SWARM_0_1` and a `publish` group the Swarm node's page answers, behind the gate's yes at every `feedCreate` and every `feedUpdate`. Its `upload(cid)` takes no IPFS content id: it answers `unavailable` in words that name `SWARM_0_4`, where a site hands over the files themselves (`uploadBegin`, `uploadChunk`, `upload`) and the Swarm node's page, behind the gate's yes at every upload, checks them and computes the reference. `feedCreate(label)` and `feedUpdate(label, reference)` give a site a lasting address: the page makes the key for the site and the label, seals it at rest with the secrets its package holds, signs every update itself and hands the node only the signed chunk, so the node never holds a feed key; the site is the id its calls carry, which a Clear of its data keeps and a Delete ends. A feed write stamps the person's batch with no sheet of the page's own, so it is bounded: a caller has at most eight feeds and writes at most 48 times a day to one batch (past either, `unavailable` in words that name the bound, with nothing stamped), and the person says yes at the gate to every `feedCreate`, which makes a lasting address and is asked at each call with no yes kept, and to every `feedUpdate`, by the reference it points at. `batches()` says whether there is storage to upload with, without a batch's number. A Delete of a site asks before it drops its feeds, which the page removes when the browser tells it the id ended, and Clear cached data never reaches them. The feeds an earlier version made are carried into the page once, each under the id its site now carries; a Delete made before that carry drops the ones of the site it deleted.
  `IPFS_0_3` is `IPFS_0_2` and two reads of a name that changes. A page cannot read an IPNS key with `get`, which takes a content id, and a site that keeps its data behind a name has no other way in, since its page fetches nothing itself. `resolve(name)` answers `{ cid, sequence }` of the record the browser found and checked, and `nameGet(name, path?)` the bytes of a file of the content the name points at now: the name is mounted in a partition of the caller's own, proved again on each call (a mount kept for a page load is not reused, so a name republished a minute ago is read as it is now), and read by the same resolver, signature and validity checks and sequence floor that open `ipns://<key>` in the address bar, so a record that is forged, expired or lower than one the browser has seen is never read. Only a key in its canonical base36 spelling is a name here: a DNS name, which the address bar also opens through a DNSLink record, is `invalid`, because its record is signed by no one and the name would be a query to a DNS server of the page's choosing. A record that a source that runs as a page vouched for, with nothing the browser checked, is not taken. Several files of one state of the name are read by `resolve` and then `get` of the content id. The `read` group's words say that peers can see which names are looked up.

  `IPFS_0_3` also gives `namePublish(label, cid, options?)` an `options.lifetime`, the seconds the record stays valid: the node's own two days when it is left out, a year (365 days) at most, and a value above that, below one or not a whole number is `invalid` before anything is asked. A node that makes a record valid that long (it says so as `ipns-lifetime`) makes one a reader can resolve for that long; a node that does not answers `unavailable` and names nothing, and the browser refuses an answer whose record ends sooner than asked, so a page is never told a name lasts longer than it does. A long-lived record has a cost the `address` group's words state: a node that has not seen a newer record is served the older one until it ends, since a sequence number protects only a node that saw the newer. A node that can answer the publish before its walk has finished (`ipns-publish-background`) is asked to, and the answer then says `put` (`done`, or `pending` while the put goes on) with the peers it had when it answered; another node's answer has no `put`. `IPFS_0_2` keeps its two arguments. A name a page reads through `IPFS_0_3` is also kept findable: the node on this computer puts the signed record the read verified to the network again every twelve hours while it runs and the record is valid (at most eight names for one site and twenty-four in all, never signed again by the browser), and the switch and the count are on the IPFS package page.
  `IPFS_0_3` also holds every other operation a site's own IPFS node offers, so that a site that runs a node of its own and a site that uses the browser's do the same things ([ADR-0247](../decisions/ADR-0247-the-ipfs-standard-covers-every-operation-a-sites-own-node-offers.md)). In `read`, `block(cid, options?)` answers one raw block of at most 2 MiB, checked against its content id; with `options.network` it is read from the network only, never from what the site keeps, so that the answer shows the network serves it. `providers(cid, options?)` answers `{ count, complete, peers }`, the peers that provide a content id, within a time (`options.timeoutMs`, 1 to 30 seconds) and a most (`options.max`, 1 to 64); a site has one lookup running and the computer two. `nameRecord(name)` answers the signed record of a name exactly as its key signed it, after the checks `resolve` makes: `found`, with its value, sequence and end, `none` when a lookup finished against the network and found no record, or `ended`, with no bytes, when the newest record that checks has ended. In `address`, `namePut(name, record, options?)` puts a record the page hands in, once or, with `options.every` (1 to 24 hours, in seconds), again that often while Orivon runs. The browser never signs it and no key crosses to it: a record that does not decode, whose signature is not the name's or that has ended is `invalid`; a site keeps at most 32 names, and a further one is `limit`; a record whose sequence is below the one the network or the browser holds is the verdict `stale`, with `highest`, and nothing is put or kept (the same record again is not, so a page that read a record with `nameRecord` can put it again). It asks the person nothing past the `address` grant, whose words say that it keeps names findable. `nameKept()` lists the names the site keeps, `nameUnkeep(name)` lets go of the site's own keep only (the record stays with the peers until it ends) and `keys()` lists the keys the site made. In `publish`, `peerAddresses()` answers the node's peer id and the addresses peers dial it at, public and relay addresses only. A site keeps at most 512 MiB in its own space; one import still carries a CAR of at most 32 MiB, and its CAR may leave out the blocks the site already keeps pinned, so a folder larger than that comes in parts. The groups' words say what each function learns, and no risk changes. The browser answers `namePut`, `nameKept`, `nameUnkeep`, `keys` and `peerAddresses` itself, in the groups `address` and `publish`, which are `coreAnswered`, and only while Keep published sites announced is on: with it off they are `unavailable`, and they need no relay, no port and no sheet: they ask the node for the words each needs (`ipns-put`, `ipns-put-once` and `ipns-put-background` for a put, `ipns` and `sealed-keys` for `keys`, `addresses` for `peerAddresses`) and are `unavailable` against a node that lacks them, as a node not yet started to publish lacks the last two. `peerAddresses` gives the peer id and the addresses only to a caller that announces a folder now and while the node is reached (the same facts every peer learns of that folder from a provider lookup); any other caller, and a node that cannot announce yet, gets an empty answer. A node that does not advertise `ipns-put`, `ipns-put-once`, `ipns-put-background` or `addresses` is asked nothing of it, and the call is `unavailable`. The browser's own IPFS node answers `block`, `providers` and `nameRecord`, and only from the node, never from a public gateway: `block` is hashed against its content id before a byte is handed on, and both it and `nameRecord` carry the site's partition to the node unless `block` is asked with `options.network`; `providers` is a question to the network and carries none, and a node that does not advertise it is `unavailable`; `nameRecord` follows nothing the record points at, so a name whose value is another name still answers, and `none` is said only by a node that checks its 404 and answered one.
  `SWARM_0_3` is `SWARM_0_2` and `feedGet(reference, path?)`. `get` of the manifest of a feed follows the feed to a verified update, but through the mount the browser keeps, which may serve the update it kept from an earlier visit while it looks for a newer one in the background. `feedGet` mounts the manifest in no partition, so nothing is kept and the newest update the node holds is the one read, checked against the feed's owner as the address bar checks it, and never one older than an update the browser read before. The reference must be the manifest of a sequence feed: a site's reference is `invalid`.

The browser rates the integration of what it ships itself, and `connectionLine` words it "Integration L2 · Orivon"
for the view that lists providers: the light client 2, the ENS resolver that reads through it 2, the IPFS node 3, the
Swarm node 3. The core provider of `CRYPTO_ACCESS_0_1` connects to nothing and is not rated. The Web3 Score provider has no built-in rating.

## CCIP-Read in `ETH_NET_0_1.call`

`call(transaction, block?, options?)` is CCIP-Read-aware (EIP-3668), so the gateway fetch happens in the
integration whose job is the network and a resolver never holds a gateway client. When the call reverts with
`OffchainLookup`, the node itself follows it and answers the final result in `data`, within these limits:
https only, a public unicast address, port 443, no credentials, at most 1 MiB and 10 seconds per gateway, at
most 4 lookups in one call, and only when the sender the revert names is the contract that was called. A batch
lookup counts one for each query it names. These limits hold for every caller that reaches a node through the
code, the ENS resolver of the browser's own package included: it follows a name's offchain lookup at the node, one call for each record.

`options` is `{ ccipRead? }`, and `ccipRead` is `true` unless the caller says `false`. With `false` the node
follows nothing. The error codes are fixed, so what a call does not return as data comes back as a variant of
its result, never as a new error code: `call` answers an object with `data`, `revert` and `offchainLookup`,
each bytes or null, exactly one set. `revert` holds the data of an ordinary revert, `offchainLookup` the
revert data of an `OffchainLookup` the node did not follow. The type language cannot say "exactly one", so the
shape check also accepts none or two; the router that answers a use call refuses such an answer as `invalid`.
One live vector follows a real offchain lookup.

`GNOSIS_NET_0_1.call(transaction, block?)` follows no CCIP-Read and takes no `options`: it answers an object with `data` and
`revert`, each bytes or null, exactly one set, and the router refuses none or two as `invalid` as it does for Ethereum.

## Record types

A record type says two things about the records of a name that name content of that type: which identifiers a source of it may
report for the content it loaded, and how those records read (the contenthash codes, text forms and DNSLink namespaces that
are the type's, the spelling of its content and keys, and the words a person reads it by). It is one JSON file of the format
`orivon-record-type/2` in `src/standards/record-types/`, which only the browser defines: no app, site or integration writes one,
and the developer kit leaves them out.

```jsonc
{
  "format": "orivon-record-type/2",
  "recordType": "magnet",
  "name": "Torrent",                       // what a person calls its records: the badge of a load order row, 1 to 24 characters
  "textKey": "content.magnet",             // the text key of a name's records it is read from
  "identifierForms": [
    { "prefix": "btmh", "pattern": "^1220[0-9a-f]{64}$", "fixedByRecord": true },
    { "prefix": "btih", "pattern": "^[0-9a-f]{40}$", "fixedByRecord": true, "label": "older hash" }
  ],
  "content": { "spelling": "info-hash", "hashes": [ { "prefix": "btih", "hex": 40, "base32": true, "bare": true }, { "prefix": "btmh", "hex": 64, "lead": "1220" } ] },
  "text": [ { "protocol": "magnet", "prefixes": ["magnet:?"], "reads": "content" } ],
  "dnslink": [ { "namespace": "/magnet/", "checked": true } ]
}
```

`format`, `recordType` and `identifierForms` are required; every other field is optional, and a file names no field this page does not.

**Identifier forms.** An identifier is `<prefix>:<value>`; `pattern` describes the value. A pattern is anchored and made of
characters and character classes with counted repeats only (no group, alternation or open-ended repeat), so
the validator allows at most one ranged repeat (`{58,200}`), no count above 256, and an identifier of more than
512 characters matches nothing, so no pattern takes long to match. `fixedByRecord` says the record's own value
is this identity, so the core refuses a report naming anything else. It applies only where the record's value
names content by hash (a CID, a transaction id, an infohash); under a pointer record (a key, a DNSLink, a
feed, a name service entry) the source chooses the identity, which the form's pattern checks and the name binds.
It is false where another record anchors the identity. A `label` is the few words shown beside an identity that proves less.

**The fields that say how records read.** Each list holds at most 4 entries, a prefix is 1 to 16 visible ASCII characters, a code
is a whole number below 2^32, and every word is bounded text:

| Field | What it says |
|---|---|
| `name` | What a person calls the records of this type; a type with none is shown in capitals. |
| `textKey` | The key of a name's text records the type is read from. The keys of the two records that are no type's (a DDOC bundle, a link a name offers) stay beside their readers. |
| `readerChecks` | Only a reader that hashes every block itself checks a record of this type: a source's word that it checked the bytes is not the check, unless its protocol declares the type its identity. |
| `readsFromNodeOnly` | A type read only from a program on this computer (a `readerChecks` type): a row of it that reads servers over the network is never read for a principal's code while no row of the type that reads a program here is On, and an installed integration's server is never an endpoint source for it. Without it such a row stays as the person placed it. |
| `addressWords` | What a page that asked to fetch a value by its address is told when the value names no content of the type: `{ "refusal", "notAWord"?, "ofKey"? }`, each at most 160 characters of plain text. `refusal` is told of any such value; `notAWord` instead of it for a value that is not one bare word of letters and digits; `ofKey` instead of it for a bare word that is a content id of the type's key codec (the type needs a `key`). A type without it is refused in a default sentence. |
| `content` | How an id of the type's content is spelled, one of the five spellings below. The identifier form its record fixes (or each hash's) is the form its identities are written in. |
| `key` | `{ "spelling": "key", "codec", "base", "name" }`: a CID of the key's codec in `base32` or `base36`, or a bare base58 multihash, read as that key; `name` is what a person calls it. A CID of the key's codec is never content when it is written as text or typed. |
| `contenthash` | The codes that are this type's, each `{ "code", "reads": "content" \| "key-or-dns", "word" }`, and a contenthash that is the UTF-8 text of an address, `{ "textForm": <the protocol of a text form>, "word" }`. `word` says the record when it does not read ("`x (malformed)`"). A key's contenthash may also hold a DNS name in identity-hash form. |
| `text` | The forms of a name's text records and of a resolver's default: `{ "protocol", "prefixes", "reads", "bare"?, "asDefault"?, "chains"? }`. `protocol` is the word the names standard's `ownerDefault.type` and records use; `reads` is `content`, `key-or-dns`, `contract` (a contract and its chain, written by short name or number as `chains` lists them) or `web-address` (an absolute URL with no credentials, query or fragment, whose one prefix is `<protocol>://`); `bare` lets a value be written with no prefix (one form of a type); `asDefault` lets a resolver write a name's default in the form (its first prefix required). |
| `dnslink` | The namespaces whose DNSLink values are this type's records; `checked` also needs the rest to read as the type's content, otherwise the namespace alone tells the type. |

**Spellings of content.** `cid`: a multiformats CID in any base, written as a CIDv1 in base32. `digest`: a digest of one hash code
and length, written in records as hex and in identities as the CID of one codec (`hash`, `bytes`, `codec`; a hex of a length in
`withheld` is named by its word and never read). `base64url`: `bytes` bytes as unpadded base64url. `info-hash`: the hash of a
file-sharing link, `xt=urn:<prefix>:<hash>` parameters, a bare hash or a hash after `urn:`, in the forms `hashes` lists (`hex` characters
after an optional `lead` that identities carry, optionally also 32 base32 characters). `file-pointer`: `0x` and `bytes` bytes in hex,
written in lower case in the identity. A spelling gives its type the readings it has: a contenthash value (`cid`, `digest`,
`base64url`), a text value (all), a bare value a typed address holds (all but `file-pointer`) and a DNSLink value (`base64url`,
`info-hash`).

**One list.** `validateRecordTypes` refuses a contenthash code, a text prefix, a protocol word, a text key, a name or a record type that two
types share, a DNSLink namespace or contenthash text prefix that starts with another's, and a contenthash code whose bytes begin with a contenthash text prefix (a
contenthash is read as that text before any code), so no record can read as another type's; the
index of the folder (`record-types/index.ts`) validates every file and the list when it loads and throws. The contenthash codes no
type reads are named in `unread-codes.json` (format `orivon-unread-codes/1`), read only to word an unsupported record; a code a type reads is
refused there.

**The codec.** The records of a name are read through the record types: the host's resolvers, the ENS package, the IPFS and Swarm readers and the typed addresses of a claimed scheme call the codec, and outside the `.og` package no other code says which code, prefix or namespace means which network. The `.og` package reads its counted records by its own table (its README) and writes through `writtenOf`. What a type is called, the key its text record is read from and whether only a reader that hashes every block checks it are read from the data too. The codec, which reads records only through this data, is `src/standards/record-reading.ts`: `readContenthash`, `readText` (a text record, with the
two records that are no type's), `readDefault` (a resolver's default by its protocol word), `dnslinkTypeOf`, `contentOf` and `keyOf` (a bare
value in the type's spelling, as a typed address is), and `writtenOf` (the protocol word and address a resolver's answer writes for a
pointer). It runs synchronously, imports no network and repairs nothing: a value with a path, a stray space or an unknown form is no record. Its mirror
is `src/standards/record-writing.ts`: `writeContenthash` writes the contenthash of an address a record type spells (a content id or a key, never a path or a DNS name;
the types it may write can be named), by the same data and so that the codec reads the bytes back as the address, and `contenthashAddress` names the address a stored
contenthash holds. A pointer is `content` (an identity in a form its record fixes), `key`, `dnslink` (each with its record type), or one of `url`, `web3`,
`ddoc-root`, `link` and `unsupported`.

The core judges a source's report in one place, `checkReport` (`src/standards/record-identity.ts`): the report must have a
form its record type lists, and where a form is `fixedByRecord` and the record names the content by hash, it must be that
identity. The registry applies it as soon as a source has mounted, so a refused report ends the load as a fault of the source
and the walk moves on, and the shell applies it again to the provenance the host returns. A DDOC bundle is accepted only from
a web server row, whose files the name's DDOC record checks.

| Record type | Identifier forms | Content | Read from |
|---|---|---|---|
| `ipfs` | `cid:` a base32 CIDv1 of an IPFS codec (a Swarm CID is refused) | `cid`; an IPNS key in base36 | contenthash codes of its content and its keys, `ipfs://` and `/ipfs/` (bare allowed), `ipns://` and `/ipns/`, the DNSLink namespaces `/ipfs/` and `/ipns/` |
| `bzz` | `cid:` the CIDv1 of a Swarm manifest | `digest` | one contenthash code, `bzz://` (bare allowed), no DNSLink namespace |
| `arw` | `arw:` 43 base64url characters | `base64url`, 32 bytes | one contenthash code, `ar://` (bare allowed), `/arw/` |
| `magnet` | `btmh:` a SHA-256 multihash in hexadecimal; `btih:` 40 hexadecimal characters, labelled "older hash" | `info-hash` | `magnet:?`, `/magnet/` |
| `ethfs` | `ethfs:` 40 hexadecimal digits in lower case | `file-pointer`, 20 bytes | a contenthash that is the text of an `eth://` address, `eth://` |
| `web3` | `eip155:` a contract on Ethereum and the block a page was read at | none (a contract) | `web3://` (bare allowed), with the chains it names |
| `https`, `http` | `sha256:` the root of a DDOC tree, only when a DDOC record anchors the site; otherwise no identity | none (a web address) | `https://`, `http://` |

The text key and the name of each type are in its file, and the browser reads them there: `RECORD_KEYS` (`src/protocols/resolution/record-keys.ts`) gathers the keys, the badge of a load order row and the noun of a question
(`record-type-words.ts`) are the names, and no installed resolver may take a name (or the name of a type's key, "IPNS") as its title (`RESOLVER_TITLES` in `records.ts`). A test pins the whole table (each code, prefix, namespace and protocol word to its type) and every record the codec reads against the readers in
`src/protocols/resolution/`, so a file with a mistyped word fails when it loads or when the tests run, never as a record that reads differently.

## Decoder ids

A builtin decoder is a function registered under its id in `src/main/standards/builtin-decoders.ts`, which
imports the pure decoder file of each coin in `src/wallet/`; `src/standards` never imports either, and a test
checks that every builtin id an official module names is registered. A decoder takes the
payload bytes and answers the facts as one line of at most 500 characters with no control or format
character, or null for a payload it does not understand, which is shown as unreadable. A registration may
name a longer line for its decoder: `eth-0-1` alone does, for a sign-in, whose parts are each bounded and each shown whole. A WebAssembly decoder
answers up to 8 lines of at most 200 characters, which the host cleans and the facts join with a line feed.

`ipfs-store` reads the payload of the store group: one byte for the action (1 add, 2 pin, 3 unpin), then for
an add the number of bytes kept as four bytes big-endian followed by the optional file name as UTF-8, and for a
pin or an unpin the content id as ASCII. It says "Keep 1.2 MB on this computer (IPFS)", and for a pin "Keep the
files of bafybeig...5fbzdi on this computer (IPFS)".

`nostr-0-1` reads two payloads. A signing payload is the unsigned event as JSON, `created_at`, `kind`, `tags` and
`content` in that order with no whitespace, and nothing else is read: a payload that is not exactly what the wallet
writes for the event it holds is unreadable. It says "Sign a note (kind 1). Text: "hello". Tags: e x1, p x2.", adds what
a profile, follow list, deletion, relay list or relay login does, and warns of a delegation tag. A private-message call
is read from the byte 1 (encrypt) or 2 (decrypt), the other party's 32-byte key, then the text or the payload: "Encrypt a
private message to npub1... Text: "see you at 6"." and "Read a private message from npub1...".

## The live registry

`src/main/standards/live-registry.ts` holds the one registry of the process. It starts with the official
modules, checked against their pins, and offers the read side for the broker to be given. The main process creates it at start-up in `standardsSubsystem`, which is critical, so a pin that does not match stops the launch. An installer adds the module an
integration brings through `install(module, installer)`, which checks that the installer may define the code
(above) before the registry validates the module, and removes it with `uninstall(code, installer)`, under the same rule. An official code is
never replaced or removed while the browser runs.
