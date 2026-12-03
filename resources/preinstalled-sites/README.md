# `resources/preinstalled-sites/`: the files of the sites this build adds at a profile's first start

**What lives here.** One folder for each site `src/main/preinstalled/sites.ts` lists, holding the files as the site published them (its
`.well-known/orivon.json` and every file the manifest lists, and `.well-known/orivon-ddoc.json` when the site publishes one). The main build reads
a folder, fails when its files do not hash to the list's `bundleHash` or a listed id is not declared in its manifest, and embeds the files the
install reads in the browser's own code (`scripts/build/bundles/preinstalled-sites-bundle.ts`). Nothing here is read at run time or copied into a package.

A folder is replaced whole to move a site to a version the build vouches for: the files, then the list's `bundleHash` and `publisher`.
[`SOURCE.md`](SOURCE.md) names, for each folder, the site, its version, where its files come from, their hash and their licences, and how to replace the folder.

**What it depends on.** Nothing: it holds data.

**What a folder must never contain.** Code of ours, or a file the site did not publish; `SOURCE.md` sits beside the folders for that reason.
