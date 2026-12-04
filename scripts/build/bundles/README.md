# `scripts/build/bundles/`

The pieces `electron.vite.config.ts` pulls into a build: Vite plugins (`*-plugin.ts`), code bundled into a string
for another entry (`*-bundle.ts`), and the data they read. Tested in [`../tests/`](../tests/).

| File | Does |
|---|---|
| `licence-notices-plugin.ts` | Writes the licence text of every package the builds bundle into `out/THIRD-PARTY-NOTICES.txt` ([`packaging.md`](../../../docs/development/packaging.md) section Licence notices) |
| `licence-texts.ts` | The standard texts of the licences a package may declare without shipping the file; one that is missing fails the build |
| `privacy-notice-plugin.ts` | Gives the Settings page `docs/privacy/notice.md` as the module `virtual:privacy-notice` |
| `chunk-check-worker-bundle.ts` | The verifier host's chunk check thread as one CommonJS string, so a thread starts from it inside `app.asar` |
| `agent-build-data.ts` | What the built-in AI agent's build worker is made from besides its own sources (the bundler's WebAssembly module gzipped, the curated set's files, the bundler's JavaScript with the two places that could reach a network cut out), read from `node_modules` and checked against the pins in `src/builtin-agent/build/` before a byte is embedded |
| `builtin-agent-bundle.ts` | The built-in AI agent's files, bundled from `src/builtin-agent/` into one file per page script and put together with its pages and manifest, pinned by `src/main/builtin-agent/assemble.ts` |
| `builtin-web3-bundle.ts` | The built-in `web3://` integration's files (its page script and EthStorage worker), run against the scheme file's offline vectors before they are pinned, so a page that does not answer them is not built |
| `builtin-nodes-bundle.ts` | The built-in Bitcoin node's and prices node's files (one page script each), put together as one bundle of two declarations and pinned by `src/packages/nodes/main/assemble.ts`; and the record of each, since a provider names each under its own declaration id |
| `builtin-thorchain-bundle.ts` | The built-in THORChain node's file (its page script), put together with its page and manifest and pinned by `src/packages/thorchain/main/assemble.ts` |
| `embed-bundle-plugin.ts` | Makes a shipped integration's files and pin when the main build starts and puts them into the one file of the browser's code that carries them (or only what `carried` picks of them); fails the build rather than ship the placeholder. Writes `shipped-integrations/<name>.json`, the id a provider is asked about that integration under (`shippedRecordFiles`: one record for each declaration a bundle carries), and runs `written` over the output folder once the build has written it |
| `page-script.ts` | Bundles one page script of a built-in integration into a single file with nothing to load beside it |
| `preinstalled-sites-bundle.ts` | The files of the sites a build pre-installs, read from `resources/preinstalled-sites/` as each site published it, checked against the hash and ids the list records, and reduced to the files the install reads; a build whose files differ from the list fails |
| `script-implementation.ts` | Runs the script of a built-in integration's hidden page at build time, with an `orivonIntegration` that only records what the page provides, so a call that reads nothing can be answered offline |
