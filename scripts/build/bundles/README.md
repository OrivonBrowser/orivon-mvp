# `scripts/build/bundles/`

The pieces `electron.vite.config.ts` pulls into a build: Vite plugins (`*-plugin.ts`), code bundled into a string
for another entry (`*-bundle.ts`), and the data they read. Tested in [`../tests/`](../tests/).

| File | Does |
|---|---|
| `ascii-output-plugin.ts` | Writes each character outside ASCII in the three builds' chunks as an escape, and fails the build if one is left: one such character makes V8 keep the whole script at two bytes a character, which loads more slowly at every start |
| `strict-in-page-plugin.ts` | Makes each function a preload hands to the main world strict there: its source text is all that travels, and Rollup drops a nested `'use strict'`. A function asks with `'strict in the page'` as its first statement |
| `licence-notices-plugin.ts` | Writes the licence text of every package the builds bundle into `out/THIRD-PARTY-NOTICES.txt` ([`packaging.md`](../../../docs/development/packaging.md) section Licence notices) |
| `licence-texts.ts` | The standard texts of the licences a package may declare without shipping the file; one that is missing fails the build |
| `privacy-notice-plugin.ts` | Gives the Settings page `docs/privacy/notice.md` as the module `virtual:privacy-notice` |
| `helios-chunk.ts` | Gives Helios the chunk the light client's clock correction tells it apart by, and fails the build when its glue is elsewhere |
| `chunk-check-worker-bundle.ts` | The verifier host's chunk check thread as one CommonJS string, so a thread starts from it inside `app.asar` |
