# ADR-0272: a shipped bundle's facts are carried apart from the bundle

- **Status:** accepted
- **Date:** 2026-12-21
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
The main build carries in its code what a start needs of a shipped bundle (its hash), and writes a payload longer than
one limit (`INLINE_LIMIT`, `scripts/build/bundles/embed-bundle-plugin.ts`) to a file beside the build, with the file's
path and digest in the code. The file is read when the bundle is first needed and checked against the digest before
anything of it is used; the files are then served under the hash the code carries.

## Context
A start reads and compiles the whole main chunk, and a registry row needs only the bundle's hash. A bundle of several
megabytes as JSON text in that chunk costs every start, whether or not it is ever used.

## Alternatives considered
- **Keep the bundle in the code and keep the parsed value.** It removes the repeated parse, not the reading of the text,
  and holds the bundle in memory for the whole run.
- **A folder of files, read as a pre-installed packet is.** A packet folder is what a profile takes a copy of, and is
  checked against the list of sites; an embedded bundle also holds its pin, so it is one payload, checked whole.

## Reasoning
The code keeps the integrity it had: what may be served is named there by digest and by hash.

## Consequences
The build output holds a file the code cannot run without, and a run has to say when it cannot use it.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** a code cache that makes a long literal free to load.
