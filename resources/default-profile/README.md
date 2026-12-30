# `resources/default-profile/`: what a new profile starts with

Read by [`src/main/default-profile/`](../../src/main/default-profile/), which says how it is used.

**`bundled-extensions.json`.** The extensions the packages of this build carry in their own files, each under the package and declaration that carry it and pinned to a release asset and its
sha256. `scripts/build/fetch-bundled-extensions.mjs` downloads each into `extensions/` (git ignores it), refuses
a file whose digest differs, checks its signature and unpacks it into a folder beside it, named after it without `.crx`
(`ublock-origin/`, for the first entry), with a record of the file it came from (`ublock-origin.bundled.json`). The `.crx` is a file of the package's packet (`src/packages/extensions/packet.ts`),
which the build reads from here and refuses to build without. The unpacked folder serves only a profile that already holds the extension loaded in place from it
(`src/main/extensions/bundled-folder.ts`): the first start takes that copy over as the packet's site's, and a new profile never reads the folder. uBlock Origin 1.75.0 is signed by its developer's release key, so it has the
id that key gives, `fkgkibajhfbepljeaefdnfnegdcjomkh`, on every profile (the Chrome Web Store's copy has another id). A newer
release is a change to the entry's version, url and sha256; a profile whose entry still says the extension came with
Orivon takes the newer version at its next start, and one that has its own copy keeps it. The package's declaration (`src/packages/extensions/`) pins the same sha256, which `declaration.test.ts` keeps level.
`readyWhenListening` marks a content blocker: it names the `webRequest` event whose listener the extension registers
once it has read its lists, and until then the parts of a web page wait (`src/main/extensions/first-page-hold.ts`). Its
own fetches of newer lists wait for the first page to be whole (`src/main/extensions/list-fetch-hold.ts`).
For uBlock Origin that is `onResponseStarted`, which only its own start registers: check it again when the version moves.

**`site-engines.json`.** The four site shortcuts a new profile starts with (Wikipedia, YouTube, GitHub, OpenStreetMap): each an `id`, a `name`, the `keyword` typed before a query and a
`template` with `%s` once, in `{ version, engines }` as the engine store writes its own file. They are the person's engines to edit and remove, not integrations, and
`src/main/browsing/search-engine-store.ts` reads them once, when it creates the list of a profile that has none. A file that cannot be read starts the profile with none.

**`site-permissions.json`.** The sites that are given permissions with no question, in `{ version, sites }`: each an `address`, the `capabilities` as the site's own manifest writes them, and
under `standards` the groups of each code it may use. Unlike the rest of this folder it is not only for a new profile: it is read at every start
(`src/main/default-profile/site-permissions.ts`), and `src/main/consent/given-sites.ts` answers the questions from it. A permission the site starts to use goes here as well as in its
manifest, or the person is asked. A file that cannot be read gives nothing.

**`bookmark-icons/`.** Each bookmark's icon, 96 by 96 pixels, shown only to name the site it belongs to; the
marks belong to their owners.

| File | Source |
|---|---|
| `uniswap.png` | `https://cdn.app.uniswap.org/images/512x512_App_Icon.png` |
| `jamescarnley.png` | the site's `favicon.svg`, `ipfs://bafybeiahrsvfblmcdvurapna2mapbl774utjpfyg6bxe2cqpijxjcpzop4/favicon.svg` |
| `ensinterviews.png` | the site names no icon; the tile drawn for Orivon Explore (`apps/explore/site/icons/ensinterviews.png` in orivon-ports) |
| `web3compass.png` | `https://web3compass.net/48x48.svg`, its embedded image squared and scaled |
| `vitalik.png` | the site's `images/icon.png`, `ipfs://bafybeigqyo555suvqi3scc2izft3mozskktbtkzs2xghoe2rpxetxbbdiq/images/icon.png` |
