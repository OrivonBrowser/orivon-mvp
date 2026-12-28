# ADR-0256: A protocol integration may list a folder and say its bytes fail their check

- **Status:** provisional
- **Date:** 2026-12-05
- **Type:** architecture / security
- **Decided by:** owner (an app's code reads IPFS content through the IPFS reader's rows, and a tampered source is shown as such); AI recommendation for the shape below, *provisional*: the owner's call is whether the listing is asked through `read` (as here) or through functions of its own
- **Builds on:** [ADR-0224](ADR-0224-an-integration-can-serve-the-pages-of-an-address-scheme.md) (the `protocol` type and `PROTOCOL_0_1`)

<!-- Copy into docs/decisions/ with the release's number. -->

## Decision

`PROTOCOL_0_1` gains four optional things, and every protocol written before them stays valid:

- `read` takes an optional last argument `form`, `list` or `stat`. With one, the answer carries no bytes and holds an `entry`: its `kind` (`file` or `folder`), for `stat` its `size`, and for
  `list` at most 1000 `entries` (a name, a kind of `file`, `folder` or `other`, and a size) with `more` when the folder has others. A path that names nothing is answered 404 with no entry.
- A read with no form says `listing: true` when its bytes are the page that lists a folder, or the redirect to the form of the folder's address that ends in a slash, so that a caller that wants
  a file can tell a folder from one.
- A `read` answers `problem: 'unverifiable'` (status 502, no bytes, `detail` of at most 140 characters) when bytes it read fail the check their content is named by, and `mount` gains the
  problem `unverifiable` for the same at the root. The browser tells the person the source sent what fails its check, never serves the bytes, and never reads the failure as a refusal.
- An integration that leaves them all out answers as before. A read it is given a form for is answered with no entry, which the browser takes to be a source that cannot list folders.

## Why no existing field was enough

A folder's listing came back as an HTML page made for people, so the entries of a folder, and whether a path is a folder at all, could only be had by parsing a page the integration wrote;
and a `read` that was given a form it does not know returns bytes. A tampered block came back as `refused` (a `mount` problem that means the integration will not load the address) or as a thrown
error the browser reads as `unavailable`; both say the source could not serve, and neither says the source lied, which the person and an app's code must be told apart.

A function of its own for each (`list`, `stat`) would have been simpler to read, but the official modules' list names every function of a code, and a provider built before a function was added is
refused whole for lacking it (`official-functions.test.ts`). An optional argument and optional fields of the answer break no provider.

## Consequences

- The IPFS reader answers a folder's entries and a path's size from verified blocks, so an app's code lists a folder through whichever row the person turned on.
- A third-party protocol that serves folders may answer the same way; one that does not is asked for nothing it cannot give.
- The browser takes the entries as the integration's word, bounded (1000 entries, 1024 characters a name), as it takes any other answer of a row; it hashes nothing of them.
- A page load through a row that says `listing` is served as the listing of a folder is: whole, with no range and a policy that forbids script and loads.
- Catalogue rows `protocol-row-lists-a-folder` and `protocol-row-says-its-bytes-fail-their-check`.
