# `src/main/web3site-data/`: acting on what a Web3site keeps on this computer

**What lives here.** The actions of the panel of a row in Settings, Web3sites, that touch a site's data.
`site-files.ts` names the folder `orivon.fs` confines the site to (`filesFolderFor`), says whether it exists
(`filesFolderState`) and makes it through the broker's own file system (`ensureFilesFolder`), so a folder in the older
layout is moved first. `site-busy.ts` says what keeps a site in use (`busy`: `open` for a page of it, shown or in a sleeping tab, `copying` for a
copy of its storage, `background` for a worker alone, or none; the web contents of an integration's host are never a page of the site, so one that runs for it in the background leaves it not busy). `delete-site-data.ts` runs an ordered list of named
steps behind a list of refusals. `site-archive.ts` is the pure half of an export (the format name, the manifest and its reader, the rules for entry names),
`site-archive-runner.ts` reads a site's files folder and writes the zip, and `export-site.ts` runs one export from injected
dependencies. `import-folder.ts` lists a folder to import and copies it, `files-swap.ts` replaces the files folder in two renames,
`site-archive-reader.ts` opens and proves an export before anything changes, `import-questions.ts` words the questions, and
`import-site.ts` runs one import (the choice, a folder or an export) from injected dependencies.
`integration-steps.ts` builds the steps of a Delete that take the ticked integrations away and spare the rest, over injected dependencies
(for a site that holds a row of `installed.json` this build cannot read, which every site does while a row names no site, it names no library, lets go of
no shared copy, spares the files and wallet choices of the principals the row names, and when it names none forgets the site's own wallet choices and
none of its integrations'; `sparedNoter` notes it once for the report; for records of `grants.json` and rows of `installed.json` this build cannot read it adds a first step,
`keptRecords`, which sets them aside as the Health view does when the person left the row ticked, and spares them otherwise; with the row ticked it names the
libraries the site added, since setting the rows aside frees the site, and the release it owes is written down before the rows go),
and `delete-plan.ts` is the order every step of a Delete runs in (`deleteStepsOf`, over a record that names each step, so one cannot be left
out or moved without a test failing) with the step that forgets where the site was chosen to take links.
`web3site-data-domain.ts` is the `web3siteData` channel of the Settings page
(`status`, `openFolder`, `export`, `import`, `openSite`, `delete`), and `web3site-data-runner.ts` builds the lists on the real machine.

**Tied to Electron**, except `site-files.ts`, `site-busy.ts`, `delete-site-data.ts`, `delete-plan.ts`, `integration-steps.ts`, `web3site-data-domain.ts`, `site-deleted-hook.ts`, `site-archive.ts`, `site-archive-runner.ts`, `site-archive-reader.ts`, `export-site.ts`, `import-folder.ts`, `files-swap.ts`, `import-questions.ts` and `import-site.ts`, which
take every dependency as a parameter and run under plain vitest. The runner is the only file that imports `electron`.
Owner stream: `shell`.

**What it depends on.** `electron` (the runner only), [`../site-storage/`](../site-storage/) (the session a site's
storage is in, whether a hidden copy of it is open, and the copy an export carries), [`../permissions/apps-domain.ts`](../permissions/apps-domain.ts)
(`originOf`, the check every domain makes of an origin), [`../route/`](../route/), [`../site-settings/`](../site-settings/), [`../wallet/`](../wallet/) (`walletServices()`, the runner only), [`../verifier/`](../verifier/) (`loadChoices()`, `principalsKeepingFor` and `forgetCodeFiles`, the runner only), [`../integrations/`](../integrations/) (`installedFrom`, `providedBy`, `librariesOf`, `extensionsCarriedFrom` and the removal `ctx.integrationInstall` carries), [`../libraries/`](../libraries/README.md) (`LibraryStore.forgetSite`, which rejects with `NoRoomToProtect` when the list of shared copies has no room to record a Delete, and the sentence the step tells then), [`../newtab/`](../newtab/) (`restoreListGrant`), [`../install/`](../install/) (`site-extensions.ts`, which lists the extensions a site's declarations installed, the runner only), [`../extensions/`](../extensions/) (the removal `ctx.extensions` carries, the runner only),
[`../../broker/`](../../broker/) (the origin hash, the file system adapter, the principal and standard-code parsers and the `orivon.use` plan and grant types) and [`../../loader/`](../../loader/) (the pin, and
`forgetServingFor`), [`../extensions/unpack-runner.ts`](../extensions/unpack-runner.ts) (the bounds and the entry check an archive passes), [`../permissions/app-switches.ts`](../permissions/app-switches.ts) (the path a permission is switched on through), [`../consent/`](../consent/) (`code-grant-words.ts`, the words and risk of a code row, `risk-scale.ts`, the type of the softening facts, and `code-grant-facts.ts` in the runner) and `adm-zip`.

**What it must never import.** [`src/renderer/`](../../renderer/) code.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
