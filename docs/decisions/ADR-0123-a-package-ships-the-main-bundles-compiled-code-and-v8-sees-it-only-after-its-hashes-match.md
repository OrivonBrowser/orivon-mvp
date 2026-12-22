# ADR-0123: A package ships the main bundle's compiled code, and V8 sees it only after its hashes match

- **Status:** accepted, provisional
- **Date:** 2026-12-22
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
A package carries V8's compiled form of `out/main/index.js`, made while it is packed by the Electron it ships, with the
SHA-256 of the source and of the data beside it. The start compiles with that data only when both hashes match, and in
every other case loads the bundle through Node's compile cache as before. The data holds the outer code only.

## Context
The main bundle is one large script. Node's compile cache (`compiled-code-cache/`) is keyed on the file's path, so the
first start of every build compiles it in full, and so does every start of a program whose path changes: an AppImage's
mount, a macOS app that Gatekeeper moved. Two facts about V8's cached data shape how it is loaded:

- V8 checks only the **length** of the source. Data made from another source of the same length is accepted, and the
  old code runs.
- The data has **no checksum**. Damaged data is sometimes accepted, and can end the process where no `catch` sees it.

## Alternatives considered
- **The cache folder alone.** Nothing new in the package or in the build, and it covers the chunks too. It does nothing
  for the first start of a build, or for a program whose path changes.
- **Data taken after a run**, which also holds the functions that ran. It could spare the compile of those functions
  later in the start. It needs a run of the bundle inside Electron's main process at build time, is larger, and loads
  the bundle no faster than the outer code alone.
- **The chunks as well.** Their compile would be spared too. Each needs its own data and hashes and a hook into Node's
  module loader, where the bundle needs one call in `start.ts`.

## Reasoning
The outer code of the one file that every start loads first gets the gain with a single module and no change to how
Node loads anything else.

## Consequences
- The bundle is loaded by `src/main/launch/shipped-code.ts`, which has to behave as `require` does.
- A start that uses the data does not turn Node's cache on, so the chunks and the modules loaded after it compile at
  each start.
- A package for another system or processor than the machine that packs it has no data. A macOS release packs both
  processors on one machine, so only that machine's has it.
- The data is inside `app.asar`, so it is trusted exactly as the code beside it is.
- V8 refuses the data under some `--js-flags`; that start compiles in full.

## Reversibility
- **Cost to reverse:** cheap: remove the `beforePack` hook and the loader's call.
- **What would make us revisit:** the chunks or functions compiled during a start showing as a cost in the start-up
  timings, or a V8 whose cached data checks its source and itself, which would make the hashes unnecessary.
