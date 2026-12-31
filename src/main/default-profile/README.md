# `src/main/default-profile/`: what a new profile starts with

**What lives here.** `default-profile.ts` describes a new profile's starting content and reads its files:
the five bookmarks of the bar (`DEFAULT_BOOKMARKS`, `defaultBookmarks`, their icons as `data:` URLs), the switch (`defaultProfileOn`),
whether a profile folder is new (`isNewProfile`) and where the files are (`defaultProfileDir`). `profile-start.ts`
decides once, at boot, whether this start begins from the default profile, and answers the stores. `site-permissions.ts` reads the sites that are given permissions with no question, at every start and for every profile. `default-profile-dir.ts` is that location for this run. The
files themselves are in [`../../../resources/default-profile/`](../../../resources/default-profile/).

**What it depends on.** [`../browsing/bookmark-types.ts`](../browsing/bookmark-types.ts) and [`../../contracts/`](../../contracts/) (types). Nothing
else in the application.

**What it must never import.** The stores it seeds ([`../browsing/bookmarks.ts`](../browsing/bookmarks.ts),
[`../extensions/`](../extensions/)): each store is handed a function that returns the content, and
this directory never reaches into one.

**Owner stream.** `shell`.

**Electron dependence.** `default-profile.ts`, `site-permissions.ts` and `profile-start.ts` are durable: they read files and take the paths and the
environment as arguments. Only `default-profile-dir.ts` is tied to Electron, for `app.isPackaged`.

## Design notes

**Only a profile Orivon has never run on is seeded.** At boot, before any store opens a file, `decideDefaultProfile`
checks the profile folder for `history.db` (every ordinary launch creates it), `bookmarks.json` and
`extensions/registry.json`; none of them means new. `settings.json` does not count, because it can be written
before the first run. The bookmark store and the extension subsystem ask `startsFromDefaultProfile()` instead of
looking at their own file, since a store's file is written only by its first change: an existing profile that never
bookmarked anything or never installed an extension is not new, and a damaged registry file still counts as a
file. A person who empties the bar is never given it back by a start. The browser extensions a new profile starts with are not
seeded here: they are carried by a package the build pre-installs (`../preinstalled/`, `../../packages/extensions/`), which a first start adds as it adds any site's integrations.

**The bar's addresses are written in the form the store keeps, so seeding waits for nothing.** The store keeps a bare origin with its closing `/` (`https://app.uniswap.org/`) and a `.eth` name's site at the origin it is served at (`https://vitalik.eth/`), and that form is accepted whatever the browser has added. The `ipfs://vitalik.eth` form is not: it is read as that name's site only once the IPFS package has claimed its scheme and `.eth` is routed, which come with adding packages the bar does not need; until then it reads as the scheme's endpoint (`https://ipfs.<suffix>/vitalik.eth/`), not the name's own origin. `bookmarks-first-launch.test.ts` and `default-profile.test.ts` claim no scheme and require every address as written to be the one the store keeps.

**`ORIVON_DEFAULT_PROFILE=off` skips the bar, the extensions and the permissions given to sites.** The end-to-end suite sets it so a spec starts from a
blank profile; `npm run dev` leaves it on. Off, the bookmark store is handed no seed and the first start of the profile adds no extension that a package the build pre-installs carries: the install
subsystem reads `defaultProfileOn` and tells the pre-install (`../preinstalled/run.ts`, `withExtensions`), which leaves out each integration whose manifest
declaration is an extension and adds the rest of the package as it does with the switch on. A package that lists nothing else is not tried and nothing is written down about it, so a start with the switch on
adds it. Unlike the bar, which only a profile Orivon has never run on gets, the extensions follow the switch alone: a profile that holds the copy an earlier start loaded unpacked has it taken over by the first start with
the switch on, and one whose person removed an extension is not given it back. The setting defaults (Web3 Score provider, Extensions button) are not behind the switch: they are schema defaults, not seeds.

**A missing extension file fails the build, and is fetched first.** [`scripts/build/fetch-bundled-extensions.mjs`](../../../scripts/build/fetch-bundled-extensions.mjs) fetches
each pinned `.crx` into this folder (the package that carries it reads it as a file of its site) and unpacks it beside it; the build scripts run it before they build. The unpacked folder is read
only by a profile an earlier Orivon started: its copy is loaded from there until the first start of this release takes it over as the package's own, and nothing reads the folder after.
