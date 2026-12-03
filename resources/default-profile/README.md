# `resources/default-profile/`: what a new profile starts with

Read by [`src/main/default-profile/`](../../src/main/default-profile/), which says how it is used.

**`bundled-extensions.json`.** The extensions the packages of this build carry in their own files, each under the package and declaration that carry it and pinned to a release asset and its
sha256. `scripts/build/fetch-bundled-extensions.mjs` downloads each into `extensions/` (git ignores it), refuses
a file whose digest differs, checks its signature and unpacks it into a folder beside it, named after it without `.crx`
(`ublock-origin/`, for the first entry), with a record of the file it came from (`ublock-origin.bundled.json`). The package carries the
folder and the record, not the `.crx`, and the browser loads the extension from the folder where it is
(`src/main/extensions/bundled-folder.ts`). uBlock Origin 1.75.0 is signed by its developer's release key, so it has the
id that key gives, `fkgkibajhfbepljeaefdnfnegdcjomkh`, on every profile (the Chrome Web Store's copy has another id). A newer
release is a change to the entry's version, url and sha256; a profile whose entry still says the extension came with
Orivon takes the newer version at its next start, and one that has its own copy keeps it. Which of them a new profile adds, and whether each starts pinned to the toolbar, is the default profile's list (`default-extensions.json`, read by `src/main/default-profile/default-profile.ts`); an installed extension records the package, declaration and file that carry it, and the package's declaration (`src/packages/extensions/`) pins the same sha256, which `declaration.test.ts` keeps level.

**`site-engines.json`.** The four site shortcuts a new profile starts with (Wikipedia, YouTube, GitHub, OpenStreetMap): each an `id`, a `name`, the `keyword` typed before a query and a
`template` with `%s` once, in `{ version, engines }` as the engine store writes its own file. They are the person's engines to edit and remove, not integrations, and
`src/main/browsing/search-engine-store.ts` reads them once, when it creates the list of a profile that has none. A file that cannot be read starts the profile with none.

**`bookmark-icons/`.** Each bookmark's icon, 96 by 96 pixels, shown only to name the site it belongs to; the
marks belong to their owners.

| File | Source |
|---|---|
| `uniswap.png` | `https://cdn.app.uniswap.org/images/512x512_App_Icon.png` |
| `jamescarnley.png` | the site's `favicon.svg`, `ipfs://bafybeiahrsvfblmcdvurapna2mapbl774utjpfyg6bxe2cqpijxjcpzop4/favicon.svg` |
| `ensinterviews.png` | the site names no icon; the tile drawn for Orivon Explore (`apps/explore/site/icons/ensinterviews.png` in orivon-ports) |
| `web3compass.png` | `https://web3compass.net/48x48.svg`, its embedded image squared and scaled |
| `vitalik.png` | the site's `images/icon.png`, `ipfs://bafybeigqyo555suvqi3scc2izft3mozskktbtkzs2xghoe2rpxetxbbdiq/images/icon.png` |
