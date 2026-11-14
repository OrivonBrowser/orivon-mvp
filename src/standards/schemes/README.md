# `src/standards/schemes/`: the scheme files

**What lives here.** One JSON file per URL scheme Orivon defines (`web3.json`), in the format `orivon-scheme/1`
([`scheme.ts`](scheme.ts)): the offline vectors of the calls a protocol row answers (`PROTOCOL_0_1`: `canonical`, `mount`,
`read`) for that scheme. [`index.ts`](index.ts) validates each file when it loads and finds one by scheme;
[`run.ts`](run.ts) runs a file's vectors through an implementation, in the dialect of a module's behaviour vectors (the same
`invoke`, the same report and the same refusal codes).

A row for a scheme with a file is held to its vectors when it is installed. What the file adds to the module's own vectors
(which every row can pass whatever its scheme) is what the standard for this scheme says: how an address is spelled, which
address is refused, what an answer that needs no network looks like.

A file is `{ "format", "scheme", "vectors" }`. A vector is a call (`fn`, `args`), what it must answer (`expect`) and,
for one that needs the real network, `"live": true`. An expectation is one of:

| `expect` | The vector passes when |
|---|---|
| `{ "kind": "equals", "value": ... }` | the answer is that value exactly (bytes written as lower-case hexadecimal) |
| `{ "kind": "fields", "fields": { ... }, "text": [...] }` | each stated field of the answer has that value, and each `text` field is some words of 1 to 140 characters, whatever they say |
| `{ "kind": "error", "code": "invalid" }` | the call is refused with that code |

**What it depends on.** [`../module-format.ts`](../module-format.ts), [`../conformance.ts`](../conformance.ts) (types,
`toVector`, `withDeadline`) and [`../validate-support.ts`](../validate-support.ts). Nothing else.

**What it must never import.** `electron`, `node:*`, `src/main/`, or anything that performs I/O.

**Tied to Electron?** No: pure data and decisions.

**Owner stream.** `ens-ipfs`.

**Official only.** Only Orivon defines a scheme file; a row's own vectors, if it has any, are its own and run nowhere else.

## Design notes

**The words of a refusal are not pinned.** A `fields` expectation lists the fields whose value the standard fixes (`name` is
null, `problem` is `unsupported`) and names the ones that must hold words without saying which, so an implementation can
phrase a refusal its own way and a vector never goes stale for rewording.

**A file needs one vector that expects an answer, offline.** `validateScheme` refuses a file whose vectors are all refusals or
all live: a run that passed only refusals shows nothing about what the implementation does, and "Verified implementation"
reads that from the report's `answered`.

**A vector states fields the function answers and no others.** The validator knows the fields of each function's answer, so a
misspelt field is a refused file and never a vector that passes by comparing nothing.
