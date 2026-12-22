# `scripts/build/bundles/`

The pieces `electron.vite.config.ts` pulls into a build: Vite plugins (`*-plugin.ts`), code bundled into a string
for another entry (`*-bundle.ts`), and the data they read. Tested in [`../tests/`](../tests/).

| File | Does |
|---|---|
| `licence-notices-plugin.ts` | Writes the licence text of every package the builds bundle into `out/THIRD-PARTY-NOTICES.txt` ([`packaging.md`](../../../docs/development/packaging.md) section Licence notices) |
| `licence-texts.ts` | The standard texts of the licences a package may declare without shipping the file; one that is missing fails the build |
| `privacy-notice-plugin.ts` | Gives the Settings page `docs/privacy/notice.md` as the module `virtual:privacy-notice` |
| `helios-chunk.ts` | Gives Helios the chunk the light client's clock correction tells it apart by, and fails the build when its glue is elsewhere |
| `chunk-check-worker-bundle.ts` | The verifier host's chunk check thread as one CommonJS string, so a thread starts from it inside `app.asar` |
