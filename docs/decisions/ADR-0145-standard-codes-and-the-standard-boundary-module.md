# ADR-0145: Standard codes and the Standard boundary module

- **Status:** accepted
- **Date:** 2026-10-22
- **Type:** product / architecture
- **Decided by:** owner

## Decision

A **standard code** is `NAME_MAJOR_MINOR`, then an optional `_PROFILE`, then an optional `@definer`. A **Standard
boundary module** defines one code and is one JSON format, `orivon-standard/1`, read by one validator
(`src/standards/`).

- **Grammar and versions.** A new MINOR only adds functions; MAJOR 0 is provisional, so a provider serves it only at the
  MINOR asked. A profile is a code with fewer functions; a full code serves its profiles.
- **Governance.** A bare code is defined only from Orivon's registry. `CODE@definer` only from an installer whose https
  origin is the definer. A code reaches `_1_0` only when a second, independent integration implements it.
- **One format, two flags.** `browserOnly` (only internal principals use it; a site's ask is treated as an unknown code)
  and `coreAnswered` (the core answers it; no integration may provide it) are fields of the module and of a group,
  defined once in the format before any module is hashed.
- **Floors.** Risk is the module's, raised to the floor of its section and never lowered. A function that reaches an
  Account, and every call of the account and payments sections, is confirmed on every call.
- **Decoders.** A builtin decoder ships in the browser. A WebAssembly decoder is pinned by hash, imports nothing, has no
  network or storage and a time limit, carries vectors, and never runs third-party code in the main process. It runs in
  a utility process of its own, the decoder host, one worker thread per decode: a memory that declares a maximum of at
  most 256 pages (read from the file's sections before it is compiled), a 250 ms deadline after which the worker is
  terminated, and output cut to 8 lines of 200 characters (a cut line ends in `...`; each run of white space is one space), a character
  that draws as nothing or as a blank written out as `\u{...}`. The host is forked on the first decode, restarts on a backoff after a crash and exits after two minutes
  without one. A core-answered module or group carries no WebAssembly decoder.
- **Conformance** is checked at install, and the Web3 Score judges what tests cannot.

## Context

Sites ask for codes, so the code and the document that defines it are what everything else hangs on. The module is
data the core enforces, which is why hostile or careless definitions must be refused by the format itself rather than
by every reader.

## Alternatives considered

- **Several formats, one per code kind.** Rejected: a flag defined twice is two answers to whether a site may ask.
- **A module that can lower a floor.** Rejected: a hostile definition could weaken safety for every site that used it.
- **Third-party decoders in the main process.** Rejected: it is third-party code in the most trusted place.
- **A worker thread in the main process.** Rejected: a decoder that exhausts memory or crashes the runtime would end the
  browser; a utility process ends alone.

## Reasoning

One format with names closed by pattern, sizes closed by bounds and flags defined once leaves the broker checking
data, not trusting authors. The core cannot detect a function that only passes data through; review and conformance
are the defence, and Orivon's own modules define none.

## Consequences

- Every module is validated before it is hashed, installed or shown.
- Prototype pollution through a name is closed by the pattern and the reserved list here, and checked again where a
  handle is built.
- `src/standards/` is durable and imports only `src/contracts/` and `src/broker/policy/`.

## Reversibility

- **Cost to reverse:** expensive once modules are published and hashed; the format version is the way out.
- **What would make us revisit:** a standard that cannot be described by named functions with bounded types.
