# `scripts/build/bundles/`

The pieces `electron.vite.config.ts` pulls into a build: Vite plugins (`*-plugin.ts`), code bundled into a string
for another entry (`*-bundle.ts`), and the data they read. Tested in [`../tests/`](../tests/).

| File | Does |
|---|---|
| `ascii-output-plugin.ts` | Writes each character outside ASCII in the three builds' chunks as an escape, and fails the build if one is left: one such character makes V8 keep the whole script at two bytes a character, which loads more slowly at every start |
| `strict-in-page-plugin.ts` | Makes each function a preload hands to the main world strict there: its source text is all that travels, and Rollup drops a nested `'use strict'`. A function asks with `'strict in the page'` as its first statement |
| `licence-notices-plugin.ts` | Writes the licence text of every package the builds bundle into `out/THIRD-PARTY-NOTICES.txt` ([`packaging.md`](../../../docs/development/packaging.md) section Licence notices) |
| `carried-program-notices.ts` | The notices of the programs the build carries as files (NymVPN): licence, source address and licence text (`gpl-3.0.txt`), added to the same file |
| `licence-texts.ts` | The standard texts of the licences a package may declare without shipping the file; one that is missing fails the build |
| `privacy-notice-plugin.ts` | Gives the Settings page `docs/privacy/notice.md` as the module `virtual:privacy-notice` |
| `agent-build-data.ts` | What the AI agent's build worker is made from besides its own sources (the bundler's WebAssembly module gzipped, the curated set's files, the bundler's JavaScript with the two places that could reach a network cut out), read from `node_modules` and checked against the pins in `src/packages/agent/integration/build/` before a byte is embedded |
| `embed-bundle-plugin.ts` | Makes a payload when the main build starts and puts it into the one file of the browser's code that carries it (or only what `carried` picks of it); a payload longer than `INLINE_LIMIT` goes to `embedded/<name>.json` beside the build instead, and the code holds its path and digest; fails the build rather than ship a placeholder. Names the record written beside the build for each shipped integration (`shippedRecord`), and runs `written` over the output folder once the build has written it |
| `page-script.ts` | Bundles one page script of a built-in integration into a single file with nothing to load beside it |
| `preinstalled-sites-bundle.ts` | The files of the sites a build pre-installs, read from `resources/preinstalled-sites/` as each site published it, checked against the hash and ids the list records, and reduced to the files the install reads; a build whose files differ from the list fails |
| `script-implementation.ts` | Runs the script of a hidden page offline, with an `orivonIntegration` that only records what the page provides, so a call that reads nothing can be answered: the unit tests run a packet's page script against its scheme's vectors with it |
| `helios-chunk.ts` | Fails the build when the light client's clock correction could not reach a copy of Helios: the glue through which it reads the time, in the Helios package's page script or in a main chunk, has a frame `HELIOS_FRAME` does not match |
| `helios-wasm-plugin.ts` | Builds a page script's copy of `@a16z/helios` from the package's source and glue, so the script holds no base64 copy of the WebAssembly; the page compiles the file the packet carries |
