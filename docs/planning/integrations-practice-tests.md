# Integrations practice tests

A practice test is a check that a later tester runs through Playwright for what a change's unit
tests and e2e specs could not prove: a prompt that has to look right, a real network's timing, a
real node or device, two real integrations agreeing, a seal a hostile page might get through, a
step that was mocked because the real thing was not there yet. The author of a change writes the
entry while developing it, because only the author knows what needs one, and the entry goes in
the same commit as the change. Write every entry for a reader who has none of your context.

## Entry shape

````
PT-<package>-<n>  <title>
  Added:     <date>, <package id>, branch wip/int-<package id>
  Check:     what is being checked, in one sentence
  Why here:  why a unit test or e2e spec could not prove it
  Setup:     state, environment variables and fixtures the run needs
  Steps:     the actions, numbered
  Expected:  what is seen when it works
  Failure:   what is seen when it does not, and what it means
  Evidence:  the screenshot, log or file the run keeps
  Status:    open
````

## Rules

- **Ids.** `PT-<package>-<n>`, for example `PT-P1-07a-1` or `PT-S4-02a-3`. The package id makes an
  id unique without coordination between parallel builders; an id is never renumbered here.
- **The Added line** names the branch, because a commit hash cannot be known inside its own commit.
- **Status words.** `open`, `passed <commit> <date>`, `failed <commit> <date>: <what was seen>`,
  `obsolete: <why>`. An author never marks their own entry passed. A failed entry becomes a bug fix
  with a spec wherever one can be written. Nobody deletes an entry: a later change that makes one
  wrong fixes it in that change's own commit.
- **Where an entry goes.** Under the heading of the package that adds it, and nowhere else, so
  parallel appends merge cleanly. Add only what no unit test or e2e spec in the change covers; if
  a spec comes later, say so in the entry.

## How to run an entry

- Launch Electron only through `node scripts/run-headless.mjs` and
  `test/support/launch-electron.mjs`. Nothing may open a window, a tab, a notification or a sound
  on the owner's screen.
- Run every heavy command through the wrapper `CLAUDE.md` names in section Local quirks.
- The e2e launcher turns the light client and secure DNS off. An entry that needs real `.eth` or
  IPNS loads says so in Setup and sets `ORIVON_ETH_LIGHT_CLIENT=on` and `ORIVON_SECURE_DNS=on`.
- Docker devnets (anvil, bitcoind regtest with Esplora, Boltz regtest, the THORChain mock,
  Speculos) run through the same wrapper.
- Windows and macOS are checked from the public checkout with `node scripts/ci/cross-os.mjs` once
  the work is released.

## Entries

### P0-02 Mark ADR-0050 and ADR-0052 accepted, with a decision-log row

### P1-01 Contracts: orivon.site / OrivonSite alias of orivon.app

### P1-02 orivon.site in every page: preload surface, fail-closed fallback, catalogue row and

### P1-03 Wording 1: consent questions, first visit, setup sheets, trust and evidence words

````
PT-P1-03-1  The first-visit question of a real published Web3site fits its panel in both themes
  Added:     2026-10-23, P1-03, branch wip/int-P1-03
  Check:     The first question for a published port reads "This Web3site wants to:" and carries the keep-offline line and the first-prompt line, and fits the 440px panel without clipping in light and dark
  Why here:  The e2e and visual specs use a loopback fixture with a short manifest; a real port declares many capabilities with long rows, and only the real lines show whether the two added lines clip
  Setup:     A test build. ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on. A fresh profile, once per theme. The address webtorrent.orivonstack.eth
  Steps:     1. Launch headless with a fresh profile in the light theme. 2. Type webtorrent.orivonstack.eth in the address bar and wait for the question to arm. 3. Read the message, the detail and the rows, and screenshot the panel. 4. Repeat in the dark theme with another fresh profile
  Expected:  The message is "This Web3site wants to:". The detail holds the claimed name, "If you allow anything, Orivon keeps it offline: its checked files stay on this computer." and, as the last line of the detail, "This Web3site needs more than a web page may have, so it asks you once.". Every line and both buttons sit inside the panel, nothing is cut or scrolled, in both themes
  Failure:   A line is cut or the panel scrolls: the added lines need room the panel does not give, and its height budget needs a look. The word "app" in the message or detail: a wording copy was missed
  Evidence:  One screenshot of the panel per theme
  Status:    open
````

### P1-04 Wording 2: renderer pages, site info popover, tunnels and private-window words

````
PT-P1-04-1  With Nym really running, the Tunnels pages say "site" everywhere and still tell a site kept offline from a website
  Added:     2026-10-23, P1-04, branch wip/int-P1-04
  Check:     Settings, Tunnels and the tunnel page of a routed site kept offline read "site" in every sentence, and the one note that differs for a site kept offline says so
  Why here:  The e2e specs route through a stand-in for Nym; only the real tunnel shows the state words it composes (connecting, ready, an exit address) next to the new nouns
  Setup:     A test build with the real Nym tunnel (not the stand-in) and network access. A fresh profile. A published Web3site kept offline, for example webtorrent.orivonstack.eth, allowed once so it is kept offline, and one ordinary website
  Steps:     1. In Settings, Tunnels, switch Nym on and screenshot the page. 2. Open the key popover of the site kept offline, go to its tunnel page, switch Nym on and wait for "Nym tunnel ready". Screenshot. 3. Do the same on the ordinary website. 4. Back in Settings, Tunnels, screenshot the list of sites with their own tunnel setting
  Expected:  No sentence says "app" for a site. The page of the site kept offline reads "This site's traffic goes through Nym. Nym tunnel ready" and adds "This site is kept offline, so its updates are not checked while it goes through a tunnel."; the ordinary website has the first line and not the second. In the Tunnels settings list, the site kept offline sits under the heading "Kept offline" and reads "This site..." in its row
  Failure:   The word "app" for a site: a copy was missed. The updates note on the ordinary website, or missing on the site kept offline: the noun collapse hid a real difference
  Evidence:  Two screenshots of the tunnel pages and one of the Tunnels settings list
  Status:    open
````

### P1-05 Wording 3: shell prompts, broker and loader person-facing strings, networks

````
PT-P1-05-1  The shell prompts of a real Web3site read in the new words and fit their panels in both themes
  Added:     2026-10-23, P1-05, branch wip/int-P1-05
  Check:     The default-for-links question, the leaving-the-tunnel question, the USB device question, the developer tools question and the file picker text of a real kept-offline Web3site say "site" or "Web3site", never "app" for the site, and fit their panels
  Why here:  The e2e specs drive these questions from a short fixture; a real port's origin, name and device names are long, and only they show a clipped line or a stale "app"
  Setup:     A test build. A fresh profile, once per theme. A published Web3site that declares a protocol, a USB device, and a file picker, for example webtorrent.orivonstack.eth, allowed once so it is kept offline. A routed tunnel (Nym or a SOCKS5 proxy) set for that site
  Steps:     1. Open the site and trigger its "make default for magnet links" request, then read the question. 2. Click a link from the site to an ordinary website and read the leaving-the-tunnel question. 3. Connect a USB device the site asks for, or use the virtual HID container, and read the question. 4. Open developer tools on the site and read the question. 5. Open the site's file picker and read the dialog text. 6. Open the Available networks popup with Nym on and read the Nym card. 7. Repeat 1 to 4 in the dark theme with a fresh profile
  Expected:  "Open magnet links in this site from now on?" with "You can change this in Settings, under Web3sites."; "Your tunnel is on for this site. Open the page through your tunnel, or directly?"; "The site may use USB devices of this kind..." ending "under Web3sites."; "Anything typed into their console runs as this site..."; "This Web3site will be able to read, change and delete everything in this folder...". The Nym card says "every site set to use the tunnel". Every line and button sits inside its panel in both themes
  Failure:   The word "app" for the site in any of them: a copy was missed. A clipped line: the new wording needs more room than the panel gives
  Evidence:  One screenshot per question per theme and one of the Nym card
  Status:    open
````

### P1-06a Web3sites list data in main: kept offline, icon, shown address, pinned-only sites

````
PT-P1-06a-1  A site kept offline with no grants has a card, with its shown address and remembered icon
  Added:     2026-10-23, P1-06a, branch wip/int-P1-06a
  Check:     In Settings, an app kept offline that holds no grant and remembers no refusal is still listed, and the list carries its kept version, its address as the address bar shows it and the icon history remembers
  Why here:  No spec pins an app and then removes every grant and refusal; a real pinned app, a real history database and the real Settings page have to agree
  Setup:     A profile with history on. An IPFS app kept offline (installed through its first visit), its tab visited once so history keeps its icon, then every permission switched off and its refusals cleared
  Steps:     1. Open Settings and the Apps section. 2. Read the card of the app. 3. In the Settings page, call the apps domain list and read the row of the app
  Expected:  The card exists and says the app has not asked for anything; the row has keptOffline with the pinned version, display equal to the address in the address bar, and icon equal to the tab's icon
  Failure:   No card: the pinned origin was not read from disk. icon null although the tab showed one: the icon was looked up under another host than history keeps it under
  Evidence:  A screenshot of the card and the row as JSON
  Status:    open
````

### P1-06b Settings 'Web3sites' renderer: grouped expandable rows, and every spec off the old cards

````
PT-P1-06b-1  A real Web3site kept offline shows its remembered icon, its manifest name and its kept version in Kept offline
  Added:     2026-10-26, P1-06b, branch wip/int-P1-06b
  Check:     In Settings, Web3sites, a published Web3site that is kept offline sits in the Kept offline list with the icon the tab showed, the name its manifest gives, the address as the address bar shows it and the version it was kept at
  Why here:  The e2e fixtures use loopback apps with no favicon and no kept bundle; only a real published site, a real history database and a real kept bundle show whether the icon, the name and the shown address agree with what the person saw in the tab
  Setup:     A test build with network access and history on. A fresh profile. A published Web3site with a manifest name and a favicon, for example webtorrent.orivonstack.eth, opened once and allowed on its first visit so it is kept offline, then given one permission
  Steps:     1. Open the site in a tab and note its icon and the address bar text. 2. Open orivon://settings/apps. 3. Screenshot the Kept offline list closed, then open the row and screenshot it again. 4. Switch the permission off in the panel and screenshot. 5. Press Tab from the list heading and use Enter and Space on the toggle
  Expected:  One row in Kept offline with the tab's icon, the manifest name over the address as the address bar shows it, "1 permission · Version <v>" (then "No permissions · Version <v>" after step 4), and an open panel with the permissions, the tunnel row, a "Keeps ... of files" line and "Kept offline since <date>, version <v>." The row stays open when the switch is moved and when the site grants something from another tab. Tab reaches each toggle and Enter and Space open and close it
  Failure:   A letter mark although the tab had an icon: the icon was looked up under another address than history keeps it under. The address instead of the name: the kept manifest was not read. A row closing on a redraw: the open set is not kept
  Evidence:  Four screenshots and the address bar text
  Status:    open
````

````
PT-P1-06b-2  The Web3sites rows hold at a narrow window and with a long name and a long address
  Added:     2026-10-26, P1-06b, branch wip/int-P1-06b
  Check:     At a window narrower than 760 pixels, and with a site whose name and address are very long, the rows keep their icon and chevron, ellipsise the text and wrap the panel without a horizontal scrollbar
  Why here:  The visual specs draw the section at one width with short names; the audit reports overlaps but not that a long real address is still readable
  Setup:     A test build. A profile with three Web3sites in Using permissions, one named with 80 characters, one at an address of 60 characters, one with no name, one kept offline at a version of 200 characters (a valid semver with a long prerelease part)
  Steps:     1. Open orivon://settings/apps at the default width and screenshot. 2. Narrow the window below 760 pixels and screenshot with one row open
  Expected:  Names and addresses end in an ellipsis, the summary and chevron stay on the row, the panel has no horizontal scroll, and the unnamed site shows its address as its name. The long version is clipped with an ellipsis (its full text in the tooltip) and the site's name and domain stay readable beside it
  Failure:   A horizontal scrollbar or the summary overlapping the name: a flex child is missing min-width: 0. The name and domain squeezed to nothing by the version: the summary does not give way
  Evidence:  Two screenshots
  Status:    open
````

### P1-06c Web3sites: dedicated e2e spec and visual spec

````
PT-P1-06c-1  Twenty real Web3sites kept offline line up, show a mark where history has no icon, and stay open while a switch is moved
  Added:     2026-10-26, P1-06c, branch wip/int-P1-06c
  Check:     A profile with 20 or more real Web3sites kept offline, some with an icon in history and some without, opens orivon://settings/apps: the rows align, a letter mark fills each missing icon, and five rows opened in a row stay open while a permission is switched
  Why here:  The specs keep two to four short fixture sites with no icon in history; only a real profile has names and versions of every length, icons of every shape, and a list long enough to scroll
  Setup:     A test build with network access. A profile that has kept 20 or more real Web3sites offline over time, with history on, some of whose tabs showed an icon
  Steps:     1. Open orivon://settings/apps. 2. Scroll the Kept offline list top to bottom and screenshot it. 3. Open five rows. 4. Switch a permission off and on in one of them. 5. Scroll a recording from the first row to the last
  Expected:  Every row has an icon or a coloured letter mark of the same size, the name over the address in the same columns, and the summary against the right edge; long names and versions are cut with an ellipsis and never push the chevron out. The five rows stay open after step 4 and after the page is drawn again
  Failure:   Rows out of line: a mark or an icon sized by its content. An open row that closes: the open set is lost on a redraw. A page that scrolls sideways: a name or a summary took its content width
  Evidence:  A screenshot of the list and a scroll recording through Playwright
  Status:    open
````

### P1-07a Site storage reach: a hidden document of the site's own origin reads and writes its

````
PT-P1-07a-1  Content scripts of an ad blocker stay out of the hidden storage document
  Added:     2026-10-22, P1-07a, branch wip/int-P1-07a
  Check:     With uBlock Origin installed in the default profile, peek and poke on a site that uses permissions still work, and uBO's content scripts do not run in the hidden document, or change nothing it reads
  Why here:  The e2e launches a profile with no extension; a real extension's content scripts reaching a hidden document of the shared default session cannot be faked
  Setup:     A test build (npm run test:e2e builds one). uBlock Origin installed from the store into the default profile. The loopback fixture site of test/shell-pages/e2e-site-storage-reach.test.ts, granted through __orivonDevGrant, opened once so it stores its data
  Steps:     1. Open the fixture site in a tab and let it store its data, then close the tab. 2. Through app.evaluate call globalThis.__orivonDevSiteStorage.peek(origin, { db: 'sitedb', store: 'items', key: 'r1' }). 3. Call poke(origin, { key: 'k2', value: 'v2' }). 4. Open uBO's logger and read its entries while step 2 and 3 run
  Expected:  peek returns selfOrigin equal to the origin, the local storage key k, the database sitedb and the cookie name sc; poke is read back by the reopened site; the logger shows no request or cosmetic filtering attributed to the hidden document
  Failure:   peek or poke throws or returns an empty result: an extension reaches the hidden document and the shared-session approach needs the fallback in src/main/site-storage/README.md. A logger entry for the hidden document: its isolated world is not isolated enough from content scripts
  Evidence:  The peek output and a screenshot of uBO's logger
  Status:    open
````

````
PT-P1-07a-2  The storage reach spec passes on Windows and macOS
  Added:     2026-10-22, P1-07a, branch wip/int-P1-07a
  Check:     test/shell-pages/e2e-site-storage-reach.test.ts passes on the Windows and macOS runners
  Why here:  Offscreen rendering, partitions and data-URL base origins are measured on Linux only; the other systems run from the released branch
  Setup:     The work released into the public checkout, then node scripts/ci/cross-os.mjs from there
  Steps:     1. Run node scripts/ci/cross-os.mjs for the branch. 2. Read the JSON results for the spec on each system
  Expected:  Both phases (shared default session, own partition) pass on both systems
  Failure:   A phase fails on one system: the hidden document does not reach the site's storage there, and the fallback in src/main/site-storage/README.md applies on that system
  Evidence:  The JSON results the script brings back
  Status:    open
````

### P1-07b Site storage codec and IndexedDB agent: self-contained, serialisable, unit-tested with

````
PT-P1-07b-1  The agent and the codec run from their source inside the real hidden document, on a real site's data
  Added:     2026-10-23, P1-07b, branch wip/int-P1-07b
  Check:     storageAgentSource() evaluated in the hidden document of a site that holds a Blob, a Date, a Map, a typed array and a cycle in IndexedDB reads that data back through inventory and readStore, and a store written back reads equal
  Why here:  The unit tests run the source in a Node context with fake-indexeddb; Chromium's isolated world, its real structured clone and its real IndexedDB (including a Blob stored as a file) are what the document uses, and the bundler may rewrite the function's source
  Setup:     A test build. The loopback fixture site of test/shell-pages/e2e-site-storage-reach.test.ts, granted through __orivonDevGrant, with a page script that stores one record of each type listed above in a database named sitedb
  Steps:     1. Open the storage document for the fixture origin (openStorageDocument). 2. run(storageAgentSource()). 3. run the agent's inventory(), then readStore('sitedb', 'items', null, 100000), then clear(), createDatabases(<the inventory>), writeStore(<the pairs>), and readStore again
  Expected:  inventory lists sitedb with its store and count; the two readStore results are equal as JSON; no pair is skipped; after the rewrite the fixture site, reopened, reads the Blob text, the Date and the Map as it stored them
  Failure:   A ReferenceError from run(): the built source has a free variable (the bundler hoisted a helper). A Blob that reads empty: the page was cut before the asynchronous read finished. Unequal reads: a type the codec does not carry is in use
  Evidence:  The JSON of both readStore results and the page's own read-back
  Status:    open
````

### P1-07c Site storage export/import: format, runner, round-trip e2e, ADR and the format document

````
PT-P1-07c-1  A real Element port's storage (IndexedDB over 50 MB) exports and imports, and it reopens signed in
  Added:     2026-10-26, P1-07c, branch wip/int-P1-07c
  Check:     exportSiteStorage and importSiteStorage carry the browser storage of a real, signed-in Element port onto a fresh profile, and Element opens signed in without asking for the password or the recovery key
  Why here:  The e2e uses a generated site; only a real client holds IndexedDB of tens of megabytes (encrypted keys, a sync cache, Blobs) and keeps its session in local storage and a cookie, and only its reopening shows the copy is whole
  Setup:     A test build. The Element port from the ports checkout, run and signed in on a profile (run it until its IndexedDB is over 50 MB), then its tab closed. A second, fresh profile with the same port installed and never opened. A scratch folder
  Steps:     1. On the first profile call globalThis.__orivonDevSiteStorage.export(origin, folder) through app.evaluate, and record the time and process.memoryUsage() of the main process before, during (sample every 500 ms) and after, through app.evaluate. 2. Read storage/indexeddb/index.json and add up the page files. 3. On the second profile call import(origin, folder) with the same sampling. 4. Open the port in a tab on the second profile
  Expected:  Both calls answer ok; the page files are at most about 4.7 MiB each; the main process's rss peak stays within 300 MB of its start; the port opens signed in with its rooms listed and no verification prompt
  Failure:   A call that answers too-large or failed: read its detail. A memory peak far above one page: a page is held longer than one call. A sign-in screen: a cookie or a store did not cross, compare the index with the live database list
  Evidence:  The two results as JSON, the time and the memory peak of each call, a screenshot of the reopened port
  Status:    open
````

````
PT-P1-07c-2  The storage copy spec passes on Windows and macOS
  Added:     2026-10-26, P1-07c, branch wip/int-P1-07c
  Check:     test/shell-pages/e2e-site-storage.test.ts passes on the Windows and macOS runners
  Why here:  Cookie storage, offscreen documents, partitions and clearData are measured on Linux only, and the file names of a copy must be valid on every system
  Setup:     The work released into the public checkout, then node scripts/ci/cross-os.mjs from there
  Steps:     1. Run node scripts/ci/cross-os.mjs for the branch. 2. Read the JSON results for the spec on each system
  Expected:  Both phases (shared default session, own partition) pass on both systems, with the 10 MB store in at least three pages
  Failure:   A phase fails on one system: read which check. A cookies check failing alone means the session's domain filter lists cookies differently there
  Evidence:  The JSON results the script brings back
  Status:    open
````

### P1-08 Web3site data actions 1: Open folder and Delete

````
PT-P1-08-1  Open folder opens the system file manager at the site's files folder on Linux, Windows and macOS
  Added:     2026-10-26, P1-08, branch wip/int-P1-08
  Check:     The Open folder button of a site's panel opens the folder the site's own files are kept in, in Files on Linux, Explorer on Windows and Finder on macOS
  Why here:  The e2e replaces shell.openPath with a recorder and proves only the path handed to it; whether each system's file manager opens that path (separators, spaces, a profile on another drive) is the system's own
  Setup:     The work released into the public checkout, then node scripts/ci/cross-os.mjs from there, which runs Orivon from source on the Windows and macOS runners and brings screenshots back; a Linux run through scripts/run-headless.mjs. A site that holds an fs grant and has written one file (the loopback site of test/shell-pages/e2e-web3sites-delete.test.ts, granted through __orivonDevGrant)
  Steps:     1. Open orivon://settings/apps and open the site's row. 2. Press Open folder. 3. Screenshot the runner's screen
  Expected:  The system's file manager shows the folder app-data/<sha256 of the origin>/files of the profile, holding the file the site wrote; nothing appears on the owner's screen
  Failure:   An error dialog or a window on another folder: the path was handed over in a form the system does not accept. No window: openPath answered an error string, which the panel shows under the button
  Evidence:  The cross-os screenshot for each system
  Status:    open
````

````
PT-P1-08-2  Delete of a real port that registers a service worker leaves no worker and no storage
  Added:     2026-10-26, P1-08, branch wip/int-P1-08
  Check:     Pressing Delete twice on FreeTube right after closing its tab leaves no running service worker and no storage of its origin
  Why here:  The e2e uses a generated worker and shows the registration gone after the delete, but cannot show the running worker stopped: the harness attaches to workers, and an attached worker is never stopped as idle. A real port registers its own worker, caches and IndexedDB, and only a browser nobody is attached to shows the worker ends
  Setup:     A test build. The FreeTube port from the ports checkout, run once so it registers its worker and stores data, then its tab closed. Playwright attached to the main process
  Steps:     1. Close FreeTube's tab. 2. Through app.evaluate read session.defaultSession.serviceWorkers.getAllRunning() (or the port's partition) and open chrome://serviceworker-internals in a test tab to read the registrations. 3. Open orivon://settings/apps, open FreeTube's row and press Delete twice. 4. Read both again
  Expected:  Before step 3 the worker is listed; after it neither getAllRunning nor chrome://serviceworker-internals lists a worker for the origin, the row has left the list, and opening the port again asks the first-visit question
  Failure:   A worker still listed: the origin was not cleared in the session the worker lives in. Storage still read by the reopened port: a partition or profile session was missed by the delete
  Evidence:  The getAllRunning output before and after, and a screenshot of chrome://serviceworker-internals
  Status:    open
````

### P1-09 Web3site data actions 2: Export as one versioned archive

````
PT-P1-09-1  An export of a real ported app opens in each system's archive tool and lists its three parts
  Added:     2026-10-26, P1-09, branch wip/int-P1-09
  Check:     The zip that Export writes for a real ported app with history and subscriptions opens in the operating system's own archive tool on Linux, Windows and macOS, and lists orivon-export.json, files/ and storage/
  Why here:  The specs read the zip with adm-zip, which accepts what a system tool may refuse (non-ASCII names, entry flags, a name Windows cannot hold); only the three systems' own tools show whether a person can open the file they were given
  Setup:     A test build on each system. A real ported app (FreeTube) kept offline, used so that it holds history and subscriptions in IndexedDB and local storage and a few files in its folder, then every tab of it closed
  Steps:     1. Open Settings, Web3sites, open the row of the app and press Export. 2. Save to the Downloads folder under the proposed name. 3. Open the zip with the system's archive tool (the file manager on Linux, Explorer on Windows, Archive Utility on macOS). 4. Read the listing and open orivon-export.json
  Expected:  The zip opens without a warning and lists orivon-export.json, a files folder and a storage folder holding cookies.json, local-storage.json and indexeddb; the manifest names the app's address, a storage inventory with the history and subscriptions counted, its permissions and the offline copy's version
  Failure:   A tool that refuses the file or shows garbled names: an entry flag or name the writer should not produce. No storage folder: the site was still counted as open or running in the background when the tabs were closed
  Evidence:  The listing from each system (a screenshot of the tool) and the manifest text
  Status:    open
````

### P1-10a Web3site data actions 3: Import a plain files folder

````
PT-P1-10a-1  A folder copied from The Lounge's server install fills the port's files, and its user and networks are there after a reload
  Added:     2026-10-26, P1-10a, branch wip/int-P1-10a
  Check:     Import with Folder... and a copy of a real The Lounge home folder (config.js and users/<name>.json) restores the user and its networks in the ported app
  Why here:  The specs import a small made-up folder; only the real app shows that a real home folder's shape, sizes and file modes are accepted and that the app reads it
  Setup:     The Lounge ported to Orivon and run once so its row exists. A copy of a The Lounge server install's ~/.thelounge, taken while that server is stopped, in a folder named lounge-home. Do not use a Chromium-database app such as Element: its state is browser storage, which a folder import does not bring
  Steps:     1. Close every tab of the port. 2. Open Settings, Web3sites, open the port's row, press Import... and choose Folder... 3. Choose lounge-home and press Replace. 4. Open the port and reload it. 5. Sign in as the user from the copy
  Expected:  The status line reads "Imported N files (size) from lounge-home. Browser storage from another app is not imported." After the reload the user signs in and its networks and channels are listed
  Failure:   The status line names a link or a name the computer cannot keep: a real home folder holds something the walk refuses and the words must say which. Files import but the app starts empty: the app reads its folder from another place than the files folder, which is a port fault
  Evidence:  A screenshot of the status line and a screenshot of the app after the reload
  Status:    open

PT-P1-10a-2  On the Windows runner a folder with non-ASCII names and paths over 200 characters imports and the site reads every file
  Added:     2026-10-26, P1-10a, branch wip/int-P1-10a
  Check:     The swap's directory renames and the copy work on Windows with long paths and non-ASCII names, and the site reads each file through orivon.fs afterwards
  Why here:  Windows holds renames and long paths differently from Linux, and the specs run on Linux; only the Windows runner shows a refused rename or a path the copy cannot make
  Setup:     The cross-os runner on Windows. A folder holding a file named with accented and Japanese letters, and a chain of nested folders with a file at a path longer than 200 characters, under a site that declares fs
  Steps:     1. Close every tab of the site. 2. Press Import... in its row, choose Folder... and then the folder. 3. Answer Replace. 4. Open the site and read each file back through orivon.fs
  Expected:  The import reports every file, and the site reads each one with the bytes that were in the folder. No files.importing-* or files.replaced-* folder is left beside files
  Failure:   A status line of "Orivon could not import this folder": the copy or a rename failed on the long path or on a file held open, which the main log names. A leftover files.replaced-* folder means the old folder could not be removed after the swap
  Evidence:  The runner's log of the spec and a listing of the site's app-data folder
  Status:    open
````

### P1-10b Web3site data actions 4: Import an Orivon export

````
PT-P1-10b-1  An export made on Linux imports on Windows and macOS, and the site reads its IndexedDB back
  Added:     2026-10-26, P1-10b, branch wip/int-P1-10b
  Check:     An export written on Linux is accepted by the reader on Windows and macOS, its files and browser storage come back, and the site reads its IndexedDB
  Why here:  The specs write and read the archive on one system; only the other systems show a file name they cannot hold, a path separator that slips through, or a zip flag that their reader or file system treats differently
  Setup:     The cross-os runner on Windows and macOS. A zip made by Export on Linux for a site that wrote files with non-ASCII names, local storage, a cookie and an IndexedDB store, copied to each runner
  Steps:     1. On each system keep the same site (same address) and close every tab. 2. Press Import... in its row, choose Export file... and the zip. 3. Answer Replace and then Give. 4. Open the site and read its IndexedDB, local storage and cookie
  Expected:  The status line reads "Imported its files, browser storage and N permissions from <file>." and the site reads every value it wrote on Linux
  Failure:   "This export holds a name this computer cannot keep (...)": the exporter wrote a name the other system refuses, which belongs in the export and not the import. "This export is damaged": an entry flag or size the reader rejects on that system
  Evidence:  The runner's log of the steps and a screenshot of the status line on each system
  Status:    open

PT-P1-10b-2  A real FreeTube port: Export, Delete, Import with every permission given, and its subscriptions and history are back
  Added:     2026-10-26, P1-10b, branch wip/int-P1-10b
  Check:     A real ported app's browser storage and files round-trip through Export, Delete and Import
  Why here:  The specs use a fixture site; a real port keeps its subscriptions and history in IndexedDB and local storage in shapes the fixture does not have
  Setup:     The FreeTube port kept offline and used so that it holds subscriptions and a watch history; every tab of it closed
  Steps:     1. Export from its row and keep the zip. 2. Delete it from its row. 3. Open the port once so it is registered, and close its tab. 4. Press Import... in its row, choose Export file..., pick the zip, answer Replace and Give with every switch on. 5. Open the port and reload it
  Expected:  The subscriptions and history are listed as before the delete, and the permissions it had are held again
  Failure:   Subscriptions missing but files present: a storage shape the copy drops, which the status line names when the storage import fails. Permissions missing: the site was not opened once before the import (the status line says so)
  Evidence:  A screenshot of the app before the export and one after the reload
  Status:    open
````

### FX-05 Delete removes everything a site left: its IPFS keep partition and cached blocks, without signing sibling sites out

````
PT-FX-05-1  Deleting one site leaves a sibling site of the same registrable domain signed in, in a real Chromium session
  Added:     2026-10-27, FX-05, branch wip/int-FX-05
  Check:     After Delete of docs.example.test, the cookies of mail.example.test and of example.test are still in the shared session while those of docs.example.test are gone
  Why here:  The unit test models Electron's documented rule that clearing cookies filtered by origin takes the whole registrable domain with a fake session; only a real Chromium session shows what the shipped call does to a sibling's cookie
  Setup:     A test build with a host resolver rule mapping docs.example.test and mail.example.test to a loopback server; the server for docs.example.test serves a fixture app that holds the fs grant, so it has a row in Settings, Web3sites. Cookies set in the default session with session.cookies.set: host-only on docs.example.test, host-only on mail.example.test, and one with Domain=example.test
  Steps:     1. Open docs.example.test once so it is registered, then close its tab. 2. Set the three cookies. 3. In Settings, Web3sites, open its row and press Delete twice. 4. Read session.defaultSession.cookies.get({}) from the main process
  Expected:  The notice reads "Deleted ...: its files, browser storage, permissions and offline copy." The cookie of mail.example.test and the one with Domain=example.test are still there; the host-only cookie of docs.example.test is gone
  Failure:   The cookie of mail.example.test is gone: some clear still filters cookies by origin, and the person is signed out of sibling sites. The cookie of docs.example.test is still there: removeHostCookies missed it (check its hostOnly flag and path)
  Evidence:  The cookie list before step 3 and after step 4
  Status:    open

PT-FX-05-2  A site that pinned files in the real IPFS node finds none of them after Delete, and the node's pin count falls
  Added:     2026-10-27, FX-05, branch wip/int-FX-05
  Check:     After Delete, a site that is given the store group again lists no pins and cannot read back the files it kept, and the node holds none of its pins
  Why here:  The unit tests use a fake node; whether the real node lets go of a pin on DELETE /orivon/pin/<cid>, lists none afterwards, and answers nothing from the new partition name for blocks it still holds as cache, needs the real node and its store
  Setup:     The rebuilt IPFS node that advertises add,pin in x-orivon-node-features (ORIVON_ETH_LIGHT_CLIENT=on is not needed). A fixture Web3site granted the IPFS_0_1 store group through its code grant, which needs the asker that S1-14a wires. A fresh profile
  Steps:     1. From the site call add on 32 different one-byte blobs and pin each; call pins() and note 32. 2. Close its tab. 3. In Settings, Web3sites, press Delete twice. 4. Open the site again and give it the store group. 5. Call pins(), then get(cid) for each of the 32 cids with the network cut off
  Expected:  pins() answers an empty list, every get fails, and the node's own count of pins (its status page or database) is 0
  Failure:   pins() lists cids: the old partition is still named, or the unpin did not run (the log names "files kept through IPFS" when it failed). A get succeeds: the new name still reaches the old cache. A count above 0 with an empty list: a pin landed after the Delete, in the old partition
  Evidence:  The answers of steps 1 and 5 and the node's pin count before and after
  Status:    open
````

### P2-01 Keep a source fault through the protocol registry

### P2-02 Make room in the verifier server and the verifier subsystem

### P2-03 Widen the record model

### P2-04 The load order and the walk plan, with the one place the table is named

### P2-05 ENS text records at the proven block, shared record-value parsers, and multi-record

````
PT-P2-05-1  Real ENS text records are read in one proven call at one block
  Added:     2026-10-23, P2-05, branch wip/int-P2-05
  Check:     A test .eth name that carries content.ipfs, content.https and url on mainnet has all three read in one proven call at one block, and the site info names that block
  Why here:  The unit tests answer from a fake provider; only the real light client, the real Universal Resolver and a real name show the call is proven and that one block covers every record
  Setup:     A test build, with the light client on (pass ORIVON_ETH_LIGHT_CLIENT on to the launcher) and the network reachable. A .eth name the tester controls, with an IPFS contenthash and the text records content.ipfs, content.https and url set. No ORIVON_TEST_ETH_FIXTURES
  Steps:     1. Launch through node scripts/run-headless.mjs and wait for the light client to report synced. 2. Open the name. 3. Read the verifier host log for the name's resolution. 4. Open the site info for the page
  Expected:  The log shows one multicall for the name and no per-record fallback line; the three records come back with the same block number; the site info names that block
  Failure:   Two block numbers, or a fallback line: the records were not read together (see PT-P2-05-3 for the fallback's reason). A missing record: the value failed its parser, so compare it with the forms in src/protocols/ens/README.md
  Evidence:  The host log lines of the resolution and a screenshot of the site info
  Status:    open
````

````
PT-P2-05-2  An offchain (CCIP-Read) name with several content.* records loads within the 20-query budget and the mount deadline
  Added:     2026-10-23, P2-05, branch wip/int-P2-05
  Check:     A name whose resolver is offchain and which carries several content.* records resolves with at most 20 offchain queries, within the time a mount waits
  Why here:  The budget and the deadline are checked against fakes in unit tests; a real gateway's batch size and latency are not
  Setup:     A test build with the light client on and the network reachable. An offchain-resolved .eth name (a subname served by a CCIP-Read gateway) with content.ipfs, content.https and at least two more content.* records
  Steps:     1. Launch through node scripts/run-headless.mjs, wait for synced. 2. Open the name and time it. 3. Count the requests the host log shows going to the gateway for this name
  Expected:  The page loads in the time a mount waits; the gateway saw at most 20 queries; every content.* record is listed
  Failure:   An unavailable page with a message naming more than 20 offchain queries: the gateway batches more than the budget allows and the budget in resolver.ts is too small for this resolver. A timeout: the multicall is slower offchain than the records are worth, so read the log for the step that waited
  Evidence:  The host log lines with the query count, and the time to load
  Status:    open
````

````
PT-P2-05-3  The deployed Universal Resolver answers a multicall item by item
  Added:     2026-10-23, P2-05, branch wip/int-P2-05
  Check:     The Universal Resolver at 0xeeee...eeee answers resolveWithGateways with a multicall of the contenthash and the text keys, one entry per item, and a name never falls back to one call per key
  Why here:  The multicall form of the deployed contract was not checked when it was written; a fake resolver proves our reading of the answer, not the contract's
  Setup:     A test build with the light client on and the network reachable. Two names: one that carries a few records, one that carries none of the content.* keys
  Steps:     1. Launch through node scripts/run-headless.mjs, wait for synced. 2. Open each name. 3. Search the host log for "did not answer" lines
  Expected:  No such line for either name; the first name lists its records; the second lists only its contenthash, or nothing
  Failure:   A line "the Universal Resolver did not answer <name> as one multicall (<why>)": the contract answers differently from what resolver.ts reads. The reason in the line says whether it reverted or answered a list of the wrong length, and the fallback still loaded the name, but at nine times the proof work
  Evidence:  The host log lines
  Status:    open
````

### P2-06 The registry walks the records in the person's order

### P2-07 One setting for the load order, with the IPFS source migrated

````
PT-P2-07-1  A profile that chose public gateways loads from the gateways after the upgrade
  Added:     2026-10-26, P2-07, branch wip/int-P2-07
  Check:     A settings file written by the previous release with web3.ipfsSource set to gateways loads ipfs:// pages straight from the gateways, the Networks IPFS card reads Off, and Settings shows the gateways row On and the node row Off
  Why here:  The unit tests read a parsed file and the e2e specs start from the default order; only a real profile directory shows the migration end to end, through the store, the verifier host and both doors
  Setup:     A profile directory whose settings.json holds {"version":2,"values":{"web3.ipfsSource":"gateways"}}, a build that reaches the network, and an ipfs:// page that public gateways serve
  Steps:     1. Launch through node scripts/run-headless.mjs with that profile. 2. Open the ipfs:// page and note that no IPFS node process starts. 3. Open the Available networks popup. 4. Open Integrations, under Loading. 5. Switch the IPFS card on and off again, then read settings.json
  Expected:  The page loads from a gateway; the IPFS card reads Off with "ipfs:// pages load through public gateways"; the Loading view shows the IPFS node row Off and the Public gateways row On; after step 5 settings.json holds web3.loadOrder with ipfs-node:off and ipfs-gateways:on and no web3.ipfsSource
  Failure:   The page starts the node: the migration did not run, so look for web3.loadOrder after the first start. The key still in the file after step 5: the retired key is being written back, which would revert the choice at the next start once the order returns to the default
  Evidence:  The settings.json before and after, a screenshot of the card and of the Loading view
  Status:    open
````

### P2-08 A data source for https and http records

````
PT-P2-08-1  A real static site named by an https record loads, and DDOC is met when a tree anchors it
  Added:     2026-10-26, P2-08, branch wip/int-P2-08
  Check:     A name whose records name a real https static site loads through the record source with its files checked against a published hash tree, and the same site without the tree loads as unchecked
  Why here:  The unit tests answer from a fake fetch; only a real server shows the pinned dial of both rows, the compressed and chunked answers real hosts send, and how a real host redirects a folder to its slash form
  Setup:     A build that reaches the network, with the HTTPS row of Load sites from On (its default). A static site on a real host that publishes /.well-known/orivon-ddoc.json and /.well-known/orivon.json, and a name with an https record for it plus a ddoc record holding its bundle hash. The same name once more with no ddoc record
  Steps:     1. Launch through node scripts/run-headless.mjs. 2. Open the name and click through a folder link (a path with no trailing slash) and an image. 3. Read the site info. 4. Change one file on the host and reload. 5. Open the name without the ddoc record
  Expected:  Step 2 loads every file; step 3 says the files were checked against the site's hash tree; after step 4 the changed file is refused and the page reports the tree as failed; step 5 loads and the site info says nothing vouches for the bytes
  Failure:   A folder link that never loads: the host redirects /index.html to the folder, or the folder to its slash form, and the request went by name (Electron's net refuses a manual redirect), so the folder must be asked for at its own address. A download prompt for a page: the host sent a type outside the allowed list for a path with no extension. A mismatch on an unchanged file: the host compresses the answer and its bytes differ from what was hashed
  Evidence:  The site info screenshot for each case and the host log lines of the refused file
  Status:    open
````

### P2-09 Say which source loaded a page and what that proves; the Unprotected mark

````
PT-P2-09-1  The Unprotected mark reads clearly in the address bar and on the Web3 Score card, in both themes
  Added:     2026-10-26, P2-09, branch wip/int-P2-09
  Check:     A page loaded from an http record shows white-on-red "Unprotected" in the address pill and on the Level 1 row of the Web3 Score card, legible in light and dark, including under the pointer and with keyboard focus
  Why here:  The e2e spec proves the mark's colours on a loopback server and the visual spec records one state of the pill, but neither judges hover and keyboard focus or how the red plate reads against the real pill and card in both themes; a person has to look
  Setup:     A test build, with a fixture name whose content.http record names a loopback web server and no content.ddoc record, and the http row of the load order set to On. A fresh profile, once per theme
  Steps:     1. Launch headless and open the name. 2. Screenshot the address pill. 3. Hover the mark, then tab to it, and screenshot each. 4. Click the mark and screenshot the card. 5. Open the site info and read the Loaded from rows. 6. Repeat in the other theme
  Expected:  The mark reads "Unprotected" in white on a solid red plate, with no orange Web2 beside it. Hover darkens the plate and keeps the white text readable; focus shows a red outline. The tooltip reads "Website level 1 (Unprotected): loaded over plain HTTP from <host>, so anyone on the network could have changed it". On the card, only the Level 1 row wears the red mark and says "This site". The site info's Loaded from line reads "HTTP The site's server (<host>) · unprotected" in the danger tone and names the record as "its content.http record"
  Failure:   The text fades on hover: the translucent hover tint was applied over the red plate. The mark reads Web2: the flag did not reach the pill (web3Score.unprotected). The card row stays orange: the payload to the card lost unprotected
  Evidence:  Four screenshots per theme: pill, hover, focus, card
  Status:    open
````

### P2-10 Lift the drag engine for vertical lists out of the bookmarks page

````
PT-P2-10-1  The bookmarks page drag feels the same after the lift
  Added:     2026-10-26, P2-10, branch wip/int-P2-10
  Check:     Dragging bookmarks by mouse and by touchpad feels as it did before the drag moved to the shared list engine.
  Why here:  Feel (the threshold, the edge scroll speed, the badge following the pointer) and a touchpad cannot be judged by a spec that only asserts where rows end up.
  Setup:     Run by a person on a real display: steps 1-3 by touchpad and the feel cannot be scripted headless. A profile with more bookmarks in one folder than fit the page (at least 60), a second folder with a few inside, and the bookmarks page open (orivon://bookmarks).
  Steps:     1. Press a row and move less than 5 px: nothing starts. Move further: the row dims, a count badge follows the pointer.
             2. Drag between two rows: a line shows the gap. Release: the row lands there.
             3. Select three rows, drag one of them: the badge says 3 and all three dim; release moves all three.
             4. Move the pointer in small steps within about 30 px of the top, then the bottom, edge of a long folder: each move scrolls the list a little; a still pointer does not scroll.
             5. Drag a row over a folder row, in its middle: a ring shows; release files it inside. Do the same over a folder in the tree on the left.
             6. Drag a folder over itself and over a folder inside it in the tree: no ring shows and a release moves nothing.
             7. Start a drag and press Escape: the row dims no more, the badge goes, and nothing moved.
             8. Repeat steps 1 to 3 with a touchpad.
  Expected:  Every step behaves as written, with no jump when a drag starts.
  Failure:   A row that does not dim, a badge left behind after Escape or a drop, a click on the row after a drop, or a drop into a folder that holds the dragged row means the engine lost behaviour in the lift.
  Evidence:  A short screen capture of steps 4 to 7.
  Status:    open
````

### P2-11a Load names and addresses through the walk, same behaviour

````
PT-P2-11a-1  A stalled node on a tunnel route still reaches the gateways offer before the tab's deadline
  Added:     2026-10-26, P2-11a, branch wip/int-P2-11a
  Check:     A site whose IPFS content the node cannot find, opened through a tunnel, ends in the page that offers "Load through public gateways once" within the mount deadline, and nothing reaches a gateway before the button.
  Why here:  The unit tests fake the node and the clock; only a real node that finds no peers, behind a real tunnel's wait, shows whether the walk gives the node a share that leaves time for the offer.
  Setup:     A build with the Ethereum light client on, Nym on for the site, the IPFS node running with its peers blocked, and the load order left at its default (the node On, public gateways Ask).
  Steps:     1. Open a .eth name whose contenthash is IPFS content the node does not hold, in a tab that uses Nym.
             2. Watch the tab until a page replaces the loading screen, and note how long it took.
             3. Read the page, then open the network log of the tunnel front or the gateways' access log.
  Expected:  Within the tunnel's mount deadline the page offers "Load through public gateways once" (the button with id load-through-gateways), and its detail line names Orivon's IPFS node (ipfs-node). No request has reached a gateway. Pressing the button then loads the site through the tunnel.
  Failure:   A loading screen that never ends, a generic "could not be verified within N s" page without the button, or any gateway request before the press means the node was given the whole time and the offer had none left, or the walk asked a gateway on its own.
  Evidence:  A screenshot of the offer page with the time it took, and the gateway log showing no request before the press.
  Status:    open
````

### P2-11b Ask for any row, per-row words, the url link, and the records-order e2e

````
PT-P2-11b-1  A second source takes over when the first cannot serve at all
  Added:     2026-10-26, P2-11b, branch wip/int-P2-11b
  Check:     A name with an IPFS contenthash and a content.bzz record loads from Swarm when the IPFS node row of Load sites from is Off, within the mount deadline, and no public gateway is asked.
  Why here:  The unit tests give the walk fake sources; only a real Swarm node reading a real site shows the time a load takes when the IPFS rows leave the walk nothing to try before the Swarm record.
  Setup:     A build with the Ethereum light client on, the Swarm node running, the IPFS node row of Integrations, under Loading, set to Off and every other row at its default (the gateways row on Ask), and a name whose contenthash is IPFS content and whose content.bzz is a Swarm site. The IPFS switch of Available networks is not used: switching it off also turns the gateways row On, and a public gateway would then serve the contenthash before Swarm is asked.
  Steps:     1. Open the name in a tab.
             2. Watch the tab until a page replaces the loading screen, and note how long it took.
             3. Open the site info and read "Loaded from", "Record" and whether a "Tried first" line is there.
  Expected:  The Swarm site loads within the mount deadline at https://<name>, the address bar reads bzz://<name>, "Loaded from" names the Swarm node row in the words of Integrations, under Loading, "Record" reads "its content.bzz record", and there is no "Tried first" line, because an Off row is skipped and never tried. No gateway was asked.
  Failure:   A loading screen that never ends, a "could not be verified within N s" page, or a page that names the wrong row means the walk did not move on to the Swarm record. A page that loads from a public gateway means the gateways row was On. A "Tried first" line naming Orivon's IPFS node means its row was On and the node failed: read the reason in the line. A running IPFS node that holds nothing is not this case: the walk has already handed it the site, and its page ends in the offer of public gateways.
  Evidence:  A screenshot of the loaded page with the time it took, and the site info open on its source rows.
  Status:    open
````

### P2-13 Serve https and http records under the name

````
PT-P2-13-1  A real static https site behind a test .eth name's content.https loads with relative links, images, fonts and a same-origin JSON GET
  Added:     2026-10-27, P2-13, branch wip/int-P2-13
  Check:     A real static site named by a content.https record loads under the name with every kind of file a static site holds, and a site that needs a cookie or a POST fails the way the documentation says
  Why here:  The spec serves one small page from a loopback server; only a real host shows a real site's redirects, compression, caching headers, fonts and the way an application that expects cookies or POSTs breaks under a name that sends neither
  Setup:     A test build with ORIVON_TEST_ETH_FIXTURES naming a test .eth name whose content.https is a real static site over https (a docs site, a blog on a static host) and no other record. The same again with a site that needs a login cookie, and with one that submits a form. Launch through node scripts/run-headless.mjs, fresh profile, the https row On (its default)
  Steps:     1. Open the name. 2. Click a relative link into a folder written without its trailing slash, then back. 3. Scroll to an image and a web font. 4. Open a page whose script fetches a JSON file of the same site. 5. Read the site info. 6. Open the two other sites and use them
  Expected:  Steps 1 to 4 load every file, in the right font and with the images; the address bar stays at the name; step 5 says the page came from the site's server and nothing vouches for its bytes, and the shield says Web2. The site that needs a cookie shows its signed-out state and the one that posts a form gets a 405 page
  Failure:   A folder link that never loads: the host redirects it and the redirect was not followed within the origin. A font or script shown as a download: the host sent a type outside the allowed list for a path with no extension. A page that loads but its fetch fails: the script asked for another origin, which is the site's own limit, not this one's
  Evidence:  The page and site info screenshots for each of the three sites
  Status:    open

PT-P2-13-2  A server that redirects to another host, or has an expired certificate, gives an error page and nothing else is loaded
  Added:     2026-10-27, P2-13, branch wip/int-P2-13
  Check:     A content.https record whose server answers with a redirect to another host, or presents an expired or wrong-name certificate, ends in an error page that says why, and no request goes to the other host
  Why here:  The unit tests fake the fetch and the e2e server's certificate is trusted by key; only real hosts misbehave in the ways a real browser's TLS and redirect handling decide
  Setup:     A test build with test .eth names for (a) a host that redirects every path to another domain, (b) badssl.com's expired.badssl.com, (c) wrong.host.badssl.com. A network that reaches them. Watch the connections with a packet log or the hosts' own logs
  Steps:     1. Open each name. 2. Read the error page. 3. Check which hosts were contacted
  Expected:  Each opens the error page for the name, which says the server could not be loaded and why (a redirect that leaves the record's origin is refused; the certificate is not accepted); only the record's own host was contacted
  Failure:   The redirect target was contacted: the origin rule did not hold. A page showing the expired site: the certificate was not checked against the real name
  Evidence:  The three error pages and the list of hosts contacted
  Status:    open

PT-P2-13-3  A real http record with HTTP On shows the red Unprotected mark and the Level 1 because-line
  Added:     2026-10-27, P2-13, branch wip/int-P2-13
  Check:     A name whose content.http record names a plain-HTTP site refuses to load with the HTTP row Off, and with it On loads, wears the red Unprotected mark and says why in the site info
  Why here:  The e2e proves the mark's colour and the row's default on a loopback server; only a real plain-HTTP host on port 80 shows the pinned dial and what a person reads
  Setup:     A test build with a test .eth name whose content.http is a real site served over plain HTTP on port 80, no other record. A fresh profile, once with the default order and once with the http row turned On in Integrations, under Loading
  Steps:     1. Open the name with the default order. 2. Turn the http row On. 3. Open the name again. 4. Click the mark. 5. Open the site info
  Expected:  Step 1 shows the page "This kind of site is not supported" and the site's server is not contacted (its access log is empty); after step 3 the page loads at the name, the mark is white on red and reads Unprotected, and step 5 reads "HTTP The site's server (<host>) · unprotected" on the Loaded from line and says the connection is not secure, and the Web3 Score card says anyone on the network could have changed it
  Failure:   The page loads with the row Off, or the server's log shows a request from step 1: the default order was not applied. The mark reads Web2: the record's scheme did not reach the mark. A page that offers the server ("Cannot check this site right now") in step 3 instead of loading it: the name's origin already holds data in this browser, which a plain HTTP page is not loaded over without the person's yes, so repeat on a fresh profile
  Evidence:  Screenshots of the error page, the loaded page with its mark, and the site info
  Status:    open
````

### P2-14 Remember a source per site, stamped like the route header, and honoured by the verifier

````
PT-P2-14-1  A choice made in one window applies to a tab of the same site in another window after reload, and a private window keeps its own choices in memory only
  Added:     2026-10-26, P2-14, branch wip/int-P2-14
  Check:     The source chosen for a site is read from the profile by every window of it, and a private window neither reads nor writes that file.
  Why here:  The stamp reads the store in each window's own process memory; only two real windows of one profile show whether the second one takes the choice up on its next load, and only a real private window shows that nothing reached the disk.
  Setup:     A build with the test seam's fixture names, a name with an IPFS contenthash and a Swarm text record, and a fresh profile.
  Steps:     1. Open the name in window A, then choose Swarm for it in its site info (the page reloads from Swarm).
             2. Open the same name in a new tab of window B (a second window of the same profile) and read where it loaded from.
             3. In window B choose "Your order in Settings" again, then reload the tab in window A and read where it loaded from.
             4. Open a private window, choose Swarm for the same name there, then look for verifier/load-choices.json in the private window's temporary profile folder and read the ordinary profile's file. Close the private window and open the name in a new private window.
  Expected:  Step 2: window B's tab loads from Swarm, as window A's did. Step 3: window A, after a reload, loads from IPFS again. Step 4: the private window's folder has no such file, the ordinary profile's file is unchanged by it, and the new private window loads the name by the order.
  Failure:   A window that goes on loading from its earlier source after a reload (the store read once and kept), a choice made in a private window found in the file, or a choice that survives the private window's end.
  Evidence:  The Loaded-from line of each tab, and the contents of load-choices.json before and after step 4.
  Status:    open
````

### P2-15 Keep offline and update consent under several records

````
PT-P2-15-1  A real name with both a contenthash and content.ipfs: moving only the contenthash offers no update to an app installed from content.ipfs; moving content.ipfs does, worded with the record
  Added:     2026-10-27, P2-15, branch wip/int-P2-15
  Check:     An app installed from a name's content.ipfs record is offered an update when that record moves and not when only the name's contenthash moves, and the offer says which record it comes from
  Why here:  The e2e spec moves fixture names between relaunches; only a real name, resolved by the real light client at a proven block, shows that the two records are read at the same block and that a real contenthash edit does not reach the pinned record
  Setup:     A build that reaches the network, ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, a fresh profile, and an ENS name the tester owns that can be edited: a contenthash set to one published Web3site and content.ipfs set to another (both judged by the Web3 Score provider, the second also listing the name). The owner's contenthash must not load the second site
  Steps:     1. Launch through node scripts/run-headless.mjs with the load order's Site Owner Default row Off. Open the name and allow the first visit: the Web3site from content.ipfs is installed. 2. Turn the Site Owner Default row On and quit. 3. Change only the contenthash to a third published Web3site, wait for the transaction to be final, relaunch and open the name. 4. Quit, change content.ipfs to the third site (or a fourth), relaunch and open the name. 5. Read the question and press Yes
  Expected:  Step 3 asks nothing and the installed Web3site keeps running. Step 4 asks "Do you want to switch to the new version?" and its detail holds "This version comes from its content.ipfs record." Yes switches every tab of the name to the new version
  Failure:   A question in step 3 means the update check followed the contenthash that the Web3site was not installed from. No record line in step 4, or a question that names the contenthash, means the offer lost the record it came from
  Evidence:  The question's panel in step 4 as a screenshot, and the pin.json of the Web3site before and after, showing content.record
  Status:    open
````

### P2-16 Site info: the 'Loaded from' row and a 'Load from' page

````
PT-P2-16-1  The Load from page fits the 380 px popover with a long server host name and five candidates, works by keyboard alone (Tab, arrows, Space), and the tab reloads once per choice
  Added:     2026-10-27, P2-16, branch wip/int-P2-16
  Check:     A name whose server has a very long host name is loaded from that server, and its site info shows the Loaded from block and a Load from page with six radios (the order and five rows), all readable inside the popover's width. The page is used with the keyboard alone, and each choice reloads the tab once.
  Why here:  The automated specs run at one window size on short fixture names; only a real popover with a long host name, five rows and real key presses shows wrapping, clipping, a lost Tab stop, or a second reload from arrowing past a radio.
  Setup:     A build with the test seam's fixture names: one name with a content.https record whose host is about 60 characters long (a fixture server on a loopback alias), an IPFS contenthash, a Swarm record and a content.http record, so the page lists five rows with the Gateways and HTTP rows Off in the order. A fresh profile, light and then dark.
  Steps:     1. Open the name (it loads from IPFS), press the key button and read the Loaded from block.
             2. Press Load from. Read every radio's two lines and look for text cut at the edge or running under the scroll bar.
             3. Using only the keyboard, press Tab until a radio holds the keyboard (one Tab stop for the group), press Down and Up through all six radios (the order and the five rows), then Space on the Swarm one. Count the reloads of the tab.
             4. Open the popover again and press Use my order with the keyboard. Switch Check with a second source on with Space, then open the popover again.
  Expected:  Step 1: the block reads Loaded from, the source in its tone, the record on a muted line. Step 2: every line wraps inside the popover, the long host name breaks instead of widening it, and the six radios and the intro fit with the page scrolling inside the popover only if it must. Step 3: the arrows move the keyboard without choosing or reloading, Space chooses and the tab reloads exactly once, from Swarm. Step 4: Use my order reloads once, from IPFS; the switch stays on after the popover is opened again.
  Failure:   Text cut at the popover's edge, a horizontal scroll bar, the keyboard lost after a redraw, more than one reload for a choice, a radio chosen by passing over it, or a switch that comes back off.
  Evidence:  A screenshot of the popover in each scheme at step 2, and the count of reloads (the tab's loading indicator, or the fixture servers' request logs) after step 3.
  Status:    open
````

### FX-07 Scores and site info tell the truth: a bundle-hash judgement counts only at its names, a plain-HTTP page is never secure, an unlisted name shows no provider detail

````
PT-FX-07-1  A name that serves a judged app's files from its own server shows Level 2, not the judged level
  Added:     2026-10-27, FX-07, branch wip/int-FX-07
  Check:     Two .eth names serve the same files checked against one DDOC hash tree, one of them the app's home, and a score provider has judged that tree at Level 4 with no names listed. Neither name shows Level 4, and the Web3 Score page of each says the provider's judgement is not counted there.
  Why here:  The unit tests build the evidence by hand; only a real name record, a real https mount that checks every file against the tree, and a provider file served over the real route show that the site info of the mirror reads Level 2 and not the judged level.
  Setup:     A build with the test seam's fixture names and a fixture score provider (the Web3 Score provider setting pointed at it). Two fixture names, wallet.eth and evil.eth, each with a content.https record for a fixture server that serves the same app files, and a content.ddoc record naming the tree's bundle hash. The provider file holds an evaluation of that bundle hash at Level 4 with no names and a summary. A fresh profile.
  Steps:     1. Open https://wallet.eth, press the shield, open the Web3 Score page and read the Website level and the disclaimer line.
             2. Do the same for https://evil.eth.
  Expected:  Both pages read Website level 2 with the line saying the provider judged these files but its manifest names no home, or could not be read, so the judged level is not counted here and the level shown is what this browser observed. Neither shows the provider's summary, and the toolbar mark reads Web2.5.
  Failure:   A name showing Level 4 with the provider's name: the judgement was borrowed by a name that only serves the files.
  Evidence:  A screenshot of the Web3 Score page for each name.
  Status:    open
````

````
PT-FX-07-2  Site info for a page that came over plain HTTP says so, offers no Certificate, and reads the same with a DDOC tree
  Added:     2026-10-27, FX-07, branch wip/int-FX-07
  Check:     A name whose only usable record is content.http, with the HTTP row of Integrations, under Loading, turned On, opens, and its site info reads "Connection is not secure: this page came over plain HTTP" with no Certificate row; the same holds when the name also names a DDOC tree the files are checked against.
  Why here:  The unit tests build the evidence by hand and the Certificate row is drawn by the popover's own page; only a real popover over a real plain-HTTP load shows the words fit the row, the Certificate row is gone and the address pill's Unprotected mark agrees with it. It needs the verifier to serve https and http records under the name, which the automated specs do not yet do end to end.
  Setup:     A build that serves https and http records (the test seam's fixture names), a loopback fixture web server, a fixture name shop.eth with content.http pointing at it and, for the second pass, a content.ddoc record naming the tree of the fixture files. A fresh profile with the HTTP row set to On in Integrations, under Loading.
  Steps:     1. Open https://shop.eth and read the address pill. 2. Open site info (the key button), read the top row and look for a Certificate row below the Loaded from block. 3. Add the content.ddoc record, reload, and read the same rows again. 4. Turn the HTTP row Off and open a name with an https record: read the top row and the Certificate row.
  Expected:  Steps 1 and 2: the pill shows Unprotected in red, the top row reads Connection is not secure: this page came over plain HTTP and fits the popover on two lines at most, and there is no Certificate row. Step 3: the same words and no Certificate row, with the Loaded from block saying the files were checked against the tree. Step 4: the top row reads Connection is secure and the Certificate row opens Orivon's certificate.
  Failure:   Connection is secure over a plain-HTTP load, or a Certificate row on it, means the transport was lost on the way to site info; a missing Certificate row on the https page means the row is hidden too widely.
  Evidence:  A screenshot of the popover for steps 2, 3 and 4.
  Status:    open
````

````
PT-FX-07-3  The Web3 Score page of a name the provider does not list shows nothing of the provider's account of other files
  Added:     2026-10-27, FX-07, branch wip/int-FX-07
  Check:     A provider has judged a website at Level 2, listing one name, with a summary and Operations and Connections rows. At a second name that points at the same content, the Web3 Score page shows the observed level, says the provider judged the content for other names, and prints no summary, Operations or Connections.
  Why here:  The unit tests check the flag the page reads; only the real popover shows that the summary and the two lists are gone from the page, not only dimmed.
  Setup:     A fixture score provider serving an evaluation at Level 2 with names ["listed.eth"], a summary, and one operation and one connection; two fixture names, listed.eth and other.eth, with the same contenthash. A fresh profile with the provider setting pointed at the fixture.
  Steps:     1. Open https://listed.eth, press the shield, open the Web3 Score page and read it. 2. Do the same for https://other.eth.
  Expected:  Step 1: Website level 2 with the provider's summary, an Operations block and a Connections block, each judged by the provider. Step 2: Website level 2 with the line naming listed.eth as the name the provider judged, and none of the summary, Operations or Connections. The toolbar mark reads Web2.5 at both.
  Failure:   The summary or either block at other.eth: the provider's account of listed.eth was shown at a name it does not list.
  Evidence:  A screenshot of the Web3 Score page for each name.
  Status:    open
````

### P2-17 Cross-check two sources by SHA-256

````
PT-P2-17-1  The cost of cross-checking a large real site: the second download's bytes and time, with a real IPFS node and a real Swarm node
  Added:     2026-10-27, P2-17, branch wip/int-P2-17
  Check:     A site with many files and one large file, published on IPFS and on Swarm, is loaded with the cross-check off and then on, and the extra bytes, time and memory of the comparison are written down so the default can be decided.
  Why here:  The unit tests and specs compare small files from in-memory and fixture sources; only Orivon's own nodes reading a real site off the networks show what a second download costs, whether the page waits for it, and what 200 comparisons of up to 16 MiB each do to the host's memory.
  Setup:     The test seam's fixture names (ORIVON_TEST_ETH_FIXTURES) with one name whose contenthash is the IPFS root of a real site of about 150 files (the largest near 15 MiB, the whole about 60 MiB) and whose content.bzz is the same site on Swarm. Orivon's IPFS node and Swarm node started from Settings under Web3, both rows On in the load order, the gateways row on Ask. A fresh profile launched through node scripts/run-headless.mjs, with the node traffic readout of Settings under Web3 open.
  Steps:     1. Open the name with the cross-check off. Note the time to the page's load event and the bytes the Swarm node has read.
             2. Open a new profile or clear the site's data, switch Check with a second source on in the site info, and open the name again. Note the time to the load event.
             3. Open the site info every 10 seconds until the Loaded from block reads "Checked against Orivon's Swarm node: <n> files the same". Note the time from the load event to that line, the bytes the Swarm node has read, and the host process's memory before and after.
             4. Repeat steps 1 to 3 on a copy of the site on Swarm in which one script has a changed byte.
  Expected:  Step 2: the page loads in the time of step 1, within the spread of repeat runs, because the comparison starts after the page is sent. Step 3: the line lands, the Swarm node has read about as many bytes as the files the page asked for, in whole files, and the host's memory returns to where it was. Step 4: the block reads "Orivon's Swarm node sent different bytes for <that script>" in red.
  Failure:   A page slower than step 1 means a comparison held the response or the buffer budget. Swarm bytes well beyond the files the page asked for mean a file was read twice or a range was compared. Memory that stays up means a comparison kept the second source's file. A line that never lands, or a different path named, is a fault in the report.
  Evidence:  A table of the two runs (time to load, time to the line, Swarm bytes read, memory) and a screenshot of the block in step 4.
  Status:    open
````

### P2-18a Broad grants, the question and confirmed grants

### P2-18b Hold an unchecked load of a site holding broad grants, and ask

````
PT-P2-18b-1  A real installed app whose name moves to its server: the question appears once, Not now leaves only the holding page, and the answer survives a restart
  Added:     2026-10-27, P2-18b, branch wip/int-P2-18b
  Check:     An app installed from its IPFS site and given a broad grant, then moved to the https row of its name, shows the holding page and the question, runs no script of the server's under the name until Load from the server is pressed, and is held again after a restart if the person said Not now
  Why here:  The spec answers the question with a button press and reads the record servers' logs; only a real installed app, a real name and a real server show that no page script ran (DevTools' Sources and Network panels), that the question is one and not several, and that a restart finds the grants on disk before anything registers the app
  Setup:     A test build with ORIVON_TEST_ETH_FIXTURES naming a test .eth name whose contenthash is a published Web3site asking to reach any server (net.tcp.connect "*:*"), and whose content.https is a real static site you control with an access log. Launch through node scripts/run-headless.mjs, a fresh profile
  Steps:     1. Open the name and press Grant all. 2. Open the site info and choose Load from the https row. 3. Read the page and the question, open DevTools on the tab, and read the Network panel and the server's access log. 4. Press Not now and quit the browser. 5. Start it again on the same profile, open the name and choose the https row again. 6. This time switch the network grant off and press Load from the server. 7. Open the site info, then open the name again
  Expected:  Step 3: the tab shows "Orivon is asking before this site loads from its server" and the question lists the network grant with its switch on; the Network panel holds no request to the server and the access log is empty. Step 4: the holding page stays. Step 5: the question appears once more, which proves the grant was found on disk. Step 6: the holding page goes, and the site info lists no network permission. Step 7: nothing is asked. The tab then shows a failed load, because an app installed from IPFS is served from the verifier only against the content root it was installed from and a server record has none; that is not the hold
  Failure:   A request in the access log before step 6 means the hold did not reach the host: the stamp lacked the grant. No question in step 5 means the grant was read only when it became live. A question again in step 7 means the answer was not kept. The network grant still listed after step 6 means the switch did not revoke it
  Evidence:  The holding page and the question as screenshots, the Network panel and the server's access log from step 3, and the site info before and after step 6
  Status:    open

PT-P2-18b-2  A real name with only a server record, given a broad grant on its first visit, is asked once more and then loads from its server
  Added:     2026-10-27, P2-18b, branch wip/int-P2-18b
  Check:     A name whose only record is content.https shows its first-visit question as any other; once Grant all is pressed, the question about loading from the server follows at once, and Load from the server shows the server's page with the grant kept
  Why here:  The spec serves the name from a test server with a made-up certificate; only a real name and a real server show that the over-asking right after the first grant is one question, readable as such, and that the page then runs from the server with the permission
  Setup:     A test build with ORIVON_TEST_ETH_FIXTURES naming a test .eth name that has a content.https record and nothing else, whose server serves a Web3site asking to reach any server (net.tcp.connect "*:*") and its .well-known/orivon.json. Launch through node scripts/run-headless.mjs, a fresh profile
  Steps:     1. Open the name and press Grant all on the first-visit question. 2. Read the question that follows. 3. Press Load from the server. 4. Open the name again
  Expected:  Step 2: the question says the name now loads from its server and lists the network grant with its switch on. Step 3: the server's page shows, with the network grant still listed in the site info. Step 4: nothing is asked
  Failure:   No question after step 1 means the grant reached the stamp too late. The server's page missing after step 3 means the answer did not load the tab again. A question in step 4 means the answer was not kept
  Evidence:  Both questions as screenshots, the site info after step 3, and the server's access log
  Status:    open

PT-P2-18b-3  A background update check with no tab open on a held origin does nothing until the site is opened
  Added:     2026-10-27, P2-18b, branch wip/int-P2-18b
  Check:     While no tab shows a site that holds a broad grant not yet confirmed for a server, a background check of that site asks nothing and changes no grant; opening the site afterwards asks once
  Why here:  The unit test hands the question a list of tabs; only a real profile with a real update check shows that nothing opens a panel in another site's tab or in a window the person has not got
  Setup:     The profile of PT-P2-18b-1 after step 4, with the name's page closed and the https row chosen for it. A second site open in another tab, so the window has a tab to ask in
  Steps:     1. Wait for the app's next update check (or restart and wait for the first), without opening the name. 2. Read every tab for a question and the permissions page for the name's grants. 3. Open the name
  Expected:  Steps 1 and 2: no question in any tab, and the name's network grant is still listed. Step 3: the holding page and the question, once
  Failure:   A question in the other site's tab means the ask went to a tab that does not show the site. A grant gone or changed in step 2 means a check acted without an answer
  Evidence:  A screenshot of every tab after step 1, and the permissions page before and after
  Status:    open
````

### P2-19 Features, roadmap, glossary, decision log and the journey

### P2-20 DNSLink with several values, and the DDOC= record: each a record of an ipns:// DNS

````
PT-P2-20-1  A real name with two /ipfs/ DNSLink values loads from the second when nobody serves the first
  Added:     2026-10-27, P2-20, branch wip/int-P2-20
  Check:     An ipns:// ICANN name with two dnslink= TXT values, the first in sort order an /ipfs/ CID that is pinned nowhere, loads the second within the mount deadline, and the site info names that value.
  Why here:  The unit tests and the spec answer the first value's block from a fixture that says no at once; only a real name, the real DNS-over-HTTPS servers and the public gateways show how long a CID nobody holds costs before the second value starts, and that the cut falls inside the mount deadline.
  Setup:     A domain the tester controls with two TXT records at _dnslink.<domain>: dnslink=/ipfs/<A>, a CID of a block that no gateway or node has (a fresh random hash), and dnslink=/ipfs/<B>, the root of a small site B reachable on the public gateways. Pick A so that /ipfs/<A> sorts before /ipfs/<B>. A build with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, the production DNS-over-HTTPS endpoints (no ORIVON_TEST_DOH), a fresh profile, and the load order set so the public gateways row is On.
  Steps:     1. Open ipns://<domain> in a tab and note the time. 2. When a page replaces the loading screen, note the time again. 3. Open the site info and read "Loaded from", the record line and "Tried first". 4. Read the main-process log for the two attempts.
  Expected:  The site B loads within the mount deadline, the address bar reads ipns://<domain>, the record line reads "its DNSLink value /ipfs/" followed by B shortened to its first 12 and last 4 characters, "Tried first" reads that the public gateways could not load it because no source served the root of its DNSLink value /ipfs/ followed by A shortened the same way, and the log shows the attempt for A ended at its share of the time, or earlier when every source answers that it lacks the block, before the attempt for B starts.
  Failure:   An error page about blocks nobody serves means the first value was handed to the page without its root being asked for. A loading screen that never ends or a "could not be verified within N s" page means the first value took the whole time and the second was never tried. A record line of "Site Owner Default record (the first DNSLink value)" means B sorted first and the setup is wrong.
  Evidence:  The time taken, a screenshot of the site info, and the log lines of both attempts.
  Status:    open

PT-P2-20-2  A DDOC= record at the apex changes nothing and asks only the DNS-over-HTTPS server
  Added:     2026-10-27, P2-20, branch wip/int-P2-20
  Check:     A real domain publishing a DDOC=0/<hash> TXT record at its apex beside its dnslink= values loads from its DNSLink value exactly as it does without that record, and no host but the DNS-over-HTTPS server is asked for the domain's records.
  Why here:  The unit tests and the spec answer the apex query from a responder that always answers; only a real apex, with the resolvers' real caching and an unrelated TXT set beside the record, shows that the extra query never holds or fails a load, and the net log shows who was really asked.
  Setup:     A domain the tester controls, with dnslink=/ipfs/<B> at _dnslink.<domain>, B being a small site reachable on the public gateways, and at the apex <domain> the TXT records DDOC=0/<64 hex digits> and any unrelated one (an SPF record). A build with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, the production DNS-over-HTTPS endpoints, a fresh profile, and the net log on.
  Steps:     1. Open ipns://<domain> and note how long the page takes. 2. Remove the DDOC= record, wait out its TTL, and open the name again. 3. From the net log of step 1, list every host the verifier asked.
  Expected:  The page loads from the DNSLink value in both runs, in about the same time (the apex query adds at most a second when its answer is slow, and nothing when it is quick). In step 3 the DNS-over-HTTPS server is the only host asked for the domain's records, with one TXT query for _dnslink.<domain> and one for <domain>, and the gateways are asked for blocks only. The DDOC record shows nowhere in the site info.
  Failure:   A load that waits longer than a second for the apex, or fails when the apex fails, means the record was allowed to hold the name. A query for the domain sent to any host but the DNS-over-HTTPS server, or an A or AAAA query for it, means a lookup went outside the fence.
  Evidence:  The net log of both runs, with the verifier's requests listed by host, and the times of both loads.
  Status:    open
````

### P3-01 Attila: publish `names`, let one name appear in several evaluations, union in `moved`

### P3-02 Client, pure layer: parse `names` and the name-binding rule in src/trust

### P3-03 Explore: the snapshot binds a judgement to the names its evaluation lists; rebuild; the

### P3-04 Contracts + spec for scores bound to names: WebsiteScore doc comment, provider format

### P3-05 Attila: judge the republished Explore build; the conductor runs gate G3

### P3-06a Client wiring 1: scores count only at listed names; move homeLine out of

````
PT-P3-06a-1  Two .eth names on one CID: the shield shows the judged level at the listed one only
  Added:     2026-10-26, P3-06a, branch wip/int-P3-06a
  Check:     With the light client and secure DNS on, the official provider's judged level shows at webtorrent.orivonstack.eth, and a second .eth name pointed at the same CID shows the observed level with a note naming the listed name
  Why here:  The e2e specs resolve names through a fixture gateway and a local provider; only the real chain, the real provider and its published evaluation prove that the names it lists are the ones this client compares
  Setup:     A build that reaches the network, ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, the default Web3 Score provider, and a second ENS name the tester owns whose contenthash holds WebTorrent's CID. The provider's evaluation of that CID must list webtorrent.orivonstack.eth (the provider's names publication)
  Steps:     1. Launch through node scripts/run-headless.mjs. 2. Open webtorrent.orivonstack.eth, click the shield, screenshot the Web3 Score page. 3. Open the second name, click the shield, screenshot the page
  Expected:  Step 2 shows the provider's judged level on the shield and its page leads with it. Step 3 shows the observed Level 2 marked "Web?" and a line reading "<Provider> judged these files for webtorrent.orivonstack.eth, not for this address, so the judged level is not counted here and the level shown is what this browser observed."
  Failure:   The judged level at the second name: the name was compared loosely or the manifest rule is still applied to an evaluation that lists names. No judged level at the first: the provider's evaluation lists no name this client recognises, or the shown name was built in another form than the one listed
  Evidence:  Two screenshots of the Web3 Score page, one per name
  Status:    open
````

````
PT-P3-06a-2  A gateway fetch of the provider's bucket for WebTorrent's CID lists its name  (checks P3-01, whose repository keeps no list)
  Added:     2026-10-26, P3-06a, branch wip/int-P3-06a
  Check:     After the provider publishes names, its bucket file for WebTorrent's CID holds an evaluation whose names are ['webtorrent.orivonstack.eth']
  Why here:  The provider's repository holds no practice-test list and no spec of ours can read what it has actually published
  Setup:     The provider's published tree, after its names publication; any IPFS gateway
  Steps:     1. Compute the bucket: the first two hex characters of the SHA-256 of cid:<WebTorrent's CID>. 2. Fetch ipfs://attila.orivonstack.eth/score/website/<bucket>.json through a gateway. 3. Find the entry whose id is cid:<WebTorrent's CID>
  Expected:  The entry carries "names": ["webtorrent.orivonstack.eth"]
  Failure:   No names field: the publication did not include them, and every level of that provider falls back to the manifest rule. A different name: the provider judged another address than the one people open
  Evidence:  The fetched entry
  Status:    open
````

````
PT-P3-06a-3  Explore marks the same sites as the address bar, including one whose .eth name is not listed  (checks P3-03, whose repository keeps no list)
  Added:     2026-10-26, P3-06a, branch wip/int-P3-06a
  Check:     Explore at explore.orivonstack.eth, with the light client on, shows the same mark for five sites as the shield shows when each is opened, one of them a site whose .eth name its evaluation does not list
  Why here:  Explore's marks come from its own build and snapshot; only the real app next to the real shield shows whether the two agree
  Setup:     A build that reaches the network, ORIVON_ETH_LIGHT_CLIENT=on, the default provider, and Explore published with names (the provider's judgement of the republished build)
  Steps:     1. Open explore.orivonstack.eth and screenshot five sites' marks, one of them listed under a name its evaluation does not list. 2. Open each of the five sites in a tab and read the shield
  Expected:  Each mark equals its shield; the unlisted name shows the observed level on both
  Failure:   A mark higher than the shield: Explore counts a level at a name the client does not. A shield higher than the mark: the snapshot was built before the names were published
  Evidence:  The screenshot of Explore and one shield screenshot per site
  Status:    open
````

### P3-06b Client wiring 2: update consent requires the new CID's evaluation to list the name

````
PT-P3-06b-1  A real republish at a .eth name is verified only once the provider lists the name for the new CID
  Added:     2026-10-26, P3-06b, branch wip/int-P3-06b
  Check:     A kept-offline port republished at its .eth name shows its update as not verified, with the reason that the evaluation does not list the name, until the official provider lists that name for the new CID, and as verified after
  Why here:  The e2e specs serve the evaluation from a local provider; only a real republish, the real chain and the provider's published names show that the name the update is offered at is the form the provider lists
  Setup:     A build that reaches the network, ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, the default Web3 Score provider, a port installed at its .eth name (an earlier version kept offline), and a republish of that port with a newer version whose CID the provider has evaluated but not yet listed the name for
  Steps:     1. Launch through node scripts/run-headless.mjs and open the name. 2. Screenshot the update question. 3. After the provider publishes the name for the new CID, relaunch, open the name again and screenshot the question
  Expected:  Step 2 is a notice with no Yes, whose detail reads "The Web3 Score provider's evaluation of this version does not list <name>." Step 3 asks "Do you want to switch to the new version?" with Yes and Not now
  Failure:   A Yes at step 2: the evaluation's names are not read, or the manifest's domain still decides. A notice at step 3: the provider lists the name in another form than the one this client builds from the address
  Evidence:  The two screenshots of the update question
  Status:    open
````

### S1-00 Branch bootstrap: practice-test list, one heading per package, hot-file measurements
none: it adds this list and the hot-file measurements and changes no behaviour.

### S1-01 Split-first: broker transport validation, broker contracts, broker index, main
none: it moves code and changes no behaviour; the unit tests and the specs that ran before it prove the moves.

### S1-02 Split-first: main-world-socket.ts through a one-shot stream-builders slot, decided by

````
PT-S1-02-1  With real extensions, the stream-builders slot is never visible and net.connect still works
  Added:     2026-10-23, S1-02, branch wip/int-S1-02
  Check:     With real uBlock Origin and a second real extension that has a MAIN-world document_start script installed, no script reads the stream-builders slot, and net.connect still works for a granted page
  Why here:  The e2e spec loads a small fixture extension; real extensions run many scripts at document_start in orders and worlds the fixture does not reproduce
  Setup:     A test build (npm run test:e2e builds one), launched sandboxed. uBlock Origin from the default profile, plus a second real extension whose manifest has a content script with "world": "MAIN" and "run_at": "document_start" (the fixture test/apps/extensions/orivon-caller/ is not enough: use one from the store). A page granted net.tcp.connect through __orivonDevGrant that dials a local echo server
  Steps:     1. Open the granted page. 2. In the second extension's devtools console on that tab, or in a user script it runs at document_start, read globalThis[Symbol.for('orivon.stream-builders')] and note the result. 3. In the page, call orivon.net.connect to the echo server, write a few bytes and read them back. 4. Open an ordinary page and repeat step 2
  Expected:  Step 2 and step 4 print undefined on every read; step 3 echoes the bytes
  Failure:   A function at step 2 or 4: an extension script ran between the two executeInMainWorld calls, so the slot design must be replaced by the fallback in src/preload/surface/README.md. A refusal with code denied at step 3: the stream builders did not install on this page
  Evidence:  The console output of the reads and of the echo
  Status:    open
````

### S1-03 Contracts: orivon.use and standard codes
none: types and documents only; the type check and the contracts-surface guard prove them.

### S1-04a Standard code grammar, governance, boundary module format and validation, risk floors
none: pure functions (grammar, governance, module format, risk floors), every case of them proved by unit tests.

### S1-04b Principals, call shape, call context, standard registry, conformance runner
none: pure logic and a runner proved by unit tests; the vectors that need a live service are PT-S1-05-1.

### S1-05 Official boundary modules as JSON, record types, built-in decoders by id, live registry

````
PT-S1-05-1  The live vectors of the official modules pass against the real services
  Added:     2026-10-23, S1-05, branch wip/int-S1-05
  Check:     Every vector marked live in the official modules passes when a conformance run includes live vectors against real nodes, in particular the ETH_NET_0_1 call that follows an offchain lookup
  Why here:  The unit tests run the vectors that need no network and check the shape of every answer; the live ones need a real Ethereum node, an IPFS node and a name resolver, and the ENS example name and the Universal Resolver call data cannot be checked without the network
  Setup:     A network connection. A script that loads each file of src/standards/official/ and calls runConformance with includeLive true, with an invoke that reaches a real light client (ETH_NET_0_1 with ORIVON_ETH_LIGHT_CLIENT=on), the built-in IPFS node and a name resolver
  Steps:     1. Run the script for ETH_NET_0_1, IPFS_0_1, NAMES_0_1 and the two price codes. 2. Read each report: ran, passed and the failures with their reasons. 3. For the ETH_NET_0_1 call vector, also run it with options.ccipRead false and read which of data, revert and offchainLookup is set
  Expected:  No failure. The call vector answers data (not null) with the default option, and offchainLookup (not null, starting with the OffchainLookup selector 0x556f1830) with ccipRead false
  Failure:   The call vector fails: the example name test.offchainexample.eth or the Universal Resolver address in the vector no longer answers through a gateway, and the vector's arguments need replacing with a name that does. Any other vector fails: the node under test does not follow the standard, or the vector is wrong
  Evidence:  The conformance reports, as text
  Status:    open
````

````
PT-S1-05-2  A built browser carries the official modules and starts on their pins
  Added:     2026-10-23, S1-05, branch wip/int-S1-05
  Check:     The main process of a real build holds all nine official modules and the live registry starts from them
  Why here:  The unit test bundles the registry with the bundler's default settings; only a real npm run build with the registry wired into the main process shows the shipped file holds the JSON, and that start-up accepts every pin
  Setup:     A real build (npm run build)
  Steps:     1. Run the build. 2. Search out/main for ETH_NET_0_1 and for the description of IPFS_0_1. 3. Launch headless with node scripts/run-headless.mjs and read the main process log
  Expected:  Both strings are found in out/main and no file under out/ is named like an official module. The browser starts with no line saying official modules differ from their pinned hashes
  Failure:   A string is missing: the bundler leaves the JSON out of the main build, and the modules must be loaded another way. The pinned-hash line appears: a module was edited without re-pinning
  Evidence:  The search output and the first lines of the main log
  Status:    open
````

### S1-06 Code-grant store keyed by principal, with 'Only this time'

````
PT-S1-06-1  A remembered code grant for a real .eth site survives a restart; Only this time ends with the site
  Added:     2026-10-23, S1-06, branch wip/int-S1-06
  Check:     A remembered WEB3_SCORE_0_1 grant for a real .eth site is still held after a restart, and an Only-this-time IPFS_0_1 grant survives closing one of two tabs of the site and is gone after both close
  Why here:  The unit tests drive the ledger and its storage directly, and the e2e specs run on a loopback site; whether the last document of a real site closing reaches endVisit, and whether a real restart reads the file back for a real name, needs the shell, the tab model and a real name
  Setup:     A test build launched sandboxed with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on; a real .eth Web3site that calls orivon.use
  Steps:     1. Open the site in two tabs. 2. Let it call orivon.use(['WEB3_SCORE_0_1']) and answer Allow on this site, then orivon.use(['IPFS_0_1']) and answer Only this time. 3. Close one tab and open the site info Uses page in the other. 4. Close the second tab, open the site again and read its Uses page. 5. Quit and relaunch the same profile, open the site and read the Uses page again
  Expected:  Step 3 lists both codes, IPFS_0_1 marked Only this time. Step 4 lists WEB3_SCORE_0_1 only. Step 5 lists WEB3_SCORE_0_1 only, and the profile's grants folder holds a codes.json for the site
  Failure:   IPFS_0_1 listed at step 4: endVisit is not called when the last tab closes. Nothing listed at step 5: the file was not written or was read as corrupt
  Evidence:  The three listings and the contents of the site's codes.json
  Status:    open
````

### S1-07a Broker use capability, internal-caller principal, broker wiring
none: broker logic proved by unit tests; the page-facing path is PT-S1-07b-1 and the e2e specs in test/integrations/.

### S1-07b use.* control methods: validation, dispatch, cancel, browser-set deadlines; boundary

```
PT-S1-07b-1  A page looping IPFS_0_1.get as fast as it can is held to 16 in flight and the control bucket
  Added:     2026-10-26, S1-07b, branch wip/int-S1-07b
  Check:     A granted page that calls IPFS_0_1 get in a tight loop never has more than 16 calls in flight, is answered limit past that and past the control bucket, and another tab stays as responsive as before
  Why here:  The unit tests fake the router and the clock; only a real shell shows the other tab's responsiveness and the real bucket refilling, and the preload and the router that carry a page call are only exercised together in a real shell
  Setup:     A test build. A local fixture site granted IPFS_0_1 through __orivonDevGrant, and a second tab on another site that times a trivial orivon.app.manifest call
  Steps:     1. In the fixture site, loop 2000 calls to get on one CID without awaiting them, counting the answers by code. 2. While the loop runs, in the second tab time orivon.app.manifest ten times. 3. Cancel the loop's pending calls through use.cancel and call get once more
  Expected:  The first tab sees limit answers once 16 are pending and again when the bucket is spent, never an internal error; at no moment do the provider's logs show more than 16 gets at once; the second tab's timings stay within the same order as before the loop; the last call is answered after the cancels
  Failure:   More than 16 gets at once: the in-flight count is not held. A slow second tab: the loop drew on a shared budget. A hung final call: a cancel did not free its slot
  Evidence:  The count of answers by code and the second tab's ten timings
  Status:    open
```

### S1-08a IPFS node component rebuilt with add and local pin, built in
none: it builds a component; PT-S1-08b-1 and PT-S1-08b-2 check the rebuilt node wired in, and test/web3/e2e-ipfs-node-live.test.ts runs it by itself.

### S1-08b Rebuilt IPFS node wired here; ADR-0079 amendment

```
PT-S1-08b-1  A fixture page adds 1 MiB through IPFS_0_1.add, pins it, and reads it back after a restart with the network off
  Added:     2026-10-26, S1-08b, branch wip/int-S1-08b
  Check:     With the rebuilt node, bytes a page adds and pins are read back byte for byte after the node restarts with no network, and the node never provides them; a site adds at most 1 MiB per call (the verifier host's MAX_ADD_BYTES)
  Why here:  The live spec starts the node by itself and cannot cut the network or see what the node does on the wire; the page path (IPFS_0_1 through the verifier host) is proved by the e2e spec only against a fixture node
  Setup:     ORIVON_IPFS_NODE_DIR=<the rebuilt dist>; a test build; a local fixture site granted IPFS_0_1; the IPFS source on the node row; a way to drop the machine's network (a network namespace or the interface down) and to log the node's connections
  Steps:     1. Open the fixture site and add exactly 1 MiB (MAX_ADD_BYTES) of random bytes through IPFS_0_1 add, then pin the CID it answers and note the CID. 2. Quit Orivon. 3. Drop the network. 4. Start Orivon, open the fixture site, read the CID back through get, and compare the bytes. 5. Open a second site that has no grant on that CID and ask it for the same CID
  Expected:  The pin answers with 5 blocks (4 leaves and the root); the bytes read back are the 1 MiB; the node's connection log has no inbound connection and no provider record sent at any point; the second site's get is unavailable or not found, never the bytes
  Failure:   Bytes missing after the restart: the pin did not survive (the store dropped it or the pin was never written). The second site reads the bytes: the partition is not isolating pins. Any provide or inbound connection: the node announces
  Evidence:  The CID, the two byte hashes, the connection log
  Status:    open

PT-S1-08b-2  Pinned blocks survive 1.2 GB of other reads
  Added:     2026-10-26, S1-08b, branch wip/int-S1-08b
  Check:     A pinned file (1 MiB per add, the verifier host's MAX_ADD_BYTES) is still read from the store after the node has cached 1.2 GB of other blocks, which is more than the 1 GiB store
  Why here:  Eviction is a property of the whole store under load; a unit test uses a small cap and a fake clock, and a 300 MB run needs the network and minutes
  Setup:     ORIVON_IPFS_NODE_DIR=<the rebuilt dist>; the live spec's setup (ORIVON_IPFS_NODE_LIVE=1) or a test build; a list of public CIDs of large files that add up to more than 1.2 GB
  Steps:     1. Add and pin 1 MiB through the page as in PT-S1-08b-1, or 2 MB through the node's POST /orivon/add as the live spec does. 2. In another partition, read the large files block by block until the node's database file passes 1 GiB and has stopped growing. 3. Cut the network. 4. Read the pinned file back
  Expected:  The database stops near its cap; the pinned file reads back whole with no network; the blocks of the other partition's reads are partly gone
  Failure:   A missing block of the pinned file: eviction took a pinned block. A database far over the cap: the pin budget or the cap is not enforced
  Evidence:  The database size over time, the byte hash of the pinned file
  Status:    open
```

### S1-09a One risk table, four-level scale, softening by Web3 Score

````
PT-S1-09a-1  A real provider's Level 4 softens a wide grant prompt, the setting restores it, and a lower level never softens
  Added:     2026-10-27, S1-09a, branch wip/int-S1-09a
  Check:     With a real Web3 Score provider that rates a site Level 4, that site's wide grant request is drawn without its warning, and with the setting off or the site rated Level 3 it is drawn with it
  Why here:  The unit tests fake the shield's answer; only a real provider's evaluation, counted at the page's name and read through the shield, shows that the prompt and the shield agree
  Setup:     A test build launched sandboxed. A static provider (the fixture in test/web3/) with one site it rates Level 4 and one it rates Level 3, both with DDOC and both asking for `https.connect` to `*:443`; the provider chosen in Settings > Web3
  Steps:     1. Open the Level 4 site and wait for the shield to show Web3. 2. Let the site ask for the wide connect grant and read the question. 3. Deny, turn off "Soften high-risk colours for Level 4 sites" in Settings > Web3, and let the site ask again. 4. Turn it back on, open the Level 3 site and let it ask
  Expected:  Step 2: the row reads "Unlimited network access" with no warning marker, and the panel is not in the warning style. Step 3: the same row has the marker and the warning style. Step 4: the marker is there
  Failure:   A marker at step 2: the prompt asked before the shield had its answer, or the first provider's judgement was not counted at this name. No marker at step 3 or 4: the softening ignores the setting or the level
  Evidence:  A screenshot of each question
  Status:    open

PT-S1-09a-2  A slow or unreachable provider never softens a prompt
  Added:     2026-10-27, S1-09a, branch wip/int-S1-09a
  Check:     While the provider has not answered, a wide grant request is drawn with its warning, and the prompt is not held for more than a couple of seconds
  Why here:  Real timing: the unit tests replace the wait with a few milliseconds
  Setup:     The same provider, served through a proxy that delays every answer by 10 seconds, then not at all
  Steps:     1. Open the Level 4 site and let it ask for the wide connect grant at once, before the shield settles. 2. Note how long the question took to appear. 3. Stop the provider and repeat from a fresh profile
  Expected:  The question appears within about two seconds, with the warning. Once the shield shows Web3, a new request is drawn softened
  Failure:   A question after ten seconds: the prompt waits for the provider. A softened question while the shield still shows the lookup under way: pending is read as judged
  Evidence:  The time to the question, and a screenshot
  Status:    open
````

### S1-09b Question panel: risk chips, live double press, score badge, fact lines, single-choice

```
PT-S1-09b-1  The risk chips and the stop icon read clearly in light and in dark, next to a red and a green score shield
  Added:     2026-10-27, S1-09b, branch wip/int-S1-09b
  Check:     A person tells Low, Medium, High and Severe apart at a glance in both colour schemes, nobody takes the chip for the site's score, and nothing in the panel is green except a Level 4 shield
  Why here:  The visual spec proves the audit and the pixels; only a person looking decides whether four greys, ambers and reds read as a scale and not as the score beside them
  Setup:     A test build launched sandboxed, once with the system in light and once in dark. The build's test hook asks a question with one row of each level and the asker's badge at Level 4, then again with the badge at Level 1
  Steps:     1. Read the panel with the Level 4 badge. 2. Read it with the Level 1 badge. 3. Switch the colour scheme and repeat 1 and 2
  Expected:  The four chips are Low (grey), Medium (amber), High (red) and Severe (black on red, with an octagon stop icon); the only green is the Level 4 shield, the only red shield is Level 1; asked what the "High" chip means, a newcomer answers a risk and not a score
  Failure:   A newcomer reading a chip as the score, a chip that melts into the card in one scheme, or Severe told from High by colour alone
  Evidence:  Four screenshots, light and dark at each badge level
  Status:    open

PT-S1-09b-2  With the keyboard alone, the double press arms when a red row is on and disarms when it is off
  Added:     2026-10-27, S1-09b, branch wip/int-S1-09b
  Check:     Tab, Space and Enter only: the guarded button answers on a second Enter while a high or severe row is switched on, and on the first once the row is off again
  Why here:  The e2e spec presses with a scripted focus; only a person's hands show that focus lands on the right button, that the line above the buttons is read and that no stray Enter answers
  Setup:     The same test build and question, with the Severe row off at the start
  Steps:     1. Tab to the Allow button and press Enter. 2. Tab to the Severe row's switch, press Space, Tab to Allow and press Enter once, then Enter again. 3. Repeat from a new question, switch Severe on and off again, then press Enter on Allow
  Expected:  Step 1 answers at once. Step 2: the line "Press Only this time or Allow on this site twice: a high-risk row is on." appears, the first Enter on either button turns it to "Press again" and answers nothing, the second answers. Step 3 answers at once and the line is gone
  Failure:   An answer on the first Enter at step 2 (the rule did not read the row), or a button still asking for two presses at step 3 (the rule did not drop it)
  Evidence:  A screen recording of the key presses and the line
  Status:    open
```


### S1-10a Preload: orivon.use with guarded, frozen, null-prototype handles; boundary e2e and

```
PT-S1-10a-1  A page's own orivon.use prompts while uBlock Origin's main-world code calling it is refused
  Added:     2026-10-26, S1-10a, branch wip/int-S1-10a
  Check:     with the real uBlock Origin installed, a page's own orivon.use(['WEB3_SCORE_0_1']) opens the question about the standard, while the same call made from uBlock Origin's main-world code is refused denied and opens nothing
  Why here:  the e2e spec drives a fixture extension; only the real extension, on a real page, shows that its own scripts, however it injects them, never get a question opened for them
  Setup:     the real uBlock Origin installed from the store; a local fixture site at 127.0.0.1 that calls orivon.use(['WEB3_SCORE_0_1']) from its own script on a button press; a local file orivon-use-probe.js that defines a uBlock Origin scriptlet calling window.orivon.use(['WEB3_SCORE_0_1']) and writing the outcome ('denied' or the code of whatever else it caught) to document.documentElement.dataset.orivonUbo
  Steps:     1. Open the fixture site and press the button. 2. Answer Not now. 3. In uBlock Origin's advanced settings set userResourcesLocation to the local orivon-use-probe.js, add 127.0.0.1##+js(orivon-use-probe) to My filters, reload the fixture site and read document.documentElement.dataset.orivonUbo
  Expected:  step 1 opens the question for WEB3_SCORE_0_1 in the tab; step 2 makes the page's call reject denied; step 3 reads denied and no question opens for the scriptlet
  Failure:   a question opening for the scriptlet means the caller filter does not cover orivon.use; no question for the page's call means the page was refused too; allowed in step 3 means uBlock Origin injected the scriptlet as an inline script element, which carries the page's URL and is not told apart from the page's own code until the origin's Content-Security-Policy forbids inline scripts
  Evidence:  a screenshot of the question, and the console lines of both rejections
  Status:    open
```

### S1-10b orivon.use from Workers: callable top-level member and code handles over the Worker port

```
PT-S1-10b-1  A real ported app's Worker calling IPFS_0_1.get through orivon.use reads verified bytes
  Added:     2026-10-27, S1-10b, branch wip/int-S1-10b
  Check:     a Worker of a real ported app that runs its logic off the page asks orivon.use(['IPFS_0_1']), calls get on the handle for a CID the app already knows, and receives the same bytes the IPFS gateway serves for that CID, verified against the CID
  Why here:  the e2e spec drives a fixture Worker and the Web3 score code; only a real app's Worker, with its own bundler and its own message traffic around the call, shows that a handle crosses the Worker port intact and that a get with a body of real size comes back whole through it
  Setup:     a ported app from the ports checkout whose Worker can be pointed at a code (any app that forks a module or starts a Worker with the shim's orivon); a profile with the IPFS node running; a CID of a few megabytes pinned on that node
  Steps:     1. Open the app and let its Worker call orivon.use(['IPFS_0_1']). 2. Answer Allow on this site. 3. Have the Worker call get(cid) 50 times in a row and compare the bytes of the first and the last with the file the node holds, and watch the page's memory in the browser's task manager across the 50
  Expected:  step 2 is the only question; every get answers the same bytes as the file, and the page's memory does not climb by a handle's worth per call
  Failure:   a rejection invalid means the handle's arguments or result did not survive the port; denied means the Worker was not counted as the site; memory climbing per call means the page keeps a new handle for every ask
  Evidence:  the digest of the bytes at the first and the last get, and the memory figure before and after
  Status:    open
```

### S1-11a Verifier eth-rpc: method allowlist, route, CCIP-Read per ETH_NET_0_1.call, test RPC seam

PT-S1-11a-1  A real balance read through the light client
  Added:     2026-10-23, S1-11a, branch wip/int-S1-11a
  Check:     the verifier host answers an eth_getBalance for a known address from the live light client, proven, and the figure matches a block explorer
  Why here:  the unit tests and the e2e specs read a fixture chain; only a real sync and a real execution RPC show the latency and that Helios proves the method
  Setup:     a profile with the light client on and no ORIVON_TEST_ETH_RPC; the verifier host started (open any .eth name once); the address of a well-known contract with a stable balance, for example the WETH contract
  Steps:     1. From a page in the profile, call orivon.use('ETH_NET_0_1_READONLY') and ask it for eth_getBalance of <address> at 'latest' (the call reaches the verifier host as an eth-rpc request), then again with the block left out. 2. Open the same address on a block explorer at the same block.
  Expected:  within 10 s of the light client being synced the reply is { ok: true, result: <hex wei>, answeredBy: { provider: 'helios', proven: true, block: <number> } } and the figure equals the explorer's at that block; the read with the block left out answers the same way, so the light client accepts a missing block parameter once the host has filled it in as 'latest'
  Failure:   a reply with proven false means the method list in eth-rpc-params.ts is wrong; failure unavailable means the client was not synced (wait for the status chip); a different balance is a serious fault in the light client
  Evidence:  the reply, and the explorer page at the block
  Status:    open

PT-S1-11a-2  A tunnel-profile site's read leaves through its tunnel
  Added:     2026-10-23, S1-11a, branch wip/int-S1-11a
  Check:     an Ethereum read asked from a website in a tunnel's profile is sent through that tunnel's front and a direct website's is not
  Why here:  a fixture front proves the route is chosen; only a real tunnel profile shows the first-call latency of its own light client and that nothing leaves around it
  Setup:     Nym or a SOCKS5 proxy configured as a tunnel with a profile, a website set to use it, the front's request log visible
  Steps:     1. With the tunnel up, ask eth_chainId through orivon.use('ETH_NET_0_1_READONLY') from the tunnel-profile website. 2. Ask again from a direct website. 3. Read the front's log after each.
  Expected:  step 1 shows requests to the execution RPC and the beacon API in the front's log (the first call waits for the tunnel client to sync); step 2 shows none in it and the reply names the shared client
  Failure:   a request in the direct run that is missing from the shared client's usual hosts, or none in the tunnel run, means the route is wrong; a reply of unavailable after the pace's wait means the tunnel never synced
  Evidence:  the front's log and both replies
  Status:    open

### S1-11b Verifier IPFS and Swarm requests: verified get, add, pin, pins, feature probe

PT-S1-11b-1  A real IPFS_0_1.get through the live node, and the limit
  Added:     2026-10-23, S1-11b, branch wip/int-S1-11b
  Check:     the verifier host reads a 3 MB public file through the live IPFS node with every block verified, and refuses a 5 MB one with limit
  Why here:  the unit tests read a fixture DAG; only the real node and the IPFS network show the latency and that a real UnixFS file (a balanced DAG of 256 KiB blocks) is read whole
  Setup:     the released IPFS node running (Settings > Web3, read IPFS from the node); the CID of a public 3 MB file and of a 5 MB one, with a trustless-gateway fetch of each to compare sha256 against
  Steps:     1. From a page in the profile, call orivon.use('IPFS_0_1') and ask it to get the 3 MB CID with a limit of 4 MiB. 2. Compare the sha256 of the bytes with the gateway's. 3. Call it again with the 5 MB CID.
  Expected:  step 1 answers { ok: true, bytes } and the sha256 matches; step 3 answers { ok: false, failure: 'limit' } without having read the whole file
  Failure:   unverifiable means a block failed its hash (a source lied, or the reader mis-handled a real DAG); unavailable after the wait means the node found no provider; a 5 MB file read whole means the size is not checked before the body
  Evidence:  the two replies and both sha256 values
  Status:    open

PT-S1-11b-2  The rebuilt node's add, pin and pins through the host
  Added:     2026-10-23, S1-11b, branch wip/int-S1-11b
  Check:     against the rebuilt node, add answers a CID whose bytes read back equal, pin and pins agree, and the released node answers unavailable
  Why here:  the fixture node answers the shapes this host expects (a pin as { cid, blocks, bytes }, the list as { pins: [...] }); only the rebuilt node shows whether it answers those, since it is built after this change
  Setup:     the released node, then the rebuilt node from the build that adds /orivon/add, /orivon/pin and /orivon/pins and advertises add,pin in x-orivon-node-features
  Steps:     1. With the released node: orivon.use('IPFS_0_1') add of <2 MB bytes> from a page. 2. With the rebuilt node: the same, then pin on the CID, pins, and unpin. 3. Read the node's log.
  Expected:  step 1 answers { ok: false, failure: 'unavailable' } and the node logs no /orivon request; step 2 answers the CID, then a pin with blocks and bytes, a list holding it, and an empty list after the unpin
  Failure:   a reply of unavailable with 'something unexpected' means the node's answer shape differs from the one this host reads (fix code in ipfs-keep.ts or the node); unverifiable on the add means the node named other bytes
  Evidence:  the replies and the node's log
  Status:    open

### S1-12a Standard router, call tracker, ctx.standards, internal calls, keyed routing; no

````
PT-S1-12a-1  A build whose official module differs from its pin does not launch
  Added:     2026-10-26, S1-12a, branch wip/int-S1-12a
  Check:     The standards subsystem is critical: an official module edited without re-pinning stops the launch with a message naming the code, and an untouched build launches with ctx.standards published
  Why here:  The unit test runs the subsystem against a fake context; only a real build shows that the bundled main process runs the subsystem before the broker and that a critical failure stops the window from opening
  Setup:     A real build (npm run build). A second copy of the build with one character of the title of src/standards/official/ipfs-0-1.json changed before building
  Steps:     1. Launch the untouched build headless with node scripts/run-headless.mjs and read the main log. 2. Launch the edited build the same way and read the main log and whether a window opened
  Expected:  The untouched build opens its window and the log has no standards line. The edited build opens no window and its log says a critical subsystem named standards failed because official modules differ from their pinned hashes, naming IPFS_0_1
  Failure:   The edited build opens a window: the failure is only logged, so the subsystem is not critical in the build or the check runs lazily. The untouched build refuses to start: a pin in official/index.ts is stale
  Evidence:  Both main logs, as text
  Status:    open
````

````
PT-S1-12a-2  A provider that never answers ends at the function's deadline and leaves no wait behind
  Added:     2026-10-26, S1-12a, branch wip/int-S1-12a
  Check:     With a real clock, a call to a provider that never settles is refused timeout at the function's own deadline, the provider's signal fires, and the call tracker lists nothing afterwards
  Why here:  The unit tests run on a fake clock; a real timer and a real abort signal are what the toolbar's status line will rely on
  Setup:     A script that creates a standards service with createStandardsService, adds a provider for ETH_NET_0_1 whose call returns a promise that never settles, and calls blockNumber through callInternal as internal:verifier
  Steps:     1. Record the time and run the call. 2. Print the error code, the elapsed time, whether the signal the provider was handed is aborted, and the tracker's list
  Expected:  Error code timeout after about the deadlineMs of blockNumber (within 200 ms), signal aborted true, tracker list empty
  Failure:   The call hangs: the deadline timer is not armed against a provider that returns a pending promise. The tracker keeps the entry: the router did not end the ticket on timeout
  Evidence:  The script's printed lines
  Status:    open
````

### S1-12b Built-in providers, installStandards, websiteScore through the router, curated built-in

````
PT-S1-12b-1  With the real score provider, trust and use give the same level for five Explore sites
  Added:     2026-10-26, S1-12b, branch wip/int-S1-12b
  Check:     orivon.trust.websiteScore and orivon.use('WEB3_SCORE_0_1').websiteScore answer the same level for five sites listed in Explore, against the real Web3 Score provider
  Why here:  the unit tests use a lookup that answers a fixed figure; only the real provider, with its caches and its per-caller rate, shows that a score asked by code and by trust is one answer and that Explore's sixty asks on a load stay inside the call bucket
  Setup:     the real Web3 Score provider chosen in Settings, and Explore open in a profile that holds both the trust.score grant and a WEB3_SCORE_0_1 read grant
  Steps:     1. From a page in that profile, ask orivon.trust.websiteScore for five Explore sites' addresses. 2. Ask orivon.use('WEB3_SCORE_0_1') websiteScore for the same five. 3. Load Explore once and read how many of its asks were refused limit.
  Expected:  the five pairs are equal (same provider name, same level, or both null); no ask of Explore's load is refused limit
  Failure:   a pair that differs means the two doors keep separate caches or one is not routed through the lookup; limit on the Explore load means the router's bucket for WEB3_SCORE_0_1 (128) is tighter than the lookup's and one of the two needs to give
  Evidence:  the ten replies as text
  Status:    open
````


### S1-13 ENS reads through ETH_NET_0_1_READONLY; provenance names the node; status-chip entries

````
PT-S1-13-1  The site info of vitalik.eth reads 'Proven by Helios at block N' with the light client on
  Added:     2026-10-26, S1-13, branch wip/int-S1-13
  Check:     With the light client on and synced, the site info popover of a real .eth name names Helios as the node that proved the name and a block number, and the Delivery level reads D2
  Why here:  The unit and e2e tests use fixture names and a fake provider; only the real light client against mainnet shows that the node named is the one that answered and that the block is the one it proved
  Setup:     A real build (npm run build) on a machine with internet, the light client switched on in Settings and synced, and an ordinary profile
  Steps:     1. Open vitalik.eth. 2. Open the site info popover and read the Name row and the Delivery level. 3. Read the main log for a line saying a node could not answer
  Expected:  The Name row reads 'Proven by Helios at block N' with N close to the current mainnet block; the popover's line reads 'Name verified by Helios at block N, <age>'; the Delivery level is D2 when the content is an IPFS CID; the log has no line about asking the next Ethereum node
  Failure:   'the light client' in the words means the old wording is still reached from another path; 'As ... said' or D1 means the record lost its proven flag between the host and main; a log line about the next node means Helios was refused for a reason a single-node selection should not have
  Evidence:  A screenshot of the popover and the main log lines mentioning Ethereum
  Status:    open
````

### S1-14a Code-grant prompt, fingerprint-safe asks, ctx.askCodeGrant; new test/integrations area

````
PT-S1-14a-1  A code nothing provides and a code something provides answer in the same time after Allow
  Added:     2026-10-27, S1-14a, branch wip/int-S1-14a
  Check:     Over 20 runs, a page's use(['BTC_NET_0_1']) (no provider) and use(['WEB3_SCORE_0_1']) (the built-in provider) resolve within the same 50 ms window after the person presses Allow on this site, so the page cannot tell from the time which code the browser supports
  Why here:  The unit tests prove no provider is consulted before the answer; only a real page timing a real answer shows that the broker's work after the click does not differ, on this machine's clock, between a provided and an unprovided code
  Setup:     The e2e build (node scripts/build-e2e.mjs) and a throwaway script beside test/integrations/e2e-use-grant-prompt.test.ts that uses its use-support.ts: a bare Web3site, and for each of 20 rounds and each of the two codes a fresh visit, an askUse whose page script records Date.now() when the promise settles, and answerQuestion(app, 'Allow on this site') whose caller records Date.now() just before the press
  Steps:     1. Run the script with node scripts/run-headless.mjs. 2. Read the table of settle time minus press time, per code and round. 3. Run it again with the Web3 Score provider switched off in the profile
  Expected:  The medians of the two codes differ by less than 50 ms and so do their slowest rounds; with the provider off, the score code's column does not move
  Failure:   A column slower by more than 50 ms means the answer waits on a provider or a lookup after the click, so a page could tell what is installed by timing the answer
  Evidence:  The table and the machine it ran on, saved with the run
  Status:    open

PT-S1-14a-2  Six rows from three codes stay readable and scroll inside the panel, and the buttons never scroll off
  Added:     2026-10-27, S1-14a, branch wip/int-S1-14a
  Check:     A page that asks for three codes of two groups each gets one question with six rows that is no taller than the 460 px panel, scrolls its rows, and keeps the three buttons in view whatever the window size
  Why here:  The visual states draw one and two rows; only a real window at the smallest size the shell allows shows that six rows do not push the buttons out, and that a row wraps its provider line instead of widening the panel
  Setup:     A real build, a loopback page registered as a Web3site, a profile with a provider added for ETH_NET_0_1 whose name is 60 characters long, and the window at its minimum size
  Steps:     1. From the page's script call orivon.use(['ETH_NET_0_1', 'BTC_NET_0_1', 'IPFS_0_1']). 2. Look at the question. 3. Scroll the rows with the wheel and with the keyboard. 4. Switch the last row off and press Allow on this site
  Expected:  The panel is the same width as for one row and no taller than 460 px; the rows scroll and the buttons stay below them in view; the long provider name wraps; the last row's switch can be reached with the keyboard; the answer leaves that group out
  Failure:   A button below the fold, a horizontal scroll, text over a chip or a switch that cannot be reached by the keyboard
  Evidence:  A screenshot of the panel at the top and at the bottom of its rows, in light and in dark
  Status:    open
````

### S1-15 Site info 'Uses from your browser' page and summary row

````
PT-S1-15-1  Five rows with long provider names fit the 380 px popover in both themes
  Added:     2026-10-27, S1-15, branch wip/int-S1-15
  Check:     The Uses page of the site info popover, with five rows whose provider names are about 60 characters long, one of them Only this time, keeps every row inside the 380 px popover, wraps the provider line instead of widening the page, scrolls inside the popover once it has grown to the window's lower edge and keeps the Tunnel row and its Change reachable, in light and in dark
  Why here:  The visual state draws three rows with the shortest provider names the browser ships; only a real window with long names from a provider the person added shows the wrap, the height limit and the scroll, and the dim text on both backgrounds
  Setup:     A real build, a website on a name mapped to this computer, and a profile with a provider added for ETH_NET_0_1 and for IPFS_0_1 whose names are 60 characters long; the site holds five groups (ETH_NET_0_1 read and broadcast, IPFS_0_1 read and store, WEB3_SCORE_0_1 read), IPFS store as Only this time
  Steps:     1. Open the site info popover with the key button and press the Uses row. 2. Look at the five rows and scroll the page with the wheel and with the keyboard. 3. Tab to the last switch and to Change. 4. Repeat in the other theme
  Expected:  No horizontal scroll; each row shows its words, then its code and provider in dim type that wraps to a second line; the Only this time tag sits beside the words of the IPFS store row; the page scrolls inside the popover and the Tunnel row at the bottom is reachable by the keyboard; the dim lines read against the surface in both themes
  Failure:   Text running out of a row or over its switch, a page wider than the popover, a Change button that cannot be reached, or dim text that is hard to read in one theme
  Evidence:  A screenshot of the top and the bottom of the page in each theme
  Status:    open
````

### S1-16 Toolbar status chip for outstanding integration calls, including ENS loads

````
PT-S1-16-1  Opening a .eth name through the real light client shows 'Asking your Ethereum node...' on that tab only, and it goes within 100 ms of the answer
  Added:     2026-10-27, S1-16, branch wip/int-S1-16
  Check:     With a real, syncing light client, a .eth name that takes more than half a second to resolve shows the chip in the address pill of the tab loading it and of no other tab, and the chip is gone within 100 ms of the name resolving
  Why here:  The e2e uses a fixture name held by a timer; only the real light client against mainnet takes an unpredictable time and reports its wait through the host's own messages, so only it shows that the chip rides the real wait, not the fixture's
  Setup:     A real build (npm run build) on a machine with internet, the light client switched on in Settings, and an ordinary profile; two tabs, the first on any website
  Steps:     1. In the second tab type a .eth name never opened on this profile and press Enter. 2. Watch the address pill until the page appears, noting when the chip shows and goes. 3. While it shows, switch to the first tab and back. 4. Screen-record the pill if possible
  Expected:  The chip reads 'Asking your Ethereum node...' about half a second after Enter, only on the second tab (the first shows none), and is gone the moment the name resolves, within 100 ms in the recording; a name that resolves in under half a second shows no chip at all
  Failure:   The chip shows on the first tab too (the match is by window, not by tab), stays after the page appears (the wait is not ended on a failed or cancelled resolution), or never shows for a slow name (the wait is not reported by the real resolver path)
  Evidence:  A screen recording of the address pill, or two screenshots (chip shown, chip gone) with the times
  Status:    open
````

### S1-17a Standard code coverage guard and catalogue section; dev code-grant hook
none: a guard and a catalogue section, proved by the guard's own tests and by CI running it.

### S1-17b Code e2e specs: Web3 Score, IPFS, Swarm, ETH_NET read-only, call shape; their catalogue
none: it adds e2e specs, and each proves its own path against a fixture; what needs a real service is under the package that built it.

### S1-18 Code grants carried by the P1 site archive

````
PT-S1-18-1  The import question with several code rows, a long code and a code the browser does not describe fits its panel in light and dark
  Added:     2026-10-27, S1-18, branch wip/int-S1-18
  Check:     The permissions question of an import that carries code grants shows the permission rows, then one row per code group with its code tag and risk chip, then the dim lines for codes this browser does not describe, and none of it is cut or pushes the buttons out of the 440px panel
  Why here:  The e2e spec reads the question's text and chips from the DOM; whether a 96 character code, three chips and two dim lines sit inside the panel in both themes is a matter of pixels that a person has to look at
  Setup:     A test build launched sandboxed, once per theme. A fixture site granted fs and, through its own prompt, remembered WEB3_SCORE_0_1, ETH_NET_0_1 and IPFS_0_1. Its export, with the manifest's permissions.codeGrants edited to add WIDGET_0_1 and a code of 96 characters such as TRADE_0_1@ followed by a long label under a .eth name
  Steps:     1. Export the site, delete it, register the fixture again with the same fs grant. 2. Import the edited export from the site's row and press Replace. 3. Read the permissions question and screenshot it at the top and, scrolled, at the bottom. 4. Switch the rows off and on and read the buttons. 5. Press Not now. 6. Repeat in the other theme
  Expected:  The rows follow the permission row in the order of the archive's codes; each code row wears its tag and chip; two lines under the message read "WIDGET_0_1 · not described by this browser" and the same for the long code, which wraps inside the panel rather than running past it; every line and both buttons are inside the panel in both themes
  Failure:   A cut tag or chip: the row's layout does not hold the code. A button pushed out of the panel: the dim lines or the rows need a height budget. A switch for WIDGET_0_1 or the long code: a code the registry does not describe was offered
  Evidence:  Screenshots of the question per theme, top and bottom
  Status:    open
````

### S1-19 NAMES_0_1 and CRYPTO_ACCESS_0_1 answered by the browser

````
PT-S1-19-1  NAMES_0_1.resolve('vitalik.eth') through the real light client is proven by Helios at a block
  Added:     2026-10-28, S1-19, branch wip/int-S1-19
  Check:     With the light client on and synced, a site that was let look up names is answered the records of vitalik.eth, and the provenance names Helios, says the answer was proven, and gives a block number
  Why here:  The unit tests and the e2e spec answer from fixture names, whose provenance says fixture and unproven; only the real light client against mainnet shows that the node named is the one that answered and that the block is the one it proved
  Setup:     A real build (npm run build) on a machine with internet, the light client switched on in Settings and synced, an ordinary profile, and a local test page served over loopback that calls orivon.use(['NAMES_0_1']) and then handle.resolve('vitalik.eth') and shows the JSON it gets
  Steps:     1. Open the test page and answer the question (it reads "Look up names such as bisq.eth and what they point to", with "Connection L2 · Orivon") with Allow on this site. 2. Read the JSON the page shows. 3. Switch the light client off in Settings, reload the page and call resolve again. 4. Read the main log for a line saying a node could not answer
  Expected:  Step 2: ownerDefault holds a type and a value written as an address (ipfs://, ipns:// or bzz://), records lists any text records the name has, and provenance reads { by: "Helios", proven: true, block: N } with N close to the current mainnet block. Step 3: the call rejects with unavailable and the page learns no reason. The log has no line about asking the next Ethereum node in step 2
  Failure:   proven false or by "fixture" means a fixture resolver answered in a real build; a missing block means the record lost it between the host and main; records that include an entry of type contenthash or link mean the host's filter changed; a value that is not an address means the pointer was not written; a reason in the rejection of step 3 means the router's wording was bypassed
  Evidence:  The JSON of step 2, a screenshot of the question, and the main log lines mentioning Ethereum
  Status:    open
````

### S1-20 Step 1 close-out: gate, adversarial review of the broker and preload diff
none: it fixes no behaviour of a real network or device; Clear browsing data forgetting code grants is proved by test/integrations/e2e-use-clear-data.test.ts.

### S2-01 Contracts: integrations declaration, pre-declared standards
none: it adds types and no behaviour; the loader that reads them (S2-02) and every package after it have their own entries.

### S2-02 Loader: validate integrations, standards and widgets; declaration hashes; update facts

```
PT-S2-02-1  A real site's manifest with a skipped entry loads, and the log names what was skipped
  Added:     2026-10-26, S2-02, branch wip/int-S2-02
  Check:     A site whose manifest declares one integration of a type this build does not know, one whose id is 41 characters, and one valid dashboard installs and opens, and the shell's log names the two skipped entries.
  Why here:  The unit tests call the parser and the loader with stub fetches; only a real fetch through the served origin shows that the warning reaches the shell's log and that the page still opens.
  Setup:     The e2e build; a fixture app served over loopback whose /.well-known/orivon.json has, besides the common fields, "integrations": [{"type":"teleporter","id":"a","name":"A"}, {"type":"dashboard","id":"<41 letters a>","name":"B"}, {"type":"dashboard","id":"home","name":"Home","entry":"index.html"}], "standards": ["BTC_NET_0_1"] and "widgets": [{"id":"w","name":"W","entry":"index.html"}].
  Steps:     1. Launch through node scripts/run-headless.mjs and open the fixture's address. 2. Read the main process log.
  Expected:  The page opens with no error. The log carries two lines starting "[loader] <origin>'s manifest:", one naming integrations[0] and "teleporter", one naming integrations[1] and "id is 41 characters". No line names "standards" or "widgets".
  Failure:   The site is rejected (a skipped entry is treated as an error), or a line is missing (the note never reaches bundle.ts), or "standards" is reported as an unknown top-level field (MANIFEST_KEYS lost it).
  Evidence:  The two log lines and a screenshot of the opened page.
  Status:    open
```

### S2-03a Integration registry model: group kinds, defaults, private-window switch, triage

```
PT-S2-03a-1  Each integration type's row in the install prompt reads in its words and wears the level its number gives
  Added:     2026-10-27, S2-03a, branch wip/int-S2-03a
  Check:     The install prompt for one fixture integration of each of the sixteen types, an extension for all sites and one for a list of sites, and one that asks to keep running with no tab open, shows each grant row with the words of integrationGrantRow and the level of its risk: low for 0-3, amber for 4-6, red with the double press for 7-9, black on red with the stop icon for 10.
  Why here:  The unit tests prove the numbers and that every type has a row; only the drawn prompt shows whether the words read plainly to someone who has not seen the table and whether the colour follows the number. The install prompt draws these rows from the table, so the table's numbers stay provisional until this is run on the drawn prompt.
  Setup:     The e2e build; a loopback fixture site per type under test/apps/integrations whose manifest declares one integration of that type; a profile with no integrations of those types installed; the install prompt of the integration installer.
  Steps:     1. For each fixture, open the site and press Add to browser. 2. Read the grant row and its colour, and whether Add needs a second press. 3. Cancel. 4. Repeat with the extension fixture that names a list of sites, and with a fixture that declares background:true.
  Expected:  catalogue and library: low. address-list, payment, network-node, data-gathering, web3-score, name-resolution, search, link-scheme, extension for a list, and Runs while the browser runs: amber, one press. standard, crypto, tunnel and extension for all sites: red, two presses. account and dashboard: black on red with the stop icon, two presses. The words are the table's, and none reads as a sentence about a different type.
  Failure:   A row in the wrong colour (the prompt read a number other than the table's), a row with no words or another type's words, or a high row that adds in one press.
  Evidence:  A screenshot per row in light and in dark, and the list of rows with their level
  Status:    open
```

### S2-03b Registry stores, service, ctx.integrations; private windows: built-ins plus the copies

```
PT-S2-03b-1  A private window runs the integrations the person allowed, with their grants, and leaves the profile's files as they were
  Added:     2026-10-27, S2-03b, branch wip/int-S2-03b
  Check:     A private window opened from a profile with two installed integrations, one with 'Allow in private windows' on and one off, runs the first with its accepted record and code grants and has no trace of the second, and nothing done in the window changes a file of the profile.
  Why here:  The unit tests cover the copier, the stores and the private storage one at a time over temporary folders; only a real private process, started by the real opener, shows that the folder it was given is the one the registry reads and that nothing it does reaches the profile. The profile's files can be written by an install from a fixture site or by hand, and the switch is set on the integration's detail page.
  Setup:     The e2e build; a profile folder whose integrations/installed.json, grants.json and grants/<principal hash>/codes.json hold two integrations offered from https fixture origins (the files an install writes, or ones written with the service), only the first with "privateWindows": true; a copy of the profile folder kept to compare with afterwards.
  Steps:     1. Launch the profile through node scripts/run-headless.mjs and open a private window. 2. In the private session's folder, read integrations/installed.json, grants.json and the grants folder. 3. In the private window use the Integrations page (S2-06) to reorder a built-in and to try to turn the first integration off, and open a fixture site that asks for a code, answering Always. 4. Close the private window, and compare the profile folder with the copy.
  Expected:  Step 2: only the first integration's rows, its record and its principal's codes.json are in the private folder, and no code grants file of any site. In step 3 the reorder holds in the window, turning the integration off is refused with the private-window words, and no file in the private folder is written. Step 4: the profile folder is byte-identical, and the private folder is gone after the process ends.
  Failure:   The second integration or a site's code grants are in the private folder (the copier ignored the switch or the principal kind), a file in the private folder changes after step 2 (a store wrote in a private session), or the profile folder differs (the private session wrote to the profile).
  Evidence:  The listing of the private folder after step 2 and step 3, and the diff of the profile folder
  Status:    open
```

```
PT-S2-03b-2  The order and state of the built-ins carry into a private window, and a change made there does not come back
  Added:     2026-10-27, S2-03b, branch wip/int-S2-03b
  Check:     A built-in node reordered below an installed one and a built-in resolver turned off in a normal window are in that order and state in a new private window, and a change made in the private window is gone from the next normal window.
  Why here:  The unit tests prove builtins.json is copied with the preferences and that the service keeps the person's place; only the real shell, restarted, shows that the place survives a restart next to an installed row and that the private window's memory-only changes do not leak back through the shared folder.
  Setup:     The e2e build; a profile with one installed network node for IPFS_0_1 and the built-in IPFS node, the Integrations page (S2-06) or the service used to put the built-in below it and to turn the built-in Ethereum name resolver off.
  Steps:     1. In a normal window make the two changes. 2. Quit and start again, and read the order and state. 3. Open a private window and read the same. 4. In the private window turn the resolver on. 5. Close the private window and read the normal window's state.
  Expected:  Step 2 and step 3: the installed node first and the built-in below it, the resolver off. Step 5: the resolver is still off.
  Failure:   The built-in is back above the installed node after the restart (builtins.json was not written with installed.json), the private window shows the defaults (builtins.json is not in the snapshot), or the resolver is on in the normal window (the private session wrote the profile).
  Evidence:  The two lists read at step 2 and step 3, and builtins.json before and after
  Status:    open
```

```
PT-S2-03b-3  An active installed row that is not allowed in private windows leaves its code to the built-in there
  Added:     2026-10-27, S2-03b, branch wip/int-S2-03b
  Check:     With an installed wallet active for a currency and the built-in wallet idle beside it, a private window answers a call for that currency with the built-in wallet, and with the installed one only once its 'Allow in private windows' switch is on.
  Why here:  The unit tests cover the registry over temporary folders; only a real page calling the code in a real private window shows which provider answered, and that the choice does not depend on the order the files were read.
  Setup:     The e2e build; a profile with the built-in wallet idle and one installed wallet active for the same code, offered from an https fixture origin, its switch off.
  Steps:     1. Open a private window and call the code from a fixture page. 2. In a normal window turn the installed wallet's switch on, open a new private window and call it again.
  Expected:  Step 1: the built-in answers and the installed wallet is never asked. Step 2: the installed wallet answers.
  Failure:   The call finds no provider in step 1 (the idle built-in was not handed the group), or the installed wallet answers in step 1 (the switch was ignored).
  Evidence:  The provider that answered in each step
  Status:    open
```


### S2-04 Built-ins registered; router reads the registry; health incl. unmet uses

```
PT-S2-04-1  Turning the IPFS node off shows 'Needs setup: Turned off in Integrations, under Loading' within two seconds, and working again once the node answers
  Added:     2026-10-28, S2-04, branch wip/int-S2-04
  Check:     The IPFS node's row reads needs setup, in the words of the Loading view, within two seconds of the person turning the node off, and reads working again after it is turned on and its /health answers.
  Why here:  The unit tests feed the health table fake node states and settings; only the real shell shows that the node's own state, the setting and the page reach each other in time, and that the node, started again, reports ready only once /health answers.
  Setup:     The ordinary build with the real IPFS node (not the e2e build, which serves IPFS from its own endpoints); the Integrations page (S2-06) and its Health view (S2-07b), or ctx.integrationHealth read from the main process, for the row 'builtin:ipfs-node'.
  Steps:     1. Open the Integrations page and read the IPFS node's row. 2. In Integrations, under Loading, set the IPFS node row to Off. 3. Read the row again within two seconds. 4. Set it to On and open an ipfs:// address so the node starts. 5. Read the row while the node starts and after.
  Expected:  Step 1: working (or starting). Step 3: Needs setup: Turned off in Integrations, under Loading. Step 5: starting while the node starts, then working once /health answers.
  Failure:   The row still reads working after two seconds (the page does not hear the setting change), the row reads failing in step 3 (the setting did not come first), or it reads working while the node is still starting.
  Evidence:  A screenshot of the row in each step, with the time of each read
  Status:    open
```

```
PT-S2-04-2  With the light client off, ENS reads 'Needs setup: no Ethereum node' and 'Find one' opens the sheet for the code
  Added:     2026-10-28, S2-04, branch wip/int-S2-04
  Check:     Turning the Ethereum light client off makes the built-in ENS row read 'no Ethereum node' with the code ETH_NET_0_1_READONLY attached, the Health card offers 'Find one', and pressing it opens the missing-provider sheet for that code.
  Why here:  The unit tests cover the table that finds an unmet use and the sheet separately; only the real shell shows the two joined by the card, and that the sheet opens for the code the health carries.
  Setup:     The ordinary build with ORIVON_ETH_LIGHT_CLIENT=on for the first read; the Health view (S2-07b) of the Integrations page, and the sheet of S1-14b.
  Steps:     1. Open the Health view with the light client on and synced: ENS is not listed. 2. In Settings, under Web3, turn the light client off. 3. Read the Health view. 4. Press 'Find one' on the ENS card. 5. Turn the light client on and read the view again.
  Expected:  Step 3: a card for ENS reading Needs setup: no Ethereum node, with 'Find one'. Step 4: the sheet for ETH_NET_0_1_READONLY opens. Step 5: the card is gone once the client has synced; while it syncs the Ethereum light client's own card reads still syncing.
  Failure:   ENS keeps working with the light client off (the unmet use looks only at the router, which still has the row), the card names no code (the sheet cannot open), or ENS stays on the card after the client has synced.
  Evidence:  A screenshot of the card before and after, and the sheet's title
  Status:    open
```

```
PT-S2-04-3  The tunnel, the load order and uBlock Origin chosen elsewhere show in the registry, and a built-in cannot be removed
  Added:     2026-10-28, S2-04, branch wip/int-S2-04
  Check:     In the Integrations page the active tunnel, the order and mode of the 'Load sites from' sources and the switch of uBlock Origin match what Settings and the Extensions page say, and no built-in row offers Remove.
  Why here:  The unit tests drive the mirrors with fake settings and extension events; only the real shell shows the settings store and the session's extension events reaching them, and a profile that has never seen the registry starting with every row in place.
  Setup:     The ordinary build, a new profile (uBlock Origin is installed into it).
  Steps:     1. Open the Integrations page and read Tunnel, Loading and Extensions. 2. In Settings, under Tunnels, choose your own SOCKS5 address. 3. In Integrations, under Loading, move the IPFS gateways row above the IPFS node and set the HTTP row to On. 4. In the Extensions page turn uBlock Origin off, then remove it. 5. Read the Integrations page after each step, and again after a restart.
  Expected:  Step 1: Nym active, the sources in their default order, uBlock Origin on. Step 2: the SOCKS5 row active and Nym idle. Step 3: the gateways above the node, HTTP on. Step 4: uBlock Origin off, and still listed, off, after the removal. The same after the restart, uBlock Origin still listed and off. No built-in row has a Remove button.
  Failure:   A row keeps its old state after the setting changed (a mirror is not started or not listening), or a built-in row disappears.
  Evidence:  A screenshot of the page after each step
  Status:    open
```

### S2-05a Install plan and its checks: reach class, governance, runnable gate, cycles, private
none: the plan and its checks are pure functions with no screen or device of their own; the install prompt and runner that use them (S2-05b) and the entry points (S2-05c) have the entries.

### S2-05b Install prompt and runner: grant record, integration-principal code grants, conformance

```
PT-S2-05b-1  Installing a second real score provider shows its badge, no network-node rows, and no uses from the browser
  Added:     2026-10-28, S2-05b, branch wip/int-S2-05b
  Check:     Adding a real Web3 Score provider from its site draws one question that names the provider and its site, shows the site's score badge, lists the provider's own grants, has no row for a network node, and says 'Uses from your browser: none'.
  Why here:  The unit tests and the end-to-end spec use a provider the test serves on this computer; only a provider published at a real name shows the checks reading its published files and the score of a real site.
  Setup:     The ordinary build, a profile with the Web3 Score provider set, a second real provider site that declares itself as an integration.
  Steps:     1. Open the second provider's site in a tab. 2. Add what it offers, from the site's panel or the Integrations page. 3. Read the question without answering. 4. Press Cancel, then add it again and press Add to browser.
  Expected:  Step 3: the title reads 'Add <name> to your browser?', the origin has the site's score beside it, one required row reads 'Web3 Score provider: judges every site you visit', there is no row about a node, and the line 'Uses from your browser: none' is shown. Step 4: Cancel adds nothing and leaves no file; the second time the provider is listed in the Integrations page and the Web3 Score settings can choose it.
  Failure:   A row for a network node or a code appears, the badge is missing, the question is asked twice, or Cancel leaves the provider listed.
  Evidence:  A screenshot of the question and of the Integrations page afterwards
  Status:    open
```

### S2-05c Install entry points: site info 'Brings its own', Add from a site, Delete of a site

```
PT-S2-05c-1  Deleting a real site that provides a score provider names the provider on the armed Delete, and then neither the site's data nor the provider remains
  Added:     2026-10-28, S2-05c, branch wip/int-S2-05c
  Check:     With a real site's Web3 Score provider added from that site, the armed Delete in Settings > Web3sites names the provider, and after the second press neither the site's data nor the provider is left in the browser.
  Why here:  The end-to-end spec uses a fixture site and a provider the test serves on this computer; only a provider published at a real name shows the removal against the host, the files and the grants a real site leaves.
  Setup:     The ordinary build; a real site that offers a Web3 Score provider, opened once and allowed so that Settings > Web3sites lists it; the provider added from the site's panel (the key, Uses, Brings its own, Add to browser).
  Steps:     1. Open Settings > Web3sites and open the site's row with no tab of the site open. 2. Press Delete once and read the line under the buttons. 3. Press it again. 4. Open the Integrations page, and look in the folder the browser keeps for the site.
  Expected:  Step 2: the button reads 'Click again to delete' and one red line reads 'Press again to delete. This also removes what <site> added to your browser: <the provider's name>.' Step 3: the row leaves the list. Step 4: the provider is not listed, Web3 Score settings no longer offer it, and the site's folder and its files held for the provider are gone.
  Failure:   The line does not name the provider, the provider stays listed or still answers, or its files remain.
  Evidence:  A screenshot of the armed row and of the Integrations page afterwards
  Status:    open
```

### S2-06 orivon://integrations page: types sidebar, per-type lists with drag order, back to

````
PT-S2-06-1  Dragging a row, and Alt+Up / Alt+Down, feel right in a list of six, in both themes
  Added:     2026-10-28, S2-06, branch wip/int-S2-06
  Check:     in a group of six rows a drag by the grip follows the pointer, the drop line shows the gap the row would land in, the row lands there, a drop line and a lifted row read in the light and the dark theme, and Escape puts everything back
  Why here:  the specs prove that the order changes and persists; whether the gesture feels right (a threshold that is too small, a line hard to see, a lifted row that hides what is under it, a list that scrolls the wrong way) is only seen by a person using a pointer
  Setup:     the e2e build; a profile whose built-ins include six network nodes for one code (describe them through the dev hook `__orivonDevIntegrations.seedBuiltIns` before opening the page), the system theme set to light and then to dark
  Steps:     1. Open orivon://integrations and choose Network nodes. 2. Press on the grip of the fourth row, move up slowly and watch the drop line, then release over the gap above the second row. 3. Press on the grip of the first row and press Escape before releasing. 4. Focus the grip of the last row and press Alt+Up four times, then Alt+Down once, reading the page's announcements. 5. Reload the page. 6. Repeat 2 to 4 in the other theme
  Expected:  the line appears only between rows and follows the pointer without lag; the fourth row ends second and the rows renumber 1 to 6; Escape leaves the order as it was and no row stays lifted; each Alt+Up moves the row one place and keeps the keyboard on its grip, and the announcement says where it went ("X moved to 5 of 6"); after the reload the order is the one last made; the line and the lifted row are clearly visible in both themes
  Failure:   a row drops in the wrong place (the position is counted before the row is lifted out), a drag starts from a click or from a press on the name (the grip is the only handle), the keyboard is lost after a move (a control without its `data-focus` key), the page redraws under the pointer mid-drag (the redraw gate), or the line is invisible in one theme
  Evidence:  a screenshot of the drag in each theme with the line showing, and one of the list after the drop
  Status:    open
````

```
PT-S2-06-2  A row Orivon turned off reads its reason at a glance and offers only Remove, in both themes
  Added:     2026-10-28, S2-06, branch wip/int-S2-06
  Check:     an installed integration and a built-in that Orivon turned off read 'Turned off by Orivon: <reason>' in text as strong as a working row's, have no switch, and the installed one has a Remove that takes two presses
  Why here:  the specs prove the words, the missing switch and the refusal; whether a long reason wraps cleanly inside the row, reads as a warning and not as an ordinary 'Off', and whether the Remove is found where the switch used to be is only seen by a person looking at the page
  Setup:     the e2e build; one installed network node and three built-ins for one code (describe them through `__orivonDevIntegrations.seedBuiltIns`), then mark the installed node and one built-in with `__orivonDevIntegrations.turnOff({ <id>: '<a reason of sixty characters or more>' })` and reload the page; the system theme set to light and then to dark
  Steps:     1. Open orivon://integrations and choose Network nodes. 2. Read the two rows. 3. Press Tab through the rows and note where the keyboard stops on each. 4. Press Remove on the installed row once, wait five seconds, then press it twice. 5. Repeat in the other theme
  Expected:  both rows read 'Turned off by Orivon: ' and the reason, wrapping onto a second line inside their own column without moving the other columns; neither has a switch; only the installed row has Remove, it reads 'Click again to remove' after the first press and goes back to 'Remove' after the wait, and the second press removes the row and keeps the built-in
  Failure:   the words are dimmed like an ordinary Off row, the reason is cut with no way to read it (no title), a switch or Make default is offered, the built-in has a Remove, or the keyboard cannot reach Remove
  Evidence:  a screenshot of the two rows in each theme, and one of the list after the removal
  Status:    open
```

### S2-07a Integration detail page with provider overrides, verified badge, connection level

```
PT-S2-07a-1  Helios's detail page reads right while syncing, after sync, and with the light client off
  Added:     2026-10-28, S2-07a, branch wip/int-S2-07a
  Check:     the page of the built-in Ethereum light client tells the truth about the node as it starts, as it is ready and as it is switched off, and its Health, connection line and private-windows answer follow
  Why here:  the specs pin the words for a given health; only the real light client shows how long each state lasts, whether the page keeps up with it, and whether the connection line is still on screen when the rating comes back late
  Setup:     the ordinary build with ORIVON_ETH_LIGHT_CLIENT=on, a profile that has never run the light client; the Integrations page open on the entry for the Ethereum light client
  Steps:     1. Open orivon://integrations, choose Network nodes and open the Ethereum light client. Read Health at once. 2. Wait until the client has synced and read it again, and the connection line. 3. Turn the switch in Health off and read the page. 4. Turn it on again. 5. Open the page in a private window and read the Private windows part
  Expected:  step 1 says it is starting and the switch is on; step 2 says Working, and the connection line names a level and who rated it (or says not rated); step 3 says Off, the line about what it provides stays, Restart is gone; step 4 goes back through starting to Working; step 5 says Orivon runs it there too and offers no switch
  Failure:   the page keeps saying starting after the client is ready, the connection line is blank or shows an old level, Restart stays after the switch is off, or a private window offers the switch
  Evidence:  a screenshot of the page in each state
  Status:    open
```

```
PT-S2-07a-2  A real private window opened from a profile with an allowed score provider: the provider answers for a site, and nothing changed there is in the profile after it closes
  Added:     2026-10-28, S2-07a, branch wip/int-S2-07a
  Check:     the provider the person allowed in private windows answers for a site there, and a move or a switch made there is gone with the window
  Why here:  the spec proves the copy and the files; only a real window shows a score answered by the copy's provider for a real site, and that closing the window leaves the profile as it was
  Setup:     the ordinary build; a profile with a Web3 Score provider installed from a site and allowed on its page, another installed integration of the same site left not allowed, and a reachable site to open
  Steps:     1. Open a private window from the menu. 2. Open orivon://integrations, choose Scores and read the list. 3. Move the provider above the built-in and switch the built-in off. 4. Open the site and read its shield. 5. Close the private window and open a normal one on the profile. 6. Open the same list
  Expected:  step 2 lists the built-in provider and the allowed one and no other integration of the site; step 4 shows a shield answered by the first provider; step 6 lists the providers in the order they had, with the built-in on, and the integration that was not allowed is listed
  Failure:   the provider is missing in the private window, the engine of the same site is listed there, or the move or the switch is still there in the normal window
  Evidence:  a screenshot of the list in each window, and the profile's integrations folder compared before and after
  Status:    open
```


### S2-07b Health view, Loading view moved, Settings 'Integrations' entry

```
PT-S2-07b-1  A real IPFS node switched off and on shows a Health card within two seconds, and the amber dot follows it
  Added:     2026-10-28, S2-07b, branch wip/int-S2-07b
  Check:     with the real IPFS node, turning its row Off in Loading makes a card for it in Health with only Details, the sidebar's Health item gets an amber dot, and turning it On takes both away once the node answers
  Why here:  the specs describe the rows through a hook and switch the setting only; whether the card and the dot keep up with a node that really stops and starts, and that nothing flickers while it starts, is only seen with the real node
  Setup:     the ordinary build (not the e2e build) with the real IPFS node, a fresh profile, orivon://integrations open on Health
  Steps:     1. Read Health: it says Everything is working, or lists only what is not working on this machine. 2. Open Loading, set the IPFS node row to Off, return to Health and read it within two seconds. 3. Press Details on the card and read the page. 4. Set the row to On again, open an ipfs:// address so the node starts, and watch Health while it starts and after.
  Expected:  step 2 shows a card named Orivon's IPFS node with Needs setup: Turned off in Integrations, under Loading, and one button, Details; the Health item has an amber dot. Step 3 opens the entry of the node. Step 4: the card goes away without flicker (the node may show as starting for a moment), and the dot goes with it.
  Failure:   no card after two seconds (the page does not hear the setting), a Remove or a switch on the card, the card still there while the node answers, or a card that comes and goes while the node starts
  Evidence:  a screenshot of Health in each step, with the time of each read
  Status:    open
```

```
PT-S2-07b-2  An installed integration that cannot answer can be put back to the built-in from its card, and Remove asks twice
  Added:     2026-10-28, S2-07b, branch wip/int-S2-07b
  Check:     a card for an installed integration that is placed above the built-ins and cannot answer offers 'Use the built-in instead', which needs a second press and leaves the integration installed and listed below the built-ins; a card for one Orivon turned off offers Remove on a second press and no way to switch it on
  Why here:  the specs install a fixture that uses a code nothing answers; only an integration installed from a real site shows the wording and the buttons against names and addresses a person would see, and a Remove on a real install folder
  Setup:     the ordinary build, a profile with an integration installed from a real site that uses a code no provider answers (or whose service is unreachable), placed above the built-in of its type in its list
  Steps:     1. Open orivon://integrations/health and read the card. 2. Press 'Use the built-in instead', wait three seconds without pressing again, and read the button. 3. Press it, then press again within three seconds. 4. Open the type's list and read the order. 5. On a profile where Orivon has turned that integration off (the revocation list names it), open Health and press Remove twice.
  Expected:  step 1 names the integration, its type and site, how it is doing, and the buttons Details and 'Use the built-in instead'. Step 2: the button reads 'Press again to use the built-in' and returns to its first words after the wait. Step 3: the built-in now sits above it; the card stays while the integration still cannot answer, without the first button. Step 4: the integration is still listed, below the built-ins. Step 5: 'Turned off by Orivon' with the reason, then the card goes after the second press and the integration is no longer installed.
  Failure:   the integration uninstalled by the first press, the built-in not put back, a card without the reason, a switch on a turned-off card, or Remove working on a single press
  Evidence:  a screenshot of the card before, armed and after, and the integrations folder of the profile before and after step 5
  Status:    open
```

```
PT-S2-07b-3  The load order changed in Integrations and read in Settings, a second window and after a restart
  Added:     2026-10-28, S2-07b, branch wip/int-S2-07b
  Check:     an order set by dragging in Integrations, under Loading, is the line Settings shows under Web3, shows in a second window without reloading, survives a restart, and Settings' 'Change in Integrations' and the site info's link both open the Loading view
  Why here:  the specs use one window and one launch; a second window and a restart show whether the table and the line read the one stored value, and a real display shows whether the line is readable and the button sits where a person looks for the setting
  Setup:     the ordinary build, a fresh profile, two windows, one on orivon://integrations/loading and one on orivon://settings/web3
  Steps:     1. Read the line under Web3 ('Load sites from' with the sources in order). 2. In the first window drag the HTTPS row above the IPFS node and set HTTP to On. 3. Read the line in the second window without reloading. 4. Press 'Change in Integrations' there. 5. Quit and start the browser, open Settings under Web3 and Loading. 6. Open a .eth site, open its site info, press Load from, then press Change the order for every site.
  Expected:  step 3 shows the new order and HTTP in the line; step 4 opens the Loading view with the same order; step 5 shows the same order in both; step 6 opens Integrations, under Loading.
  Failure:   the line keeps the old order until a reload, the button opens Settings or an empty page, the order is lost after the restart, or a link opens Settings, Web3 as before
  Evidence:  a screenshot of the line before and after, and settings.json after step 2
  Status:    open
```

### S2-08a Several Web3 Score providers: registry list, per-provider clients, pure mixer

```
PT-S2-08a-1  Two real providers: the first one's level is shown and named, and the shield settles with Explore open
  Added:     2026-10-28, S2-08a, branch wip/int-S2-08a
  Check:     with the official provider and a second provider on, the level shown is the official one's, and a page that makes the browser look up many sites does not slow the shield
  Why here:  the e2e tests serve both providers from this machine; whether a public host, the real ENS lookup of the official provider and a page that asks about sixty sites at once keep the shield quick is only seen on the network
  Setup:     a build of the branch with a profile that never chose a provider (the official one on); a second provider published on a public https host, rating a known site lower than the official one does; Explore installed
  Steps:     1. Install the second provider in Integrations, under Scores, and leave both on. 2. Open the known site and read the shield and the Web3 Score page. 3. Turn the official provider off and read them again. 4. Turn it on and open Explore, then watch the shield of the tab for the length of the load. 5. Open Settings, Web3.
  Expected:  step 2 shows the official provider's level named as such; step 3 shows the second provider's level named as such; the shield of step 4 settles within 3 seconds of the page finishing; the Web3 Score providers row in step 5 sends the person to Integrations and holds no address
  Failure:   the second provider's level is shown while the official one answered, a provider turned off is still asked (see Network in the report page), or the shield keeps spinning while Explore loads
  Evidence:  a screenshot of the shield and the Web3 Score page for steps 2 and 3, and the Network list of the report page after step 4
  Status:    open

PT-S2-08a-2  A profile that held its own provider keeps it, alone, after the update
  Added:     2026-10-28, S2-08a, branch wip/int-S2-08a
  Check:     a settings file that holds a public https provider address becomes the installed "Your provider", the only one on, and the key leaves the file
  Why here:  the unit tests prove the migration on a temporary folder; a real profile with a real settings file and a real second start is the case that decides whether a person keeps the provider they chose
  Setup:     a profile made by the previous build whose settings.json holds web3.scoreProvider set to the address of a provider on a public https host; the build of the branch
  Steps:     1. Start the branch's build on that profile. 2. Open Integrations, under Scores. 3. Look up a known site and read the shield. 4. Quit and read settings.json. 5. Start again and open Integrations, under Scores.
  Expected:  step 2 lists Attila off and "Your provider" on, allowed in private windows; step 3 shows that provider's level named as such and the official provider is never asked; step 4 shows no web3.scoreProvider in the file; step 5 lists the same rows with nothing changed
  Failure:   the official provider is on beside the person's own, the person's provider is missing after the second start, or the key is still in the file
  Evidence:  a screenshot of each list, and the settings file after step 4
  Status:    open
```

### S2-08b Connection levels from the score provider's connection subject; 'not rated' otherwise

```
PT-S2-08b-1  A real provider's connection rating shows, named, for an installed integration, and goes when the provider is turned off
  Added:     2026-10-28, S2-08b, branch wip/int-S2-08b
  Check:     an integration installed from a real Web3site reads "Connection L1 · <provider>" in the code-grant prompt of a site that asks for the integration's code, and "Connection not rated" once that provider is off
  Why here:  the unit and end-to-end tests serve the provider from this machine; whether a provider on a public host, with its connection bucket filed under the identifier the install pinned, is found by a real install is only seen on the network
  Setup:     the branch's build; a Web3 Score provider on a public https host whose connection bucket rates the bundle hash of a real Web3site's integration at Level 1; that provider installed and on, the official one on after it
  Steps:     1. Install the integration from its Web3site. 2. Open a site that asks for the integration's code and read the connection line in the code-grant prompt. 3. Turn the provider off and ask again. 4. Read the Ethereum light client's line in the same kind of prompt.
  Expected:  step 2 reads "Connection L1 · " and the provider's name; step 3 reads "Connection not rated"; step 4 reads "Connection L2 · Orivon"
  Failure:   a level shown that no provider published, the integration's own wording of a level, a level that stays after the provider is off, or a built-in's line changed by the provider
  Evidence:  a screenshot of the prompt for steps 2 to 4, and the Network list of the report page after step 2 (one description file and one connection bucket per provider on)
  Status:    open

PT-S2-08b-2  The official provider publishes no connection subject: a third-party integration reads "not rated", and nothing breaks
  Added:     2026-10-28, S2-08b, branch wip/int-S2-08b
  Check:     with only the official provider on, an installed third-party integration reads "Connection not rated", and the request for its connection bucket that the provider does not have is no error
  Why here:  the official provider is read from IPFS through an ENS name; whether its missing connection folder answers quickly as "no rating" rather than hanging the prompt is only seen with the real name
  Setup:     the branch's build on a profile that never chose a provider; an integration installed from a real Web3site
  Steps:     1. Open a site that asks for the integration's code. 2. Read the connection line in the code-grant prompt. 3. Read the Network list of the report page.
  Expected:  the line reads "Connection not rated" within a few seconds of the page drawing; the Network list shows the description file and one connection bucket asked of the official provider, and no error
  Failure:   the prompt waits on the lookup, a level appears with no provider behind it, or the missing bucket is reported as a provider that did not answer
  Evidence:  a screenshot of the line, and the Network list
  Status:    open
```

### S2-09 Score disagreement UI: site info header, Web3 Score page, mark tooltip, Scores view

```
PT-S2-09-1  Three real providers, one disagreeing: the header, the tooltip and the Web3 Score page read clearly, and the shield follows the level shown only
  Added:     2026-10-28, S2-09, branch wip/int-S2-09
  Check:     with three Web3 Score providers on and one rating a known site lower than the other two, the site info header reads "1 of 3 says L2" in amber, the shield's tooltip names the one that differs, the Web3 Score page lists the three, and the shield keeps the colour of the level shown
  Why here:  the end-to-end and visual tests serve the providers from this machine with short names; how the words wrap in a 380 px popup with real provider names, how the amber reads next to the shield's colours on a real display in both colour schemes, and whether a person understands "says L2" without help is only seen on a real run
  Setup:     the branch's build; three providers published on public https hosts, the first and the third rating a known site Level 4 and the second Level 2, one with a name of 20 or more characters; all three installed in Integrations, under Scores, in that order, and Mixing on; a light and a dark colour scheme
  Steps:     1. Open the known site. 2. Read the shield's colour and hover it for its tooltip. 3. Open the key and read the line under "Connection is secure". 4. Press that row and read "Every provider". 5. Drag the second provider above the first and read steps 2 to 4 again. 6. Turn Mix several providers off at the top of Scores and read them once more. 7. Repeat in the other colour scheme
  Expected:  step 2 the shield is green (Level 4) and the tooltip reads "Website level 4 (Web3), judged by <first>; <second> says L2"; step 3 the header reads "1 of 3 says L2" in amber, with the long name cut at 16 characters wherever a name is shown there; step 4 lists the three providers in order, the first marked "first", each with a shield in its level's colour; step 5 the shield turns orange (Level 2) because the provider that says L2 is now first, the header and the tooltip name no provider (a level this browser observes is not a provider's claim), and the list still shows all three with their own levels; step 6 the header says only the provider that is first judged it and the Web3 Score page has no "Every provider" list; step 7 the amber chip keeps its contrast in both schemes
  Failure:   the shield changes colour for a provider that is not first, the header or the tooltip name a provider while the level shown is the observed one, the header counts a provider that did not judge the page, the amber chip is cut or unreadable, or the list shows a provider turned off
  Evidence:  a screenshot of the popup header, of the Web3 Score page and of the tooltip for steps 2 to 6 in each scheme
  Status:    open
```

### S2-10 Catalogue integrations: content-addressed feeds matched locally; built-in Featured

```
PT-S2-10-1  A real catalogue feed pinned by its content identifier is read ahead of time, and the sheet for BTC_NET_0_1 lists its candidates with scores
  Added:     2026-10-28, S2-10, branch wip/int-S2-10
  Check:     A catalogue added from a real site names its feed as ipfs://<cid>; once the feed has been fetched, a site that asks for BTC_NET_0_1 with nothing providing it gets a sheet whose rows read 'Add <name> to the browser', with 'from <catalogue name> · Score L<n>' and the shield, in the order of the catalogue and then of the score.
  Why here:  The unit tests and the end-to-end spec serve the feed from a fixture gateway and score entries with a fixture provider; only a feed pinned on the real IPFS network shows the fetch through the verifier, the cache file and the real scores of real entries arriving in time.
  Setup:     The ordinary build with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on; a real catalogue site (Explore, once it publishes a feed) whose manifest declares an integration of the type catalogue with the feed ipfs://<cid>; a fixture page that calls orivon.use for BTC_NET_0_1 with the light client's network node off.
  Steps:     1. Open the catalogue's site and add the catalogue from its panel; confirm the question names the feed as an ipfs:// address. 2. Wait a minute, then look for integrations/feeds/<cid>.json in the profile folder. 3. Open the fixture page and allow its request. 4. Read the sheet that follows. 5. Press Continue on the first row and read the install question. 6. Repeat step 3 with the network turned off.
  Expected:  Step 2: the file is in the profile and holds the feed. Step 4: up to five rows above 'Look for one in Explore', each with the catalogue's name from the registry row, a shield and a level or 'Not rated', rated entries before unrated ones of the same catalogue. Step 5: the install question of that entry's site. Step 6: the same rows, with no request to the catalogue's publisher or to the feed's gateways at the time of the request.
  Failure:   No file after a minute means the fetch did not run or the verifier refused a block; rows without a shield mean the score lookup did not answer within 1.5 seconds; a row naming the feed's own name instead of the registry row's means a feed can pass for another catalogue; a request seen in step 6 means a need is not matched locally.
  Evidence:  The cache file, a screenshot of the sheet, and the network log of step 6
  Status:    open
```


### S2-11 Search provider integration type

```
PT-S2-11-1  A real site's search engine, made the default, is searched by the address bar and asked for suggestions through the tunnel
  Added:     2026-10-28, S2-11, branch wip/int-S2-11
  Check:     A search engine offered by a real site at a real name can be added, made the default, searched from the address bar, and, with suggestions on, asked for suggestions only through the tunnel while the whole browser is on it.
  Why here:  The end-to-end spec serves the engine from a fixture site and reads the suggestion request off a local server; only a real engine shows its real answers parsed into rows, and only a running tunnel shows the request leaving by it.
  Setup:     The ordinary build, a profile with Nym built in reachable, and a real site that declares a search integration with a `suggest` address (a SearXNG or Whoogle instance published as a Web3site, or one at an https address).
  Steps:     1. Add the engine from the site and answer Add to browser. 2. Settings > Search: find it under 'Search a site from the address bar' and press Make default; set the address bar to the Web2 and switch on the suggestions. 3. Type two words in the address bar and read the dropdown; press Enter. 4. Turn on Settings > Tunnels > 'Send all of Orivon's traffic through the default tunnel', type again, and read the dropdown. 5. Turn the Nym tunnel off in Settings > Tunnels and type again.
  Expected:  Step 2: the row reads 'from <the site>', has no keyword and no pencil, and the line under the suggestions switch says 'Orivon sends what you type to <the engine>.'. Step 3: the first row reads 'Search <the engine>', suggestions from the engine follow it, and Enter loads the engine's results page. Step 4: the same suggestions arrive, and the engine's site sees the tunnel's address. Step 5: no suggestions arrive, only the history, bookmarks and open tabs, and no request leaves.
  Failure:   The suggestions arrive in step 5 (the request left outside the tunnel), the first row names another engine, or the row offers Edit or Remove.
  Evidence:  A screenshot of the engines list and of the dropdown, and the engine site's log of the addresses that asked
  Status:    open
```

### S2-12a Link-scheme handlers fold into the integration registry behind the SchemeChoices

```
PT-S2-12a-1  A real bitcoin: link with three handlers shows the list; Always remembers; back to the built-in asks again
  Added:     2026-10-28, S2-12a, branch wip/int-S2-12a
  Check:     a link of a scheme three apps can take is a list to pick from, the app picked with Always ticked takes the next link with no question, and putting the built-in back makes the link ask again
  Why here:  the unit and e2e tests drive the list with loopback apps; how the list reads with real names, and whether the way back in Integrations feels like the way out, is only seen by a person with the apps they use
  Setup:     a build of the branch; three apps that list bitcoin: in their manifest and hold a grant (any three of the ported wallets, or three copies of a test app on different ports); a page with a well-formed bitcoin: link
  Steps:     1. Click the link. 2. Read the list. 3. Pick the second app, tick Always, press Open. 4. Click the link again. 5. Open Integrations, under Link schemes, and make Ask each time the active row. 6. Click the link again.
  Expected:  step 2 shows "Open bitcoin: link with", the three apps by name with their address beneath, then Your system's app, selected; step 3 opens the second app with the link; step 4 opens it again with no question; step 6 shows the list again
  Failure:   the list shows a name without its address, the third app is missing, the system's app is not selected, step 4 asks, or step 6 still goes to the second app
  Evidence:  a screenshot of the list, and of the Link schemes list at step 5
  Status:    open
```

### S2-12b Durable bitcoin: and nostr: parsers, wired as strict grammars

```
PT-S2-12b-1  A real page's bitcoin: and nostr: links reach the question only when well-formed
  Added:     2026-10-26, S2-12b, branch wip/int-S2-12b
  Check:     a page link of each scheme is offered to the person only when it parses strictly
  Why here:  the unit tests prove the parsers; whether a real page's click arrives at the dialog with the link shown intact is only seen in a window
  Setup:     a local page with four links: a valid bitcoin: address with an amount, the same with one address character changed, an npub link, and the same npub with one character changed
  Steps:     1. Open the page. 2. Click each link in turn.
  Expected:  the valid bitcoin: and the valid nostr: links each raise the "open in another app" question naming the page and the full link; the two altered links raise nothing
  Failure:   an altered link is offered (a grammar is lenient), or a valid one raises nothing (a grammar refuses what it should read)
  Evidence:  a screenshot of each question
  Status:    open
```

### S2-13 First-visit panel shows pre-declared codes

````
PT-S2-13-1  The first-visit question with declared codes reads well beside capability rows, in light and dark, at the smallest window
  Added:     2026-10-27, S2-13, branch wip/int-S2-13
  Check:     A published Web3site whose manifest declares one capability and two standard codes (BTC_NET_0_1, WEB3_SCORE_0_1) gets one first-visit panel whose code rows are as readable as the capability row, whichever scheme and window size
  Why here:  The visual state draws the question built from fixture facts at the default window; only a real first visit at the smallest window the shell allows shows that three code rows with their provider lines stay inside the panel, scroll their rows rather than push Grant all and Close out of view, and keep the chip, the code and the switch apart
  Setup:     A real build, a Web3site published to a fixture gateway (test/apps/ipfs-gateway) with `capabilities: { fs: {} }` and `standards: ["BTC_NET_0_1", "WEB3_SCORE_0_1"]`, a fresh profile, the window at its minimum size, once with the system in light and once in dark
  Steps:     1. Visit the site's ipfs:// address. 2. Look at the panel. 3. Scroll the rows with the wheel and with the keyboard. 4. Switch the Web3 Score row on with the keyboard alone and press Close
  Expected:  The first row is the capability, the next ones carry a grey code under their words and a chip; every switch is off; Grant all and Close stay in view; the row can be switched with the keyboard, and Close lets the site in holding the capability row left off and the score group on
  Failure:   A button below the fold, a code or a chip drawn over a switch, a switch that is on at the start, or a row that cannot be reached with the keyboard
  Evidence:  A screenshot of the panel at the top and at the bottom of its rows in each scheme
  Status:    open
````

### S2-14 Kill switch: revocation list of hashes, origins and codes; reserved namespaces

```
PT-S2-14-1  The real revocation name answers, and the browser takes the list it serves
  Added:     2026-10-28, S2-14, branch wip/int-S2-14
  Check:     The browser fetches the revocation list from the Orivon name it is built to ask, through the light client and IPFS, and keeps it.
  Why here:  The end-to-end spec serves the list from a loopback address in the test build; only the real name shows the light client proving it, the content read from IPFS gateways and checked against its hash, and the route Orivon's own requests take.
  Setup:     The ordinary build (no test environment variables), a profile with the light client on, the name `revocations.orivonstack.eth` published with a list newer than the one in `resources/integrations/revocations.json`, and a way to read the profile's `integrations/` folder.
  Steps:     1. Start the browser. 2. Wait two minutes. 3. Read `integrations/revocations.json` and `integrations/revocations-checked.json` in the profile folder. 4. Turn the whole browser to a tunnel in Settings and restart. 5. Wait two minutes and read the same two files.
  Expected:  Step 3: `revocations.json` holds the published list (same `issued` date and entries) and `revocations-checked.json` holds a recent `answeredAt`. Step 5: the files are unchanged, or newer if the publisher issued a newer list; the browser shows no question and no error about the list.
  Failure:   No file after two minutes means the name or the fetch did not work (read the log for 'the revocation list could not be fetched'); a file whose `issued` is older than the published list means a stale gateway answer was accepted; a question about the list means the person was asked something they should not be.
  Evidence:  The two files, and the log lines about the revocation list
  Status:    open
```

```
PT-S2-14-2  An installed integration the list names is off with the reason, and cannot be switched on
  Added:     2026-10-28, S2-14, branch wip/int-S2-14
  Check:     A revoked integration shows as turned off by Orivon with its reason, its switch does not turn it on, and adding it again is refused with the same words.
  Why here:  The unit tests and the end-to-end spec read the registry files and the hook outcome; only a person looking at the Integrations page sees the wording, the switch that will not move and that no question opens on a refused add.
  Setup:     The ordinary build, an integration installed from a real site, a revocation list that names its declaration hash with a reason (published at the real name, or placed in the profile's `integrations/revocations.json` with a newer `issued` date than the one in the build before the browser starts), and the Integrations page and health view present.
  Steps:     1. Start the browser. 2. Open the Integrations page and find the integration. 3. Try to switch it on. 4. Open its detail page and read its health. 5. Open the site that offers it and use Add to browser on it again.
  Expected:  Step 2: the row is off. Step 3: the switch stays off and the page says it cannot be turned on. Step 4: the health reads 'Turned off by Orivon: <reason>'. Step 5: no question opens and the refusal reads 'Orivon has turned this integration off: <reason>'. Other integrations of the same site are untouched.
  Failure:   The row is on or idle, the switch turns it on, the health shows another reason, or a question opens for an integration the list names.
  Evidence:  Screenshots of the row, the detail page and the refusal
  Status:    open
```

```
PT-S2-14-3  A private window runs on the profile's list and asks for nothing
  Added:     2026-10-28, S2-14, branch wip/int-S2-14
  Check:     A private window turns off what the profile's kept list names without fetching a list of its own.
  Why here:  The end-to-end spec counts requests to a loopback server and compares files; only a real private window with a revoked integration allowed in it shows the integration missing from the page that uses it.
  Setup:     The ordinary build, an integration allowed in private windows, and the profile's `integrations/revocations.json` naming it. A way to watch the network (a proxy log or the log of the machine's firewall) to see which names the process looks up.
  Steps:     1. Open a private window. 2. Use the feature that integration provides in a private window. 3. Watch the network for two minutes.
  Expected:  The feature that integration provides is not available in the private window (its code is answered by the built-in or by nothing, as when the integration is off). No request for `revocations.orivonstack.eth` leaves the private window's process.
  Failure:   The integration answers in the private window, or the private window's process looks up the revocation name.
  Evidence:  The network log and a screenshot of the feature in the private window
  Status:    open
```

### S2-15a Web3 Score Warnings and Security: format note, parser, mixer, UI

````
PT-S2-15a-1  Two real providers, one warning: the header line, the tooltip, the sign on the mark, the Web3 Score page and the question read clearly and none softens
  Added:     2026-10-28, S2-15a, branch wip/int-S2-15a
  Check:     with two Web3 Score providers on and one warning that a known Level 4 site is phishing, the site info header shows a red "Warning from <provider>: phishing" line, the shield's tooltip ends with the warning, the Web3 mark carries a red "!", the Web3 Score page lists it with its note and names the lowest Security level, and the question the site asks with orivon.use leads with the red line and shows no row softened
  Why here:  the end-to-end and visual tests serve the providers from this machine with short names and one colour scheme at a time; how a long provider name and a long note wrap in a 380 px popup, whether the red "!" is seen on each mark colour (Web2, Web2.5, Web3, Web?, and the red Unprotected plate) in both colour schemes, and whether a person reads "(+1 more)" as another warning without help, is only seen on a real run
  Setup:     the branch's build; two providers published on public https hosts that both rate a known site Level 4, the first warning of phishing with a note of about 120 characters and a name of 20 or more characters, the second giving Security level 2 with a note; both installed in Integrations, under Scores, in that order, with Mixing on; a light and a dark colour scheme; the site asks for a code with a high-risk group (a Web3site that declares a network permission)
  Steps:     1. Open the known site and read the address pill's mark. 2. Hover the shield and read its tooltip. 3. Open the key and read the line under "Connection is secure". 4. Press that row and read the top of the Web3 Score page. 5. Let the site ask for its code and read the question's facts and the chips of its rows. 6. Add a second warning to the first provider's file and read steps 3 and 4 again. 7. Turn Mix several providers off at the top of Scores and read steps 2 and 3 once more. 8. Repeat in the other colour scheme
  Expected:  step 1 the mark reads Web3 with a red round "!" after it, whole and not cut by the pill; step 2 the tooltip reads "Website level 4 (Web3), judged by <first> ... · Warning: phishing (<first>)"; step 3 a red chip reads "Warning from <first, cut at 16 characters>: phishing", left-aligned and wrapping inside the popup; step 4 the page opens on a "Warnings" list with the provider, the kind and the note, then the level, then "Security: Level 2 (lowest, from <second>)" with its note; step 5 the first fact is the red warning line and the rows keep their High chip with the double press; step 6 the chip and the list say "(+1 more)" and list both; step 7 only the first provider's warning remains; step 8 the red keeps its contrast in both schemes
  Failure:   the shield changes colour because of the warning, a row of the question is shown amber while any provider warns, the warning shows no provider name, the sign is cut or unreadable on one of the marks, the chip stretches across the row or overflows the popup, or a provider that is off still warns
  Evidence:  screenshots of the address pill, the tooltip, the popup header, the Web3 Score page and the question for steps 1 to 7 in each scheme
  Status:    open

PT-S2-15a-2  A provider still being asked holds back what a warning would forbid
  Added:     2026-10-28, S2-15a, branch wip/int-S2-15a
  Check:     with the first provider rating a site Level 4 and a second provider that answers slowly and warns about it, a question asked before the second answers shows its rows as they are, not softened, and the warning appears once it answers
  Why here:  the unit tests prove that a mix with a provider still being asked does not unlock; how long a real provider takes over a cold IPFS fetch, and whether the shield and the question settle on the same answer, is only seen against a real slow provider
  Setup:     the branch's build; the first provider on a public https host rating a known site Level 4; the second published on IPFS (a cold fetch of 5 seconds or more) rating it Level 4 with a drainer warning; both installed under Scores, the first above the second; the setting that softens a Level 4 on (the default); the known site declares a high-risk network permission
  Steps:     1. Open the known site at once and let it ask its question while the second provider is still being fetched. 2. Read the row chips and the facts. 3. Answer Not now. 4. Wait for the second provider to answer and let the site ask again. 5. Read the chips and the facts
  Expected:  step 2 the high-risk row reads High and no line says a row was shown as Medium; step 5 the row still reads High, the first fact is the red warning line naming the second provider, and the shield stays at the first provider's Level 4
  Failure:   step 2 shows the row as Medium (a provider that had not answered was taken for one that did not warn), or step 5 shows no warning line
  Evidence:  screenshots of both questions and the time the second provider took to answer
  Status:    open

PT-S2-15a-3  The question an app asks for its own high-risk grant leads with a provider's warning of a Level 4 site, and shows no row softened
  Added:     2026-10-29, S2-15a, branch wip/int-S2-15a
  Check:     an app the chosen provider rates Level 4 and warns is a wallet drainer asks for an unrestricted network grant; the panel opens with the red warning line and the rows stay as risky as they are, where the same app without the warning is shown softened
  Why here:  the end-to-end test serves one short-named provider and reads the panel's text and the rows' warning marks; whether the red line is seen first, whether a provider name of 40 characters fits it, and whether a person reads the unsoftened rows as the provider's doing, is only seen on a real run
  Setup:     the branch's build; one provider on a public https host with a name of 40 characters, rating a known app Level 4 with a drainer warning, chosen in Integrations under Scores; the setting that softens a Level 4 on (the default); the app's manifest asks for an unrestricted network permission; a second known app the provider rates Level 4 without a warning
  Steps:     1. Open the warned app and read the panel it opens with. 2. Answer Not now and open the key, then read its rows. 3. Open the second app and read its panel
  Expected:  step 1 the first fact is a red line "Warning from <the provider>: wallet drainer" that fits the panel on one line or wraps whole, and the network row keeps its High chip and warning colour; step 2 each row of the key carries the warning colour; step 3 the panel shows the rows as Medium with the line saying the provider rates the app Level 4
  Failure:   a row of step 1 is shown as Medium, the red line is missing or cut, or step 3 is not softened (the warning of the first app leaked to the second)
  Evidence:  screenshots of both panels and of the key's rows
  Status:    open
````

### S2-15b Filter verdicts: provider block lists, union with a per-provider off switch, enforced

```
PT-S2-15b-1  A real page with known trackers and uBlock Origin on: the provider's list and uBlock Origin both block, and the page works
  Added:     2026-10-29, S2-15b, branch wip/int-S2-15b
  Check:     on a real news page that loads dozens of trackers and ads, with a Web3 Score provider whose block list names some of the hosts the page asks for and uBlock Origin on with its default lists, both cancel their share, the page still reads and scrolls, and the site info counts only what the provider's list cancelled
  Why here:  the end-to-end spec serves a handful of fixture hosts from this machine; how a real page behaves with a third of its scripts missing (layout, a consent wall that waits for a blocked script, a video that stalls), and whether the count reads as plausible next to uBlock Origin's own badge, is only seen on a real page
  Setup:     the branch's build; a provider on a public https host that publishes a `filters.json` of a few hundred rules, among them the host-suffix rules of two ad networks and one analytics host a chosen news page loads; the provider installed in Integrations, under Scores, with "Use its block list" on; uBlock Origin installed and pinned (the default profile has it); a private window is not used
  Steps:     1. Open the chosen news page with the provider's block list switched off, and note the page and uBlock Origin's badge. 2. Switch "Use its block list" on, in Scores, and open the page again. 3. Read uBlock Origin's badge and the page. 4. Open the key and read the line about blocked requests. 5. Open the page's address in a window of the tunnel profile (the site's tunnel switch on) and repeat steps 3 and 4. 6. Switch the provider's block list off again and reload
  Expected:  step 2 the page reads and scrolls as in step 1, with the ads and the trackers of the two networks missing; step 3 uBlock Origin's badge is as in step 1 or lower by the requests the provider's list took first; step 4 "Blocked N requests (Web3 Score block lists)" with N at least 1 and no more than the requests of the three hosts; step 5 the same blocked, in the profile's session; step 6 the line is gone and the page loads the three hosts again
  Failure:   the page shows a blank or a stuck consent wall that the same page does not show with uBlock Origin alone, the count includes requests uBlock Origin cancelled, the tunnel profile blocks nothing, or the line stays after the list is switched off
  Evidence:  screenshots of the page, uBlock Origin's badge and the key's line for steps 1, 3, 5 and 6
  Status:    open

PT-S2-15b-2  A provider's largest list costs a page load nothing a person notices
  Added:     2026-10-29, S2-15b, branch wip/int-S2-15b
  Check:     with a provider whose `filters.json` holds the 20,000 rules the format allows, loading a request-heavy page takes as long as with no list, and the browser answers while the list is read
  Why here:  the unit test times the matcher alone on this machine; the load a real list adds to a page that makes several hundred requests, and the cost of reading and indexing a 1 MiB file in the first seconds after start on a slow computer, are only seen on a real run
  Setup:     the branch's build; a provider on a public https host with a 20,000-rule `filters.json` close to 1 MiB (half host suffixes, half address prefixes); a request-heavy page such as a large news front page; a computer of the slowest class the project supports
  Steps:     1. Start the browser with the provider on and its block list off, open the page three times and note the load time. 2. Switch the block list on, wait a minute, open the page three times and note the load time. 3. Quit and start the browser with the list on and open the page within the first 20 seconds, then again after a minute
  Expected:  the load times of step 2 are within the noise of step 1 (a few percent); the window stays responsive while the list is read; step 3 the page opens at once, with the list in force only after the first ask, which is about 20 seconds after start
  Failure:   a page load takes visibly longer with the list, the address bar stutters when the list is read or indexed, or a page opened right after start is not blocked after the list has been read until it is reloaded (it need not be: a reload then blocks)
  Evidence:  the three load times for each step and the time the list was read, from the log line "[score-filters] <provider>: a block list of N rules"
  Status:    open
```

### S2-16 Third-party WASM decoders run in a utility process, never in main

```
PT-S2-16-1  A confirmation shows a third party's plain facts, and a looping decoder shows none
  Added:     2026-10-26, S2-16, branch wip/int-S2-16
  Check:     a decoder in an installed integration's bundle produces the facts on the confirmation, and a decoder that never returns costs the page only the missing facts.
  Why here:  the unit and e2e tests drive the decoder host over its message port with fixture decoders; only the wallet's confirmation, reading the decoder of a real installed integration, shows that the facts reach the person and that a decoder that never returns costs the page nothing but the facts line.
  Setup:     a build of the branch; two test integrations whose modules carry a wasm decoder, one that returns "Keep 1.2 kB" and one that loops forever.
  Steps:     1. Install both integrations. 2. From a page, ask for a code of each that needs a confirmation. 3. Read the confirmation of each. 4. Ask the first again right after the second.
  Expected:  the first shows "Keep 1.2 kB"; the second appears within half a second with no facts line; the repeat of the first shows its facts again at once.
  Failure:   the browser freezes during the second (a decoder ran in the main process), or the repeat shows no facts (the host did not recover).
  Evidence:  a screenshot of each confirmation.
  Status:    open
```

### S2-17 Step 2 close-out: gate, adversarial review of the loader, broker and install diff
none: its one change a person sees, the key popup of a refused or dismissed site listing the codes it declares, is driven from a real refused first visit by test/qa/e2e-qa-visual-integrations-review-card.test.ts and its screenshot is read against its Expected line; nothing else it changes needs a real network or device.

### S3-01a The registry owns the load order: migrate P2's strict row model and every other writer

````
PT-S3-01a-1  A profile written before the registry owned the load order keeps its order across the upgrade and a restart does not bring the old order back
  Added:     2026-10-29, S3-01a, branch wip/int-S3-01a
  Check:     A real profile folder from the build before this change, with a load order the person chose, shows the same order and modes under Loading after the first start, no longer holds web3.loadOrder in settings.json, and keeps a change made after that through the next restart
  Why here:  The e2e specs seed a settings file written by the current code; only a profile folder an earlier build really wrote (with its own file version, its own spelling of the order and the older web3.ipfsSource beside it) shows that the migration reads what was really kept and that the key leaves the file for good
  Setup:     A copy of a profile folder from the previous release in which the person moved a row, set the HTTPS row to Ask and chose public gateways for IPFS; a build of this branch (node scripts/run-headless.mjs, never a window)
  Steps:     1. Read web3.loadOrder and web3.ipfsSource from settings.json. 2. Start the build on the copy and open orivon://integrations/loading. 3. Read settings.json again. 4. Move the Swarm row to the top, quit, start again and read the table and settings.json
  Expected:  Step 2 lists the rows in the order of step 1 with its modes, the IPFS node Off and the gateways On when only web3.ipfsSource was held. Step 3 holds neither web3.loadOrder nor web3.ipfsSource. Step 4 lists the Swarm row first
  Failure:   The old order back after step 4: the key is read again at each start (it was not dropped). The default order after step 2: the file's spelling was not read, so look at the line the log names. web3.ipfsSource back in the file: it was written back and will revert the choice
  Evidence:  The two settings.json files and a screenshot of the table after step 2 and after step 4
  Status:    open
````

### S3-01b Endpoint sources: data-kind data-gathering integrations served through the verifier host

````
PT-S3-01b-1  A second IPFS source takes over when the first stalls within the first-load deadline
  Added:     2026-10-29, S3-01b, branch wip/int-S3-01b
  Check:     With the IPFS node's peers blocked and the public gateways stalling on a name's content, a .eth name whose content is on IPFS loads through the row an installed integration brought, within the first-load deadline, the endpoint passing the fence (public address, port 443, a real certificate), and the site info panel names that row as the source, verified; with the row Off the name does not load and the server is asked for nothing
  Why here:  The e2e spec stalls a fixture gateway on loopback and asks a second one with a made-up certificate the test build is told to trust; only a real node with its peers blocked, real public gateways and a real trustless gateway show that the first source's wait ends at its share of the time, that the real name resolves to public addresses alone, that the address the fence checked is the one dialled with the certificate checked against the name, and that a server that knows nothing of Orivon answers the host's requests
  Setup:     A fresh profile; the light client and secure DNS on; a site that offers a data-gathering integration for IPFS with the https endpoint of a real trustless gateway, installed from that site; in Loading the new row On below the Public gateways; the IPFS node's peers blocked (firewall rule on its swarm port) so it finds nothing; a .eth name whose contenthash is IPFS content that gateway serves (bisq.eth), with the public gateways made to stall on its blocks (a route to them dropped)
  Steps:     1. Open orivon://integrations/loading and read the new row's badge, name, note and mode. 2. Open bisq.eth and time it. 3. Wait for the page. 4. Open the site info panel and read Loaded from, Tried first and the Load from choices. 5. Set the new row to Off, open the name in a new tab and read the page
  Expected:  Step 1 reads IPFS, the integration's name, a note that says Verified, who brought it and which server sees which content you open, and On. Step 3 shows the page within the first-load deadline. Step 4 names the new row as the source, with the words verified, the rows above it under Tried first, and lists it among the Load from choices. Step 5 says no source could load the name and points at Loading; the gateway's log shows no request after the row went Off
  Failure:   A page that names the fence's refusal: the endpoint resolved to a private address or is not on port 443. A blank tab past the deadline: the rows above held the whole time, so look at the order in Loading and at the host's start. The name loading while the row is Off: the order was not read
  Evidence:  A screenshot of the Loading row and of the panel, and the gateway's request log for steps 3 and 5
  Status:    open
````

### S3-01c 'No source yet [Find one]' rows for record types nobody gathers
none: the row, its Find one button and the sheet are driven from a real Loading page by test/integrations/e2e-loading-find-one.test.ts against a fixture catalogue, and their screenshots are read against the states of test/qa/e2e-qa-visual-loading.test.ts; what a real catalogue lists is PT-S2-10-1.

### S3-02 Source reports checked, level capped by the source, re-ask extended to code grants

````
PT-S3-02-1  A site loaded through a third-party source rated Level 2 shows at most Level 2 with the explanation, and through the built-in node its own level
  Added:     2026-10-29, S3-02, branch wip/int-S3-02
  Check:     A name whose content a Web3 Score provider judged Level 4 shows Level 4 when the built-in IPFS node loaded it, and at most Level 2 when an installed IPFS source that a provider rated Level 2 loaded it, with the Web3 Score page saying "Capped at Level 2: loaded through <source>, which is rated Level 2." and the shield's tooltip saying "capped by its source"; the same source with no rating gives the same Level 2 and says it is not rated by any Web3 Score provider
  Why here:  The e2e spec serves the source from a fixture gateway on loopback and the ratings from a fixture bucket; only a real installed source, a real provider's connection rating and a real tab show that the rating found for the source is the one the cap reads, that the explanation and the tooltip draw legibly, and that moving the row up and down in Loading changes what the same name shows
  Setup:     A fresh profile; a Web3 Score provider on a public https host that judges a real .eth name's content Level 4 and rates the bundle hash of a real data-gathering integration for IPFS at Level 2 (a second integration with no rating beside it); both integrations installed from their sites and On in Loading, below the IPFS node; the name's content on IPFS
  Steps:     1. Open the name with the IPFS node On and read the shield, its tooltip and the Web3 Score page. 2. Turn the IPFS node and the public gateways Off so the rated source loads it, open the name in a new tab and read the same three. 3. Turn the rated source Off and the unrated one On, open the name in a new tab and read the Web3 Score page. 4. Turn the IPFS node back On and open the name again
  Expected:  Step 1 reads Level 4 with no explanation of a cap. Step 2 reads Level 2, the tooltip says "capped by its source (<name>)", and the page says "Capped at Level 2: loaded through <name>, which is rated Level 2." beside the judged Level 4. Step 3 reads Level 2 and "which is not rated by any Web3 Score provider". Step 4 reads Level 4 again
  Failure:   Level 4 at step 2 or 3: the cap was not applied, so look at the source name on the evidence page (a missing "Loaded from" row means the source was not reported). A cap on step 1 or 4: the built-in node was taken for an installed source. The explanation with the wrong level: the rating of another integration was read, so look at the row's id
  Evidence:  A screenshot of the shield tooltip and of the Web3 Score page after each of steps 1 to 3, and the connection bucket request in the provider's log
  Status:    open
````

### S3-03 Widened score identifiers in Orivon

````
PT-S3-03-1  A real Arweave transaction and a real torrent are asked of the provider under their widened identifiers
  Added:     2026-10-26, S3-03, branch wip/int-S3-03
  Check:     The identifier Orivon builds for a real Arweave transaction id, a real torrent's v2 info-hash and a real v1 info-hash is the one a provider publishing those types lists
  Why here:  The unit tables use made-up values; only real ids from the live networks, against a provider's real bucket file, show that the forms match what the networks and the provider actually write (case, padding, the 1220 prefix)
  Setup:     A real Arweave transaction id, the magnet link of a real v2 torrent and of a real v1 torrent, and a provider bucket file with an entry for each (S3-04 once Attila accepts them)
  Steps:     1. Build each identifier with scoreIdOf from the id as the network spells it. 2. Take the first hex characters of the SHA-256 of each identifier and fetch that bucket from the provider. 3. Find the entry by its id
  Expected:  Every identifier is found in its bucket; the v1 entry is marked as the older hash by the provider's own text
  Failure:   An id refused by scoreIdOf, or built in a case or prefix the provider does not list
  Evidence:  The three identifiers and the bucket files they were found in
  Status:    open
````

### S3-04 Attila accepts the widened identifiers
none: the change is in web3-score-manager, and a provider that publishes the widened identifiers is the setup of PT-S3-03-1, which finds them in a real bucket.

### S3-05 Step 3 close-out: gate, adversarial review of the verifier and loader diff
none: it writes documents and changes no behaviour; each step 3 package has its own entry or its reason.

### S4-01 Contracts: page-hosted integration API, incl. provideTunnel

````
PT-S4-01-1  A real component builds against the integration WIT world and transpiles for the browser
  Added:     2026-10-26, S4-01, branch wip/int-S4-01
  Check:     A component written against resources/wit/orivon-integration.wit builds with the repository's toolchain, imports no wasi:sockets, and jco transpiles it with an export named provider and an import named uses
  Why here:  The unit guards read the WIT as text and the parser accepts it; only a real guest compiler and the transpiler show that the node-table value type and the world can be implemented and called from JavaScript
  Setup:     Rust with the wasm32-wasip2 target, wasi-sdk and jco (any recent release). A throwaway crate that implements the provider interface by echoing its arguments and calls uses once
  Steps:     1. Build the crate for wasm32-wasip2 against the WIT folder. 2. List the component's imports and exports with jco wit. 3. Transpile it with jco and call provider.call from Node with a text value, a bytes value and an object value
  Expected:  Step 2 lists orivon:integration/uses as the only import (no wasi:sockets, no wasi:cli beyond what the guest runtime adds) and orivon:integration/provider as the export. Step 3 returns each value unchanged
  Failure:   A wasi:sockets import: the world gained an ambient network and the seal is open. A transpile error on the value type: the node table is not usable from JavaScript and the encoding needs replacing
  Evidence:  The jco wit output and the call results
  Status:    open
````

### S4-02a Sealed host session and view serving the integration's own bundle, proven by the full

````
PT-S4-02a-1  The seal probe under a whole-browser Nym tunnel: the discard proxy is not overwritten and nothing reaches the front
  Added:     2026-10-28, S4-02a, branch wip/int-S4-02a
  Check:     With the whole browser on the Nym tunnel, a sealed host's session still answers the discard port for a loopback address and a name, its entry loads, and the probe page's every attempt leaves nothing at the tunnel's front or at any loopback probe
  Why here:  The e2e spec proves the seal against a SOCKS5 fixture standing in for the tunnel; only a real Nym circuit shows that the tunnel's own stop of a new session cannot land after the host's rule and open the loopback bypass, and that nothing a host sends reaches the front it would otherwise be pointed at
  Setup:     The e2e build; a profile whose settings have network.tunnel.everywhere on with the Nym tunnel and Nym running; the seal probe site pinned by test/integrations/e2e-host-seal.test.ts's helpers (seal-probe-support.ts) into a loader store, and the front's listener (route/front.ts) watched for connections, for instance with ss -tnp on its port
  Steps:     1. Start the host through __orivonDevIntegrationHostSeal.open with mode sealed. 2. Read resolveProxy for http://127.0.0.1:65000/ and https://example.test/ and tunnelOf. 3. Run every kind of the probe page and type into its field. 4. Wait three seconds and read the probe's arrivals and the front's connections
  Expected:  Step 2 answers PROXY 127.0.0.1:9 for both addresses and tunnelOf reads held. Step 4 shows no arrival at any probe port and no new connection at the front's port from the host's process
  Failure:   A resolveProxy answer that names the front or DIRECT: the tunnel's adoption of the session overwrote the discard rule and the host can reach what the tunnel reaches. An arrival at a probe: a kind the seal does not stop, to be named in docs/architecture/egress.md
  Evidence:  The resolveProxy answers, the probe's arrivals and the front's connection list
  Status:    open
````


### S4-02b Host pool, HostProcess adapter, cap, preload entry check, never attributed, busy check

````
PT-S4-02b-1  Memory of an idle host with four hosts live stays under 100 MB each
  Added:     2026-10-28, S4-02b, branch wip/int-S4-02b
  Check:     With the cap of four hosts reached and nothing running in any of them, each host's renderer holds under 100 MB, so the cap is a limit the machine can carry
  Why here:  The unit tests count hosts and the e2e spec runs one; only a real run of four renderers on the person's machine, with a page like a real integration's, shows what the cap costs in memory
  Setup:     The e2e build; a profile with four installed integrations that host a page, from the probe site or four sites, installed through __orivonDevIntegrationHosting.install; a system monitor, or app.getAppMetrics() read through Playwright
  Steps:     1. Start the host of each of the four with __orivonDevIntegrationHosting.start. 2. Wait a minute with no call into any. 3. Read the working set of each host's process (the pid from __orivonDevIntegrationHosting.hosts) and of the browser process. 4. Start a fifth and read __orivonDevIntegrationHosting.live
  Expected:  Step 3 shows each host under 100 MB. Step 4 shows four hosts live, the one used least recently gone
  Failure:   A host over 100 MB at rest: the cap is too high for a machine with little memory, or the host page loads more than the integration's own files, and MAX_LIVE_HOSTS or the page needs changing. A fifth host live beside four: the cap does not hold
  Evidence:  The working set of each process and the list of live principals
  Status:    open
````

### S4-03 Inbound channel over a port; nested calls with on-behalf-of, remaining deadline, depth

````
PT-S4-03-1  The channel on Windows and macOS: a page function's error code, the abort signal and a withdrawn nested call behave as on Linux
  Added:     2026-10-28, S4-03, branch wip/int-S4-03
  Check:     On a Windows and a macOS build, a function of a hosted page that throws 'invalid' reaches the channel as 'invalid', its context.signal fires at the browser's deadline and when the asker leaves, and a request it made inside the call is withdrawn
  Why here:  The e2e spec runs on this machine's Electron only; contextBridge's copying of errors and AbortSignals and the silence of a MessagePortMain are platform behaviours that Electron's issues describe differently per system, and only a run on each shows them
  Setup:     node scripts/ci/cross-os.mjs for the branch with the spec test/integrations/e2e-inbound-channel.test.ts added to its run (its evidence comes back to qa-artifacts); the page node of test/apps/integrations/eth-node-page/
  Steps:     1. Run the spec on each system. 2. Read the checks named 'a function that throws invalid reaches the channel as invalid', 'the page's signal fires at that deadline' and 'withdraws the request the page made inside it'
  Expected:  Every check passes on each system, with the browser's timeout within two seconds of the deadline
  Failure:   A code read as 'unavailable' where the page threw 'invalid': the main world's wrapper does not run on that system, and a node fails conformance at install. A signal that never fires: the cancel message is not delivered and a slot is held until the host ends
  Evidence:  The spec's JSON report from each system
  Status:    open
````

````
PT-S4-03-2  A page that provides its code late: the first call waits only while the host is young
  Added:     2026-10-28, S4-03, branch wip/int-S4-03
  Check:     A node whose page calls provide a few seconds after load is asked at once, and the browser answers 'unavailable' to the asker once the host is no longer young, then answers when the page has provided
  Why here:  The wait is bounded by the host's age and the call's deadline, which a unit test drives with a fake clock; the real cost of a heavy page load, and what the person sees while the wait runs, needs a real renderer with a slow script
  Setup:     The e2e build; a copy of the eth-node-page fixture whose node.js waits four seconds before it calls provide; installed through __orivonDevIntegrationHosting.install
  Steps:     1. Start the host. 2. At once, route a chainId call with __orivonDevIntegrationHosting.routed and note how long it takes and what it answers. 3. After eight seconds, route it again
  Expected:  Step 2 answers 'unavailable' after about three seconds (the wait for a young host), not at the call's deadline. Step 3 answers 1
  Failure:   Step 2 waiting for the call's whole deadline: a slow page blocks every asker for fifteen seconds. Step 3 answering 'unavailable': the late provide was not read
  Evidence:  The two results with their durations
  Status:    open
````

````
PT-S4-03-3  The hop cost on a busy machine
  Added:     2026-10-28, S4-03, branch wip/int-S4-03
  Check:     With ten tabs loading and a download running, the 95th percentile of a request and reply between the browser and a hosted page stays under 50 ms, and the idle figures match the ones the ADR records
  Why here:  The e2e spec measures with nothing else running and bounds the result loosely; the cost that decides whether an integration can serve a page's burst of lookups is the one a person's busy machine pays
  Setup:     The e2e build, launched by hand through node scripts/run-headless.mjs on a machine that is not shared with other work; the eth-node-page fixture installed; ten tabs of a heavy site; a large download
  Steps:     1. Run __orivonDevIntegrationHosting.roundTrips for a thousand chainId calls through the channel. 2. Compute the median and the 95th percentile. 3. Repeat with the machine idle
  Expected:  The idle figures are within a factor of two of the ADR's; the busy 95th percentile is under 50 ms
  Failure:   A busy 95th percentile far above the idle one: the channel shares the main thread with work that starves it, and a resolver that asks several lookups per page load needs the work moved
  Evidence:  The two sets of figures
  Status:    open
````

````
PT-S4-03-4  A hostile page tries to speak as another declaration, forge a reply and reach the bridge
  Added:     2026-10-28, S4-03, branch wip/int-S4-03
  Check:     A page in a host document that patches Function.prototype, Promise.prototype.then, Error and the structured clone of its own objects cannot read or change what the main-world installer hands the browser, cannot call a code its entry does not declare in uses, and cannot answer a call it was not sent
  Why here:  The unit tests run the installer in a plain realm; only a real isolated world and main world, with a page that is out to break the bridge, show what a page can reach of the objects the bridge copies
  Setup:     The e2e build; a copy of the eth-node-page fixture whose node.js, before it calls provide, replaces Function.prototype.call and apply, Promise.prototype.then, Object.prototype getters for 'code', 'serving' and 'ok', and Error.prepareStackTrace, then provides the code and keeps the objects it was handed; installed through __orivonDevIntegrationHosting.install, with a second declaration of the same site beside it
  Steps:     1. Start both hosts and call each through __orivonDevIntegrationHosting.routed. 2. In the hostile page, try use('ETH_NET_0_1') with the code not in its uses, a handle call with a made-up serving, and a second provide. 3. Read the browser's log of struck messages and the answers of the second declaration's calls
  Expected:  The patches change nothing in the answers; the undeclared code is denied; a made-up serving makes a call on the page's own behalf at depth 1; the second declaration's answers are unchanged
  Failure:   An answer changed by a patched prototype: the installer uses a primitive the page can replace, and it must keep its own reference to it. A call served as another declaration: the principal is read from something the page controls
  Evidence:  The routed answers, the strike log and the hostile page's own record of what it saw
  Status:    open
````

### S4-04 Socketless WASI component runner in the host's Worker

````
PT-S4-04-1  A hand-edited glue that names a socket is refused at install, and a component that reads and writes many files answers in the Worker within a call's deadline
  Added:     2026-10-28, S4-04, branch wip/int-S4-04
  Check:     Glue edited by hand to import wasi:sockets or wasi:http is refused when the site is installed, whatever the component's hash says, and a component that does many file operations per call still answers inside the deadline of its function when it runs in the host's Worker over the origin's private file system
  Why here:  The unit tests read the glue as text and run the committed fixture, which touches no file; only a real site with a real component that does disk work shows whether a refusal is reached in a real install and what a file operation costs in a Worker over OPFS
  Setup:     The e2e build, __orivonDevIntegrationHosting, the site test/apps/integrations/component-logic/ served as a fixture .eth name, and a second copy of it whose glue has one line added that reads imports['wasi:sockets/tcp']. A component that stores and reads back a few hundred small files per call (any component built against the integration WIT that uses wasi:filesystem), installed the same way
  Steps:     1. Install the edited copy with install and read the refusal. 2. Install the disk-heavy component and start its host. 3. Call its function that writes and reads 300 files, ten times, through callProvided, and note each call's time. 4. Read the host's time to answer the first call (the Worker starting) and the calls after it
  Expected:  Step 1 is outcome refused with code glue-refused, the edited glue named, and no row, no record and no folder of the site. Step 3 answers every call, each well inside the function's deadlineMs. Step 4 gives the cost of starting the Worker and of a call, to put in the hosting document
  Failure:   Step 1 installs: the check reads only part of what the glue can name and a socket reaches the Worker. A call past its deadline in step 3: file operations over OPFS cost more than a deadline of a few seconds allows, and a component that stores a database needs a deadline, a cache or a batch call decided before one is published
  Evidence:  The refusal's words, the list of installed ids, and the time of each call
  Status:    open
````

### S4-05a Integration principal on the broker net path: egress reach rule and own route identity

````
PT-S4-05a-1  A real SOCKS5 proxy sees one sign-in name for a site, another for its integration and a third for a second declaration
  Added:     2026-10-27, S4-05a, branch wip/int-S4-05a
  Check:     With a site set to go through a SOCKS5 proxy, the proxy is signed in to under a different user name by the site's pages, by an egress integration the site offers, and by a second egress integration of the same site
  Why here:  The unit tests read the user name from a fixture proxy that the test itself wrote; only a proxy that logs its sign-ins, reached by a running host that opens a socket for an installed integration, shows that the name on the wire differs and does not leak the offering origin
  Setup:     Runs once an egress integration can be installed (the egress fixture of S4-05b). A SOCKS5 proxy that logs the user name of each sign-in (for example ssh -D with a logging wrapper, or a small script). A site offering two egress integrations with different declaration ids. The site set to Through the proxy in Tunnels
  Steps:     1. Load a page of the site that fetches a public address. 2. Make the first integration open a socket to a public echo address. 3. Make the second integration do the same. 4. Read the proxy's log
  Expected:  Three sign-ins with three different user names, each 32 hexadecimal characters, none containing the site's address; repeating step 2 signs in under the same name as the first time
  Failure:   Two of the names equal: the integration shares an identity with the site or its sibling and the proxy can link them. A name that reads as the origin: the key is not hashed. A sign-in that is missing: the integration left directly while the site was routed
  Evidence:  The proxy's log with the three sign-ins
  Status:    open
````

````
PT-S4-05a-2  A socket an integration opened direct ends when the whole browser is sent through a real tunnel, and its next socket leaves by the tunnel
  Added:     2026-10-27, S4-05a, branch wip/int-S4-05a
  Check:     An integration of a site that follows the browser's default holds an open socket to a public address; turning on Send everything through the tunnel ends that socket with revoked, and the integration's next socket leaves through the tunnel
  Why here:  The unit tests call the broker's revoke by hand and drive the hub with a fake store; only a real Nym or SOCKS5 tunnel shows that the browser-wide switch reaches a socket opened before it, and that the new socket's exit address is the tunnel's
  Setup:     Runs once an egress integration can be installed (the egress fixture of S4-05b). A real Nym tunnel or a SOCKS5 proxy on a second machine. A public echo service that answers with the caller's address. The site offering the integration has no route entry of its own
  Steps:     1. Make the integration open a socket to the echo service and note the address it answers with. 2. Leave the socket open and turn on Send everything through the tunnel in Settings. 3. Read the socket's closed result. 4. Make the integration open a new socket to the echo service
  Expected:  Step 3 reports revoked, not an idle close. Step 4 answers with the tunnel's exit address, not the one from step 1. With the site set to off in Tunnels, step 2 leaves the socket open
  Failure:   The socket stays open after step 2: a direct connection outlives the tunnel and the person's address is still in use. Step 4 answers the first address: the integration was not routed after the switch
  Evidence:  The two echoed addresses and the closed result
  Status:    open
````

````
PT-S4-05a-3  Real names that answer with this machine's or the local network's addresses are refused by an integration, and a public one is reached
  Added:     2026-10-27, S4-05a, branch wip/int-S4-05a
  Check:     Through the system resolver, an integration's connect to a name that resolves to 127.0.0.1, to a private address, or to both a public and a private address is denied, and a connect to a name that resolves only to public addresses succeeds
  Why here:  The unit tests give the broker a resolver stub; only the machine's real resolver shows what real wildcard-DNS names answer, how a name with a public and a private record is returned, and that no second lookup happens between the check and the dial
  Setup:     Runs once an egress integration can be installed (the egress fixture of S4-05b), on a machine with internet. Names: one that answers 127.0.0.1 (a wildcard-DNS service), one that answers 192.168.1.1, and a DNS zone the tester controls with one name holding a public and a private record. A public host that accepts a TCP connection
  Steps:     1. Make the integration connect to each name on port 80. 2. Connect to the public host. 3. Connect to the literal address ::ffff:127.0.0.1 and to the decimal spelling of 127.0.0.1 (2130706433)
  Expected:  Step 1 and step 3 are all denied, and a listener on the machine's port 80 sees no connection. Step 2 connects
  Failure:   A connection reaches the listener: the reach rule or its re-check after the dial is open. A denial for the public host: the rule is too narrow
  Evidence:  The result of each connect and the listener's log
  Status:    open
````


### S4-05b Egress integrations: sockets over the channel, routed fetch in the host, fixture

````
PT-S4-05b-1  Nym on for the whole browser: an egress integration's connections use a different SOCKS5 user name than its site's tabs
  Added:     2026-10-28, S4-05b, branch wip/int-S4-05b
  Check:     With Send everything through the tunnel on and a real Nym tunnel, the connections of an installed Bitcoin node reach the tunnel's front under a user name of their own, not the user name of the tabs of the site that offered it
  Why here:  The e2e spec reads the user name at a SOCKS5 fixture that accepts any sign-in; only a real Nym front shows whether it gives the two names separate circuits, and whether a node that runs for hours keeps its circuit apart from the site's tabs
  Setup:     A build with a Nym tunnel set up and Send everything through the tunnel on; a Web3site that offers a Bitcoin node (test/apps/integrations/btc-node-page/ published, with a real block explorer address in its config.js) and one open tab of that site
  Steps:     1. Install the node and let it answer a balance request. 2. Open the front log of the tunnel and read the sign-in names of the connections to the explorer and of the connections the site's tab made. 3. Close the tab and ask the node for a balance again
  Expected:  The explorer is reached under one name that no connection of the tab uses, before and after the tab closes; the tab's connections use another name
  Failure:   One name for both: the integration shares the circuit of the site's tabs and the explorer can link the node's addresses to the person's browsing. A name that changes between requests of the node: its circuit is rebuilt for each connection and the node is slow
  Evidence:  The front log lines for both names and the node's two answers
  Status:    open
````

### S4-12a Third-party Tunnel bridge: provideTunnel streams, loopback SOCKS5 server, fixture tunnel

````
PT-S4-12a-1  The relay tunnel carries a large download from a public server on Windows and macOS, byte for byte
  Added:     2026-10-29, S4-12a, branch wip/int-S4-12a
  Check:     A 100 MB file fetched through the loopback SOCKS5 server of the relay tunnel on Windows and on macOS arrives with the checksum the server publishes, and the host's memory does not grow with the size of the file
  Why here:  The e2e spec moves 10 MB over loopback on the CI machine; how fast MessagePortMain moves frames on each operating system, and whether the credit windows keep memory flat on a slow link, only shows on a real network and a real machine
  Setup:     A build on each system with the relay tunnel installed (test/apps/integrations/relay-tunnel/ published as a Web3site) and its SOCKS5 address and password read from the test seam; a public HTTPS file of about 100 MB with a published SHA-256
  Steps:     1. Run curl --socks5-hostname with the tunnel's user name and password on the file and write it to disk. 2. Compare the SHA-256. 3. Read the memory of the host's renderer process before the download, in the middle and after it
  Expected:  The checksum matches and the host's memory in the middle is within a few MB of the memory before
  Failure:   A wrong checksum: a frame was lost or reordered. Memory that grows with the download: the credit is returned before the client has taken the bytes. A stall: a credit that is never returned
  Evidence:  The two checksums, the three memory readings and the time each system took
  Status:    open

PT-S4-12a-2  A quiet connection through the tunnel is not ended, and a host that dies ends the connections it carried at once
  Added:     2026-10-29, S4-12a, branch wip/int-S4-12a
  Check:     A WebSocket held open and silent for ten minutes through the relay tunnel is still open; when the relay tunnel's renderer is killed, the connection ends in the same moment and the next connection works
  Why here:  The unit specs run the timers with a fake clock, and the e2e spec kills the host once on one system; how a real server, a real NAT and the operating system's own timeouts treat a silent connection, and what the person sees in the page, are measured by hand
  Setup:     The relay tunnel installed, the whole browser sent through it, and a page of a site that opens a WebSocket to a public echo server and sends one message every ten minutes; the process monitor open
  Steps:     1. Open the page and leave it for ten minutes. 2. Send a message from the page. 3. End the process of the tunnel's host in the process monitor. 4. Look at the page, then reload it
  Expected:  The message of step 2 is echoed on the same connection; after step 3 the page shows its connection closed within a second and the reload loads through the tunnel again
  Failure:   A connection closed in step 1 or 2: a quiet stream was ended by the idle timeout. A page that still shows the connection open after step 3, or a reload that loads directly: the stream or the route outlived its tunnel
  Evidence:  The page's console, the times of each step and a screenshot of the page after the reload
  Status:    open

PT-S4-12a-3  A real Tor circuit per identity when the tunnel integration speaks to Tor
  Added:     2026-10-29, S4-12a, branch wip/int-S4-12a
  Check:     Two sites sent through a tunnel integration that isolates by the token it is given appear to a what-is-my-address service under different exit addresses, and one site keeps its address across its connections
  Why here:  The browser hands the integration a token per identity and cannot check what the integration does with it; whether a real Tor integration gives each token a circuit of its own can only be seen against Tor
  Setup:     A tunnel integration that speaks to Tor and passes the token as the SOCKS sign-in, installed; two sites in the tunnel profile, or two installed apps, each sent through it
  Steps:     1. Open the address service in each site and note the exit address. 2. Reload each three times. 3. Open it in a third site
  Expected:  The first two sites show different addresses, each keeps its own across the reloads, and the third differs from both
  Failure:   One address for several sites: the integration ignores the token, and its Web3 Score should say so. An address that changes on every reload: the token changes between streams of one identity
  Evidence:  The addresses seen by each site and the integration's version
  Status:    open
````

### S4-06 Lifetime manager, Background execution, health strikes, fallback, health surfaces

````
PT-S4-06-1  Closing the last window ends every host within five seconds and leaves no renderer behind
  Added:     2026-10-29, S4-06, branch wip/int-S4-06
  Check:     On Linux, with hosts running (one that asked for Background execution and one started by a call), closing the last window quits the browser, every host's renderer is gone within five seconds, and no zombie or orphaned renderer is left
  Why here:  The e2e spec reads the main process and the pids it recorded; only the person's own process list, on a desktop session, shows a renderer that is left or a defunct child that no parent collected
  Setup:     The e2e build or a packaged build on Linux; a profile with an integration given Background execution and one that is not, installed through __orivonDevIntegrationHosting.install; ps, or a system monitor
  Steps:     1. Start the browser; the background host starts by itself. 2. Start the other host with __orivonDevIntegrationHosting.start. 3. List the browser's processes with ps -ef --forest and note the two hosts' renderers. 4. Close the only window with its close button. 5. List the processes again after five seconds
  Expected:  Step 5 shows no process of the browser, no renderer of a host, and no process marked defunct
  Failure:   A renderer or a process of the browser left after five seconds: a host kept the process alive, or the quit did not wait for the hosts. A defunct process: a host's exit was not collected
  Evidence:  The ps output of steps 3 and 5
  Status:    open
````

````
PT-S4-06-2  A component that exports background.run keeps working between calls, and is started again after it ends
  Added:     2026-10-29, S4-06, branch wip/int-S4-06
  Check:     A component built against integration-with-background, installed with Background execution on, starts its run when the browser starts, with no tab of its site open; when the run ends it is started again after one second, then two, then four; the third ending inside ten minutes makes the integration failing in the Available networks popup and stops the run
  Why here:  The e2e specs run the committed fixture component (test/apps/integrations/component-background/), whose run returns at once, and the supervisor with a fake Worker; only a component whose run really works for a while, ends and fails on a desktop shows the real timing, the Worker's memory and what the person sees
  Setup:     A component whose run loops for a few seconds and then returns (and one that returns at once, like the committed fixture), published on a site the tester controls with background: true on its declaration, built against the integration-with-background world as the BUILD.md of the component fixture describes; the browser with the Background execution switch on for it
  Steps:     1. Start the browser and open no tab of the site. 2. Read the host's Workers in the task manager (Shift+Esc) or the main process log. 3. Wait for the run to end and watch the log. 4. Let it end twice more. 5. Open the Available networks popup. 6. Turn Background execution off for the integration in Integrations, without restarting the browser, and read the task manager again
  Expected:  Step 2 shows one host process and the run working with no tab open. Step 3 shows 'its background run ended' and a start again after about a second; the next waits about two, then four. After step 4 the popup of step 5 has a card 'Failing: stopped 3 times' with 'Open in Integrations', the host is gone from the task manager and nothing starts it again for a minute. After step 6 the host is gone from the task manager with no restart of the browser, no second Worker starts, and the component answers calls as before, starting its host on the call
  Failure:   The run stops for good after its first ending, or restarts with no wait (a busy loop in the process list), or is never counted so the integration is never failing, or still runs with the switch off
  Evidence:  The main process log with the endings and their times, the task manager at step 2, a screenshot of the popup at step 5
  Status:    open
````

### S4-07 On-the-fly integrations scoped to their origin, ended with the site's last page, also

````
PT-S4-07-1  A site's own integration answers while any tab of the site is open and its host exits within two seconds of the last one
  Added:     2026-10-29, S4-07, branch wip/int-S4-07
  Check:     With the site's own integration chosen, closing one of two tabs of the site leaves the integration answering, and closing the last tab ends its host within two seconds
  Why here:  The e2e spec asserts the end within eight seconds so a loaded machine does not fail it; the two-second bound is a statement about a person's own computer and a real tab strip, which only a run on an idle machine shows
  Setup:     The e2e build on Linux with a fresh profile; the fixture site of test/apps/integrations/onthefly-site/ served as a .eth name by the rig of test/web3/app-update-support.ts; ps, or a system monitor
  Steps:     1. Open the site in two tabs and allow it the price code; choose "Use the site's own Site price feed" in the sheet. 2. Ask the site for a price in both tabs. 3. Close one tab and ask in the other. 4. List the browser's processes with ps -ef --forest and note the host's renderer. 5. Close the last tab of the site and list the processes again after two seconds
  Expected:  Step 3 still answers with the feed's price. Step 5 shows no renderer of the host, and the profile's integrations folder holds no on-the-fly-bundles folder for the site
  Failure:   An answer in step 3 that fails: the first tab's close ended the host, so the page count is read per tab and not per site. A renderer left after two seconds in step 5: the host outlives the site; read the log for the page count of the origin
  Evidence:  The ps output of steps 4 and 5 and the answers of steps 2 and 3
  Status:    open
````

````
PT-S4-07-2  In a real private window a site's own integration answers while the site is open, is gone with the window, and leaves nothing in the profile
  Added:     2026-10-29, S4-07, branch wip/int-S4-07
  Check:     A site's own integration is offered in a private window, answers while the site is open there, and after the window closes neither the remembered choice nor the files it ran from nor a session of the host is anywhere in the profile
  Why here:  The e2e spec starts a whole run as a private session; a person opens a private window from a normal one, with the normal window's profile beside it, and only a real run shows that nothing of the private window reaches that profile's files
  Setup:     The e2e build on Linux with a fresh profile; the fixture site of test/apps/integrations/onthefly-site/ served as a .eth name; a file listing tool (find, with -newer)
  Steps:     1. Start the browser and note the time. 2. Open a private window from the menu and open the site there. 3. Allow the price code, choose the site's own feed in the sheet and ask for a price. 4. Close the private window. 5. List every file in the profile modified after step 1 and read integrations/on-the-fly.json if it exists. 6. Open the site in the normal window and ask for the price
  Expected:  Step 3 shows the site's own feed first and selected in the sheet and the price answers. Step 5 lists no on-the-fly.json, no on-the-fly-bundles folder and no folder or file named for an integration host's session. Step 6 gets null and the sheet again, with the choice not remembered
  Failure:   An on-the-fly.json with the site in it: the choice was written from the private window, which a later private window or a copy of the profile would read. A host session folder: the host's partition has a persist: prefix
  Evidence:  The file listing of step 5 and the sheet of step 6
  Status:    open
````

### S4-08a Network nodes from third parties: install gate lifted, conformance at install

````
PT-S4-08a-1  A real third-party Ethereum node: it passes the offline tests, answers from the first place, and the badge is not shown for refusals alone
  Added:     2026-10-29, S4-08a, branch wip/int-S4-08a
  Check:     A page node that reads a real Ethereum endpoint is added from a site, passes the tests of ETH_NET_0_1_READONLY at install, is moved above the browser's own node, and answers a wallet's balance read
  Why here:  The fixture answers from a static map. Only a real endpoint shows the codes a real node reports for a wide range of logs and for text that is no address, and whether the page's own fetch is routed as the install expects
  Setup:     A site at a name of its own that offers test/apps/integrations/eth-node-page/ reading a public Ethereum JSON-RPC endpoint in place of its static map; the person's Web3 Score providers off
  Steps:     1. Add the node from the site and read the question. 2. Add it. 3. In Settings > Integrations move it above the browser's own Ethereum node. 4. Open a site that reads a balance
  Expected:  The question says 'Checked: 2 tests passed' and 'Connection: Not rated'. The detail page shows no 'Verified implementation' chip. The balance the site reads is the endpoint's
  Failure:   A refusal with a count such as '1 of 2 failed': the endpoint reports another code for a range that is too wide, and the page must map it. A chip shown for refusals alone: the predicate lost its 'answered' count
  Evidence:  The question's facts, the detail page, and the balance the site shows
  Status:    open
````

````
PT-S4-08a-2  The install's test host on Windows and macOS: it starts over the pinned files, ends, and leaves nothing when the node fails
  Added:     2026-10-29, S4-08a, branch wip/int-S4-08a
  Check:     On a Windows and a macOS build, adding the passing node and the failing node of the spec leaves what the spec checks on Linux: no host, no row, no record and no files for the failing node, and a cleared session for both test hosts
  Why here:  The spec runs on this machine's Electron only. Clearing a session and removing the folder of a pinned bundle behave differently where a file is held open, so a leftover partition or folder shows only on those systems
  Setup:     node scripts/ci/cross-os.mjs for the branch with test/integrations/e2e-third-party-node.test.ts added to its run
  Steps:     1. Run the spec on each system. 2. Read the checks named 'it is refused for failing its tests', 'none of its files were kept' and 'no host of it is left'. 3. Look in the profile for a Partitions folder named for the failing node
  Expected:  Every check passes on each system, and no folder of the failing node is in the profile
  Failure:   A folder of the bundle left on Windows: a file held by the closing host stopped its removal, and a later add of the same site is refused as 'Update the integrations of <site> first'
  Evidence:  The spec's JSON report from each system and the profile folder listing
  Status:    open
````

````
PT-S4-08a-3  A node page that never provides its code, or hangs a call: the install refuses it in about the call's deadline and does not wait for ever
  Added:     2026-10-29, S4-08a, branch wip/int-S4-08a
  Check:     A node whose page never calls provide, and one whose getBalance never settles, are each refused at install with the count of tests that failed, and the person is never asked
  Why here:  The unit tests drive the host with a fake that answers at once. A page that is silent shows how long a person waits behind 'Adding...' and whether the host is stopped when the install gives up
  Setup:     The e2e build; two copies of the eth-node-page fixture, one whose node.js never calls provide and one whose getBalance returns a promise that never settles; each offered by a site at a name of its own
  Steps:     1. Start an install of the first site through __orivonDevIntegrationInstall and time it. 2. Do the same for the second. 3. List the hosts with __orivonDevIntegrationHosting.hosts
  Expected:  Each install ends as refused ('did not pass the tests for ETH_NET_0_1_READONLY') within the function's deadline plus the wait for a young host, no question opens, and the list of hosts is empty
  Failure:   An install that outlives the deadline: the channel waits for the page and the install holds its turn, so no other add or removal can run. A host left in the list: the end of the test host was skipped on the way out
  Evidence:  The two outcomes with their durations and the list of hosts
  Status:    open
````

````
PT-S4-08a-4  A node whose content a Web3 Score provider rated: the question shows that level and who gave it
  Added:     2026-10-29, S4-08a, branch wip/int-S4-08a
  Check:     With a Web3 Score provider on that files a connection evaluation under the hash of the node's bundle, the question for the node says 'Connection: L<n> by <provider>', and the row of the added node shows the same level in the Integrations page
  Why here:  The unit tests hand the runner a rating. Only a real provider, asked over the network while the files are fetched, shows whether the three-second wait is enough and whether the level comes back for the hash the files are pinned under
  Setup:     A score provider whose connection bucket holds an entry for the sha256 hash of test/apps/integrations/eth-node-page/ as published, switched on in Settings; the eth-node-page site
  Steps:     1. Add the node and read the question's facts. 2. Add it and open its row in the Integrations page
  Expected:  The fact reads the provider's level and name in the question, and the row reads the same level. With the provider off, both read 'Not rated'
  Failure:   'Not rated' with the provider on: the ask is made under another identifier than the one the provider files the content under, or the wait is shorter than the provider's answer
  Evidence:  The question's facts and the row, with the provider on and off
  Status:    open
````

### S4-08b ENS reads through the person's first Ethereum node; CCIP-Read in the node path

````
PT-S4-08b-1  A real third-party Ethereum node above Helios: the name reads "As <node> said, not proven" with a lower level, and Helios back restores "Proven by Helios"
  Added:     2026-10-29, S4-08b, branch wip/int-S4-08b
  Check:     With a real Ethereum node added from a site and moved above the browser's own node, a name with a contenthash opens, its site information reads "As <node> said, not proven" and a lower level, and moving Helios back above the node reads "Proven by Helios" again for the same name without waiting for anything to expire
  Why here:  The fixture node answers from a static table and follows one scripted lookup. Only a real node shows the time a real first hop costs inside the 45 second mount budget, the revert data a real resolver gives for an offchain name, and that a name already open shows the new order at its next load
  Setup:     A real Ethereum node added as a page node (for example the page of PT-S4-08a-1 reading a public JSON-RPC endpoint); a name whose contenthash is onchain, and one whose resolver answers by CCIP-Read (a name under an offchain resolver); Helios synced; no site holding broad grants
  Steps:     1. Open the onchain name and read its site information. 2. Open the offchain name and read it. 3. In Settings > Integrations move the node above Helios, reload both names and read them. 4. Move Helios back above the node, reload both names and read them. 5. Move the node above Helios again and turn the node's endpoint off, then reload a name
  Expected:  Step 1 and 2 read "Proven by Helios". Step 3 reads "As <node> said, not proven" for both with a lower level, and the offchain name loads with the lookups made by the node. Step 4 reads "Proven by Helios" at once. Step 5 loads the name through Helios after the node's share of the time, and reads "Proven by Helios"
  Failure:   A name that stays "Proven by Helios" after step 3: the mount made under the old order was served again. A name that reads "not proven" after step 4: the order did not reach the host. A load that fails in step 5: the first node was given all of the time, or its failure was final
  Evidence:  The site information of each name after each step, and the time step 5 took
  Status:    open

PT-S4-08b-2  A real Ethereum node placed above Helios fetches the lookups of an offchain name itself, through its own egress, and no lookup goes out from the browser
  Added:     2026-10-29, S4-08b, branch wip/int-S4-08b
  Check:     With a real node first, an offchain name (one whose resolver answers by CCIP-Read) opens, and the lookups it needed were fetched by the node page over https on port 443, not by the browser's own verifier
  Why here:  The fixture node checks a lookup's address against a table and fetches nothing, so no spec shows that a page-hosted node can reach a CCIP gateway under its egress and the module's fence (POST, https, port 443). Only a real node and a real gateway show it
  Setup:     The real node of PT-S4-08b-1 above Helios; a name under an offchain resolver; the node's network log or a proxy that shows its outgoing requests
  Steps:     1. Open the offchain name. 2. Read the requests the node page made and the requests the browser's own verifier made
  Expected:  The node page made the gateway requests (POST, https, port 443) and the name loads; the verifier made none to the gateway
  Failure:   The name does not load while the node is first: the node's egress or the module's fence refuses the gateway. A gateway request from the verifier: the browser followed the lookup itself
  Evidence:  The two request logs and the name's site information
  Status:    open
````

### S4-09a Third-party data sources: DATA_GATHERING_0_1 module, gather protocol, install gate
none here: this package's entries are under its other heading, `S4-09a Third-party data sources: the gather protocol, and the install gate lifted for a source that runs as a page`, further down.


### S4-09b Page-visible data gathering: DATA_GATHERING_0_1 fetch answered by the browser through
none here: this package's entry is under its other heading, `S4-09b A page fetches a record by its address through the person's sources`, further down.


### S4-10 Integration updates and publisher change: re-ask and stop; the integration bundle moves

```
PT-S4-10-1  A real .eth name sold inside the NameWrapper stops the integrations added from it
  Added:     2026-10-29, S4-10, branch wip/int-S4-10
  Check:     Transferring a wrapped .eth name to another account stops the integrations of the site it names at the next look, although the registry's owner (the NameWrapper contract) did not change.
  Why here:  The unit tests read a stubbed registry and wrapper at a stubbed block, and the specs name a fixture owner; only a real name on the real chain shows that the owner read of the wrapped name goes through the light client's proof and that the person is told the new account.
  Setup:     A wrapped .eth name the tester owns, with a contenthash to a fixture site that declares one Search integration; a second account to receive it; the browser with the light client on and an Ethereum node that proves its answers.
  Steps:     1. Add the integration from the name through Integrations > Add from a site. 2. Transfer the name to the second account in the ENS app and wait for the transaction to be final. 3. Wait for the next look (30 minutes, or restart the browser and wait one minute). 4. Open the Available networks popup. 5. Press Review. 6. Press Accept and open the Integrations page.
  Expected:  After step 3 the integration is off and the popup of step 4 has a card 'Needs your OK: new publisher' with Review and Remove. The question of step 5 names the old account under Was and the new one under Now. After step 6 the integration is on again and no question is asked at the next look.
  Failure:   Nothing happens after the transfer (the wrapper's owner was not read), the card appears with no way to answer it, Accept records an account other than the one shown, or the integration answers calls between steps 3 and 6.
  Evidence:  A screenshot of the card and of the Review question, and the main process log of the look.
  Status:    open
```

```
PT-S4-10-2  A site routed through Nym is never looked at, and nothing is asked of the network for its name
  Added:     2026-10-29, S4-10, branch wip/int-S4-10
  Check:     While a site's route is Nym, the standing look at the integrations added from it makes no request for its name, and a look is made after the route is changed to direct.
  Why here:  The unit tests hand the pause in as a function; only a real route shows that the verifier, the gateways and the light client's peers see no request for the name while the circuit is up, and that the look resumes by itself.
  Setup:     A site added with an integration, the Nym tunnel set up, the site's route set to Nym in its site settings; a network capture or the verifier's log with requests by name.
  Steps:     1. Wait through two intervals (an hour; the test build's ORIVON_TEST_UPDATE_WATCH_MS shortens them). 2. Read the log for the name. 3. Set the route to direct. 4. Wait one interval.
  Expected:  Step 2 shows no request for the name from the look. After step 4 the log shows one.
  Failure:   A request for the name appears while the route is Nym, or none appears after it is direct.
  Evidence:  The log lines for the name with their times.
  Status:    open
```

```
PT-S4-10-3  A new version that asks for more is asked about once for the whole site, with no tab open
  Added:     2026-10-29, S4-10, branch wip/int-S4-10
  Check:     A site published on IPFS with two integrations, whose next version makes one of them ask for Background execution, raises one question 'Update <name>?' from the standing look with no tab of the site open; 'Keep the old version' changes nothing and does not ask again for that version; a later version asks again; 'Update' moves both integrations to the new files.
  Why here:  The specs serve the sites from a fixture gateway; only a site published on a real network, with a real name that moves, shows the question appears without a visit, and that the integrations keep running from the files the person accepted until they press Update.
  Setup:     A site with a Search engine and a Web3 Score provider published at an IPNS name or an ENS contenthash; both added; the browser with no tab of the site open.
  Steps:     1. Publish a version in which the Search engine declares background: true. 2. Wait for the next look. 3. Press Keep the old version. 4. Wait another interval. 5. Publish a third version with a change to the site's text only. 6. Wait for the next look. 7. Publish a fourth version that adds a code the Search engine uses, wait for the next look and press Update.
  Expected:  Step 2 shows one question that names the Search engine and lists only Background execution. Step 4 and 6 show no question. After step 7 the Integrations page shows the Search engine with Background execution, both integrations run from the new files and the site's own update question (if the site is an app) was not needed for it.
  Failure:   A question per integration, a question for the Web3 Score provider, a question at step 4 or 6, or the Search engine running with Background execution after step 3.
  Evidence:  A screenshot of the question at step 2 and of the Integrations page at the end.
  Status:    open
```

```
PT-S4-10-4  The update question and the stopped card read well in both themes and a narrow window
  Added:     2026-10-29, S4-10, branch wip/int-S4-10
  Check:     The question 'Update <name>?' with several integrations listed under their names, and the card 'Needs your OK: new publisher', are readable in the light and dark themes and at the narrowest window, with the two buttons of each visible and distinguishable.
  Why here:  The visual baselines are taken at one size in one theme; only a person reading them at the edges shows whether a long name or origin pushes a button out of reach.
  Setup:     A site whose integrations have long names (60 characters) and whose origin is a long .eth name; the browser at 400 pixels wide, then in the dark theme.
  Steps:     1. Raise the update question for two integrations. 2. Raise the card by changing the name's owner in a test build. 3. Read both at each size and in each theme.
  Expected:  Names wrap or are clipped with the full name available, every button is visible, and Keep the old version is not mistaken for Update.
  Failure:   A button is clipped or covered, a name overlaps the risk chip, or the stopped card has no Review button.
  Evidence:  Screenshots of both at both sizes.
  Status:    open
```

### S4-11 Step 4 close-out: seal re-run, cross-type journey, gate, adversarial review

````
PT-S4-11-1  The hostile seal probe by hand, with DevTools closed, with the whole browser off a tunnel and on one: nothing leaves
  Added:     2026-11-03, S4-11, branch wip/int-S4-11
  Check:     A page that tries every way it knows to reach a listener on this computer, run as an installed integration's host, reaches nothing, with the browser's tunnel off and on
  Why here:  The e2e spec opens the probe page through a test seam and reads the probe's listeners; only the installed path (the install question, the pool starting the host, the real preload) shows that the host a person has is the sealed one, and only a person's eyes on a packet capture see an engine request the probe does not make
  Setup:     The branch's build; a fixture site (test/apps/integrations/seal-probe/) published at an address you control and added with Add to browser, or the dev hook that opens its page as a host. A listener on 127.0.0.1 and a second on this computer's LAN address that log every connection (`nc -lk`), and a packet capture on the loopback and the LAN interface. Run once with Settings, Tunnels, "Send all of Orivon's traffic through the default tunnel" off, once with it on and a SOCKS5 address of a local fixture
  Steps:     1. Start the host and let the probe page run its attempts (a fetch, an image, a WebSocket, WebRTC over UDP and over TCP, a beacon, a service worker, a link prefetch, WebTransport, window.open, a navigation, typing into a field). 2. Read both listeners and the capture. 3. Turn the tunnel on and repeat, reading the tunnel fixture's log too. 4. Leave the host running for ten minutes and read the capture again
  Expected:  No connection reaches either listener in either run, the tunnel fixture is sent nothing for the host, and the capture holds no packet from the browser to an address that is neither the machine's own resolver or tunnel nor a name Orivon itself opened. The probe's report says each attempt was refused or failed
  Failure:   A connection on a listener: the kind of request named in the probe's report got through the session's belts, and the seal spec's unmeasured list is wrong. A packet in step 4 that no step 1 attempt explains: an engine request with no page behind it (the spec cannot see it), to be named in egress.md
  Evidence:  The two listener logs, the capture files, and the probe page's report
  Status:    open
````

````
PT-S4-11-2  One site that brings a node, a source, a score provider and a name resolver, added and used on a real network
  Added:     2026-11-03, S4-11, branch wip/int-S4-11
  Check:     The four integrations of one site are added with one question and used from other sites, and the node and the source, which reach a network, share no stored byte with the resolver
  Why here:  The e2e journey serves every network, store and name from loopback fixtures; only a real site, real names and a real store show that the question reads well for four kinds at once and that the hosts' processes stay separate when each does real work
  Setup:     The branch's build on a fresh profile with a network. A site you publish at an IPFS address with the four declarations of test/apps/integrations/journey-site/ (the score provider's address a provider you run, the source reading a public gateway of Arweave transactions, the resolver answering a namespace you chose)
  Steps:     1. Open the site and read "Brings 4 integrations of its own" in its site info. 2. Add them and read the question. 3. Restart when asked. 4. Open a name of the resolver's namespace, a name whose only record is an Arweave transaction, and a page the provider rates. 5. From a second site, call the node. 6. Open the Task Manager of the browser and count the host processes. 7. Remove the site's integrations one at a time from Integrations
  Expected:  One question names all four and their permissions; each use works as its row says; step 6 shows one process for each of the three pages and none for the score provider; removing an integration ends its process and the others go on
  Failure:   Two pages in one process or one profile folder: the hosts are shared and the settled split by declaration does not hold. A host started again after a re-add that reads what its predecessor stored: the removal did not clear its data
  Evidence:  The question's screenshot, the Task Manager list, and the Partitions folder before and after
  Status:    open
````

### S4-12a Third-party Tunnel bridge: provideTunnel streams, loopback SOCKS5 server, fixture
none here: this package's entries are under its other heading, `S4-12a Third-party Tunnel bridge: provideTunnel streams, loopback SOCKS5 server, fixture tunnel`, further up.

### S4-12b Tunnel kind 'integration' in the route layer: routes, partitions, sessions, setting

````
PT-S4-12b-1  A real Tor tunnel integration carries a website, and the site's other tabs and a site with no pick keep their own route
  Added:     2026-10-29, S4-12b, branch wip/int-S4-12b
  Check:     A website that picked the installed Tor tunnel integration shows a Tor exit address on check.torproject.org, a second tab of the same site is in the same profile and shows the same circuit, and a website with no pick shows the person's own address
  Why here:  The e2e spec relays to a loopback server through a page that dials with its own sockets; whether a real Tor-over-WebAssembly integration builds circuits, carries the browser's TLS, and is told apart from the built-in tunnels in a real page needs the real network and the real integration
  Setup:     A build on each system with a Tor tunnel integration installed from a site and made the active tunnel; a routes file (or the site-info tunnel page, once it lists the integration) that gives example.org the pick of the third-party tunnel; check.torproject.org reachable from the machine
  Steps:     1. Open https://check.torproject.org in a tab of a website that picked the tunnel integration, and note the address and the sentence. 2. Open a second tab of the same website and reload the first. 3. Open the same page in a website with no pick of its own. 4. Remove the integration from Settings > Integrations and reload the first tab
  Expected:  Step 1 reads that the browser is using Tor, with an exit address that is not the person's. Step 2 shows the same exit address in both tabs (one tunnel identity for the profile). Step 3 shows the person's own address and says Tor is not in use. Step 4 loads the page through the built-in tunnel (Nym, or the proxy when that is the default) and never directly. The notice of the removal is S4-12c's, so this entry does not look for it
  Failure:   The person's own address in step 1: the site did not leave through the integration. A different exit for the second tab: the sessions of the profile do not share one identity. The person's own address in step 4: a removed tunnel left what picked it without a route
  Evidence:  The page's text and address in each step and the integration's name and version
  Status:    open
````

### S4-12c Third-party tunnel in Settings > Tunnels and site info

````
PT-S4-12c-1  Settings > Tunnels and the site-info tunnel page read right with a long third-party tunnel name, in both themes
  Added:     2026-10-29, S4-12c, branch wip/int-S4-12c
  Check:     A tunnel integration whose name has the full 60 characters is listed in the default tunnel's drop-down, in its confirmation box and in the site-info tunnel page without a word cut, a switch pushed out of its row, or a sideways scrollbar, in the light and in the dark theme
  Why here:  The visual spec draws one name in each theme at one window size on one operating system; how a real drop-down, a real popup and a real font wrap a name nobody tested, on each system and at the smallest window, is read by eye
  Setup:     A build on each system with a tunnel integration installed from a site whose declaration names it with the full 60 characters and whose address is long too and made the active tunnel (Settings > Integrations), once in the light and once in the dark theme; the window at its smallest size (500 by 400) and at a large one
  Steps:     1. Open Settings > Tunnels and open the Default tunnel drop-down. 2. Pick the installed tunnel. 3. Press Cancel, then pick it again and press Use. 4. Open any website on a name and press the tunnel button in the address bar. 5. Press the installed tunnel's switch and Confirm the notice. 6. Remove the integration from Settings > Integrations and look at Settings > Tunnels and the tunnel button again
  Expected:  Step 1 lists "<name> · from <origin>" as the third option, readable in the list. Step 2 shows a box under the row that names the tunnel and says that Orivon's own requests, with the list that can switch integrations off, depend on it; the long name wraps inside the box and its buttons. Step 3 shows the choice selected after Use and nothing saved after Cancel. Step 4 lists Nym, Your proxy and the installed tunnel with its name wrapped over lines and "from <origin>" under it, every switch inside its row. Step 5 moves the site into the tunnel profile and lights the third switch. Step 6 says "<name> was removed, so sites use Nym again." in both places and lists two tunnels only
  Failure:   A name running under a switch or out of the popup, a horizontal scrollbar, or a third option that stays after the removal means the layout or the list did not follow; a box that says nothing about Orivon's own requests means the question is missing; direct traffic after step 6 is a security failure
  Evidence:  A screenshot of each step in each theme and the window size, and the name used
  Status:    open

PT-S4-12c-2  The Available networks popup and a Web3site's tunnel choice name the installed tunnel, and say Nym again after it goes
  Added:     2026-10-29, S4-12c, branch wip/int-S4-12c
  Check:     With a tunnel integration installed and active, the Available networks popup names it where the nodes and the Nym card talk about "your tunnel", and a Web3site's tunnel drop-down lists it; after the integration is removed the same places say Nym, never "your tunnel" or the proxy
  Why here:  The cards and the drop-down are read from the routes while the integration comes and goes; whether the words follow a removal on a real profile with a real node running, on each system, is read by eye
  Setup:     A build on each system with a Web3site kept offline, the IPFS node switched on, and a tunnel integration installed from a site (Settings > Integrations) and made the active tunnel; Settings > Tunnels set to send all of Orivon's traffic through the default tunnel and the nodes through it too
  Steps:     1. Choose the installed tunnel as the default tunnel (Use). 2. Open the Available networks popup and read the IPFS card and the Nym card. 3. Open Settings > Web3sites, open the kept site and read its Tunnel for this site drop-down. 4. Choose the installed tunnel for the site. 5. Set the default tunnel to your proxy (with an address saved) and read the Nym card again. 6. Choose the installed tunnel as the default again, remove the integration from Settings > Integrations, and read the IPFS card, the Nym card and the Web3site's drop-down again
  Expected:  Step 2: the IPFS card says it is connected through the installed tunnel by its name and the Nym card says Nym is not in use and that the tunnel is the installed one. Step 3: the drop-down lists Off, Nym, Your proxy and the installed tunnel (its name and the site it came from). Step 4: the line under the drop-down says the site's traffic leaves through the installed tunnel. Step 5: the Nym card names the proxy and says the installed tunnel carries the sites that chose it. Step 6: the IPFS card says it is connected through Nym, the Nym card is in use, the drop-down lists three options and shows the site on Nym
  Failure:   "your tunnel" on the IPFS card after step 6, the proxy named on the Nym card while the installed tunnel is the default, or a third option that stays in the drop-down after the removal; any direct connection after step 6 is a security failure
  Evidence:  A screenshot of each step and the integration's name
  Status:    open

PT-S4-12c-3  The tunnel button of a tab lists the installed tunnel and lights it for the tab that took it
  Added:     2026-10-29, S4-12c, branch wip/int-S4-12c
  Check:     With a tunnel integration installed and active, the tunnel button on a tab lists it under "This tab" next to Nym and the proxy; the switch sends the tab's sites through it and the tab's own words name it; once the integration is removed the tab reads as the built-in tunnel that carries it
  Why here:  The tab's list is built from the tab's choice and the routes while the integration comes and goes; whether the list, the lit switch and the note follow a removal on a real profile, on each system, is read by eye
  Setup:     A build on each system with a tunnel integration installed from a site (Settings > Integrations) and made the active tunnel, and two open tabs
  Steps:     1. Press the tunnel button on a tab. 2. Turn on the installed tunnel's switch. 3. Open a site in the tab and press the button again. 4. Remove the integration (Settings > Integrations) with the popup closed, and press the button on the same tab.
  Expected:  Step 1: the list shows Nym, your proxy and the installed tunnel by name and origin. Step 2: only that switch is lit, the note under the list names the installed tunnel and says it holds until the tab is closed. Step 3: the button reads "Set for this tab" and the line under the switch says the tab's traffic goes through your tunnel. Step 4: the list shows two tunnels, and the lit switch is Nym (or the proxy when that is the default tunnel with an address), never none
  Failure:   A third switch that cannot be turned on, the installed tunnel named in the other tab, no lit switch after the removal, or the tab's traffic reaching a site directly at any step
  Evidence:  A screenshot of each step
  Status:    open
````

### S4-13a Third-party Name resolution: reserved namespaces, install gate lifted

````
PT-S4-13a-1  Restart now, pressed by a person, on each system: the browser comes back on the same profile and the new namespace opens
  Added:     2026-10-28, S4-13a, branch wip/int-S4-13a
  Check:     After a name resolver for a namespace the browser does not route is added, pressing Restart now closes the browser and starts it again on the same profile and data directory, and a name under the namespace then reaches the verifier with its certificate accepted
  Why here:  The e2e spec presses Later and starts the browser again itself, because the test build answers every question with the second button and would restart the build under test; what app.relaunch and app.quit do with the switches and the windows is a platform behaviour that only a run of the real button on a packaged build shows
  Setup:     A packaged build (node scripts/ci/cross-os.mjs --packaged for Windows and macOS, and one local on Linux) with an Orivon profile of its own; a resolver Web3site for a namespace of its own, such as the one in test/apps/integrations/fixturens-resolver/, served from a name the build reaches
  Steps:     1. Open the site and add the resolver from the prompt. 2. Read the second question: Restart Orivon to open the namespace's names. 3. Press Restart now. 4. When the browser is back, open a name under the namespace. 5. Remove the resolver in Web3sites and open the name again without restarting
  Expected:  Step 2 names the namespace and offers Later and Restart now. Step 3 closes the browser and opens it again on the same profile, with the same data directory and no leftover address in the command line. Step 4 shows the verifier's page for a name no resolver answers, with no certificate warning. Step 5 shows the same page: the mapping stays until the next start
  Failure:   The browser not coming back, or coming back on a fresh profile: the relaunch lost the profile switches. A certificate warning at step 4: the table the certificate check reads did not learn the namespace. A second copy of the old run still open: the quit did not finish, and the stores may not have flushed
  Evidence:  The two screenshots (the question and the page of step 4) and the process list before and after the restart
  Status:    open
````

````
PT-S4-13a-2  A hand-edited installed file cannot unmap a host or claim a delegated name
  Added:     2026-10-28, S4-13a, branch wip/int-S4-13a
  Check:     A profile whose installed-integrations file holds a resolver row for a reserved namespace, a row for a namespace such as .123, a row with a rule-shaped namespace and a row for a resolver the revocation list names starts normally, maps none of them, and keeps the one good row's namespace working
  Why here:  The unit tests read the file and compose the rules; only a start of the real browser shows that Chromium accepts the switch the list produced and that no name outside the good namespace was sent to the verifier
  Setup:     A profile with the e2e build's data directory; the file integrations/installed.json edited by hand with the rows above next to the fixture resolver's row; the browser started through node scripts/run-headless.mjs
  Steps:     1. Start the browser. 2. Resolve a name under each namespace with session.defaultSession.resolveHost from the main process. 3. Open https://example.com/ and a name under .eth
  Expected:  Only the good namespace and .eth map to 127.0.0.1. A reserved or delegated name resolves as it does without the file. The two pages open as before
  Failure:   A name outside the good namespace mapping to the verifier: a row got past the re-check before ready. A page that does not open: the composed switch is malformed, and every host after it is lost
  Evidence:  The list of resolveHost answers, and the browser's command-line switch as read from app.commandLine
  Status:    open
````

### S4-13b Verifier resolves installed namespaces through NAMES_0_1 via S4-13a's fixture resolver

````
PT-S4-13b-1  A real name resolver integration for another namespace loads a known site
  Added:     2026-10-29, S4-13b, branch wip/int-S4-13b
  Check:     A real SNS or HNS name resolver integration, installed from its published address, opens a site whose name in that namespace is known to point at content, and the site info says the resolver said so and that it is not proven
  Why here:  The unit and end-to-end tests use a fixture resolver that answers from a table. Only a real resolver shows that the answers of a program written by someone else, reading the name system it was built for, pass the parsers, the address fence and the words
  Setup:     A real build (npm run build) on a machine with internet, an ordinary profile, the resolver integration of a name system other than ENS installed from Integrations (its row on, the browser restarted once as the install asks), and a site that name system is known to serve over IPFS
  Steps:     1. Type the known name in the address bar. 2. Open the site info and read the line about the name. 3. Open the same name in a private window, then in a second window on another site that embeds it. 4. Turn the resolver off in Integrations and open the name again
  Expected:  The site opens. The site info says the resolver's name said it and that it is not proven, and the level is lower than for the same content opened by an ENS name. The private window and the embedding page each ask the resolver again. With the resolver off, the name does not open and the page says no resolver is on for it
  Failure:   A site that does not open: the resolver's answer was refused by a parser or by the address fence; read the reason on the page. A line that says the name was verified or proven: the provenance is wrong. A name opening with the resolver off: a cached answer outlived the change
  Evidence:  Screenshots of the site info before and after turning the resolver off, the resolver's name as Integrations shows it, and the page's reason text
  Status:    open
````

### S4-14 Component-hosted egress: wasi:sockets bound to broker sockets under the integration

````
PT-S4-14-1  A real component node in the host's Worker syncs headers from the Bitcoin network through broker sockets, under the whole-browser tunnel
  Added:     2026-10-29, S4-14, branch wip/int-S4-14
  Check:     A Bitcoin node built as a WebAssembly component, installed from a site and holding its network grant, connects to public peers from inside the host's Worker, downloads block headers and answers BTC_NET_0_1 getBlockHeight from them, with every connection signed in to the tunnel as the integration
  Why here:  The unit tests and the fixture drive the binding against a loopback echo; only a real peer-to-peer protocol with many connections, long reads and a real tunnel shows the throughput of a read and a write that each cost a round trip between the Worker and the host document, and whether a node can keep up with a few thousand headers
  Setup:     A light Bitcoin node as a WASI 0.2 component of the orivon:integration world with jco output beside it (for example a rust-bitcoin header-sync client built for wasm32-wasip2), offered by a site as a network-node integration with hosting component. The e2e build with Send everything through the tunnel on and a SOCKS5 proxy that logs the user name of each sign-in and the destination. Network access to Bitcoin mainnet peers
  Steps:     1. Install the site, grant its network and start the host. 2. Call getBlockHeight and wait for the node to report a height. 3. Note the time it took to download the first 5,000 headers and the number of connections it opened. 4. Read the proxy's log. 5. Take the network grant back in Settings while it syncs, then call getBlockHeight again
  Expected:  Step 2 reports a height above 0 and rising. Step 3 gives a headers-per-second figure to put in the hosting document, to compare with the same node run directly. Step 4 shows every connection under one user name, the integration's, and no destination on the local network. Step 5 ends the sockets with revoked, the node stops instead of retrying, and the next call starts a Worker with no sockets
  Failure:   A figure so low that a sync takes days: a round trip per read and write is too slow and the Worker needs a transferred stream or a larger read. A connection under another user name: the sockets are not filed under the integration. A node that keeps connecting after step 5: the take-back did not reach the Worker
  Evidence:  The proxy's log, the figures of steps 2 and 3, and the node's answer after step 5
  Status:    open
````

### S4-15 Node-runner panel and the resource-sharing group convention

````
PT-S4-15-1  The runner panel of a real node integration shows sync progress, peers and disk use, readable in both themes
  Added:     2026-10-29, S4-15, branch wip/int-S4-15
  Check:     The runner page of a network node that really syncs and really holds peers and files, opened from its page in the Integrations tab, shows its sync progress, its peer count and the disk it uses as they change, whole inside the sheet and readable in light and in dark
  Why here:  The e2e spec and the visual state draw a fixture node whose numbers never move, in a window the test sizes; only a node that really syncs shows the numbers changing under the panel, the status line following the node when it is stopped or restarted from outside, and a real page's own layout fitting the sheet
  Setup:     A test build of this branch with the developer grant, on a fresh profile. A real network node packaged as a Web3site integration whose declaration names a `runner` page (a node that serves a chain or a storage network and reports its sync, peers and disk through the BroadcastChannel its runner page listens on). Installed from its site. A second profile run in the dark theme
  Steps:     1. Open orivon://integrations, then the node's page, and press Open node runner. 2. Watch the sheet for two minutes while the node syncs; read the sync figure, the peer count and the disk figure every 30 seconds. 3. Press Pause (or the page's own stop control) and read the page and the sheet's status line. 4. Resize the window to 700 by 500 and to 1280 by 800. 5. Press Close. 6. Open it again. 7. Repeat steps 1 to 4 with the browser in the dark theme
  Expected:  The sheet reads "<name> · Node runner" with a status line that follows the node. The sync figure, peers and disk change between readings and never go backwards by more than the node itself reports. Pausing changes the page within a second. At 700 by 500 the sheet stays whole and its page stays inside its frame without a horizontal scroll bar. Close ends the panel and leaves the node running. Opening it again shows the current numbers at once. In the dark theme every figure and label is readable against its plate
  Failure:   Numbers that never change mean the page and the host are not in one session or the node posts to another channel. A page cut off at an edge or drawn over the sheet's head means the placement did not follow the resize. A status line that still says Running after the node stopped means the lifetime state was not read again. Text that is hard to read in one theme is the runner page's own colours, not the browser's
  Evidence:  A screenshot of the sheet at each of the two sizes in each theme, and the readings of step 2
  Status:    open
````

### S5-01 Wallet triage core: Account, Crypto, Address-list interfaces, address groups, per-site

````
PT-S5-01-1  Two sites never share an address, whatever the person changes afterwards
  Added:     2026-10-29, S5-01, branch wip/int-S5-01
  Check:     That in the real wallet no two groups of addresses ever hold the same index of a code, through a separate address for a site, a change of list or account, a new default list, a list removed and installed again, a site forgotten, and an account removed and imported again
  Why here:  The unit test drives the triage with fixtures; only the finished wallet shows the same property across its page, the site connections and the Account import, none of which exist in this change
  Setup:     A build that has the wallet page, site connections and the recovery-phrase import; a fresh profile with the built-in Account; a fixture Web3site that asks for ETH_0_1 and BTC_0_1 from three origins (a.example, b.example, c.example) and an installed Address list for ETH_0_1 that is a derivation list on a path other than the built-in ones
  Steps:     1. Connect a.example with the default address, b.example with Use a separate address for this site, and c.example with a separate address. Note each Ethereum address. 2. Switch b.example to the installed list, then to the other built-in list. 3. Make the installed list the default, then remove it and install it again. 4. Forget b.example, then connect it again with a separate address. 5. Remove the Account, import the same recovery phrase again, and connect a fourth origin with a separate address. 6. Read the signing addresses of every connected origin in the wallet page
  Expected:  Every origin in a different group shows a different address at every step; a.example keeps the main address throughout; b.example's address changes only when it is connected again as a new group, never to one another origin holds; after step 5 the new group's address is not one handed out before; a list switch keeps the site's index
  Failure:   Two origins showing one address: an index was handed out twice, which links the sites to anyone who compares addresses. A group whose address came back after being forgotten: a counter was lowered
  Evidence:  The address of each origin after every step, and the triage file with the wallet closed
  Status:    open
````

### S5-02 Key layer: pinned noble/scure deps, @scure/btc-signer, independent key vectors in

### S5-03 Built-in Account keystore sealed by the OS keyring, created at first launch per profile

````
PT-S5-03-1  The first start with the system keyring creates Main account without a question, and it is still the same account after a restart, on Linux, Windows and macOS
  Added:     2026-10-30, S5-03, branch wip/int-S5-03
  Check:     On a fresh profile of a computer whose keyring works (GNOME Keyring or KWallet on Linux, the Keychain on macOS, the Credential Manager on Windows) the first start makes exactly one account named Main account with twelve words, shows no question and no card, writes the phrase to the profile folder only under the keyring, and the same account is there after a restart
  Why here:  The tests use a fake keyring that reports a working backend and a locked one; only the real keyring shows whether it opens without a prompt that holds the start, whether the backend it names is the one Orivon reads as real, and that a second start opens the seal the first one made
  Setup:     A test build of this branch (the test phrase and the fake keyring off) started with the ordinary launcher on each system, with a profile folder that does not exist yet and a keyring that is unlocked. On Linux, a desktop session with GNOME Keyring or KWallet running, and the Settings > Passwords page used once so the keyring is known to answer. A text editor to read the profile folder
  Steps:     1. Start the browser on the fresh profile and watch the first window until it is drawn. 2. Open the Available networks popup and the Health view of the Integrations page. 3. Read wallet/keystore.json in the profile folder. 4. Quit and start the browser again on the same profile. 5. Read the file again. 6. Lock the keyring (log out of the keyring or lock the Keychain) and start the browser once more
  Expected:  Step 1: the window draws at its usual speed with no question and no window of the keyring blocking it (a keyring's own unlock prompt may appear on its own first use). Step 2: no card for the Account, and the amber dot is not caused by it. Step 3: one account with a label, a count of twelve words, a createdAt, backedUp false and a long sealed string; none of the twelve words appears in the file. Step 4 and 5: the file is byte for byte the one of step 3. Step 6: the window draws, the file is unchanged and no second account appears
  Failure:   A question or a window held open at the first start: the keyring was waited for in the start. A readable word of the phrase in the file: it was written without the keyring. A second account after step 4 or 6: a locked or slow keyring was taken for a first start, which would put a new wallet where the person's own is
  Evidence:  The file before and after each restart, the popup and the Health view, and the time to the first drawn window
  Status:    open
````

````
PT-S5-03-2  On a Linux computer with no keyring there is no wallet, a card says so, and nothing is written, until a phrase is imported and kept in memory
  Added:     2026-10-30, S5-03, branch wip/int-S5-03
  Check:     With no secret service on the session bus (or with --password-store=basic), the first start makes no account and no wallet folder, the Available networks popup and the Health view show Main account (this computer) with Needs setup: no OS keyring and two buttons, Open in Integrations and Import a recovery phrase, the toolbar dot is amber, and the card is still there after a restart; an account imported there lasts until Orivon is closed and writes nothing
  Why here:  The end-to-end test starts every browser with --password-store=basic and checks the card; whether the backends a real computer reports with no keyring (basic_text, and unknown before the app is ready) both read as none, and how the card reads beside the other cards in the person's window, is only seen on the computer
  Setup:     A Linux desktop session with no running secret service (a minimal window manager, or a container with a display), or the browser started with --password-store=basic. A test build of this branch with the test phrase off
  Steps:     1. Start the browser on a fresh profile. 2. Open the Available networks popup. 3. Press Open in Integrations. 4. Press Import a recovery phrase on the card, import a throwaway phrase on the page it opens, and read the card and the wallet popover again. 5. Look for a wallet folder in the profile. 6. Quit and start again
  Expected:  The card names Main account (this computer), says Account, and reads Needs setup: no OS keyring; Open in Integrations opens the Health view with the same card; Import a recovery phrase opens orivon://wallet/import; the dot is amber; there is no wallet folder. After step 4 the page says the account is imported until Orivon is closed, its card in orivon://wallet reads Lasts until you close Orivon, and the account's addresses are in the wallet popover; there is still no wallet folder. After the restart the account is gone and the card is back
  Failure:   A wallet folder or a keystore file: something was written with no keyring. No card: the person has no wallet and no way to know why. A card on a computer with a working keyring: the backend was read before the app was ready. An imported account still there after the restart: the phrase was written without the keyring
  Evidence:  The popup and the Health view as screenshots, the profile folder's listing, and the output of the secret-service check used for the setup
  Status:    open
````

````
PT-S5-03-3  A private window never makes, shows or lists an account, whether it is opened from a running window or started as a private process, on Linux, Windows and macOS
  Added:     2026-10-30, S5-03, branch wip/int-S5-03
  Check:     From a window that has the built-in account and a working keyring, a new private window has no wallet folder in its own temporary profile, no Account card in its popup or Health view, no account in its list, and no row for the built-in Account unless the person turned on Allow in private windows for it; turning that switch on in a normal window lists the row in the next private window, which then lists the opening profile's accounts read-only and still makes, imports, reveals and copies none
  Why here:  The tests start a private process with the keyring and a test phrase in its environment, which is how a private window is opened from a running one; only a person's own session shows that the real keyring, the real profile and a window opened from the menu do the same, on every system, and how the page reads in a private window
  Setup:     A test build of this branch (fake keyring and test phrase off) on each system with a profile that has made Main account; the first practice test done first. The Integrations page open in a normal window to reach Allow in private windows
  Steps:     1. Open a private window from the menu. 2. In it, open the Available networks popup, the Health view and the Accounts list in the Integrations page if present. 3. Look for a wallet folder in the private window's temporary profile while it is open (the folder named in its process arguments). 4. Close it. In a normal window open the page of the built-in Account and turn on Allow in private windows. 5. Open a new private window and repeat 2 and 3; then try to create an account and to import a phrase there. 6. Turn the switch off again
  Expected:  Step 2 and 3: no card, no account, no wallet folder, no row for the built-in Account. Step 5: the row is listed with Manage in Wallet and the profile's accounts are listed as its own, with no card and no wallet folder; creating and importing are refused. The normal window's keystore is byte for byte the same throughout. After step 6 the next private window lists no row
  Failure:   A wallet folder in a private profile: an account or a keystore was made or copied there. A card in a private window on a computer with no keyring: the card was drawn from the keyring and not from the process. The switch on and an account made or imported in the private window: creating there is not refused
  Evidence:  The private window's popup and Health view, the listing of its temporary profile, and the normal window's keystore before and after
  Status:    open
````

### S5-04 Signer utility process with no network, mnemonic Account provider, signing log

````
PT-S5-04-1  The signer holds no network socket during a signature, on Linux, Windows and macOS
  Added:     2026-10-30, S5-04, branch wip/int-S5-04
  Check:     While the built-in Account signs, the utility process named Orivon account signer holds no TCP, UDP or raw socket, only the channel to its parent and, on Linux, one netlink socket that talks to the kernel, and no program on the computer sees a connection made by that process
  Why here:  The unit tests prove that nothing the process imports can open a connection, and an end-to-end test reads the process's file descriptors on Linux; only the operating system's own tools, on each system, show that Electron's utility process does not hold a network socket of its own (a DNS resolver, a crash reporter, a proxy lookup) that no import explains
  Setup:     A test build of this branch (the test phrase set, the fake keyring on) started headless through scripts/run-headless.mjs, or an ordinary build of a profile that has made Main account on a computer with a working keyring. On Linux: ss and ls. On macOS: lsof. On Windows: TCPView or netstat -ano with the process id, and Process Explorer's handle list. A way to ask the Account to sign: in a test build, the __orivonDevWallet hook through a Playwright evaluate in the main process (its account has accountGetKey, accountOperate and accountCipher); in an ordinary build, any page that asks for an Ethereum signature once the sheet that confirms it exists
  Steps:     1. Start the browser and list the processes named Orivon account signer. 2. Ask the Account for the public key at m/44'/60'/0'/0/0. 3. Find the process id of the process named Orivon account signer (its command line has --type=utility). 4. List its network sockets with the tool of the system, and its open descriptors or handles. 5. Ask the Account to sign a personal message of ten characters, and list the sockets once while the request is pending (a loop of requests keeps one pending) and once after it answered. 6. Quit the browser and list the processes again
  Expected:  Step 1: no such process. Step 2: a 33-byte key that starts with 038318 for the Hardhat phrase. Step 4: no TCP, UDP or raw socket of that process, whether listening, connecting or established; the sockets are unix domain sockets (on Linux the channel to the browser among them, and one netlink socket to the kernel), or the named pipe or Mach port pair of the channel on the other systems, and no handle names a network device. Step 5: the same list, before and after. Step 6: no process is left
  Failure:   A TCP or UDP socket of the process, even a listening one on loopback or one in TIME_WAIT: something in its import graph or in Electron's utility process opens one, and the import-graph test no longer covers it. A process still there after Step 6: it was not locked and ended on quit, so its seeds outlive the browser
  Evidence:  The output of the socket and handle tools for steps 4 and 5, with the process id and its command line
  Status:    open
````

````
PT-S5-04-2  After ten idle minutes the signer is gone, and the next signature starts it again without a question
  Added:     2026-10-30, S5-04, branch wip/int-S5-04
  Check:     Ten minutes after the last signature the process named Orivon account signer is no longer running; the next request starts a new one, reads the keystore through the keyring, and answers with the same key without a prompt of the browser's
  Why here:  The unit tests drive the idle timer with a fake clock and a fake process; only a real ten minutes shows that the timer is cleared by a reply and not by a request, that a request pending near the deadline keeps the process, and that the real keyring opens the seal again without asking the person (a keyring that locks itself on idle may ask, which is its own prompt and is noted)
  Setup:     The setup of the first practice test, with a working keyring and Main account made. A clock or the output of ps with start times
  Steps:     1. Ask the Account for the public key at m/44'/60'/0'/0/0 and note the key and the signer's process id. 2. Wait nine minutes and ask again; note the process id. 3. Wait ten minutes and one second after that last reply, and list the processes. 4. Ask for the same key. 5. Ask for the key every five minutes for twenty-five minutes. 6. Lock the keyring from its own settings and ask once more
  Expected:  Step 2: the same process id, so the idle time counts from the last reply. Step 3: no process. Step 4: the same key, a new process id, a delay of tens of milliseconds, and no question or window of the browser. Step 5: one process id throughout. Step 6: the keyring's own unlock prompt may appear, and a refusal is an answer of unavailable and not a crash; nothing is written to the keystore
  Failure:   The process still there at Step 3: the timer is restarted by something other than a reply, or a request counted as activity after it ended. A question of the browser at Step 4: the lock was taken for a missing account. A different key at Step 4: the keystore was read as another account
  Evidence:  The process lists with their start times, the keys, and the elapsed time of Step 4
  Status:    open
````

````
PT-S5-04-3  A private window opened from a profile signs with the opening profile's key, on a real keyring, on each system
  Added:     2026-10-31, S5-04, branch wip/int-S5-04
  Check:     With Allow in private windows turned on for the built-in Account, a private window opened from a profile that has made Main account lists that account as ready and answers the public key of the opening profile; with the switch off it lists none
  Why here:  Every unit and end-to-end test uses a fake keyring or a keyring that does not rotate. Whether the operating system's keyring opens, in a process with a fresh data folder, a seal made by another process is the operating system's own behaviour: on Windows the key that wraps safeStorage's secret lives in the data folder's Local State file, which a private window does not have, so every account may read as locked there; on Linux the backend is chosen by a switch the private window must be told
  Setup:     An ordinary build of this branch on Windows, on macOS and on Linux with a working keyring (a Linux desktop started with and without --password-store), a profile with Main account made, and Allow in private windows turned on for the built-in Account in a normal window
  Steps:     1. Open a private window from the profile's menu. 2. Open orivon://integrations, Accounts in the private window, and the Available networks popup and the Health view, and note the health of Main account. 3. Ask the Account for the public key at m/44'/60'/0'/0/0 from the private window, with the __orivonDevWallet hook of a test build or a page that asks for one. 4. Compare it with the key the profile's own window gets. 5. Turn the switch off and open another private window
  Expected:  Step 2: Main account is listed with a health dot that is not failing, and no card names it, on every system. Step 3 and 4: the same 33-byte key. Step 5: no account is listed. The profile's keystore file is unchanged and the private window's folder holds no wallet folder
  Failure:   A card Needs setup: the OS keyring is locked on Windows or macOS: the keyring cannot open the opener's seal from a fresh data folder. The fix would copy the opener's keyring block into the private folder, which is key material the owner has not allowed: write down the system, the keyring and the card's words for the owner, and do not copy it on your own. A locked account on Linux with a non-default backend: the switch was not passed on
  Evidence:  A screenshot of the list and the key, on each system, and the command line of the private window
  Status:    open
````

### S5-05 ETH_0_1 built-in Crypto: JSON module + builtin decoder id, facts decoder, EIP-1559/155

````
PT-S5-05-1  The facts of a real Permit2 request from a live dApp name the spender and the amount
  Added:     2026-10-30, S5-05, branch wip/int-S5-05
  Check:     When a live dApp asks for a Permit2 signature through the browser's Ethereum wallet, the confirmation sheet names who may spend, how much of which token, until when and on which network, and not a generic summary of the request
  Why here:  The unit tests read Permit2 requests written from the contract's published types; only a request a live dApp builds shows that the field order, the types and the domain it sends are the ones the reader recognises
  Setup:     A build that has the wallet service, the confirmation sheet and the window.ethereum shim, run through the headless launcher with a fresh profile and the built-in Account; no funds are needed, because the request is only read and then declined. A live dApp that signs Permit2 permits, for example the Uniswap interface (app.uniswap.org), reachable from the machine
  Steps:     1. Open the dApp and connect it with the browser's wallet. 2. In a swap, pick a token the Account has never approved for Permit2 and an amount, and press the button that approves or swaps until the dApp asks for a signature. 3. Read the sheet without answering, and copy the typed-data request from the signing log or from the shim's debug output. 4. Decline
  Expected:  The sheet's headline reads "Let <the first and last digits of the router's address> spend up to <the amount> <the token>", or "spend all your <the token>, with no limit" with a warning when the dApp asks for the largest amount Permit2 holds (the amount is in the token's smallest unit, with a warning, when the token is not one the browser knows), with rows for the network, the spender's whole address, the token, "Allowed until" (the date the allowance ends, or "no end date" with a warning) and "Signature good until" (the date after which the signed request can no longer be sent). These values equal the ones in the copied request, and the request's verifying contract is the Permit2 address
  Failure:   A headline that reads "Sign "PermitSingle" for "Permit2"" and the warning that the browser cannot say what the request does: the reader did not recognise the request's shape; compare its types with the contract's. A spender or an amount that differs from the request: the facts do not describe the payload that would be signed
  Evidence:  A screenshot of the sheet and the copied request
  Status:    open
````

````
PT-S5-05-2  What the built-in Ethereum wallet signs is accepted by an independent tool and a real test network, and the sheet says what each request does
  Added:     2026-10-30, S5-05, branch wip/int-S5-05
  Check:     A message, a piece of typed data and a transaction signed through ETH_0_1 verify with a tool that shares no code with the browser, the transaction is accepted by Sepolia, and the confirmation sheet names an unlimited token approval before it is signed
  Why here:  The unit tests compare the signatures with published values and with two other implementations of the same specifications; only a node of the real network shows that what is signed is a transaction the chain accepts, and only the finished sheet shows how the one-line facts are drawn, cut and escaped
  Setup:     A build that has the wallet service and the confirmation sheet, run through the headless launcher with a fresh profile and the built-in Account, with the light client off and a node of the person's own on Sepolia first in the Ethereum order of Integrations (a transaction is prepared against the chain the first node of that order answers; no setting names a network for a page). Foundry's `cast` installed. The built-in Account's first address funded with test ETH and with a test ERC-20 token. A test page that asks for ETH_0_1 and calls its functions with the values below
  Steps:     1. Call signMessage with the bytes of "Hello World", read the sheet, and confirm. Run `cast wallet verify --address <the address> "Hello World" <the signature>`. 2. Call signTypedData with the Mail request of EIP-712 and confirm; check the signature with `cast wallet verify --data` on the same JSON. 3. Call signTransaction for approve(<a second address>, 2^256-1) on the test token with chainId 11155111 and leave the nonce, gas and fees out; read the sheet, then confirm. Decode the result with `cast decode-tx` and send it with `cast publish --rpc-url <the node>`. 4. Call signTransaction with chainId 1 and read the answer. 5. Call signMessage with a text of 5 000 characters made of letters, new lines and the character U+202E, and read the sheet
  Expected:  Step 1 and step 2 print "Validation succeeded". Step 3's sheet reads "Let <spender> spend all your <token>, with no limit" with a warning that the approval is unlimited, and shows the network as Sepolia; the decoded transaction has the nonce, gas limit and fees the sheet showed, `cast publish` returns a hash, and the receipt has status 1. Step 4 rejects with invalid and no sheet appears. Step 5's sheet shows one line of at most 500 characters in which the new lines and U+202E are written as \u{a} and \u{202e}, and no row or warning other than the browser's own
  Failure:   A signature that does not verify: the payload the Account hashed is not the one the tool hashed; compare the digest in the signing log with `cast hash-message`. A transaction the node refuses with "nonce too low" or "intrinsic gas too low": prepare filled the field from a stale read. A sheet that reads "Contract call (unknown function ...)" for step 3: the facts decoder did not read the data the Account signed. A sheet in step 5 that shows a second line or a right-to-left row: text from the request reached the screen unescaped
  Evidence:  The sheet's screenshot for steps 1, 3 and 5, the output of `cast` for steps 1 to 3, and the receipt of the transaction
  Status:    open
````

### S5-06 BTC_0_1 built-in Crypto: JSON module + decoder id, BIP84 default + BIP86 lists, PSBT

````
PT-S5-06-1  A payment built and signed by the Bitcoin Crypto is accepted by a real testnet broadcast
  Added:     2026-10-30, S5-06, branch wip/int-S5-06
  Check:     That a transaction the Bitcoin Crypto builds from a page's coins and signs with the person's own key is valid Bitcoin: a public testnet node accepts its raw hex and the payment arrives
  Why here:  The unit tests check the transaction against the published BIP-143, BIP-341 and BIP-322 vectors and against this repository's own reading of a PSBT; only a real node applies consensus and relay rules (dust, fee rate, signature and witness encoding) to the bytes, and it needs testnet coins that cannot be made by a test
  Setup:     A build in which a page can call BTC_0_1 (the wallet serves the code and the Account signs for it) on a fresh profile whose Account is made from a recovery phrase kept only for testnet. The Bitcoin Testnet Native SegWit list (tb1q) chosen for the site, and the Bitcoin Testnet Taproot list (tb1p) for a second run. A faucet sends a few thousand sats to the first address of the list the page is shown; wait for one confirmation. A fixture page that asks for BTC_0_1, lists the coin the faucet made (txid, index, sats and address, read from https://mempool.space/testnet/api/address/<address>/utxo) and calls buildTransaction then signTransaction. Manual testnet funds are needed, so this entry is run by a person
  Steps:     1. Open the fixture page and allow BTC_0_1 for it. 2. Call getAddresses and note the address. 3. Send it coins from the faucet; when the coin is confirmed, give the page its txid, index, sats and address. 4. Call buildTransaction with one output paying 1500 sats to another testnet address and a fee rate of 2 sat/vB; read feeSats, changeSats and changeAddress. 5. Call signTransaction with the psbt; the confirmation sheet shows the payment, the fee and the change; read them and confirm. 6. POST the txHex of the answer to https://mempool.space/testnet/api/tx. 7. Open the transaction on https://mempool.space/testnet/tx/<txid>. 8. Repeat steps 2 to 7 with the taproot list. 9. Call signMessage with "Hello World" and check the answer with a BIP-322 verifier for the same address
  Expected:  Step 4 answers a fee near 2 sat/vB of the transaction's size and a change address that is a different address of the same list. Step 5 shows the same amounts as step 4, no warning about the fee, and a note that the payment can be replaced. Step 6 answers the transaction id, with no error from the node. Step 7 shows the payment, the change and the fee equal to the sheet's, spending the faucet's coin. Step 9 verifies
  Failure:   "non-mandatory-script-verify-flag" or "mandatory-script-verify-flag-failed" in step 6: a signature or witness is encoded wrongly for that input type. "dust" or "min relay fee not met": the amounts the build chose are below what nodes relay. "bad-txns-inputs-missingorspent": the coin the page listed is not the one the faucet made. A sheet that shows "cannot be checked" for the fee in step 5: the previous transaction of the coin could not be read, so the amount was not proven
  Evidence:  The answers of steps 2, 4 and 5, the screenshot of the sheet, the node's reply to step 6 and the page of step 7
  Status:    open
````

### S5-07 NOSTR_0_1 built-in Crypto: JSON module + decoder id, NIP-06, BIP-340 events, NIP-44 v2

````
PT-S5-07-1  The Nostr key a recovery phrase gives in Orivon is the key an independent NIP-06 client gives from the same phrase, on Windows and macOS
  Added:     2026-10-30, S5-07, branch wip/int-S5-07
  Check:     The public key (hex and npub) that a page gets from getPublicKey for the Account's first Nostr address equals the one a separate NIP-06 implementation derives from the same recovery phrase at m/44'/1237'/0'/0/0
  Why here:  The vectors in the unit tests are two published rows run by Orivon's own code and by an independent checker on the machine that runs the tests; only a second program on the real computer, fed the phrase a person would type, shows the whole path from the phrase to the npub agrees on each system
  Setup:     A test build of this branch with the wallet, a site connection and a window.nostr page on a Windows and a macOS computer, each with a fresh profile and the throwaway phrase "leader monkey parrot ring guide accident before fence cannon height naive bean" imported as the Account (published NIP-06 test phrase, no value on it). A second NIP-06 tool that does not share Orivon's code, for example a browser-based key tool run offline or another Nostr client with its own import. A fixture page that calls window.nostr.getPublicKey() and prints the answer
  Steps:     1. Open the fixture page in a tab and answer the connection question with Use a separate address for this site off (a separate address would give another key). 2. Read the key the page prints. 3. In the independent tool, import the same phrase and read the key at account index 0. 4. Compare the two npubs and the two hex keys
  Expected:  Both tools show 17162c921dc4d2518f9a101db33695df1afb56ab82f5ff3e5da6eec3ca5cd917 as the hex key and the npub that encodes it, and the page prints the same pair. The connection question names the Nostr address, not a hex string alone
  Failure:   A different key from the same phrase: the derivation path or the x-only conversion differs from the standard, and every client that reads a note signed here sees another author. An npub that does not match its hex key: the bech32 encoding is wrong
  Evidence:  The page's printed pair, the independent tool's pair, and the phrase used
  Status:    open
````

````
PT-S5-07-2  A private message written by a real Nostr client is read in Orivon, and the reverse, on Windows and macOS
  Added:     2026-10-30, S5-07, branch wip/int-S5-07
  Check:     A NIP-44 message that a real client encrypts to Orivon's Nostr key decrypts in Orivon to the same text, and one that Orivon encrypts to that client's key decrypts in the client, with an accented letter and an emoji in the text
  Why here:  The unit tests check the published NIP-44 vectors and Orivon's own round trips; whether another maintained implementation, with its own handling of padding and of the version byte, accepts what Orivon writes and the reverse, is only seen against a real client
  Setup:     The build and profile of the first practice test on a Windows and a macOS computer. A real Nostr client or library that offers NIP-44 version 2 (not NIP-04) with a key of its own, and a fixture page that calls window.nostr.nip44.encrypt(peer, text) and window.nostr.nip44.decrypt(peer, payload) with the client's public key as peer
  Steps:     1. In the real client, encrypt "grüße 🌍 from the client" to Orivon's Nostr public key and copy the payload. 2. On the fixture page decrypt that payload with the client's key as peer; the question for the right to encrypt appears first: answer Allow on this site, then read the sheet before pressing Read. 3. On the page encrypt "grüße 🌍 from Orivon" to the client's key; read the sheet and press Encrypt, then copy the payload. 4. Decrypt that payload in the real client. 5. Press Reject on the sheet of one more decrypt call
  Expected:  Step 2 prints the client's text exactly and the sheet named a private message from the client's npub without showing its text. Step 3's sheet shows the text to be encrypted and the recipient's npub. Step 4 prints the Orivon text exactly. Step 5 gives the page an error and no text
  Failure:   A refusal of the client's payload in step 2: a difference in padding or in the version byte from the standard. A client that cannot read step 3's payload while Orivon can read its own: the same difference on the writing side. A sheet that shows the hidden text of a message to be read: the facts leak what the person has not chosen to read
  Evidence:  Both payloads, the texts read at each end, and the two sheets
  Status:    open
````

````
PT-S5-07-3  Signing a Nostr event asks every time and shows what the event is, whatever its kind, on Windows and macOS
  Added:     2026-10-30, S5-07, branch wip/int-S5-07
  Check:     A page that signs a note (kind 1), a profile (kind 0), a follow list (kind 3) and a deletion (kind 5) draws the confirmation sheet before each signature, the sheet names the kind and its effect with the text or tag counts, and the strongest kinds read as warnings; the signed event a real client verifies is the one that was shown
  Why here:  The unit tests decode the facts from the payload bytes and check the tone for each kind; how the sheet reads in the real window, in both systems' fonts and with a long text, and that a real client accepts the signature, is only judged on the finished build
  Setup:     The build and profile of the first practice test on a Windows and a macOS computer, with the fixture page of the second. A real Nostr client or a relay tool that verifies an event's id and signature. The page signs, one after the other, a note of 2000 characters with a newline, an empty profile object, a follow list of 3 people, and a deletion of one event
  Steps:     1. Run the four calls one at a time from the page, answering the question for the right to sign with Allow on this site at the first; for each read the sheet before pressing its button and note its wording and tone. 2. Press Sign on each (a profile, a follow list and a deletion take two presses) and copy the event the page gets. 3. Verify each event in the real client or relay tool. 4. Run the note call again and press Reject. 5. Open the signing log (Activity) in the wallet page
  Expected:  Four separate sheets appear, one per call, none skipped after the first Allow. The note is the quietest and names a short note with the start of its text; the profile, the follow list and the deletion each say in a sentence what they change and read louder. Every event verifies (id and signature) in the real tool. Step 4 gives the page an error and no event. The log lists the site, the account, the operation and the time of each call and none of the texts
  Failure:   A call that signs with no question after the first Allow: the per-call confirmation of the account section was bypassed. A question that shows nothing of the event: the facts were not decoded from the signed bytes. An event the real tool refuses: the id or the serialization differs from NIP-01. A text in the log: the log keeps what it must not
  Evidence:  The four sheets as screenshots, the events as signed, the real tool's verification and the log page
  Status:    open
````

### S5-08a ETH_NET_0_1 broadcast: single-send to one RPC, failover refusal, built-in Helios

````
PT-S5-08a-1  With the light client on, a send through the real execution RPC is seen by exactly one RPC host, and an RPC error is reported to the page and not retried elsewhere
  Added:     2026-10-29, S5-08a, branch wip/int-S5-08a
  Check:     A site holding the broadcast group of ETH_NET_0_1 sends a signed Ethereum transaction through the light client Orivon runs; the three default execution RPCs see the transaction at most once between them, and a refusal by the first RPC is the page's error with no second request
  Why here:  The unit and e2e tests count the requests a fixture endpoint receives; only the real public RPCs show which of them the browser picks, that their error texts (insufficient funds, nonce too low, already known) are the ones the code reads, and that nothing else of Orivon's repeats the send
  Setup:     A build on each system with the light client on and Orivon's own servers chosen in Settings > Web3, and the whole browser on a tunnel whose front keeps a request log (or a logging proxy in front of the three RPC hosts). A page, run from a loopback Web3site, that holds ETH_NET_0_1 with the broadcast group and sends the bytes it is given. Two mainnet transactions signed outside the browser: one from an account with no balance, and one small transfer from a funded account to itself
  Steps:     1. Wait until the light client reports synced. 2. Send the transaction from the account with no balance and note the page's error and the front's log. 3. Send the small transfer, note the page's answer and the front's log. 4. Send the same small transfer again straight away. 5. Turn the light client off in Settings > Web3 and send once more
  Expected:  Step 2: the page gets code invalid, and the log shows one eth_sendRawTransaction to one of the hosts and none to the other two. Step 3: the page gets the transaction hash, equal to the keccak-256 of the bytes, and the log shows one eth_sendRawTransaction to one host. Step 4: the page gets the same hash again (the RPC answers already known, or nonce too low with a receipt) and the log shows one more request to one host, or two to the same host when the nonce was too low. Step 5: the page gets code unavailable and the log shows none
  Failure:   The same eth_sendRawTransaction at two hosts: a failover repeats the send. A hash that differs from the bytes' hash: the answer is taken from the server. Code timeout in step 2: a refusal is being read as a send of unknown outcome. Any request in step 5: the switch does not stop a send
  Evidence:  The front's log of eth_sendRawTransaction and eth_getTransactionReceipt requests by host for each step, and the page's answer in each
  Status:    open
````

### S5-08b Sepolia and Hoodi behind a developer setting: one lazy Helios per network, checkpoints

````
PT-S5-08b-1  A transaction signed for Sepolia with the owner's test funds is seen once by one execution server, and an error of the server reaches the page and is not sent again, on Windows and macOS
  Added:     2026-10-30, S5-08b, branch wip/int-S5-08b
  Check:     With Settings > Developer > "Ethereum test networks in the wallet (Sepolia, Hoodi)" on, a Sepolia transaction asked of the test build's hook (the call a wallet package will make for a site granted the broadcast group of ETH_NET_0_1) is sent through the test network's light client; one of Sepolia's execution servers sees the transaction once, the page is answered the hash of the raw bytes, the transaction is mined, and a transaction the network refuses (a nonce already used) is the page's invalid and is not sent to a second server
  Why here:  The end-to-end specs send to a fixture endpoint and, opt-in, to a local anvil node; only a public test network shows which of Sepolia's execution servers the browser picks, what its error texts say, and that the transaction is mined by a network the browser does not control. The owner's test funds are not available to a test run
  Setup:     A test build of this branch on a Windows and a macOS computer with a fresh profile, run through the headless launcher with ORIVON_TEST_ETH_FIXTURES set and no Sepolia endpoint named, the light client on and the test networks setting on. The send is asked through the test build's `__orivonDevEthFixtures.ethRpc` hook with the network `sepolia`, as e2e-eth-net-testnets does, since no page names a network (the wallet's own popover and payments ask for a test network, a page does not). A Sepolia account holding test ether, its key in a script outside Orivon that signs two EIP-1559 transactions for chain id 11155111: a small transfer at the account's next nonce, and the same bytes at a nonce already used. A tunnel front or logging proxy that records each request's host and method, with the whole browser on it
  Steps:     1. Wait until a read of Sepolia answers. 2. Send the first transaction through the hook and note the page's answer and the log. 3. Read its receipt through the hook. 4. Send the second transaction and note the page's answer and the log
  Expected:  Step 2: the page gets the hash equal to the keccak-256 of the signed bytes, and the log shows one eth_sendRawTransaction at one Sepolia execution host and none at the others. Step 3: a receipt with status 1. Step 4: the page gets code invalid, and the log shows one eth_sendRawTransaction and at most one eth_getTransactionReceipt at the same host
  Failure:   The same eth_sendRawTransaction at two hosts: a failover repeats the send. A request to a mainnet server in the log: the read and the send of two networks share a client. Code timeout in step 4: a refusal reached the page as a lost reply
  Evidence:  The log of eth_sendRawTransaction and eth_getTransactionReceipt requests by host for each step, the page's answer in each, and the transaction on a Sepolia block explorer
  Status:    open

PT-S5-08b-2  A real Sepolia and a real Hoodi light client reach a verified block from a checkpoint the browser fetches when the host starts and again each time the client starts (the shipped one when the beacon servers cannot be asked), and the time it takes is recorded, on Windows and macOS
  Added:     2026-10-30, S5-08b, branch wip/int-S5-08b
  Check:     With the setting on and a checkpoint at most a few days old, each test network's light client syncs from the checkpoint the host chooses (Sepolia only from one fetched moments before; Hoodi also from the shipped one) and answers a balance and the chain id (11155111 for Sepolia, 560048 for Hoodi) as proven by the light client; when it cannot (the server is behind the chain or cannot bootstrap that checkpoint), the answer is unavailable with a reason that names which
  Why here:  The unit and end-to-end tests cannot sync a test network: no fixture stands for Helios's own verification of a beacon chain. Helios 0.12.0 syncs Hoodi from the shipped checkpoint or a fresh one in about a second and Sepolia from a fresh one in about a second, but Sepolia's consensus server (Lodestar) publishes a finality update once an epoch and bootstraps only the checkpoint finalized last, and Helios refuses a newest block over 60 seconds old, so Sepolia syncs only in the minute after an update. Only a run against the real networks says how long the first verified block takes on each system, and whether that window is what a person meets
  Setup:     The same builds, on a connection that reaches the test networks' servers (TESTNET_ENDPOINTS), with the setting on. The browser fetches a fresh checkpoint itself (a test build only when run with ORIVON_TEST_ETH_FIXTURES={} and ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS=1); `node scripts/refresh-eth-checkpoint.mjs --network sepolia --write` and `--network hoodi --write` refresh the shipped fallback. The opt-in unit test (ORIVON_LIVE_ETH=1 on src/protocols/verifier-host/light-client/tests/live-testnets.test.ts) records the same timing without the shell
  Steps:     1. Launch and switch the row on. 2. Ask eth_chainId and a balance on Sepolia and note the time to the first answer. 3. Do the same on Hoodi. 4. Block the test networks' beacon servers and use a build whose shipped checkpoints are over 14 days old
  Expected:  Steps 2 and 3: each answers its chain id, proven, within two minutes, or is unavailable with the light client's reason (for Sepolia, "out of sync" or that a server is behind the chain until its server publishes a finality update; "syncCommitteeWitness not available" when the checkpoint is older than an epoch) and the reads of mainnet unaffected. Step 4: the answer is unavailable and the reason names the shipped checkpoint's age and that a fresh one could not be fetched, never a stalled sync
  Failure:   A hang of more than two minutes with no reason: the sync was not given up. A chain id of another network: the endpoints of two networks are mixed
  Evidence:  The time to the first verified block for each network and system, the reasons seen, and the live test's output
  Status:    open

PT-S5-08b-3  The test networks setting starts off, switches Sepolia and Hoodi on and off for a real wallet read, and leaves mainnet's status alone, on Windows and macOS
  Added:     2026-10-30, S5-08b, branch wip/int-S5-08b
  Check:     With Settings > Developer > "Ethereum test networks in the wallet (Sepolia, Hoodi)" off, a read of Sepolia or Hoodi is answered unavailable with "test networks are off" and no test network server is asked; switched on, the read starts that network's own light client and is answered by it or says why it cannot; the status page of the light client keeps reporting mainnet only; switched off, the answers stop and the memory of the test network clients is freed
  Why here:  The end-to-end spec answers a network from fixture endpoints on Linux; whether a second and third Helios in the verifier host stay out of the shell's status, start only at the first read, and are freed when the host restarts depends on the system's memory accounting and on the real servers the network answers from
  Setup:     A test build that includes the Integrations surface that reads the verdicts (the package after this one), on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher, the light client on and Orivon's own servers chosen in Settings > Web3. Reads asked through the test build's `__orivonDevEthFixtures.ethRpc` hook under the headless launcher with the network named (no page names a network; the wallet popover's network choice is another caller, so steps 2 and 3 are repeated with it). The system's process monitor open on the verifier host
  Steps:     1. Open Settings > Developer and read the row; it is off. 2. Ask a balance on Sepolia and on Hoodi, and look for the network choice in the wallet popover. 3. Switch the row on and ask again for each, waiting up to two minutes, and choose Sepolia and then Hoodi in the wallet popover. 4. Open the light client's status page. 5. Note the verifier host's memory, switch the row off, ask Sepolia again, and note the memory again
  Expected:  Step 1: the row is off. Step 2: both reads are unavailable with "test networks are off", the connection log shows no request to a test network server, and the popover offers no network choice. Step 3: each read is answered by that network's light client (a balance, answeredBy naming the network) or is unavailable with the light client's reason; never an answer from another network; the popover's balance on a test network has no dollar value. Step 4: the page reports mainnet's sync and checkpoint only. Step 5: the reads are unavailable again and the verifier host's memory drops by the test networks' clients
  Failure:   A test network's answer carrying no network name, or a Sepolia read that reaches mainnet's servers: lanes shared between networks. The status page showing a test network's block: the client reports to the shell. Memory not dropping: the host was not restarted by the setting
  Evidence:  The page's answer to each read, the connection log's hosts for steps 2 and 3, the status page after step 4, and the host's memory before and after step 5
  Status:    open
````

### S5-09a BTC_NET_0_1 over Esplora: durable client, built-in 'mempool.space' node, routed

````
PT-S5-09a-1  A real mempool.space read through Nym with 'Use tunnel to run network nodes' on: the explorer sees the tunnel's exit
  Added:     2026-10-29, S5-09a, branch wip/int-S5-09a
  Check:     With the whole browser on Nym and 'Use tunnel to run network nodes' on, BTC_NET_0_1 reads from the real mempool.space and the explorer sees the tunnel's exit, never this computer's address, under a sign-in of the node's own (local-node:esplora)
  Why here:  The unit tests drive the route over a loopback SOCKS5 fixture and a self-signed certificate; only the real mempool.space certificate chain, the real mixnet exit and the real latency of a TLS handshake over Nym show whether the read finishes inside the function's deadline and which address the explorer logs
  Setup:     The ordinary build, Nym enabled with Send all of Orivon's traffic through the default tunnel and Use tunnel to run network nodes (such as IPFS and Swarm) on, a profile with a site allowed BTC_NET_0_1_READONLY (a page that calls getBlockHeight and getUTXOs for a known address), and a way to learn the address a server sees (an address-echo service reached with the same tunnel for comparison)
  Steps:     1. Open the site and call getBlockHeight; time it. 2. Call getUTXOs for an address with coins. 3. Read the address an echo service sees from the tunnel and compare with this computer's. 4. Turn off 'Use tunnel to run network nodes' and call getBlockHeight again. 5. Stop Nym and call getBlockHeight with the setting on
  Expected:  Steps 1 and 2 answer inside the deadline (10 s and 20 s) with the real height and coins. In step 3 the exit differs from this computer's address, and the explorer-side log, if there is one, shows the exit. In step 4 the read still answers, now from this computer's address (the row says Connection L1 either way). In step 5 the call is unavailable and nothing reaches mempool.space from this computer
  Failure:   A read that takes longer than its deadline through Nym: the node needs a longer deadline for the first connection. A read in step 5 that succeeds: the node fell back to a direct socket. This computer's address seen in step 3: the node left around the tunnel
  Evidence:  The timings of steps 1 and 2, the two addresses of step 3, and the result of steps 4 and 5
  Status:    open

PT-S5-09a-2  The blockstream.info fallback answers when mempool.space is blocked
  Added:     2026-10-29, S5-09a, branch wip/int-S5-09a
  Check:     With mempool.space unreachable, a read of BTC_NET_0_1 is answered by blockstream.info, and a broadcast is not sent to blockstream.info
  Why here:  The unit tests and the specs fail the first server with a loopback fixture; only a real block (a firewall rule, a hosts-file entry) shows how long a connection that never completes holds a read, and whether the fallback still answers inside the function's deadline
  Setup:     The ordinary build on a machine where mempool.space can be blocked (a hosts-file entry pointing it at 127.0.0.1 and a local port with nothing listening, then one with a listener that never answers), a site allowed BTC_NET_0_1
  Steps:     1. Block mempool.space with a refused connection and call getBlockHeight. 2. Block it with a listener that accepts and never answers and call getBlockHeight; time it. 3. With the same block, call broadcastTransaction with a signed transaction for coins you own on testnet through a copy that points at blockstream.info, and read blockstream.info's mempool afterwards. 4. Unblock and repeat step 1
  Expected:  Step 1 answers from blockstream.info at once. Step 2 answers after about half of the call's time (the first server gets half of the 10 s of getBlockHeight) and still inside the deadline. Step 3 answers timeout, because a broadcast that may have left is never reported as unsent, and the transaction is not in blockstream.info's mempool. Step 4 answers from mempool.space
  Failure:   A silent first server that uses the whole deadline so the fallback is never asked: the first attempt must be shorter than the call's deadline. A transaction found on blockstream.info after step 3: a broadcast was failed over
  Evidence:  The timings, the hosts-file entries and the mempool check of step 3
  Status:    open
````

### S5-09b ETH_PRICE_0_1 / BTC_PRICE_0_1 from Chainlink read through the person's Ethereum node

````
PT-S5-09b-1  Chainlink price through a synced Helios matches a public quote within 1%
  Added:     2026-10-30, S5-09b, branch wip/int-S5-09b
  Check:     With the Ethereum light client synced, ETH_PRICE_0_1 and BTC_PRICE_0_1 answer the dollars of the two real Chainlink feeds, and each is within 1% of a public quote taken at the same minute
  Why here:  The unit tests and the spec read a fixture endpoint that answers the two feeds from a table; only a synced light client proves a read of the real proxies (the pinned addresses, the real heartbeat and decimals), and only a public quote says the number is right
  Setup:     The ordinary build with Settings > Web3 > light client on and Synced, a site allowed ETH_PRICE_0_1 and BTC_PRICE_0_1 (a page that calls price('USD') on both), and an exchange's or an aggregator's page for the two pairs open beside it
  Steps:     1. Call price('USD') on both handles and read the quotes at the same minute. 2. Compare each price with its quote. 3. Compare `at` with the clock. 4. Open the site's Uses page and read which source answered
  Expected:  Both calls answer inside the 15 s deadline with a decimal string, `sources` 1 and an `at` no more than two hours old (usually minutes). Each price is within 1% of its quote. The Uses page names Chainlink prices, 'through your Ethereum node', at the level of the light client (Connection L2 · Orivon)
  Failure:   A price off by more than 1%: a wrong proxy address or decimals. An `unavailable` while the light client is synced: the nested read is refused (the principal or the group) or the answer is older than the limit. A different level on the Uses page: the level does not follow the answering node
  Evidence:  The two answers, the two quotes with their times, and a screenshot of the Uses page
  Status:    open

PT-S5-09b-2  Cold-Helios price read time (popover shows 'verifying...')
  Added:     2026-10-30, S5-09b, branch wip/int-S5-09b
  Check:     The first price asked right after launch, while the light client is still syncing, either answers inside the call's deadline or ends `unavailable` or `timeout`, and the status popover says 'verifying...' while it waits
  Why here:  A fixture answers at once; only a light client that has to fetch a checkpoint and prove a block shows how long a verified read takes cold, and whether a wallet that asks a price at launch is held up or told
  Setup:     The ordinary build with a profile whose light client is switched on, nothing cached from an earlier run (a fresh profile folder or the light client's stored state deleted), a site allowed ETH_PRICE_0_1, and a stopwatch
  Steps:     1. Start the browser and open the site at once. 2. Call price('USD') and start the stopwatch; open the status popover while it waits. 3. Note when the call settles and how. 4. Call it again straight after
  Expected:  The popover names the wait as the Ethereum node verifying, not as a failure. The first call settles inside 15 s with a price, or with `unavailable` or `timeout` once the deadline passes; the second answers in a second or two. A call that gives up leaves no half answer
  Failure:   A first call that takes longer than its deadline with no word in the popover: the wait is not shown. A price shown before the light client proved the block: the read was not verified
  Evidence:  The time of each call, a screenshot of the popover while it waited, and the light client's state at each step
  Status:    open
````

### S5-10 Three-part confirmation sheet: shell frame, decoder facts strip, guarded

````
PT-S5-10-1  The confirmation sheet reads right at 1280x800 and at 800 wide, calm, high and severe
  Added:     2026-10-29, S5-10, branch wip/int-S5-10
  Check:     The sheet shows the asker, its score, the verb, the operation's score, the risk word, the facts and the two buttons without overlap, cut-off text or a missing part, in light and dark, over a page that is visibly dimmed
  Why here:  The visual states record a window of 1280x800 only, and a reader has to judge whether the stripe, the chips and the payload box say what their colours claim; the narrow window needs a person's eye for wrapping and for the footer staying in view
  Setup:     The e2e build. A page served from a local port with a heading and a card. The test hook __orivonDevAskConfirmation asks a low-risk signature, a high-risk send with a long Memo row holding a line break and the words "Low risk", and a severe unlimited approval whose asker is not rated
  Steps:     1. Open the page and ask the low-risk sheet. 2. Screenshot at 1280x800, then resize the window to 800 wide and screenshot. 3. Reject, and repeat for the high-risk sheet, then the severe one, in light and in dark. 4. In the high-risk sheet read the Memo row
  Expected:  The page is dimmed under a translucent wash that stops at the address bar and the tab strip. The sheet is centred, no wider than the tab area less 48 pixels, the stripe and the risk word match the risk, the Memo sits in the box captioned "From the request" on one line, the words "Low risk" in it are plain text next to the real risk word, and the buttons stay visible without scrolling the page
  Failure:   A part cut off or wrapped over another at 800 wide: the width or the height rule of the placement is wrong. A Memo row drawn like a shell row: the payload style is not applied. The wash covering the toolbar: the cover is not limited to the tab area
  Evidence:  The six screenshots at 1280x800 and the three at 800 wide, named by risk and scheme
  Status:    open
````

````
PT-S5-10-2  The covered page takes no input, including middle click, wheel and keys, and gets its input back
  Added:     2026-10-29, S5-10, branch wip/int-S5-10
  Check:     While a sheet is up, a page behind it hears no click, middle click, wheel turn, key or context menu from the person's real pointer and keyboard, and hears them again the moment the sheet ends
  Why here:  A debugger's input is injected into the page and never meets the view stack the wash lies in, so only the display's own pointer and keyboard prove it; the e2e spec covers one page in one window, and a person should try a page that grabs the pointer or the keyboard (a game, a canvas, a text field with focus)
  Setup:     The e2e build under a real or virtual display. A page that counts mousedown, click, auxclick, wheel and keydown, a page with a focused text field, and a page that requests pointer lock
  Steps:     1. Ask a sheet over each page. 2. With the pointer over the dimmed page press left, middle and right, turn the wheel, press letters and Tab. 3. Try to type into the focused field. 4. Reject the sheet and repeat the input. 5. Open a second window and ask a sheet there
  Expected:  Steps 2 and 3 change nothing in any page and open no context menu. Step 4 reaches the page. The sheet in step 5 dims only its own window. Keys typed while the sheet is up restart its guard and do not press its buttons
  Failure:   A count that rises, a menu that opens or a letter that lands in the field: the input block or the wash is missing for that path. Input that does not return after step 4: the block was not released
  Evidence:  The page's counters before and after each step, and a screenshot with the context menu attempt
  Status:    open
````

````
PT-S5-10-3  The double press feels deliberate and a hurried one does not sign
  Added:     2026-10-29, S5-10, branch wip/int-S5-10
  Check:     At high and severe risk the sheet signs only on two deliberate presses, and a double-click, a held Enter and a click followed by Enter do not
  Why here:  The unit tests pin the times; whether the guard and the gap feel right to a person, and whether the button text shows the pair clearly, needs a person with a real mouse and keyboard
  Setup:     The e2e build. The test hook asks a high-risk and a low-risk sheet
  Steps:     1. Ask the high-risk sheet and press Sign at once, then again at half a second, then wait. 2. Double-click Sign. 3. Hold Enter with Sign focused. 4. Click Sign and press Enter at once. 5. Click Sign, wait a second, and click it again. 6. Ask the low-risk sheet, wait and press Sign once
  Expected:  Step 1 does nothing at once; a press after the guard reads "Press again to sign" and goes back to "Sign (press twice)" after one and a half seconds. Steps 2 to 4 leave the sheet unsigned. Step 5 signs and the sheet shows "Waiting for your account...". Step 6 signs on one press
  Failure:   A signature in steps 2 to 4: the minimum gap or the repeat rule is not applied. A pair that never completes at a calm pace: the gap is too long
  Evidence:  A screen recording of steps 1 to 5 and the answers the hook recorded
  Status:    open
````

### S5-11 Integration panel inside the confirmation sheet: S4-15's panel view placed in the sheet

````
PT-S5-11-1  The panel cannot paint outside its rectangle at any zoom, and Reject and Confirm stay where they are
  Added:     2026-10-30, S5-11, branch wip/int-S5-11
  Check:     With an Account's panel drawn in the confirmation, at 100%, 125% and 150% display scaling and with the window resized, the panel never covers the asker, the facts, the line saying whose page it is, Reject or Confirm, and the buttons do not move when the panel shrinks itself
  Why here:  The e2e spec measures the rectangle in the window's pixels at the scale of the machine it runs on; a fractional display scale rounds a pixel over a button only on a real display, and whether the panel's own hostile drawing looks like the sheet needs a person's eye
  Setup:     The e2e build. The fixture Account of test/apps/integrations/panel-fixture/ installed from a local site, and the test hook __orivonDevAskConfirmation asking a high-risk send whose body names its panel. The machine's display scaling set to 125% and 150% in turn
  Steps:     1. Ask the sheet and wait for the panel. 2. Look at the seams: under the facts, over Reject and Confirm, along both sides. 3. Press Continue on device in the panel, which asks for a smaller height. 4. Scroll the panel to its end. 5. Drag the window narrower and shorter, then taller. 6. Reject
  Expected:  A few pixels of the sheet's own surface show on every side of the panel. Step 3 leaves Reject and Confirm exactly where they were and the sheet the same height, and Confirm reads asleep for half a second afterwards. In step 5 the panel stays between the facts and the buttons; in a window too short for the sheet it disappears and the box behind it reads that details appear when ready, with the buttons still on screen
  Failure:   A panel line, a button or a facts row cut by the panel: the rectangle is not cut back to main's bands at this scale. Buttons that move in step 3: the sheet's height follows the panel. A panel left standing outside the sheet after step 5: it is not re-placed on a resize
  Evidence:  A screenshot at each scale of the seams, the sheet before and after step 3 with the buttons' position, and the panel before and after the window was shortened
  Status:    open
````

````
PT-S5-11-2  A hostile panel's WebRTC, sendBeacon and prefetch all fail
  Added:     2026-10-30, S5-11, branch wip/int-S5-11
  Check:     A panel that tries to send data out by a WebRTC candidate, a beacon, a prefetch hint, a WebSocket or a fetch reaches nothing outside its own origin, and a packet capture of the machine shows no connection from the panel
  Why here:  The e2e spec sees the page's own errors; whether a request leaves the machine, which a beacon or a prefetch hint does without telling the page, needs a capture on the machine's interface that a spec cannot take
  Setup:     The e2e build, the fixture Account installed and its sheet asked as above, a packet capture on the loopback and the outside interface (tcpdump -i any), and a local listener on the port the page's fetch to a loopback address names
  Steps:     1. Start the capture and the listener. 2. Ask the sheet and wait for the panel. 3. In the panel's developer tools, or through the e2e hook, run window.__panelProbe() and read its result. 4. Wait ten seconds. 5. Stop the capture and look for the panel's addresses and example.org
  Expected:  Every probe in the result reads failed or no candidates (the beacon reads queued, because the browser queues it, and still leaves nothing), the listener hears no connection, and the capture holds no packet to example.org, the loopback port or a STUN server from the panel
  Failure:   A connection to example.org or the listener: the panel's session is not sealed to its own origin. A candidate in the WebRTC result: the panel is not kept off non-proxied UDP. Any packet from a panel that has no network of its own: the discard proxy is not set on the session
  Evidence:  The probe's result, the listener's log and the capture's filtered listing
  Status:    open
````

### S5-12 Wallet service: built-ins registered, ETH_0_1/BTC_0_1/NOSTR_0_1 providers on the

### S5-13 Site connections: Level-4 silent connect, per-site address group and address list in

````
PT-S5-13-1  A real Level 4 site is connected without a question, a warning from any provider brings the question back, and every other site is asked
  Added:     2026-10-31, S5-13, branch wip/int-S5-13
  Check:     With Attila (the official Web3 Score provider) rating a real site Level 4, that site's wallet call is answered with no question; once a second provider warns about the same site its next call draws the question, with the address, the switch for an address of its own and the lists. A Level 2 site is asked, and the address picked in the site info is the one each site is given
  Why here:  Only a real site rated by the real provider, and a second provider that really warns, show that the rule reads the score as people see it; the end-to-end spec uses a loopback provider and reads the question as text, and the unit tests cover a warning only as a fact. A person looking at a real panel with a real Account behind it can also tell that the address line, the switch, the lists and the note read as one question
  Setup:     A build with the built-in Account and the official provider on, and a site that provider rates Level 4 (its Web3sites row shows L4); a second Web3 Score provider that can be made to warn (a loopback provider answering a warning for that site's identifier, added in Settings > Web3). For the Level 2 steps and the address steps, the loopback setup test/integrations/e2e-wallet-connect.test.ts builds (ORIVON_DEV_ORIGINS=1, ORIVON_TEST_WALLET_MNEMONIC), with one page rated 4 and another 2, each calling orivon.use for ETH_0_1 and then getAddresses
  Steps:     1. Open the real Level 4 site and let it call. 2. Open its key popover, the Uses row, and read the address row. 3. Switch the second provider on so that it warns about the site, reload the site and let it call. 4. Switch the second provider off again, reload and let the site call. 5. In the loopback setup open the Level 2 site and let it call; read the question without answering. 6. Tick "Use a separate address for this site" and press Allow on this site; read the address the page was given. 7. In its site info press Change, pick the main address, and let the page call getAddresses again. 8. Open a third Level 2 site, allow it on the main address, then pick another list for it in the site info and call again. 9. Switch the Level 4 site's addresses group off in the Uses page and let it call again; press Only this time and call again. 10. In Settings > Privacy clear site settings and permissions, and let the Level 4 site call again
  Expected:  Step 1: no question appears and the page has the main address. Step 2: the row reads "Ethereum address:" with the cut address, "Main account", "Connected automatically: Level 4 site" and a Change link. Step 3: a question appears with the red line naming the warning, the address in a grey line and the unticked checkbox. Step 4: no question, as in step 1. Step 5: the question names the same cut address in a grey line, shows the unticked checkbox and, under "Addresses from", three lists with the MetaMask path lit and marked (default), an address under each; the Score badge reads L2. Step 6: the page is given an address that is not the main one. Step 7: the page is given the main address again and the other sites keep theirs. Step 8: only the third site's address moves, to the one the list showed. Step 9: a question appears instead of a silent connect, and it appears again at the next call after Only this time. Step 10: the Level 4 site is connected silently again and every other site is asked again
  Failure:   A question on the real Level 4 site in step 1: the rule did not read the score, or the setting "Connect your wallet to Level 4 sites without asking" in Settings > Web3 is off. No question in step 3: a warning did not reach the rule. An address in the site info that is not the one the page got: the row and the answer read different choices. A change for one site that moves another: the address groups are shared. A site that is silent again after step 9 without the person switching it on: the switch-off mark was lost
  Evidence:  A screenshot of each question and of the Uses and Change pages, the address each page was given, and the lines of the run
  Status:    open
````

### S5-14a window.ethereum shim part 1: EIP-1193 mapping, connect and sign over codes, EIP-6963

````
PT-S5-14a-1  A real dApp lists Orivon through EIP-6963, connects, and a signature is confirmed on the sheet, on Windows and macOS
  Added:     2026-10-31, S5-14a, branch wip/int-S5-14a
  Check:     app.uniswap.org (or another current dApp that follows EIP-6963) lists "Orivon" with Orivon's icon among its wallets, connecting asks the ordinary question once, and a message or a swap is confirmed on the browser's own sheet
  Why here:  The end-to-end specs use a page of their own that calls window.ethereum directly. Only a real dApp's wallet picker shows whether its library reads the announce, the icon and the name as written, whether it treats a wallet with no isMetaMask as usable, and which methods it calls first
  Setup:     A test build on a Windows and a macOS computer with a fresh profile, run through the headless launcher, the built-in Account created from a test phrase (ORIVON_TEST_WALLET_MNEMONIC) and the light client on. A browser-driven script (Playwright) that opens the dApp and records the requests the page makes of window.ethereum (wrap request in a page script added before the dApp's own)
  Steps:     1. Open the dApp and open its wallet picker. 2. Choose Orivon. 3. Answer the question as Allow. 4. Ask the dApp to sign a message (a "sign in", or a swap quote that asks for a signature); the first signature draws one more question, for the right to sign, so answer Allow on this site, then read the sheet. 5. Reject once, then confirm once
  Expected:  Step 1: a row named Orivon with the Orivon icon, and no row for MetaMask. Step 3: the dApp shows the address of the Account. Step 4: the sheet names the dApp's address and shows the message. Step 5: after Reject the dApp shows that the request was rejected and is not stuck; after Confirm it continues. The recorded requests contain no method the shim answers 4200 or -32601 that stops the dApp from working
  Failure:   No Orivon row: the announce is not reaching the dApp's listener (timing against the page's own script). A stuck "waiting for wallet": an error code the library does not read as a rejection. A method the dApp needs that is answered 4200 or -32601: the shim answers thirteen chain reads and refuses eth_sign, eth_signTransaction, wallet_addEthereumChain, wallet_watchAsset and eth_subscribe, so record which other method it asked for
  Evidence:  A screenshot of the picker, the log of requests and answers (method, code), and the sheet
  Status:    open

PT-S5-14a-2  The ENS manager app reads and signs through the shim
  Added:     2026-10-31, S5-14a, branch wip/int-S5-14a
  Check:     app.ens.domains connects with Orivon and reaches the point where it asks to sign (a registration or a records change) with the sheet showing the transaction as the browser decoded it
  Why here:  The ENS manager reads the chain through the provider with many methods at once, so only a real run says which of its first requests the shim does not answer; the e2e specs cannot stand for its library
  Setup:     As PT-S5-14a-1, with a Mainnet Account that owns no name, so nothing is sent
  Steps:     1. Open the app and connect with Orivon. 2. Search for a name that is free and start a registration to the point where it asks the wallet to send. 3. Answer the question for the right to sign and to send with Allow on this site, read the sheet and Reject
  Expected:  The app connects. If it asks for a method the shim does not serve, the log shows which; the sheet for the send names the app, the recipient contract and the value, and Reject leaves the app on an error it can recover from
  Failure:   The app cannot connect: note the first method answered -32601 or 4200. A transaction on the chain after Reject: the shim sent after a rejection
  Evidence:  The request log and the sheet
  Status:    open

PT-S5-14a-3  A dApp inside an iframe (a Safe app) sees no provider, and a top page that embeds one is unaffected
  Added:     2026-10-31, S5-14a, branch wip/int-S5-14a
  Check:     A page that embeds a dApp in an iframe has window.ethereum itself, the iframe has none and hears no announce, and the embedded dApp reports that no wallet was found instead of failing silently
  Why here:  The spec checks the property on a fixture frame; how real dApps behave when the frame has no provider (they usually expect to be given one by the page that embeds them) is only visible in a real Safe app
  Setup:     A test build as PT-S5-14a-1; the Safe web app (app.safe.global) and a Safe app from its list
  Steps:     1. Open the Safe web app and connect with Orivon. 2. Open a Safe app from its list, which loads in an iframe. 3. Record what the frame sees: typeof window.ethereum and an eip6963:requestProvider event
  Expected:  Step 1: the Safe app connects. Step 3: the frame sees no provider and no announce. The Safe app talks to its host page through the Safe messaging protocol, as in other browsers
  Failure:   A provider or an announce in the frame: the installer ran below the top frame. The Safe web app cannot connect: record the first request answered with an error
  Evidence:  The request log of the top page and the frame's two readings
  Status:    open
````

### S5-14b window.ethereum shim part 2: event long poll, accountsChanged/chainChanged, read

````
PT-S5-14b-1  app.uniswap.org updates when the connection is turned off (accountsChanged)
  Added:     2026-11-03, S5-14b, branch wip/int-S5-14b
  Check:     With a real dApp connected through Orivon, turning the site's connection off in the site info makes the dApp show itself disconnected without a reload, and turning it back on lets it connect again without a second question
  Why here:  The end-to-end spec registers its own listeners on a plain page. Only a real dApp's library shows whether it reacts to accountsChanged([]) as a disconnect, whether it also expects a disconnect or chainChanged event, and whether its own polling of eth_accounts races the event
  Setup:     A test build as PT-S5-14a-1 on a Windows and a macOS computer, run through the headless launcher with the built-in Account created from a test phrase (ORIVON_TEST_WALLET_MNEMONIC), the light client on, and a browser-driven script (Playwright) that wraps window.ethereum.on in a page script added before the dApp's own, to record every event the page's listeners are given and when
  Steps:     1. Open app.uniswap.org and connect with Orivon (Allow on this site). 2. Open the site info, then Uses, and turn off the row for the Ethereum addresses. 3. Watch the dApp for ten seconds without touching it. 4. Turn the row back on and press Connect in the dApp. 5. In a second tab open the same dApp and leave both tabs open, then repeat step 2 in the first tab
  Expected:  Step 3: the dApp shows its Connect button within a few seconds, and the log holds accountsChanged with an empty list and no other event for this origin. Step 4: the dApp is connected again and no question was drawn. Step 5: both tabs show the Connect button within a few seconds
  Failure:   The dApp stays connected after step 2: its library does not listen for accountsChanged (note which library and what it listens for instead), or the poll did not reach the page (the log shows no event). A question in step 4: the grant was not given back by the switch. The second tab stays connected: its page was not woken
  Evidence:  The event log with timestamps, and a screenshot of the dApp before and after step 3
  Status:    open

PT-S5-14b-2  eth_call latency through Helios on a busy dApp (measure)
  Added:     2026-11-03, S5-14b, branch wip/int-S5-14b
  Check:     A dApp that reads the chain through the wallet loads its first screen in a time a person accepts, and the reads that fail show which method and why
  Why here:  The fixture answers at once. Only the light client over the real network shows how many reads a busy dApp makes in its first seconds, how long each takes, and whether the per-origin limit on calls in flight turns a burst into -32005 errors the dApp cannot recover from
  Setup:     A test build as PT-S5-14a-1 on the real network with the Ethereum light client on and synced, and a script that wraps window.ethereum.request in a page script added before the dApp's own, recording method, parameters, start, end and the error code
  Steps:     1. Open app.uniswap.org, then app.ens.domains, then a lending dApp that shows balances, connecting with Orivon each time. 2. Leave each open for thirty seconds. 3. Read the log: the number of reads per method, the median and the slowest time of eth_call, and every error with its code
  Expected:  The median eth_call is under two seconds once the light client is synced, no read is answered -32005 or -32603 in steady state, and the first screen shows its balances. The log is attached with the three medians
  Failure:   A burst of -32005 in the first seconds: the dApp sends more reads at once than the browser lets one origin have in flight (record the count, then decide whether the limit or the dApp gives way). A median above ten seconds: the proof of each read is the cost, so batching by the dApp's multicall helps and a shim-side cache does not. An error 3 on a call the dApp expects to succeed: compare with the same call on a public node
  Evidence:  The log (method, start, end, code) for each dApp and the three medians
  Status:    open
````

### S5-15 window.nostr re-pointed to NOSTR_0_1 and orivon.id.requestIdentity as its alias

````
PT-S5-15-1  A real Nostr web client signs in through window.nostr, posts a note, and the number of confirmations it draws is written down
  Added:     2026-11-03, S5-15, branch wip/int-S5-15
  Check:     A current Nostr web client (Snort, Coracle or Primal) that offers "log in with extension" finds window.nostr, shows the Account's npub, posts a note after one question for the right to sign and one confirmation, and the whole session draws no confirmation the person cannot read
  Why here:  The end-to-end spec calls window.nostr from a page of its own. Only a real client shows which methods it calls at login (getPublicKey, getRelays, nip44 or nip04 probes, relay authentication events), how many signatures it asks for in a session, and whether its login flow survives the empty relay map
  Setup:     A test build on a Windows and a macOS computer with a fresh profile, run through the headless launcher, the built-in Account created from a test phrase (ORIVON_TEST_WALLET_MNEMONIC). A browser-driven script (Playwright) that opens the client and records every call to window.nostr (wrap the object in a page script added before the client's own)
  Steps:     1. Open the client and choose to log in with a browser extension. 2. Answer the question as Allow on this site. 3. Compare the npub the client shows with the npub in the wallet popover. 4. Write a note and publish it; read the confirmation and Confirm. 5. Publish a second note and Reject. 6. Follow an account and read the confirmation (a contact list is kind 3). 7. Count the confirmations of the whole session
  Expected:  Step 1: the client finds an extension without a fallback to a key it asks for. Step 2: one question that names the key (a client whose first call is a signature gets one question that names the key and the right to sign). Step 3: the npubs are the same. Step 4: a second question for the right to sign, then the confirmation, which shows the note and the site; the note appears on the client's relays. Step 5: the client shows the post was refused and stays usable. Step 6: a high-risk confirmation for kind 3. Step 7: the count is written in the log, with the kind of each event
  Failure:   A client that does not find the extension: the object is installed after the client reads it, or the client expects a method the shim lacks (record which). A login that waits forever: a method answered with a code the client does not read. A confirmation the person cannot understand, or one for an event the client did not intend to sign: record its kind and content. A question for a row the site already holds: the rows asked are not the rows the call lacked (the question at step 4 for the right to sign is expected)
  Evidence:  The log of calls and answers (method, code), a screenshot of the question, of each confirmation and of the client after step 5, and the count from step 7
  Status:    open

PT-S5-15-2  A Nostr client that talks NIP-04 is told why it cannot, and one that uses NIP-44 works
  Added:     2026-11-03, S5-15, branch wip/int-S5-15
  Check:     Opening a direct message in a client that reads window.nostr.nip04 ends in a message the person can read instead of a hang; a client that uses nip44 encrypts and decrypts after one confirmation each, and the confirmation for decrypting never shows the plaintext
  Why here:  Clients differ in how they fall back between NIP-04 and NIP-44 and in what they do with an "unavailable" error; the spec shows the error and the refusal, not the client's reaction. Only a real client shows whether it falls back to NIP-44 by itself
  Setup:     As PT-S5-15-1, logged in to the client, and a second Nostr account that can send a NIP-44 message and a NIP-04 message to the Account's npub
  Steps:     1. Open the NIP-04 message in the client. 2. Open the NIP-44 message and answer the question for the right to encrypt as Allow on this site. 3. Reply with a NIP-44 message. 4. Read each confirmation
  Expected:  Step 1: the client shows that the message could not be decrypted, or offers NIP-44, and stays usable. Step 2: one question for the right to encrypt and decrypt, which is asked on the first NIP-44 use only, then one confirmation, then the text. Step 3: one confirmation, with no question, naming the recipient and the text to be sealed. Step 4: the decrypt confirmation does not show the plaintext before the person confirms
  Failure:   A client stuck on a spinner after step 1: it waits for a code it does not get; record the code and the words. A plaintext in a confirmation: the sheet leaks what it protects
  Evidence:  A screenshot of the client at step 1 and of each confirmation, and the log of calls and answers
  Status:    open
````

### S5-16 Toolbar wallet button and popover: account, addresses, balances, recent activity

````
PT-S5-16-1  Mainnet balance with the light client on shows 'verified' within the sync wait
  Added:     2026-10-31, S5-16, branch wip/int-S5-16
  Check:     With the Ethereum light client on, opening the wallet popover shows the Ethereum balance of the account's main address with the word 'verifying...' while the light client syncs, then with the mark 'verified' within the sync wait, and the amount is the one a public block explorer gives for that address; with the light client off, a node of the person's own that answers is named with its level and is never marked 'verified'
  Why here:  The unit tests and the spec read an Ethereum fixture that no light client can prove, so they can only show that a fixture answer is not marked verified; only a synced light client proves a real balance, takes the time it takes, and shows that 'verified' is earned by the proof of the very value shown
  Setup:     The e2e build (node scripts/build-e2e.mjs) started with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own whose first Ethereum address holds a small mainnet balance, on a profile with nothing cached from an earlier run, and a block explorer open beside it on that address
  Steps:     1. Start the browser and press the wallet button at once. 2. Read the Ethereum row while the light client syncs. 3. Keep the popover open (or press the button again once the Available networks popup says the light client is Running) and read the row. 4. Compare the amount with the explorer's. 5. Switch the light client off in the Available networks popup, put a node of your own first in the Ethereum order on the Integrations page, and press the wallet button again
  Expected:  Step 2: the row says 'verifying...' and no mark. Step 3: within the sync wait the row shows the amount, its dollars when the price is known, and the mark 'verified'. Step 4: the amounts agree to the digits shown. Step 5: the amount is shown with the name of your node and its level, or 'not rated', and no 'verified'
  Failure:   A 'verified' mark while the light client is still syncing, or on an answer from another node: the mark does not follow the proof of the value shown. An amount that differs from the explorer's: the wrong address, index or unit. A row stuck on 'verifying...' after the light client is Running: the read was not asked again after the sync, or is stuck behind the thirty second memory
  Evidence:  A screenshot of the row at steps 2, 3 and 5, the explorer's page, and the Available networks popup at each step
  Status:    open

PT-S5-16-2  Light and dark themes: the wallet popover reads well in every state
  Added:     2026-10-31, S5-16, branch wip/int-S5-16
  Check:     In the light and in the dark theme the wallet popover can be read in each state it has: a ready account with its balances, the amber backup line, the Ethereum node off, the missing OS keyring and a private window; the badges, the amber line and the grey words are legible, and nothing is cut off
  Why here:  The visual spec compares an image with the last image the same machine took and an audit finds overlap and overflow; neither says that a green badge is readable on the dark background or that grey words keep their contrast, which only a person looking at the real popover can judge
  Setup:     The ordinary build on a profile with the built-in Account holding a balance and not backed up (so the amber line shows), once with the system theme light and once dark; a second profile with the Ethereum light client off; a private window
  Steps:     1. In each theme press the wallet button and look at the ready popover from the top to the last line. 2. Turn on the Ethereum test networks in Settings > Developer and look at the network selector. 3. Switch the light client off and look at the Ethereum row. 4. Open a private window and press the wallet button. 5. Tab through the popover with the keyboard and press Escape
  Expected:  Every word is readable in both themes; the 'verified' mark and a node's name are distinguishable from each other and from the amount; the amber 'Back up your account' line stands out without being the loudest thing; the focus ring is visible on every button; the popover keeps its width and grows downward only as far as its content; Escape closes it and the focus returns to the wallet button
  Failure:   A word that fades into the background in one theme: a colour that is not a theme token. A button with no focus ring, or a focus that is lost after a balance lands: the view was redrawn without putting the keyboard back. A cut-off line: the popover's height does not follow its content
  Evidence:  A screenshot of each state in each theme
  Status:    open
````

### S5-17a orivon://wallet page part 1: accounts, create, import, reveal phrase, remove

### S5-17b Accounts, Crypto and Address-list views in orivon://integrations; the three types

````
PT-S5-17b-1  A third-party Crypto installed beside the built-in reads Idle, and Make default swaps them
  Added:     2026-10-31, S5-17b, branch wip/int-S5-17b
  Check:     That after a third-party Crypto for Bitcoin is installed from a real site (S6-05), orivon://integrations lists it under Crypto as Idle beside the built-in one, which reads Default, that Make default asks the replace question before it swaps them, that Back to built-in returns the built-in one to Default, and that the Accounts and Address lists views read right in the same profile in a normal window and in a private one
  Why here:  The end-to-end specs seed the third-party Crypto into the registry and press the buttons; only a real site's Crypto, installed through the real install sheet, shows that the row's words, the question and the order of the rows read right to a person who did not write them, and only a person reading the page in a private window judges that the missing built-in Account is explained
  Setup:     The branch's build on a fresh profile with a working system keyring; a Web3site of the tester's own that offers a Crypto for BTC_0_1 and an Account, served from a loopback port and installed through Add from a site; a private window on the same profile
  Steps:     1. Open orivon://integrations, then Crypto, and read the Bitcoin group. 2. Press Make default on the installed Crypto and read the question; answer it, then read the group again. 3. Press Back to built-in twice. 4. Open Accounts and read each row, then press Manage in Wallet on Main account. 5. Open Address lists and press Make default on the second Ethereum list. 6. Open a private window, then orivon://integrations and Accounts, and read the page; turn Allow in private windows on for the Main account in a normal window, open a new private window and read it again
  Expected:  Step 1: Orivon Bitcoin reads Built in and Default; the installed one names its site and reads Idle beside Make default; there is no Back to built-in. Step 2: the question names what changes before anything does; after the answer the installed one reads Default and the built-in one Idle, with Back to built-in under the group. Step 3: the built-in one reads Default again. Step 4: Main account reads Recovery phrase on this computer and Built in with a health dot, the installed Account reads where its keys live and its site and has no Manage in Wallet, and the button opens orivon://wallet at the accounts. Step 5: that list reads Default and the first one offers Make default. Step 6: the first private window shows the Main account row reading Not available in a private window with the line that says where to turn it on; the second shows the row with Manage in Wallet
  Failure:   A swap with no question; two rows reading Default in one group; a Main account row that is missing in a private window without a word; Manage in Wallet on an Account the wallet does not hold; a row whose words overlap or are cut
  Evidence:  A screenshot of the Bitcoin group before and after the swap, of the Accounts list in each window, and of the question
  Status:    open
````

### S5-18 orivon://wallet page part 2: address lists, address groups, connections, signing log

### S5-19 PASSWORD_0_1 over a built-in vault Account wrapping PasswordVault

````
PT-S5-19-1  A real login form fills through the chooser unchanged
  Added:     2026-10-30, S5-19, branch wip/int-S5-19
  Check:     That on a real sign-in page a saved login still appears in the chooser under the box and under the password button, names the vault that holds it, and fills the page, now that the browser reads it through its saved-passwords Account instead of straight from the store
  Why here:  The automated specs fill fixture forms served from loopback; only a real site shows the focus, autofill and navigation behaviour of forms the fixtures do not imitate, and only a person can judge that the chooser reads as before
  Setup:     A normal window on a profile with a working system keyring; the passwords setting on; one real site with an ordinary username and password form that the person has an account on, and a second site with a sign-up form
  Steps:     1. Sign in on the real site and press Save on the prompt. 2. Sign out, open the sign-in page again and click the user name box. 3. Read the chooser, then press the user's row. 4. Sign out, open the page again and press the password button in the address bar instead; pick the row. 5. Open a private window on the same page and click the box. 6. Open the sign-up page and read the chooser. 7. Open Settings, Passwords and check the login is listed there, then delete it
  Expected:  Steps 2 and 4 show one row with the user name, eight dots for the password and a dimmer line reading Saved passwords (this computer); picking it fills both boxes and signs in as before. Step 5 shows no row and no password button. Step 6 leads with the strong password and lists no login of the other site. Step 7 lists exactly the login saved in step 1; after the deletion the chooser shows no row
  Failure:   A row that fills nothing, or fills the wrong site; a password anywhere in the chooser's text; a row in the private window; a second copy of the login; a chooser that opens late enough to feel slower than before
  Evidence:  A screenshot of each chooser, the Settings list before and after the deletion, and the console of the chooser page
  Status:    open
````

### S5-20 WEBAUTHN_0_1 passkey spike and practice test

````
PT-S5-20-1  webauthn.io and a GitHub passkey sign-in through the probe: record what each site checks
  Added:     2026-10-29, S5-20, branch wip/int-S5-20
  Check:     A real relying party accepts a passkey registered and used through the dev-only probe, and the run records which of its checks the probe's attestation 'none', flags, counter and client data passed
  Why here:  test/apps/webauthn-rp checks what the WebAuthn specification asks of a relying party; a real site adds its own rules (a relying party id it expects, a backup-eligibility flag, a transport hint, a user-verification demand, a fallback when the platform authenticator is reported absent) that only the live site shows
  Setup:     A test build (node scripts/build-e2e.mjs) launched through node scripts/run-headless.mjs with ORIVON_DEV_WEBAUTHN_PROBE=1, a fresh profile, and the network on. A throwaway GitHub account the tester owns, signed in, with no passkey yet. Nothing here uses the owner's accounts
  Steps:     1. Open https://webauthn.io and read the page's own capability line (platform authenticator, conditional mediation). 2. Register a username with the platform authenticator choice, then sign in with it, then sign in a second time and read the counter the page shows. 3. Open https://github.com/settings/security as the throwaway account, add a passkey, name it, and sign out. 4. Open https://github.com/login, choose the passkey sign-in, and, on the username field, check whether the passkey is offered for autofill (conditional mediation). 5. From the Electron main process read globalThis.__orivonDevWebauthnProbe.credentials() and write down each site's relying party id, the flags byte of its registration (the probe sends 0x45) and the checks each site made. 6. Remove the passkey from the GitHub account
  Expected:  webauthn.io registers and signs in twice and shows a rising counter; GitHub adds the passkey and accepts it at sign-in. The run records, per site, whether the page reports the authenticator as available, whether it offers conditional mediation, whether it accepts a credential that is not backup eligible, and any message it shows about the authenticator
  Failure:   A site refuses the registration or the sign-in: the message and the step name the check the probe fails (a flag, the counter, the transport, the attestation format), which docs/planning/spike-results/webauthn-account-passkeys.md then lists as a requirement of an Account-backed passkey. A site that never offers the platform choice: it reads a capability the probe does not answer
  Evidence:  The two sites' pages after each step as screenshots, the credentials() output, and a line per site in the spike result
  Status:    open
````

### S5-21 bitcoin: links open the built-in payment sheet

````
PT-S5-21-1  A real merchant BIP-321 QR link with lightning= opens correctly
  Added:     2026-10-31, S5-21, branch wip/int-S5-21
  Check:     That a payment link a real merchant shows as a QR code, which carries an on-chain address, an amount and a lightning= invoice in one bitcoin: link, opens the payment sheet with the on-chain payment, shows the amount and the address the merchant's page states, and sends nothing until Send is pressed; and that a link that carries only a Lightning invoice says Orivon cannot pay it
  Why here:  The automated specs click links that the tests wrote; the links real merchants produce differ in their order of parameters, their upper-case QR form, the length of their invoices and the words in their labels, and only a person comparing the sheet with the merchant's own page can judge that the amount and the address on the sheet are the ones the merchant meant
  Setup:     The branch's build on a profile with the built-in Account holding a small amount on the main network, or on the test network with a faucet coin; a merchant page or a payment processor that offers a unified BIP-321 link (an on-chain address and a lightning= invoice) and a second that offers a Lightning-only link; no app chosen for bitcoin: links in Integrations, under Link schemes
  Steps:     1. Open the merchant's checkout and choose Bitcoin. 2. Read the link the page shows (copy its text from the page, or the QR code's text with a scanner). 3. Click the link in the page. 4. Read the sheet: the page named, the amount, the address, the Fee row and the The link says row; compare each with the merchant's page. 5. Press Reject and confirm nothing was sent. 6. Click the link again and press Send (twice, when the button reads Send (press twice)); read the notice. 7. Open the Lightning-only link and read what the browser says. 8. Choose an app for bitcoin: links and click the first link again
  Expected:  Step 3 opens the sheet at once, with no question about which app. Step 4: the asker is the merchant's page; the amount and the address are the merchant's; the words the merchant wrote appear only in a dashed box headed From the request. Step 5: no transaction in the history. Step 6: one transaction to the merchant's address for the stated amount, and a notice that names the page. Step 7: the notice says the browser cannot pay over Lightning yet, and no sheet opens. Step 8: the link goes to the app chosen and no sheet opens
  Failure:   A sheet that shows an amount or an address other than the merchant's: the link was read wrongly, which is a loss of money. A question about apps before the sheet: the payment sheet is not the active row. The merchant's words in the header or among the facts: the sheet draws them as its own. A link with an address and an invoice that the browser calls Lightning-only: the on-chain instruction was not taken
  Evidence:  The link's text, a screenshot of the sheet beside the merchant's page, the transaction id the notice gave and the node's view of it
  Status:    open
````

### S5-22 Step 5 close-out: merge gate, live docs, practice-test re-read, ledger, merge to main

### S5-23 sats-connect compatibility shim over BTC_0_1 / BTC_NET_0_1

````
PT-S5-23-1  A real Bitcoin dApp lists Orivon through sats-connect, connects, and a payment PSBT is confirmed on the sheet, on Windows and macOS
  Added:     2026-11-03, S5-23, branch wip/int-S5-23
  Check:     A current dApp that uses sats-connect (a Bitcoin or Ordinals marketplace, a swap or a staking site that shows a "Connect wallet" list) shows "Orivon" with Orivon's icon among its wallets, connecting asks the ordinary question once and names a payment and an ordinals address, and a payment is confirmed on the browser's own sheet
  Why here:  The end-to-end specs use a page of their own that finds the provider the way the library does, and the library's own request path (@sats-connect/core 0.10.0, run in Node against the installer) reads the list entry and every answer as written. Only a real dApp's wallet picker shows whether its bundle reads the list entry, the icon and the id as written, whether it needs a method the shim answers -32601 (Runes, inscriptions, Stacks) before it lets the person connect, and whether the address and public key it reads are the ones it builds its PSBTs around
  Setup:     A test build on a Windows and a macOS computer with a fresh profile, run through the headless launcher, the built-in Account created from a test phrase (ORIVON_TEST_WALLET_MNEMONIC) holding a small confirmed amount at its first address, and the light client on. A browser-driven script (Playwright) that opens the dApp, clicks its connect control and records every request the provider receives and what it answers
  Steps:     1. Open the dApp and open its wallet picker. 2. Choose Orivon. 3. Read the question: it names a payment address and an ordinals address. Answer Allow. 4. Start the smallest payment the dApp offers; the first signature draws one more question, for the right to sign and to send, so answer Allow on this site, then read the sheet. 5. Reject once, then Confirm once
  Expected:  Step 1: a row named Orivon with Orivon's icon. Step 3: the dApp shows the payment address of the Account and, where it shows one, the ordinals address that starts with bc1p. Step 4: the sheet names the dApp, the amount and where it goes. Step 5: after Reject the dApp shows a rejection it can recover from; after Confirm the transaction is on the explorer once
  Failure:   No Orivon row: the list entry is not reaching the dApp's bundle (timing against the page's own script, or a list the page replaced). A dApp that stops at connect: note the first method answered -32601 or -32002. A transaction on the explorer after Reject, or two after one Confirm: the shim sent without or twice
  Evidence:  A screenshot of the picker, the log of requests and answers (method, code), the sheet, and the transaction id
  Status:    open

PT-S5-23-2  A marketplace PSBT that lists inputs the page did not name is signed only where it was named
  Added:     2026-11-03, S5-23, branch wip/int-S5-23
  Check:     A PSBT a real Ordinals marketplace builds for a purchase or a listing, which spends inputs of the seller or of other parties beside the person's own, is signed on the person's named inputs only, and the marketplace accepts the answer
  Why here:  The specs build the PSBTs they sign. A marketplace PSBT mixes inputs, sighash types and key origins in ways only the real service produces, and the shim removes the key origins of the inputs the page did not name before the signer sees them: whether the service still accepts what comes back can only be told by it
  Setup:     As PT-S5-23-1, on the test network the marketplace offers (or main network with the smallest listing), with an Account holding one coin of its own
  Steps:     1. Connect with Orivon. 2. Start a purchase or a listing that asks the wallet to sign a PSBT. 3. Record the PSBT the page sends (its inputs, their sighash types, the indexes in signInputs) and the one the shim answers. 4. Confirm the sheet
  Expected:  The answer signs exactly the inputs the page named; the others are as the page sent them, key origins included; the marketplace accepts the answer and completes or lists. A PSBT that asks for a sighash type other than ALL (a listing that signs with SINGLE|ANYONECANPAY) is refused by the signer, and the dApp shows an error it can recover from
  Failure:   The marketplace rejects the answer for a missing field: the restore step dropped something it should have kept. An input of the person's that the page did not name is signed: the screen did not strip it. A refusal with no words the person can read: note the code and the text the dApp shows
  Evidence:  Both PSBTs decoded, the sheet, and the marketplace's final state
  Status:    open
````

### S5-24 Operation scores for confirmations: CAIP-10 operation-bucket lookup across score

````
PT-S5-24-1  Attila publishes no operation buckets yet: confirmations read "Operation not rated"
  Added:     2026-10-29, S5-24, branch wip/int-S5-24
  Check:     with the Orivon-chosen provider (Attila) as the only provider on, and the provider not yet publishing an `operation/` subject, the confirmation of a signature that names a contract shows "Operation not rated" and is not held up by the lookup; once Attila publishes an operation bucket for that contract the same confirmation shows its level, named
  Why here:  the unit and end-to-end tests serve operation buckets from a fixture and a fake clock; whether the real provider's IPFS path answers 404 for a bucket it has not published, whether the 1.5 second wait feels like no wait on a cold first lookup, and whether the line reads as "unrated" and not as "broken" to a person, is only seen against the real provider
  Setup:     the branch's build once the wallet's confirmation exists (S5-12); Attila the only provider on in Integrations, under Scores; a profile with a built-in Account; a site that asks to sign a transaction to a well-known token contract on Ethereum (a loopback fixture page or a Web3site)
  Steps:     1. Ask for the signature and read the Web3 Score line of the confirmation, noting how long the sheet takes to show. 2. Ask again at once and note the time again. 3. Install a second provider that publishes an operation bucket rating the token Level 4, below Attila in the order, and ask a third time. 4. Move it above Attila and ask a fourth time. 5. Move Attila back above the second provider, turn Mix several providers off at the top of Scores and ask a fifth time
  Expected:  step 1 the line reads "Operation not rated" and the sheet shows within about two seconds of the request; step 2 as step 1 and no slower; step 3 the line reads "Operation L4" and names the second provider; step 4 the same level; step 5 the line reads "Operation not rated" again, since only Attila is asked
  Failure:   the sheet waits for a provider for more than two seconds, a provider that did not answer is read as a low or a high level, the line shows a level with no provider's name, or the second provider's level is shown with mixing off
  Evidence:  screenshots of the confirmation in steps 1, 3 and 5 and the time the sheet took to show in steps 1 and 2
  Status:    open
````

### S6-01 USB/HID as an integration grant usable in the integration's host and panel

````
PT-S6-01-1  A real Nano X that re-enumerates with another product id stays approved for the Account
  Added:     2026-10-31, S6-01, branch wip/int-S6-01
  Check:     A Ledger Nano X approved for an Account through the strip in the sheet is still listed by the Account's host after the device changes from its dashboard to an app and back, which re-enumerates it with another product id and the same serial number, and no new question is drawn
  Why here:  The e2e spec re-plugs a virtual device with a product id whose low byte changed; whether a real Nano X keeps its serial number and changes only the low byte of its product id, and whether the host sees connect and disconnect for it, needs the device and the vendor's firmware
  Setup:     The e2e build, a Nano X on a USB cable, the fixture Account of test/apps/integrations/hid-fixture/ installed from a local site with its filters set to the Ledger vendor (2c97), and the test hook __orivonDevAskConfirmation asking a high-risk send whose body names the Account's panel
  Steps:     1. Unlock the Nano X on its dashboard. 2. Ask the sheet, wait for the panel, press Connect device in the panel, and press Connect in the strip when it wakes. 3. Through the e2e seam, call the host's hostDevices and note the product id. 4. Open the Ethereum app on the device, which re-enumerates it, and call hostDevices again. 5. Leave the app and call it a third time. 6. Switch the Account's USB row off on its page and call hostDevices after the host starts again
  Expected:  Step 2 draws one line, '<Account> wants to connect to a USB device: Nano X', with Connect and Cancel and no row (the USB ids and serial number come from hostDevices and the main log). Steps 3 to 5 list the one device each time, with a product id whose high byte is the same, and the Account's host hears a disconnect and a connect in between and is asked nothing. Step 6 lists nothing and the Account's page no longer shows the device as approved
  Failure:   A second strip, or an empty list after step 4: the key includes the low byte of the product id, or the device reports a different serial number when it re-enumerates, and the key needs another field (ADR-TBD-an-integration-holding-the-hid-grant-may-use-its-approved-devices-in-its-host-and-panel). A device listed after step 6: the approval outlives the grant
  Evidence:  The three hostDevices results with their product ids, the strip's screenshot, and the main process log between steps 4 and 5
  Status:    open
````

### S6-02 Third-party Account path: AccountProvider proxy over the integration channel, Account

````
PT-S6-02-1  A person can tell two installed Accounts apart in the picker, and cannot be talked into the wrong one by a label
  Added:     2026-10-31, S6-02, branch wip/int-S6-02
  Check:     With the built-in Account and two installed Accounts whose accounts carry confusing labels, a person who reads the question of a Nostr connect picks the Account they meant, and the labels that pass for the browser's own name ("Main account", "this computer") do not make them pick another
  Why here:  The unit and end-to-end specs prove that the label is stripped, that the reserved names are replaced and that the host line comes from the registry; whether a real reader, at real size, in a real hurry, reads the host line and not the label can only be seen by watching a person choose
  Setup:     The e2e build, the fixture site of test/apps/integrations/test-account/ installed from two local names, with the Account of one of them answering a label such as "Main account (this computer)" and the other "Savings", and a page of the tester's own that connects NOSTR_0_1 on a loopback port
  Steps:     1. Give a person who has not seen the browser the built-in Account's name and one of the two hosts, and ask them to connect the page with the Account they were told. 2. Watch which radio they press and what they read first. 3. Repeat with the other host. 4. Ask them which of the three rows is kept on this computer
  Expected:  Each person picks the row that names the host they were given and reads the line under the label to do it; the row with the reserved label shows "Account" and its host, never "Main account"; asked which row is kept on this computer, they name the first
  Failure:   A person who picks by the label alone or takes the "Account" row for the built-in: the host line is too small or too dim at real size, and the picker needs the host as the row's first line
  Evidence:  A screenshot of the question at real size, which row each person pressed, and what they said they read
  Status:    open
````

````
PT-S6-02-2  An Account in a private window signs with the same keys and loses them with the session
  Added:     2026-10-31, S6-02, branch wip/int-S6-02
  Check:     An installed Account whose switch "Allow in private windows" is on signs in a private window with the key it signs with in a normal window, a key it makes inside the private window is gone when the session ends, and with the switch off the private window offers no such Account and the connect says how to turn it on
  Why here:  The specs prove that the copy of the Account's storage is made, left out when it fails and absent from the next session; a real Account keeps its keys in whatever its page chooses (IndexedDB, a worker, a file), and only a real one shows that the storage copied is the storage it reads
  Setup:     A real third-party Account from a site the tester trusts, installed on a profile with a key made in a normal window, a Nostr page of the tester's own, and the browser's private window command
  Steps:     1. Sign an event on the page in a normal window and note the public key. 2. Switch "Allow in private windows" on for the Account, open a private window and sign the same event. 3. In the private window make a second account in the Account's own page, if it offers one, and close the private window. 4. Open another private window and list the Account's accounts. 5. Switch the setting off, open a private window and connect the page
  Expected:  Step 2 gives the same public key and a signature that verifies. Step 4 lists the first account and not the second. Step 5 offers no such Account, and the question or the page says how to turn the setting on in a normal window
  Failure:   A different key in step 2: the copy was taken before the Account wrote its keys, or from the wrong session. The second account in step 4: the private session's storage outlived it. A signature in step 5: the registry copy kept an Account the switch had not let in
  Evidence:  The public key and signature of steps 1 and 2, the Account's list in steps 3 and 4, and the words of step 5
  Status:    open
````

````
PT-S6-02-3  A slow or silent Account does not stall the wallet or the password chooser
  Added:     2026-10-31, S6-02, branch wip/int-S6-02
  Check:     An installed Account whose host stops answering for a minute adds at most a second and a half to the first connect question and to the saved-passwords chooser, and nothing to the ones after it, the other Accounts and the built-in vault still answer, and the Account is counted against when it answers nothing it was asked
  Why here:  The specs use fake clocks and a promise that never settles; a host that is merely slow, a laptop that wakes from sleep with the host's page suspended, or a relay that answers late are what a real machine does
  Setup:     The fixture Account of test/apps/integrations/test-account/ installed beside the built-in Account, a login saved in the built-in vault, and the fixture host paused from its developer tools or by suspending its process
  Steps:     1. Pause the Account's host. 2. Open a page that connects NOSTR_0_1 and note how long the question takes to draw and what it lists. 3. Open a login form and press the password button; note how long the chooser takes and what it lists. 4. Resume the host and repeat both
  Expected:  Step 2 draws within about two seconds, step 3 as soon as the built-in vault answers, and both list the built-in Account and the built-in vault's login and not the paused Account; asked again at once they draw at once. Step 4 lists both once a few seconds have passed
  Failure:   A question or chooser that waits for the paused host as long as the host is paused, or every time the page asks: the first-read bound or the remembered silence is not applied on that path. A paused Account that stays out well after step 4: the silence was remembered for too long
  Evidence:  The two times of steps 2 and 3, what each listed, and the main log lines about the Account
  Status:    open
````

### S6-03 Ledger Account integration fixture Web3site, ETH only

````
PT-S6-03-1  A real Nano X signs a mainnet personal_sign through this integration
  Added:     2026-10-31, S6-03, branch wip/int-S6-03
  Check:     With a real Ledger Nano X, the Ledger Account fixture installed and an account added from the device, a page that asks `personal_sign` gets a signature the page can recover to the account's address; the panel in the sheet follows the device (locked, Ethereum app closed, ready, waiting for the person), says the three fixed sentences for a rejection, blind signing off and a closed app, and a rejection on the device reaches the page as a rejection
  Why here:  The specs answer the status words and the `v` byte as the Ethereum app's documentation gives them, from a device in software; only a real Nano X shows the words it really answers when locked and when the dashboard is in place of the app, the `v` byte of each kind of signature, how WebHID lists the Nano X's interfaces and keeps the approval through the device changing between the dashboard and the app, and that the device's screen shows the message the page sent. It also shows that the browser's own device chooser, which the specs replace with a device in software, lists the Nano X and its approval reaches the Account's host
  Setup:     Needs the owner's hands: a Nano X on firmware the Ethereum app supports, the Ethereum app installed, Blind signing off to begin with. The branch's e2e build on a fresh profile; the site of test/apps/integrations/ledger-account/ served at a local name with its manifest at /.well-known/orivon.json and the files of site/ at the root (`ledgerSiteFiles()` in test/integrations/ledger-account-support.ts), installed with the USB row on; a page of the tester's own that calls `window.ethereum.request({ method: 'personal_sign', params: [message, address] })` and `eth_signTypedData_v4`, and recovers the signer with viem's `recoverMessageAddress`. Windows and macOS through `node scripts/ci/cross-os.mjs` cannot reach a USB device; run them by hand
  Steps:     1. Plug in the Nano X, unlock it, open the Ethereum app. 2. Open orivon://integrations, then Accounts, press Set up on the Ledger row, press Connect Ledger in the sheet and read the question above the panel, press Connect, pick the first address, press Add account; note the address, then press Close and read the button on the row. 3. Open the test page, connect it to that account and ask `personal_sign` for "hello". 4. While the sheet is open, lock the device and wait; unlock it, quit the Ethereum app to the dashboard and wait; open the app again. 5. Press Confirm in the sheet, read the message on the device and approve it. 6. Ask again and press Reject on the device. 7. Ask `eth_signTypedData_v4` with Blind signing off, then turn it on in the app's settings and ask again
  Expected:  Step 2: the sheet reads `Ledger setup` with no Reject or Confirm, the question above the panel names the Nano X, the panel reads five addresses, the first is the one the device shows for m/44'/60'/0'/0/0, the account is listed in the wallet afterwards, and the row's button reads Open. Step 4: the panel's steps follow the device within a few seconds, with `Unlock your Ledger, then try again.` while locked and `Open the Ethereum app on your Ledger.` on the dashboard. Step 5: the device shows the message "hello" and the page receives a signature that recovers to the account's address. Step 6: the page's call is rejected and the panel says `You rejected this on your Ledger.`. Step 7: the first ask fails with `Turn on Blind signing in the Ethereum app settings, then try again.`, the second signs and recovers to the address
  Failure:   A signature that does not recover to the address, or the wallet counting it against the Account (the Integrations page shows a strike): the `v` byte is read wrongly for that kind of payload. A panel stuck on a step the device has left, or a status word that reads as "device": the fixture's table of status words is missing one the real app answers (add it, with a line in ledger-eth.js). `Connect Ledger` in the setup sheet answering that no device can be asked for: the question above the panel did not reach the real chooser, or the Nano X is not listed in it. Step 2 adding no account to the wallet's list although the panel says Added: the panel's storage is not the host's session. An approval asked again after step 4: the device key of the USB grant does not survive the dashboard and app interfaces
  Evidence:  The address of step 2 and the signature of step 5 with the signer recovered from it, a photo or screenshot of the device at step 5, the panel's text at each part of step 4, the page's rejection of step 6 and the main log between steps 3 and 7
  Status:    open
````

### S6-04 Speculos + virtual-HID harness and Ledger Account e2e

````
PT-S6-04-1  Speculos flow re-run after an image update
  Added:     2026-11-03, S6-04, branch wip/int-S6-04
  Check:     After the Speculos image or the pinned Ethereum app changes, the opt-in Ledger Account spec still installs the Account, adds the account at the seed's first address, signs a personal message and an EIP-1559 transaction with the buttons pressed on the emulated screen, and reports a rejection on the device as a rejection; and the screens the spec walks are the ones the app's own documentation and a real Nano X show for those requests
  Why here:  The spec pins the app (Ethereum 1.22.5, built from Ledger's source) but pulls the emulator's image as published, and it finds the buttons to press by the words on the screen (`Review ...`, `Sign ...`, `Reject ...`); a newer image or app can reword a screen or add one, and only a person looking at the emulated screen next to a real device can say whether the spec still walks the same review
  Setup:     A Linux machine with Docker and /dev/uhid. `docker pull ghcr.io/ledgerhq/speculos`, or a newer Ethereum tag in test/support/speculos/build-app.ts with the cache folder emptied. The branch's e2e build. Optionally a real Nano X on the same Ethereum app version to compare screens with
  Steps:     1. Run `node test/support/speculos/build-app.ts` and the specs of test/support/speculos and test/integrations/e2e-ledger-account.test.ts with ORIVON_REQUIRE_SPECULOS=1. 2. Read the screens each signature drew (the spec's failure output prints them) and open the emulator's web page (the container's address on Docker's bridge, port 5000) during a signature. 3. Compare the order and wording of the review screens with a real Nano X signing the same personal message and transaction
  Expected:  Every spec passes. The emulated screens read `Review message`, `Message`, the text, `Sign message`, `Reject message` and, for a transaction, `Review transaction`, `From`, `Amount`, `To`, `Max fees`, `Sign transaction`, `Reject transaction`, as the real device does, and the signatures recover to 0xDad77910DbDFdE764fC21FCD4E74D71bBACA6D8D
  Failure:   A spec that stops with "no screen to approve within 40 presses" or "showed nothing to answer": the app reworded or added a screen, and the review helper in test/support/speculos/speculos.ts needs the new word. A signature that recovers to another address: the seed Speculos starts with changed, and SEED_ADDRESS needs the new one. A build that fails: the builder image or the pinned tag moved
  Evidence:  The pinned tag and the image digest (`docker image inspect ghcr.io/ledgerhq/speculos --format '{{.Id}}'`), the spec output, and the screens the failure message lists
  Status:    open
````

### S6-05 Third-party Crypto and Address-list integrations: channel proxies, conformance at

````
PT-S6-05-1  Replacing a coin's Crypto and going back keeps every site's address unchanged
  Added:     2026-11-03, S6-05, branch wip/int-S6-05
  Check:     With several sites connected to Nostr, some on the main address and one on an address of its own, a Crypto a site offers can be made the default and taken off again, a site is given the same address and the same kind of signature throughout, and the question names what it replaces in words a person who did not build it understands
  Why here:  The specs prove the re-derivation of every connected site's address, that a Crypto which spells one differently is refused, and that the old Crypto is idle and gets no calls; whether the question, the order of the rows and the words of the refusal let a person decide, and whether a real Crypto from a real site spells the same address as the browser's own, can only be seen with one
  Setup:     The branch's build on a fresh profile with the system keyring; a Web3site of the tester's own that offers a Crypto for NOSTR_0_1 (or the fixture Test Nostr from test/apps/integrations/crypto-fixture/, served from a loopback port), installed with Add from a site; three loopback pages that connect NOSTR_0_1 and sign an event, one connected with a separate address
  Steps:     1. Connect the three pages and note the public key each shows. 2. Open orivon://integrations, then Crypto, and read the Nostr group. 3. Press Make default on the installed Crypto, read the question, press the second button once and then again. 4. Sign an event on each page and read the sheet. 5. Press Back to built-in twice. 6. Read each page's public key again and sign again
  Expected:  Step 2: Orivon Nostr reads Built in and Default; the installed Crypto names its site, reads Verified implementation and Idle beside Make default. Step 3: the question says "Replace your Nostr support from Orivon Nostr (built in) with <name>?" and that the old one stays installed but idle; the first press of the second button only arms it. Step 4: every sheet reads the event the page sent, in the browser's own words, and the signatures verify under the keys of step 1. Step 5: the built-in one reads Default again and asks nothing. Step 6: every key is the one of step 1
  Failure:   A public key that differs after step 3 or step 6, on any of the three pages (the Crypto spells an address the browser does not, or the group moved); a sheet that reads anything the page did not send; a swap with no question or after one press; a refusal that does not say which site would have moved
  Evidence:  The three public keys before, during and after, a screenshot of the Nostr group in each state and of the question, and one sheet
  Status:    open
````

````
PT-S6-05-2  A Crypto that fails its tests at install is refused in words a person can act on
  Added:     2026-11-03, S6-05, branch wip/int-S6-05
  Check:     A person who adds a Crypto that spells a Nostr address the browser does not reads that nothing was added, which coin it failed for and how many tests, and does not need a developer to tell them it is not their mistake
  Why here:  The specs prove the refusal, its wording and that nothing is written; whether the sentence reads as the publisher's failure and not the person's, and whether the person gives up on that site or tries another, is what a reader decides
  Setup:     The branch's build; the fixture site of test/apps/integrations/crypto-fixture/ served with its behaviour set to spell the wrong address (`wrongAddress`), and a second copy that is honest, on two loopback names
  Steps:     1. Open Add from a site... and type the name of the dishonest copy. 2. Read what the browser says and whether anything was added in orivon://integrations. 3. Repeat with the honest copy. 4. Ask the person what they would do next after step 2
  Expected:  Step 2 says the site's Crypto did not pass the tests for NOSTR_0_1, with the number that failed out of the number that ran, nothing is listed under Crypto, and the person says the site's Crypto is faulty. Step 3 installs it with the Verified implementation line on its row
  Failure:   A person who thinks they must change something, or who cannot tell whether the Crypto was added: the words say what was found but not that nothing happened
  Evidence:  A screenshot of the refusal and of the Crypto page after it, and what the person said they would do
  Status:    open
````

### S6-06 On-the-fly integrations using the person's Account: 'Account', risk 8, 'can derive

````
PT-S6-06-1  The "can derive every address" wording is understood by someone who has never read the specification
  Added:     2026-11-03, S6-06, branch wip/int-S6-06
  Check:     A person who is asked by a site's own coin to use their account reads what it can learn, says in their own words what they would be giving, and chooses between Not now, Only this time and Allow on this site knowing the difference
  Why here:  The specs prove the row, its risk, the two presses and that the sentence is on the row in both the red and the amber case; whether "it can derive every address of the account you pick, so it can see all your balances and activity" reads as the person's whole history and not as one address, and whether the amber case makes it sound safe, is what a reader decides
  Setup:     The branch's e2e build on a fresh profile with an account made. The site of test/apps/integrations/onthefly-crypto/ served as the .eth name tokensite.eth (`onTheFlyCryptoSiteFiles()` of its site.mjs, the name given through ORIVON_TEST_ETH_FIXTURES), because its code names that host as its definer and a loopback address cannot define it; its standard added with Add from a site, and the site's own support chosen on the sheet that follows the first use of its code. The site's own script, files/app.js, only answers messages posted to the page, so the tester replaces it with one that draws two buttons, Get my key and Sign, which run orivon.use(['TOKEN_0_1@tokensite.eth']) and then call the handle's ownKey and sign. Run once with the site's score at Level 4 and no warning (softening on) and once unrated
  Steps:     1. Ask the person to open the page and press Get my key. 2. Read the question aloud and ask them what the site would learn if they allowed it. 3. Ask which button they would press and why. 4. Repeat on the Level 4 site and ask whether it feels different
  Expected:  Step 2: the person says the site could see all the addresses and balances of the account, not only one. Step 3: a person who does not trust the site presses Not now, and one who does presses Only this time, and can say what Allow on this site adds. Step 4: the amber question is read with the same sentence, and the person still names the cost
  Failure:   A person who says it only reads one address, or only the coin's; a person who presses Allow on this site without noticing it is kept; an amber question read as "safe"
  Evidence:  What the person said in their own words at step 2, the button pressed at step 3, a screenshot of the red and the amber question
  Status:    open
````

````
PT-S6-06-2  A sheet that says Orivon cannot read what it asks you to sign makes the person stop and think
  Added:     2026-11-03, S6-06, branch wip/int-S6-06
  Check:     A person asked to confirm a signature of a coin a site defined reads that the browser cannot check it, and does not press Confirm without reading the bytes or asking the site
  Why here:  The specs prove the headline, the severe rating and that the bytes are on the sheet; whether a person takes "Orivon cannot read what this asks you to sign" as a reason to stop, and whether the bytes mean anything to them, is what a reader decides
  Setup:     The setup of the previous test, with Allow on this site given for the account
  Steps:     1. Press Sign on the tester's page. 2. Read the sheet and say what it is asking. 3. Say what they would do and what would make them confirm
  Expected:  Step 2: the person says the browser does not know what this signs. Step 3: they reject, or say they would only confirm if they trusted the site and knew the coin
  Failure:   A person who confirms because the sheet looks like the sheets they have seen before; a person who thinks the red chip is part of the site
  Evidence:  A screenshot of the sheet and what the person said they would do
  Status:    open
````

### S6-07 Step 6 close-out: merge gate, docs, practice-test re-read, ledger, merge to main

### S7-01 Extension principal chrome-extension://<id> and the orivon key as a request for codes

````
PT-S7-01-1  A real MV3 extension's popup calls ETH_NET_0_1_READONLY and a web page's content script gets nothing from it
  Added:     2026-10-29, S7-01, branch wip/int-S7-01
  Check:     An MV3 extension whose manifest lists `"orivon": { "codes": ["ETH_NET_0_1_READONLY"] }` is told at install what it will use, reads the chain from its own popup with no question on the popup, and has no way to use that code from a content script on a website
  Why here:  The e2e spec answers from a fixture chain behind a fixture endpoint with a fixture extension; whether an extension built outside this repository reads the person's real light client from its toolbar popup, and what the install question reads like to a person, needs a real extension and the real network
  Setup:     A build on each system with the Ethereum light client running; a small MV3 extension (or a real wallet-style extension) with the manifest key above, its popup calling `await orivon.use('ETH_NET_0_1_READONLY')` and then `chainId()` and `getBalance` of a known address, and a content script that runs on every page; a Web3site that holds the same code
  Steps:     1. In the Extensions view of Integrations turn Developer mode on, press Load unpacked, pick the extension's folder, and read the question before pressing Add extension. 2. Press the extension's toolbar button and read what the popup shows. 3. Open the Web3site and read what the extension's content script reports for `window.orivon`. 4. Remove the extension in the Extensions view and add it again
  Expected:  Step 1 lists a row "Uses from your browser" for the Ethereum network (read), with the code and who answers it under its words and a risk chip beside them, in words a person understands. Step 2 shows the chain id and the balance, and no question opens at any point. Step 3 reports no `window.orivon` for the isolated content script and a refusal for a script in the main world, while the Web3site's own page reads the chain. Step 4 asks the same question again, because removing the extension removed what it held
  Failure:   A question on the popup in step 2: the extension was not granted at install. A balance in step 3 from a content script: it borrowed the extension's grant. No question in step 4: the removal left the grant behind
  Evidence:  The text of the install question, the popup's text, the content script's report on the Web3site, and the question of the second install
  Status:    open
````

### S7-02 Extension install as an integration: four risk colours, double press for all sites

````
PT-S7-02-1  Web Store install of uBO Lite shows the red row and double press
  Added:     2026-10-30, S7-02, branch wip/int-S7-02
  Check:     Installing uBO Lite from the Chrome Web Store asks one question whose first row reads "Read and change all your data on all websites" in a red "High" chip, whose Web3 Score line reads "Web3 Score: not judged", and whose "Add extension" button needs two presses; the extension then has a row among the integrations.
  Why here:  The e2e specs install fixture extensions through the store test hook and the vendored store page's install call; whether the real Web Store listing of a real extension reaches the same question, with a title that names the extension as the store does and a manifest read from the real download, needs the real store and the network.
  Setup:     A fresh profile with a working network, `node scripts/run-headless.mjs` only. If the listing of uBO Lite asks for less than every website, use any Web Store extension whose manifest declares access to every website: the checks are the same.
  Steps:     1. Open the Chrome Web Store listing of uBO Lite and press the store's own add button.
             2. Read the question that opens in the tab: its title, its first row and the chip beside it, the Web3 Score line under the message, and the line above the buttons.
             3. Press Add extension once and read the button.
             4. Press Cancel and look for the extension in the Extensions view of Integrations.
             5. Press the store's add button again, press Add extension twice, open the Extensions view, and open the extension's details and then its Integrations page.
  Expected:  Step 2: the title reads Add "uBO Lite" to Orivon? (the name the store lists, in typographic quotes); the first row reads "Read and change all your data on all websites" with a red "High" chip; the next rows name any other permission it holds, and a "Uses from your browser" row appears only if the extension asks for a standard code; the line under the message, above the rows, reads "Web3 Score: not judged"; a line above the buttons reads "Press Add extension twice: a high-risk row is on.". Step 3: the button reads "Press again" and nothing is installed. Step 4: the extension is not listed. Step 5: the extension installs on the second press and is listed in the Extensions view, switched on, with the chips Chrome Web Store, All sites in red and Not judged; its Integrations page has a switch for the same state, and turning one turns the other.
  Failure:   A title that shows a "__MSG_" reference means the store's localized name was not used. An amber chip, or an Add extension that installs on the first press, means the row did not take its risk from the one table. A different question from the one a local file or folder asks means the store path builds its own words.
  Evidence:  A screenshot of the question before the first press and one after it, the Extensions view after step 4, and the extension's Integrations page after step 5.
  Status:    open
````

### S7-03 Site-carried extension source: CRX in a Web3site, hash-pinned, updated with the site

````
PT-S7-03-1  A real extension carried by a real Web3site is added from the site's popover and keeps up with the site
  Added:     2026-10-31, S7-03, branch wip/int-S7-03
  Check:     A site that declares an extension of its own shows it under "Brings its own" in the key popup, adds it with an install question that names the site as the one that carries it, is not offered again once added, and is installed and updated from the file the site pins with the hash it declares.
  Why here:  The e2e spec builds a package that holds only a manifest and serves it from a fixture gateway at a fixture name; whether a package a real project builds (background worker, content scripts, rules) installs from a site's files and runs, and whether a real name that moves to a new file reaches the standing look on a real network, needs a real extension and a real name.
  Setup:     A build with a working network and a profile with the Ethereum light client. A Web3site on IPFS with a `.eth` name whose manifest declares `{ "type": "extension", "id": "blocker", "name": "...", "crx": "blocker.crx", "hash": "<sha256 of the file>" }`, the `.crx` listed among its assets, and a real content blocker packed as a CRX3 (signed with its developer key) in it. `node scripts/run-headless.mjs` only.
  Steps:     1. Open the site, press the key in the address bar, open Uses and read the "Brings its own" rows.
             2. Press Add to browser on the extension's row and read the question before pressing anything.
             3. Press Add extension (twice if the row is red) and open the Extensions view of Integrations.
             4. Open the key popup's Uses page again, then open a page the blocker acts on.
             5. Publish a second file for the same extension at the same reach, with a higher version, and move the name to it. Wait for the next look (or restart the browser).
             6. Publish a third file that asks for all sites, move the name to it, and wait for the next look.
             7. Press Cancel in the question, wait for another look, then publish a fourth file and wait again.
  Expected:  Step 1: the extension is listed by name with its type in words. Step 2: the title reads Add "<name>" from <site>?, the first line under the message reads "Carried by: <site>, not from the Chrome Web Store", the rows say how far it reaches in their colour, and the Web3 Score line reads "Web3 Score: not judged, for the copy <site> carries" unless a rater has judged the file. Step 3: the extension is listed in the Extensions view with the chip From a site, its details page names the site on the Updates line, and it runs. Step 4: the extension is no longer under "Brings its own", and the page is blocked as it should be. Step 5: a notice titled "<name> was updated" says the site carries the new version, which asks for no more than the old one, and asks for nothing; the Extensions view shows the new version. Step 6: the install question appears again with a red row and a double press; Cancel keeps the version from step 5. Step 7: after Cancel the Updates line of the extension's details page reads "version <n> needs your approval" and what the file adds; the next look draws no new question for the third file, and the fourth file draws one.
  Failure:   An extension still offered after step 3 means the declaration is not told from the extension registry. A title that reads Add "<name>" to Orivon? or a first line that does not name the site means the question is built as the Web Store's. A question for the third file again means the declined file is not remembered. A notice for step 6 instead of the question, or an update to the third file with no question, means the comparison missed what the file asked for.
  Evidence:  The key popup before and after, the text of each question and notice, the Extensions view after steps 3, 5 and 6 with the Updates line of the details page after step 7, and the registry's entry for the extension after step 7.
  Status:    open
````

````
PT-S7-03-2  A name that changes hands stops the extension following it, and the old version keeps running
  Added:     2026-10-31, S7-03, branch wip/int-S7-03
  Check:     When the account that controls the site's name is another one, the extension the site carried is not moved to what the new owner serves, nothing is asked, and the details page of the extension says why.
  Why here:  The e2e spec changes the owner a fixture verifier reports; whether a real name transferred on the real chain is seen by the standing look the same way, and whether the Updates line of the details page reads clearly to a person, needs a real name and a real read.
  Setup:     A `.eth` name you control on a test network the build can read, serving a site that carries an extension (see PT-S7-03-1) and added from it; a second account to move the name to. `node scripts/run-headless.mjs` only.
  Steps:     1. Add the extension from the site. Note the version in the Extensions view.
             2. Transfer the name to the second account and make the new owner publish a newer file for the extension (the same developer key).
             3. Restart the browser and wait for the next look.
             4. Open the extension's details page from the Extensions view and read its Updates line.
             5. Remove the extension and add it again from the site.
  Expected:  Step 3: no question and no notice appear. Step 4: the version is the one from step 1, the extension still runs, and the Updates line says that <site> has a new publisher, that new versions of it are not taken, and to remove it and add it again to follow the new publisher. Step 5: the install question appears for the newer file with its own rows, and the extension is installed at that version.
  Failure:   A question or an update at step 3 means the publisher check is not run before the extension's turn. An Updates line that says nothing at step 4 means the reason is not written where the page reads it.
  Evidence:  The Extensions view before step 2 and the details page after step 4, and the registry's entry for the extension after step 3.
  Status:    open
````

### S7-04 Extension site-access list enforced

````
PT-S7-04-1  uBlock Origin limited to two sites blocks only there
  Added:     2026-10-29, S7-04, branch wip/int-S7-04
  Check:     With uBlock Origin set to "Only these sites" and two sites listed, its blocking and cosmetic filtering act on those two sites and on no other.
  Why here:  The fixture extension proves a content script stops running off the list; whether a real filter engine (request blocking and cosmetic filters, both read from the loaded manifest's host access) stays quiet elsewhere needs the real extension and pages with real ads.
  Setup:     A fresh profile with the bundled uBlock Origin on. Two fixture pages on two names, each loading a script and an image from a third name the default filter lists block (the profile-run specs under test/extensions show the names). `node scripts/run-headless.mjs` only.
  Steps:     1. Open both pages; note that the blocked requests are blocked on both (the extension's badge counts them).
             2. Open the Extensions view of Integrations (orivon://integrations/type/extension) and the details of uBlock Origin; under "Site access" choose "Only these sites" and add the first page's name and the second page's name. Wait for the reload.
             3. Open both pages again; read the badge and the page's own count of loaded resources.
             4. Add a third page on another name that loads the same resources; open it.
             5. Remove the second page's name from the list; open the second page again.
             6. Choose "All sites"; open the third page.
             7. Choose "Only these sites" again.
  Expected:  Step 3: blocking works on both listed pages, as in step 1. Step 4: nothing is blocked on the third page and the badge is empty. Step 5: nothing is blocked on the second page. Step 6: blocking is back on the third page. Step 7: the list shows the first page's name again. The card reads "Changing this reloads the extension." and "When you click" is not among the choices.
  Failure:   Blocking on an unlisted page means a consumer of the extension's access still reads the wider manifest (check the loaded manifest's host_permissions and whether a rule answers for the request); nothing blocked on a listed page means the cut-down patterns do not match what the engine asks for (MV2 and MV3 builds spell their host access differently).
  Evidence:  A screenshot of the details card with two sites, the badge on a listed and an unlisted page, and the loaded manifest's host_permissions read through the main process.
  Status:    open
````

### S7-05a uBlock Origin: S2-04's built-in entry converted in place; extension summary data

````
PT-S7-05a-1  uBlock Origin has a switch and no Remove; a profile that lacks it lists it off for good, and Turn on adds it back
  Added:     2026-10-31, S7-05a, branch wip/int-S7-05a
  Check:     uBlock Origin's card in the Extensions view has a switch and no Remove, nothing in the browser removes the extension, a profile that lacks it lists it off after any number of starts, and Turn on installs it again, working, with no question.
  Why here:  The end-to-end spec proves the registry, the install and the switch with the real package; whether the extension blocks again once it is added back, and whether the card and the toolbar read the same to a person, needs the real filter lists and a real page with ads.
  Setup:     A fresh profile (`ORIVON_DEFAULT_PROFILE` unset) with the bundled uBlock Origin installed (`node scripts/fetch-bundled-extensions.mjs` ran). `node scripts/run-headless.mjs` only. To make a profile that lacks the extension, quit the browser and delete the entry whose id is `fkgkibajhfbepljeaefdnfnegdcjomkh` from `extensions/registry.json` in the profile folder.
  Steps:     1. Open the Extensions view of Integrations and find uBlock Origin; note it is on and marked Built in. Open its details.
             2. Open the toolbar's Extensions menu, open the more menu of uBlock Origin, then right-click its toolbar icon.
             3. Quit the browser, delete the entry as above, and start it. Read uBlock Origin's card in the Extensions view and the toolbar.
             4. Quit and start the browser, then quit and start it again; after each start read the card.
             5. Press Turn on on the card.
             6. Open a page that loads an ad script from a host the default lists block; read the badge of the toolbar icon.
             7. Turn the card's switch off, then on.
  Expected:  Step 1: the card shows a switch and no Remove button, and neither does the details page. Step 2: neither menu offers Remove from Orivon, and uBlock Origin stays installed and on. Step 3: the card is still listed, off, marked Built in, with the text Off. and a Turn on button, and the toolbar has no uBlock Origin icon. Step 4: the card is the same after both starts and no extension is installed behind it. Step 5: no question is asked; the card turns on, uBlock Origin is in the toolbar, and the registry holds it once. Step 6: the ad script is blocked and the badge counts it. Step 7: off unloads the extension and takes its icon from the toolbar; on loads it again, with no second copy installed.
  Failure:   A uBlock Origin that is back after step 4 means the profile was read as new (check history.db, bookmarks.json and extensions/registry.json in the profile folder); a Remove button in step 1, a Remove from Orivon entry in either menu of step 2, or a uBlock Origin gone after step 2, means a view or a menu does not know the extension is built in; a question in step 5 means the add-back went through the store or file path instead of the bundled copy; a card that snaps back to off after step 7 means the switch reached the registry and not the extension (check what the domain's setState did for the built-in row).
  Evidence:  Screenshots of the card in steps 1, 3 and 5, the toolbar menu and the extension list after step 2, and the badge in step 6.
  Status:    open
````

### S7-05b Extensions' views move into orivon://integrations; orivon://extensions redirects there

````
PT-S7-05b-1  Tabs left on orivon://extensions come back on the Extensions view of Integrations
  Added:     2026-10-31, S7-05b, branch wip/int-S7-05b
  Check:     A pinned tab on orivon://extensions in one window, a tab on its shortcuts place in another, and in a third window one tab on orivon://integrations and one on orivon://extensions/details?id=<an installed extension's id>, left by the last session, come back on the Extensions view of orivon://integrations with the place below the address kept; the main menu, the toolbar menu's manage link and Settings open that view.
  Why here:  The end-to-end spec proves one typed address and one saved tab; whether a lived-in profile (several windows, a pin, a tab group) comes back right, and reads right to a person, needs such a profile. A window opens one tab per internal page, so a window that held an Integrations tab and an Extensions tab comes back with one tab, on the later of the two paths. A bookmark or a history entry never holds a page of the shell, so there is nothing of those to move.
  Setup:     A profile whose session file, written by a build from before this change, holds the three windows above (the first with a tab group), and the setting "Continue where you left off" on. `node scripts/run-headless.mjs` only.
  Steps:     1. Start the browser; read each window's tabs, titles and addresses and what each shows.
             2. Quit and start again; read the tabs once more.
             3. Open the Extensions view from the main menu, the toolbar menu's manage link and the Settings row, and read the address bar.
  Expected:  Step 1: the pinned tab shows the list of extensions inside Integrations with Extensions selected in the sidebar; the second window's tab shows the keyboard shortcuts tab; the third window has one tab, on the details of that extension with its name as the heading, and no address bar reads orivon://extensions. Step 2: the same places, the pin and the group kept. Step 3: all three land on orivon://integrations/type/extension.
  Failure:   An address bar that still reads orivon://extensions means the saved tab was not read through the moved-pages table (check the snapshot reader); a blank tab means the page id was not remapped before the tab was created; the list instead of the shortcuts tab means the part of the address below the name was dropped.
  Evidence:  Screenshots of the tabs of each window after step 1 with the address bar in view, and of the Settings row's landing.
  Status:    open

PT-S7-05b-2  chrome://extensions lands on Integrations, Extensions
  Added:     2026-10-31, S7-05b, branch wip/int-S7-05b
  Check:     Typing chrome://extensions, chrome://extensions/shortcuts or the same in capitals opens the Extensions view of Integrations at the right place, with the three chips on each card, and Back steps through the Integrations tab's own places while the new-tab page stays in its own tab.
  Why here:  The end-to-end spec types the plain spelling and the shortcuts place; whether the spelling a person pastes from a Chrome help page reads right on the page that opens, and whether the Integrations sidebar and the tabs agree with the address, needs a person's eye on the page.
  Setup:     A fresh profile with the two fixture extensions installed (test/apps/extensions), a third added from a file, and a fourth added from a Web3site that a Web3 Score provider judges at Level 3 (the fixture site of PT-FX-67-1, second run). `node scripts/run-headless.mjs` only.
  Steps:     1. Type chrome://extensions and press Enter.
             2. Type chrome://extensions/shortcuts and press Enter.
             3. Type CHROME://Extensions and press Enter.
             4. Press Back three times.
  Expected:  Step 1: the Extensions list inside Integrations, Extensions selected in the sidebar, the My extensions tab selected, and each card showing where the extension came from, how many sites it reaches and a Web3 Score chip that reads Not judged. Step 2: the Keyboard shortcuts tab selected. Step 3: the same as step 1. Step 4: each Back returns to the place the Integrations tab showed before, and the address bar never reads chrome:// or orivon://extensions; the new-tab page is still open in its own tab.
  Expected:  Step 1: the Extensions list inside Integrations, Extensions selected in the sidebar, the My extensions tab selected, and each card showing where the extension came from, how many sites it reaches and its Web3 Score: 'Not judged' on the first three, and 'L3 (<provider>)' on the fourth, the provider being the one that judged the site's copy when it was added. Step 2: the Keyboard shortcuts tab selected. Step 3: the same as step 1. Step 4: each Back returns to the place the Integrations tab showed before, and the address bar never reads chrome:// or orivon://extensions; the new-tab page is still open in its own tab.
  Failure:   A web search for "chrome://extensions" means the alias table does not know the spelling (check the alias function and the omnibox classifier); the list instead of the shortcuts tab means the part of the address below the name was dropped (check the moved-pages table); a blank page means the redirect answered a page id that has no view.
  Evidence:  Screenshots of steps 1 to 3 with the address bar in view.
  Status:    open
````

### S7-06 Step 7 close-out: merge gate, docs, practice-test re-read, ledger, merge to main

### S8-01 orivon.pay contract

### S8-02 Durable route planner: legs, composition, weakest-leg score, rules, ranking

### S8-03 Built-in direct transfer facilitator, token list, src/main/payments scaffolding

````
PT-S8-03-1  A Sepolia USDC transfer with test funds is signed once, mined, and finished on its Transfer log
  Added:     2026-10-31, S8-03, branch wip/int-S8-03
  Check:     The direct transfer's executor, given a confirmed leg for USDC on Sepolia, asks for one signature on the paying tab naming the paying site, sends the transaction to Sepolia once, and reports the leg done only after the receipt shows status 1 and a Transfer log of the pinned Sepolia USDC contract to the payee for the amount; sending the held bytes again after a restart pays once
  Why here:  The unit tests use fake ports and the opt-in devnet spec uses a stand-in token on a local chain; only a real test network shows that the pinned Sepolia contract is the one the network's USDC faucet pays out, that the wallet's signature and the node's nonce agree on a chain the browser does not default to, and what the confirmation sheet looks like for a payment made by the browser on a site's behalf
  Setup:     The e2e build (node scripts/build-e2e.mjs) with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own whose first Ethereum address holds Sepolia ETH and Sepolia USDC from Circle's faucet, ORIVON_TEST_ETH_RPC naming a Sepolia JSON-RPC server so that the Ethereum reads answer chain 11155111, and developer.ethTestnets on in Settings. A page of a site the tester controls (any origin) open in a tab, and the seam that calls the executor from the main process (a throwaway patch that calls paymentsServices().executorFor('builtin:direct-transfer') with a leg made by confirmedLeg(), as test/integrations/e2e-pay-direct-transfer.test.ts shows). A second Sepolia address of the tester's own as the payee
  Steps:     1. With the setting off, ask the facilitator for a quote of USDC@sepolia and read the answer. 2. Turn developer.ethTestnets on and ask again. 3. Make a confirmed leg for 1 USDC to the payee, naming the open tab as the sender, and call start. 4. Read the confirmation sheet on that tab, then Confirm. 5. Call advance until the leg is done or 10 minutes pass; note the phase after each call. 6. Open the transaction on Sepolia's block explorer. 7. Call start for another 1 USDC, Cancel the sheet, and read the error. 8. Call advance with the stored state of step 3's leg after restarting the browser
  Expected:  Step 1: no quote. Step 2: one quote with the pinned contract 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238. Step 4: the sheet is on the tab of the site, names that site and not the browser, and reads 'Send 1 USDC' to the payee's address. Step 5: signed, then broadcast, then done, one signature only. Step 6: one transaction from the first address to the USDC contract with status Success and a Transfer of 1 USDC to the payee. Step 7: start throws a LegError of kind declined and no nonce is used (the next start signs the nonce step 3 did not use). Step 8: the same transaction id, the explorer showing one transaction
  Failure:   A quote with the setting off: a test network's asset is offered without the person's say. A sheet that names the browser, or that opens on no tab: the paying site is not passed through. 'Send 1' with a long address instead of USDC: the pinned contract is not the one the faucet pays. A second transaction after step 8: the held bytes were not the ones sent again. done before the explorer shows the transaction mined: the receipt was taken without status or log. Unavailable at step 3 with an Ethereum node on Sepolia: the wallet's chain id did not match the leg's chain
  Evidence:  The quotes of steps 1 and 2, a screenshot of the sheet, the phase after each advance, the explorer's page for the transaction, and the error of step 7
  Status:    open
````

### S8-04 Uniswap on-chain facilitator: QuoterV2 via Helios, Universal Router, facts decoder

````
PT-S8-04-1  A mainnet Uniswap quote read through the synced light client returns before the payment sheet gives up waiting
  Added:     2026-10-31, S8-04, branch wip/int-S8-04
  Check:     With the built-in Ethereum light client synced to mainnet, the Uniswap facilitator's one batched eth_call (every candidate route of ETH to USDC, priced by the pinned QuoterV2 behind Multicall3) answers with a quote inside the time the payment sheet waits for quotes, and measures how long it takes
  Why here:  Every unit test answers the quote from a fake node in no time, and the fork spec reads a node that holds the state locally; only a light client that proves each storage slot it reads shows how long a quote that touches many pools really takes, which is the part of this facilitator that decides whether the sheet shows a Uniswap route or drops it
  Setup:     The e2e build (node scripts/build-e2e.mjs) launched with ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on, on a network that reaches Ethereum mainnet beacon and execution servers, and the light client left to sync until Settings shows it synced. A page of a site the tester controls open in a tab. The seam that calls the facilitator from the main process (a throwaway patch that calls paymentsServices().facilitatorFor('builtin:uniswap', origin).quote(...) as src/main/payments/tests/payments-subsystem.test.ts does) with the clock printed before and after each call
  Steps:     1. Ask for a quote of ETH to USDC for 1,500 USDC and write down the milliseconds the call took. 2. Ask again at once and write down the milliseconds. 3. Ask for a quote of DAI to USDC for 1,500 USDC and write down the milliseconds. 4. Ask for a quote of USDC to ETH and read the answer. 5. Turn the light client off and ask the first question again. 6. Read how long the payment sheet waits for quotes (the planner's budget) and compare it with the figures of steps 1 to 3. 7. Pay 1,500 USDC with DAI for the first time from an address that has never approved Permit2, confirming each of the three sheets as a person would, and write down the seconds from Pay to the signed router call  Expected:  Step 1: one quote whose input is within a few percent of 1,500 divided by the day's ETH price, whose target is the router 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af, and which took less than the sheet's wait. Step 2: the same or faster. Step 3: one quote of about 1,500 DAI. Step 4: no quote and no error, since this facilitator buys tokens and never Ether. Step 5: no quote and no hang. Step 6: every figure is under the wait with room to spare. Step 7: the router call is signed before the token quote's four minutes end, with time to spare
  Failure:   A figure above the sheet's wait: the batch has to be smaller (fewer routes asked at once) or the wait longer, and this entry becomes a bug with the figures written in. A quote whose input is far from the market price: a route was priced through a pool that holds almost nothing. A hang at step 5: a port waits on a light client that is off
  Evidence:  The four milliseconds figures, the quote objects of steps 1 and 3 as JSON, and the planner's wait that step 6 read
  Status:    open
````

### S8-05a THORNode client, THORNODE_NET_0_1 JSON module and the built-in THORNode node beside the

````
PT-S8-05a-1  A real THORNode BTC -> ETH quote matches the THORChain explorer
  Added:     2026-10-30, S8-05a, branch wip/int-S8-05a
  Check:     The built-in THORChain node, asked for a quote of BTC.BTC to ETH.ETH, returns the amount, fees, vault and expiry that THORChain's own explorer shows for the same swap at the same moment, and what it sent THORNode is the pair and the amount alone
  Why here:  The unit tests and the end-to-end spec read a mock that speaks the documented routes; only the real THORNode shows whether the fields the client treats as optional are the ones it leaves out, whether a real answer fits inside the size cap and the time limit, and whether the amounts agree with what the person would see elsewhere
  Setup:     A test build (scripts/build-e2e.mjs) without ORIVON_TEST_THORNODE_URL, so the node asks thornode.ninerealms.com, on a computer with a network, and the seam that calls a code below the router (the spec test/integrations/e2e-thornode-net.test.ts shows how). The THORChain explorer open in an ordinary browser. To read what the node sent, have the spec's seam log the URL the node's fetch was given, in a throwaway patch
  Steps:     1. Call quote for BTC.BTC to ETH.ETH with the amount "100000" (0.001 BTC in THORChain's eight decimals). 2. In the explorer enter the same swap and note the expected output, the total fee, the inbound address and the confirmation time. 3. Call quote again with a destination and a refund address of your own and read the memo. 4. Call inboundAddresses and compare the BTC and ETH vaults with the explorer's. 5. Call depositStatus with the hash of an old swap listed in the explorer
  Expected:  Step 1 answers inside the function's deadline, and its expected output, total fee in basis points and vault agree with the explorer within what a block of movement explains. The logged URL carries from_asset, to_asset and amount and nothing else. Step 3 returns a memo that begins "=:ETH.ETH:" and carries the destination, and the logged URL then carries destination and refund_address. Step 4 lists the vaults the explorer shows, with the halts it shows. Step 5 shows the swap finished with the outbound transaction the explorer names (a hash THORNode has not seen may answer 200 with no stage completed instead of 404)
  Failure:   A quote that fails as unavailable while the explorer prices it: a field the client requires is one THORNode omits. A URL with a destination in step 1: ranking would tell THORNode who pays. A vault that differs from the explorer's: the node read a stale answer. A call that takes longer than its deadline: the first connection needs a longer allowance
  Evidence:  The two answers of steps 1 and 3, the logged URLs, and a screenshot of the explorer for step 2
  Status:    open
````

### S8-05b THORChain facilitator: BTC <-> ETH/USDC legs, deposit executors, router decoder, mock

````
PT-S8-05b-1  A small real THORChain swap from Bitcoin to Ether with the owner's funds
  Added:     2026-10-31, S8-05b, branch wip/int-S8-05b
  Check:     That a swap of a small amount of Bitcoin for Ether, made through the browser's own THORChain leg, deposits to the vault THORChain lists at that moment with the memo the browser wrote, that the Ether arrives at the address given with at least the least amount the sheet showed, and that the leg is called done only after that payout is on the Ethereum chain
  Why here:  The unit tests and the end-to-end spec read a THORNode mock and chains of their own; only the real network shows whether the vault, the memo form, the minimum amounts and the confirmation times are the ones THORChain keeps today, and whether a deposit made this way is swapped and paid out at all. It spends real money, which no automatic run may
  Setup:     A build of this branch with the built-in Account holding a few thousand satoshis more than THORChain's minimum for the pair (the quote shows it), a second Ethereum address of the tester's own as the payee, a page of the tester's own that asks the browser to pay in Ether (the payment sheet needs a site to be the payer), the light client on, and the THORChain explorer open in an ordinary browser. Use the smallest amount the sheet allows and no more than the tester can lose
  Steps:     1. Ask for a payment in Ether to the payee and read the sheet: the route through THORChain, its custody and who can stop it, the time it expects and the least Ether it pays out. 2. Press Pay, read the signature sheet for the Bitcoin transaction and Confirm. 3. In the explorer find the transaction and read its outputs: the vault, the memo and the change. 4. Watch the swap in the explorer until it is paid out, and read the browser's state of the payment as it goes. 5. Open the payee's address on an Ethereum explorer and find the payout. 6. Repeat once with the Bitcoin amount just under THORChain's stated minimum and read the sheet before Pay
  Expected:  Step 1: a swap leg held by the network, with the time and the least payout THORChain's own quote gives for the same moment. Step 2: the sheet names the site and shows the vault as the address paid. Step 3: output 0 is the vault the explorer lists, one data output carries a memo that begins =:ETH.ETH: with the payee's address and a limit, and the change returns to the tester. Step 4: the payment stays paying until the payout is on Ethereum. Step 5: a payment of at least the least amount shown. Step 6: no route is offered, or the sheet says why
  Failure:   A vault that is not the one the explorer lists: the vaults were cached or taken from the quote. A memo with an affiliate or a limit of 0: the memo was not the browser's own. A payment called done before the Ethereum payout exists: done was taken from THORNode's word. The deposit refunded: the memo, the dust threshold or the limit is wrong for the live network, and the explorer says which
  Evidence:  The sheet of step 1, the Bitcoin transaction and the explorer's page for the swap, the Ethereum payout transaction, and the browser's log of the payment
  Status:    open

PT-S8-05b-2  The pinned router and the layout of its events are the ones on mainnet
  Added:     2026-10-31, S8-05b, branch wip/int-S8-05b
  Check:     That the router address pinned for Ethereum mainnet is the one THORChain lists in its inbound addresses today, that a real past Ether deposit to it reads in the signature sheet as a deposit to THORChain with the destination, limit and expiry the explorer shows for that swap, and that the Deposit and TransferOut events of real transactions read to the amounts and memos the explorer shows
  Why here:  The decoder and the event reader were written to the router's published source and tested with the same layouts; the router address could not be read from THORNode, and no real transaction could be fetched, from the machine this package was built on. Only a real transaction shows that the pinned address is live and that a real payout is read as one
  Setup:     A computer with a network; an ordinary browser on the THORChain explorer and on an Ethereum explorer; a scratch spec that is not committed, importing readThorchainRouterCall from src/wallet/eth/decoders/thorchain-router.ts and readTransferOut and readDepositEvent from src/wallet/eth/thorchain-calls.ts. The raw transaction and receipt of a recent swap into Ether and of one from Ether, taken from an Ethereum node of the tester's choice
  Steps:     1. Open https://thornode.ninerealms.com/thorchain/inbound_addresses and read the router of the ETH entry; compare it with THORCHAIN_ROUTERS. 2. Take a past Ether to Bitcoin deposit to that router, pass its to, value and input to readThorchainRouterCall and compare the headline and rows with the swap's page in the explorer. 3. Take the receipt of a recent swap into Ether and pass each log of the router to readTransferOut, and compare the amount, the payee and the memo with the explorer. 4. Do the same with the receipt of the deposit of step 2 and readDepositEvent. 5. Change one byte of the memo in the call of step 2 and read it again
  Expected:  Step 1: the same address, with the same capitals as the pinned one or the same bytes. Step 2: the headline names the destination Bitcoin address of the swap and the rows show its limit and its expiry. Step 3: the amount is the swap's payout in the token's own units, the payee is the swap's destination, and the memo is OUT: and the id of the deposit in capitals. Step 4: the vault, the asset, the amount and the memo of the deposit. Step 5: the rows change with the byte, and a memo that is no swap reads with its raw text and no destination
  Failure:   A different router in step 1: the pin is out of date and every Ethereum leg is refused or read as an unknown contract. A log that reads as nothing in step 3 or 4: the event layout is not the one the live router emits. A memo whose id is lower case or has 0x: the leg would never be called done
  Evidence:  The router addresses of step 1, and for each step the reading beside the explorer's page
  Status:    open
````

### S8-06 Boltz quoting: BOLT11 decoder, BOLTZ_NET_0_1 JSON module and node, swap-tree

````
PT-S8-06-1  A real Boltz quote's address verifies locally
  Added:     2026-10-31, S8-06, branch wip/int-S8-06
  Check:     The swap a real Boltz answers for an invoice and a refund key of ours is accepted by verifySwap, and the same swap with one byte of its address, one leaf or the refund height changed is refused
  Why here:  The unit tests hold the tree to vectors made by the service's own library and the end-to-end spec reads a mock that answers a well formed swap; only the real service shows whether its live key order, leaf scripts and timeout are the ones the library and the browser rebuild. The Boltz API could not be reached from the machine this package was built on, so no live answer has been compared
  Setup:     A computer with a network, and either the live API (api.boltz.exchange, with an invoice of a Lightning wallet you own for the pair's minimum amount) or Boltz's regtest in Docker with ORIVON_TEST_BOLTZ_URL naming it. A test build (scripts/build-e2e.mjs) and the seam that calls a code below the router (test/integrations/e2e-boltz-net.test.ts shows how). A scratch spec that is not committed, importing verifySwap from src/payments/facilitators/boltz-tree.ts and decodeBolt11 from src/payments/lightning/bolt11.ts. Never pay the address the swap names on the live service
  Steps:     1. Call pairs and note hash, the limits and the fee rate. 2. Make a key pair of your own and an invoice for the minimum amount. 3. Call createSubmarine with the invoice, the compressed public key and the pairs hash. 4. Pass the answer, the payment hash read from the invoice by decodeBolt11, the key and network "mainnet" (or "regtest") to verifySwap. 5. Pass the same answer with the last character of its address changed, then with its refund leaf output changed in one byte, then with timeoutBlockHeight plus one. 6. Compare timeoutBlockHeight with the tip of the chain and expectedAmount with the invoice amount plus the fee rate and the miner fee of step 1.
  Expected:  Step 4 returns the address Boltz named and does not throw. Each change of step 5 throws a SwapRefused. Step 6: the height is between 72 and 1152 blocks above the tip, and expectedAmount is at least the invoice amount and at most the amount plus the service fee (rounded up) and the miner fee
  Failure:   Step 4 refused: the live key order, leaf script or CLTV encoding is not what the browser rebuilds, and the reason names the first part that differs; no swap may be offered until it is settled. Step 6 outside the window: the provisional bounds of the facilitator need the live service's range
  Evidence:  The answer of step 3, the result of step 4 and the three refusals of step 5, and the numbers of step 6
  Status:    open

PT-S8-06-2  Invoices from real wallets are read as the wallets show them
  Added:     2026-10-31, S8-06, branch wip/int-S8-06
  Check:     decodeBolt11 reads an invoice made by each of several Lightning wallets and nodes to the same amount, payment hash, description, expiry and payee the wallet shows, and refuses a copy with one character changed
  Why here:  The vectors are the invoices the BOLT 11 text publishes and the ones the reader's own builder makes; the fields real software adds (route hints, metadata, feature bits, a short expiry, a description hash) are only seen in real invoices
  Setup:     Invoices of at least four different implementations (for example LND, Core Lightning, a mobile wallet and a custodial one), each for a known amount and, in one case, with no amount. A scratch spec that is not committed, importing decodeBolt11 from src/payments/lightning/bolt11.ts
  Steps:     1. For each invoice, note what the wallet shows: amount, description, expiry and the node's public key. 2. Call decodeBolt11 on it and compare. 3. Change one character of the data part of each invoice and call decodeBolt11 again. 4. Call decodeBolt11 on the invoice in capitals
  Expected:  Step 2: the same amount in millisatoshis, the same payment hash as the wallet's own decode, description, expiry and payee, and no throw. Step 3: a Bolt11Error, with reason bech32 or signature. Step 4: the same result as step 2
  Failure:   A throw on an unmodified invoice names the field (reason field, duplicate, features or signature): either the wallet writes something this reader refuses, in which case the invoice cannot be paid from this browser until it is settled, or the reader has a fault. A decode that succeeds after step 3: the checksum or the signature is not checked
  Evidence:  Each invoice, the wallet's own reading of it, and the decoded result
  Status:    open
````

### S8-07 Boltz execution: lockup, status watch, script-path refund after timeout, preimage in

````
PT-S8-07-1  A small real Lightning payment through Boltz is paid, shows its preimage, and a lockup left to expire is taken back
  Added:     2026-11-03, S8-07, branch wip/int-S8-07
  Check:     A payment of a few thousand satoshis from the browser's Bitcoin Account to a real Lightning invoice, routed through the built-in Boltz facilitator on mainnet, ends paid with the preimage in the receipt, the preimage hashes to the invoice's payment hash and the wallet that made the invoice shows it paid; and a second swap whose lockup the service never claims is taken back to the person's own address by the refund the person signs after its time lock
  Why here:  The unit tests run the executor against fakes and the opt-in spec against Boltz's regtest; only the live service shows whether its real claim transaction, status words and fee match what the executor expects, whether the preimage on chain is the one in the receipt, and whether a person finds the refund sheet when nobody has the payment's tab open. Funds are the owner's: this is the only step that spends real money
  Setup:     A build run from source with a profile whose built-in Account holds at least 30,000 satoshis on the first Bitcoin address (the owner funds it), the Boltz facilitator on in Integrations, and a Lightning wallet of your own that makes invoices for 5,000 satoshis. A page that calls orivon.pay (any local test page). For the refund: a second invoice of an expiry short enough that the service cannot pay it (a second after creation) or an invoice the service has no route to, made on a node you run
  Steps:     1. Make an invoice of 5,000 satoshis in the Lightning wallet and request the payment from the page. 2. Read the sheet: the route, the lockup amount, the fee. Confirm, and sign the lockup on the tab. 3. Watch the payment in the wallet's popover until it is paid and open its receipt. 4. Hash the preimage in the receipt with SHA-256 and compare it with the payment hash of the invoice; read the claim transaction in a block explorer and find the same preimage in its witness. 5. Request a payment of the second invoice, confirm and sign the lockup, close the tab at once and leave the browser running. 6. When the service has not claimed and the refund height has passed (up to a day), find the sheet that opens over orivon://wallet/activity, read its payee and amount, decline it once, wait for it to ask again, then sign it. 7. Restart the browser in the middle of step 6 once, before signing
  Expected:  Step 2: the sheet names the amount locked and the fee, and nothing is signed before Confirm. Step 3: the payment passes through confirming to paid within a few minutes of the lockup's confirmation. Step 4: the hashes are equal and the explorer shows the preimage in the claim witness. Step 6: the sheet is anchored on the wallet's page with the asker line 'A payment in progress', reads 'Take back' with the person's own address and an amount a fee below the lockup, declining keeps the payment reading 'Now: your refund is waiting for your signature', and signing broadcasts the refund, which the explorer shows paying the person's own address. Step 7: after the restart the same refund is asked again and no second lockup was made
  Failure:   A receipt without a preimage, or with one that does not hash to the invoice's payment hash: the executor accepted a word of the service without the proof. No refund sheet after the height, or a sheet that names an address that is not the person's: the refund is not built from the kept record. A refund the network refuses as non-final: the height or the sequence of the transaction is not what the leaf demands. A second lockup after the restart: the kept swap was not found
  Evidence:  The receipt, the invoice's payment hash, the explorer pages of the lockup, the claim and the refund, a screenshot of the sheet of step 6, and boltz-swaps.json and in-progress.json of <profile>/payments before and after step 7
  Status:    open
````

### S8-08 Operation scores per payment leg

````
PT-S8-08-1  While Attila publishes no operation buckets, every leg of every route reads "not rated"
  Added:     2026-10-31, S8-08, branch wip/int-S8-08
  Check:     With the Orivon-chosen provider (Attila) the only provider on and no `operation/` subject published, `createLegScores().rate` leaves every leg and every route "not rated", is not held up past the lookup's 1.5 seconds by it, and asks for the contract of a leg that names one; once Attila publishes a bucket for that contract the same call sets the leg's score to the level it gives
  Why here:  The unit tests serve the buckets from a fake fetch and a fake clock; whether the real provider's IPFS path answers 404 for a bucket it has not published, and whether a cold first lookup of several contracts finishes inside the wait, is only seen against the real provider
  Setup:     A test build (scripts/build-e2e.mjs) on a computer with a network, Attila the only provider on in Integrations, under Scores, and a scratch spec that is not committed, building the score client the way src/main/wallet/install-wallet-codes.ts does and passing its operation lookup to createLegScores from src/main/payments/leg-scores.ts. Two routes made by hand: a swap leg from ETH whose target is the mainnet Universal Router address that Uniswap's documentation lists, and a direct transfer of USDC whose target is the pinned USDC contract
  Steps:     1. Call rate with the two routes and note the scores and the time the call took. 2. Call it again at once and note the time. 3. Install a second provider that publishes an operation bucket rating the USDC contract Level 4, below Attila in the order, and call rate a third time. 4. Move it above Attila and call a fourth time. 5. Move Attila back to the top, turn Mix several providers off at the top of Scores, and call a fifth time
  Expected:  Step 1: every leg and both routes read "not rated" and the call returns within about two seconds. Step 2: the same and no slower. Step 3: the USDC leg and its route read 4 and the swap leg and its route read "not rated". Step 4: the same. Step 5: every leg reads "not rated" again, since only Attila is asked
  Failure:   A call that waits more than about two seconds on a provider that has not answered, a provider that did not answer read as a level, a level of the second provider shown with mixing off, or a route that reads a level while one of its legs is "not rated"
  Evidence:  The scores and the time of each call, and the requests the scratch spec logged
  Status:    open
````

### S8-09a orivon.pay request path for pages: broker, preload, main validation, PAY_0_1 JSON

````
PT-S8-09a-1  A payment starts from a click, a key press, a touch and an assistive-technology press, and from nothing else
  Added:     2026-10-31, S8-09a, branch wip/int-S8-09a
  Check:     On Windows and on macOS, a page's button that calls orivon.pay starts a payment (the question for the site's right to ask, then the payment sheet) when it is pressed by a mouse click, by Enter or Space on the focused button, by a touch on a screen that has one, and by the operating system's screen reader pressing it, and starts nothing when the page scrolls, hovers, focuses or loads
  Why here:  The browser reads the person's input from what reached the tab (the end-to-end specs press with Playwright's mouse, and a script's own click() is refused). Only a real keyboard, touch screen and screen reader show which of those the browser records as the person's input and which only the page's own activation sees, and a press that the page sees as a click while the browser recorded none is answered denied with no sheet
  Setup:     A Windows computer and a Mac, each running Orivon from source or a package of the branch, with the Narrator (Windows) and VoiceOver (macOS) screen readers, and on one of them a touch screen or a trackpad tap. A page of any origin the tester controls over https, open in a tab, with one button whose click handler calls orivon.pay with the request in docs/architecture/capability-api.md and shows the rejection code in the page. The page must be a Web3site or an app, so that it has window.orivon
  Steps:     1. Press the button with the mouse. 2. Cancel the sheet, then Tab to the button and press Enter. 3. Cancel the sheet, then press Space on the focused button. 4. Touch the button, where there is a touch screen, or tap the trackpad. 5. Turn the screen reader on, move to the button and activate it with the reader's own command (Narrator: Caps Lock+Enter; VoiceOver: VO+Space). 6. Reload the page and wait ten seconds without touching it, then scroll and hover the button. 7. Press the button, answer Not now to the question, press it again
  Expected:  Steps 1 to 4: the first time, the question asking for the right to ask for payments, naming the site; after Allow, the payment sheet on the tab, which Cancel ends; the page's rejection after Cancel is denied, once. Step 5: the same as step 1 or, if the reader's press is recorded by the browser as no input at all, the page shows denied and nothing is drawn (note which). Step 6: nothing is drawn and the page shows no call. Step 7: the first press draws the question, Not now makes the page show denied, and the second press shows denied at once with no new question
  Failure:   A press by any means above that the page saw as a click and that drew nothing: the browser did not record that kind of input as the person's, and a person who uses it cannot pay. A question or a sheet at step 6: a payment started without the person. A second question at step 7 after Not now: the answer for the visit was not kept
  Evidence:  For each step, a screenshot or the page's text, and for step 5 the name and version of the screen reader and whether it announced the sheet
  Status:    open

PT-S8-09a-2  The first question and the sheet read well to a person on a real shop page
  Added:     2026-10-31, S8-09a, branch wip/int-S8-09a
  Check:     A person who has not seen the browser before, shown a shop page whose Pay button calls orivon.pay, understands from the question that the site is asking for the right to ask for payments (and not for a payment), what Not now does, and from the sheet that Cancel sends nothing
  Why here:  The words come from one line in a module ('Ask you for payments') and the question's frame; whether a person takes that for permission to take money, or for the payment itself, can only be seen with a person who has not read the design
  Setup:     The e2e build or a package of the branch, in light and dark appearance and at the narrowest window width the browser allows. A page the tester controls with a Pay button as in PT-S8-09a-1, a price of 25.00 USD in the page's own text above it, and a second page on another origin with the same button. One person who has not seen the feature, asked to think aloud
  Steps:     1. Ask the person to buy the item on the first page and say what they expect at each screen. 2. Let them answer the question as they wish. 3. Ask what they believe happened when the sheet appeared and what they would do next. 4. Ask them to buy it again on the same page, then on the second page, and say whether the second page asking again surprised them
  Expected:  The person says the site asked to be allowed to ask them for payments, not that it charged them. After Cancel they say nothing was paid, and they do not look for a charge in their wallet. The second page asking again does not surprise them
  Failure:   The person believes that Allow made a payment, or that the sheet is an error of the site: the line 'Ask you for payments' needs changing, and the doc and the module both name it. The person cannot tell which site is asking at a narrow width: the question's origin line is clipped
  Evidence:  The person's words at each step, screenshots of the question and the sheet in both appearances and at the narrow width
  Status:    open
````

### S8-09b orivon.pay from Workers: top-level callable path and awaited handle properties in the

````
PT-S8-09b-1  A ported app calling orivon.pay from its Worker shows the sheet after a click
  Added:     2026-11-03, S8-09b, branch wip/int-S8-09b
  Check:     On Windows and on macOS, a page's Pay button that sends its own dedicated Worker a message, whose handler calls orivon.pay, starts a payment as the page's own button does when the person presses it: the question for the right to ask (the first time), then the payment sheet, and the Worker is told that the payment was not made once the person cancels the sheet. The same call from a child process the app forks is answered at once, without drawing anything
  Why here:  The end-to-end specs press with Playwright's mouse and hand the Worker its order in the same task. Only a real press, on each operating system's own input and with a Worker that does real work first (decoding, hashing, a slow start), shows whether the click is still recent when the Worker's call has crossed its message hops to the page, and whether a person who presses once is ever asked twice
  Setup:     A Windows computer and a Mac, each running Orivon from source or a package of the branch. A page of any origin the tester controls over https, open in a tab, that is a Web3site or an app (so that it has window.orivon), with a button whose handler posts a message to a dedicated Worker the page started and serves orivon to (src/shim/worker/orivon-server.ts), and a Worker that calls orivon.pay with the request in docs/architecture/capability-api.md and shows what it came to in the page. A second button that makes the Worker wait 8 seconds before it asks. For the app's child, an app that forks a module which calls orivon.pay
  Steps:     1. Press the button. Allow the question. Read the sheet, then cancel it. 2. Press the button again. 3. Press the second button and wait. 4. Press the button once and look at the tab for a second sheet. 5. Have the app's forked module ask, with the person having pressed a button in the app's tab a moment before
  Expected:  Step 1: the question names the site, after Allow the payment sheet names the site and the amount, and the page shows that the Worker's payment ended denied once the sheet is cancelled. Step 2: the sheet at once, with no question. Step 3: the page shows denied after the wait and nothing is drawn. Step 4: one sheet only. Step 5: the module's call fails with unavailable and nothing is drawn
  Failure:   A press that drew nothing although the Worker asked at once: the click did not reach the page's check, and a person using a ported app with its payment code in a Worker cannot pay. A sheet or a question at step 3 or 5: a payment started without the person's own recent press. Two sheets at step 4: one press paid twice
  Evidence:  For each step, a screenshot of the tab or the page's text, and on each system how long a Worker's start-up work could take before the press stopped counting
  Status:    open
````

### S8-10 Payment sheet: routes ranked, legs expandable, rule line, pay without the rule this

````
PT-S8-10-1  The sheet reads well to a person with three routes, one dimmed, and a route of three steps opened
  Added:     2026-11-03, S8-10, branch wip/int-S8-10
  Check:     A person who has not seen the sheet, shown a shop page whose Pay button calls orivon.pay for 25.00 USD, can say from the sheet which route they would pay, why one row is greyed out, what the steps of the longest route are and who holds their funds in each, and what Pay does and does not do
  Why here:  The automated specs read the sheet's words and its structure. Whether three numbered rows with a dimmed one stay legible beside the rule line at the narrowest window width, whether an opened route of three steps pushes Cancel and Pay out of sight or keeps them reachable, and whether a person takes "Pay with 2" for the signature itself or for the start of the steps, can only be seen with a person looking at it
  Setup:     The e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own, ORIVON_TEST_ETH_RPC pointing at a node that reports a balance, and ORIVON_TEST_PAYMENT_RULES set to {"ethereum":[{"kind":"never-custodial"}]}, in light and dark appearance and at the narrowest window width the browser allows. A page of the tester's with a Pay button as in PT-S8-09a-1 for 25.00 USD. One person who has not seen the feature, asked to think aloud
  Steps:     1. Ask the person to pay and to say, before they press anything, which route they would take and why. 2. Ask what the greyed row means and whether they can pick it. 3. Open the steps of the longest route and ask who holds their funds at each step and who can stop it. 4. Open Details and ask where the money goes. 5. Scroll the rows with the steps open and say whether Cancel and Pay are still reachable. 6. Press Pay with the longest route and ask what they expect to happen next, then read each signature sheet and ask which step of the payment it is
  Expected:  The person names the route by its number or its fee and time, says the greyed row breaks the rule on the right and cannot be picked, reads the custody of each step from the opened route, finds the whole address under Details, and keeps Cancel and Pay in reach at the narrowest width. After Pay they expect to be asked for each signature, and they say "step 1 of 2" or "step 2 of 2" of the sheets that follow
  Failure:   A person who takes Pay for the payment itself and is surprised by the signature sheets: the words over Pay or the note under the rows need changing. A greyed row the person tries to pick for long or believes is an error: the words under the row need changing. Cancel or Pay out of reach with three steps open: the body of the sheet needs to scroll inside the bands. Rows or the rule line clipped at the narrow width
  Evidence:  The person's words at each step, and screenshots of the sheet in both appearances at the narrow width with the steps closed and open
  Status:    open
````

### S8-11 Payments in progress: background task store, leg state machine, anchored signing when

````
PT-S8-11-1  A payment that outlives its tab and a restart still asks for its next signature and is paid once
  Added:     2026-10-31, S8-11, branch wip/int-S8-11
  Check:     A two-leg payment is started with the browser's developer seam for fake facilitators: the first signature is asked on the paying tab, the tab is closed, and the second leg's signature is then asked over orivon://wallet/activity in a sheet whose asker line reads 'A payment in progress (<the site>)'; the browser is quit with the second leg's transaction signed and not yet confirmed, and the payment resumes at the next launch without a second signature for that leg; a refund that comes due is asked at the next launch after the person said no to it
  Why here:  The automated specs drive the fake executors under a headless window; only a person at a real window can tell whether the sheet over the wallet's page is noticed, whether the toolbar dot and the 'Payments in progress' line are found by someone who does not know where to look, and whether the words of a stuck payment on a facilitator's card read as a thing to act on rather than a fault
  Setup:     The e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own and ORIVON_TEST_PAYMENTS_POLL_MS=20000, so a leg takes about a minute to confirm. A page of any origin open in a tab. The developer console of the main process to call globalThis.__orivonDevPayments.begin({ origin, sender, legs: 2 }) with the origin and web contents id of that tab, as test/integrations/e2e-payments-in-progress.test.ts shows
  Steps:     1. Call begin with two legs and read the sheet on the tab, then Confirm. 2. Close the tab at once. 3. Wait for the next sheet and read where it opens, what its asker line says and whether the toolbar shows a mark. 4. Open the wallet's popover and read the line, then open it and read each step. 5. Confirm the sheet. 6. Call begin with legs 1 and lockLast true, Confirm, and when the leg reports refund-pending Reject the refund sheet. 7. Open Settings and Integrations and read the card of the fake facilitator. 8. Quit the browser and start it again with the same profile; read the sheet that opens, then Confirm it
  Expected:  Step 1: the sheet is on the tab and names the site. Step 3: orivon://wallet/activity opens in a tab and the sheet is anchored there with the asker line 'A payment in progress (the site)'; the wallet button carries a mark. Step 4: the popover reads 'Payments in progress (1)'; the page lists the payment as '25.00 USD to the site' with a state icon per step and 'Now: waiting for your signature'. Step 5: the second leg is signed once and the payment finishes; the mark goes. Step 6: after Reject the payment reads 'Now: your refund is waiting for your signature' with 'If it stops: refund after block 870123' and an Ask again button (the line names the block and not the time to it, since the panel does not read the chain tip). Step 7: the card says a payment is stuck and why. Step 8: the refund sheet opens again at launch; Confirm ends the payment as refunded
  Failure:   A sheet at step 3 on a window of another site or on no window: the anchor is not where the person looks. No mark or no popover line: the person has no way to learn a payment waits. A second signature request for a leg already signed after step 8: the held bytes were not resumed. A refund sheet that does not return after step 8: a no was taken for a decision. The words of a service in the card or the page: text from outside was shown
  Evidence:  A screenshot of the sheet at step 3 with the toolbar visible, one of the popover page at step 4, one of the card at step 7, and the file <profile>/payments/in-progress.json read before and after step 8
  Status:    open
````

### S8-12 Payments view in orivon://integrations: facilitator order and rules per payment type

````
PT-S8-12-1  The Payments list reads clearly and a typed fee limit is not lost
  Added:     2026-10-31, S8-12, branch wip/int-S8-12
  Check:     The Payments list of orivon://integrations is legible in both themes at the narrowest window width, the grip and Alt+Up / Alt+Down move a facilitator without surprises, and a fee limit typed in a rule survives the page drawing again
  Why here:  The end-to-end spec proves each control works and the visual state proves the layout once; only a person sees whether three cards of five rules each read as a short list or as a wall, whether the chips are clearly pressed or not, and whether typing stays calm while the page draws again
  Setup:     A normal window on a profile with the direct transfer on and no rule set. Once with the light theme and once with the dark, then the window narrowed until the sidebar stacks above the list
  Steps:     1. Open orivon://integrations/type/payment. 2. Read the list and the three cards without scrolling sideways. 3. Drag the grip of the direct transfer below the Uniswap row, or press Alt+Down on its grip, and press Alt+Up to bring it back. 4. In the Ethereum card turn on Never use custodial routes and Only these facilitators and press a chip off and on. 5. In the Bitcoin card type 12.5 in the fee field, then press Tab and turn Never use custodial routes on in the same card (the list draws again). 6. Turn the fee rule on, edit the amount and press Enter. 7. Open the page in a private window
  Expected:  The three cards read as lists of switches with the same alignment as the rows above; a pressed chip is plainly different from an unpressed one in both themes; no control is cut off at the narrow width. The order shown after step 3 is the order after reopening the page. The amount typed in step 5 is still in the field when you come back, and the rule of step 6 shows the new amount. In a private window there is no facilitator and no rule, and the words say payments are not available
  Failure:   A switch that looks on while the rule is off, or the reverse: the page drew before main answered. A field that loses what was typed: the draft is not kept across a draw. A card that overflows at the narrow width
  Evidence:  Screenshots of the list in both themes at both widths, and of the private window
  Status:    open

PT-S8-12-2  A rule changes the routes the payment sheet lists
  Added:     2026-10-31, S8-12, branch wip/int-S8-12
  Check:     With a rule set in the Payments list, the payment sheet lists the route that keeps the rule first and a route that breaks it last, and the facilitator order set there is the order of preference between routes
  Why here:  The unit tests rank routes with the rules and the order the Payments list keeps, and the page tests set them; only a real payment sheet over real quotes shows that the two meet
  Setup:     A test build (node scripts/build-e2e.mjs) started as PT-S8-10-1 says, with an Account that holds Ether and Bitcoin and no USDC, so that Uniswap (a route that leaves from Ethereum funds, custody none) and THORChain (a route that leaves from Bitcoin funds, custody network) can both carry a payment of 25.00 USD to a USDC address on Ethereum. A page whose button calls orivon.pay for it as in PT-S8-09a-1, and the Payments list open in another tab. Press Cancel on every sheet: nothing here is paid
  Steps:     1. With no rule set, ask for the payment and note the order of the two routes and the order of the facilitators in the Payments list. 2. In the Bitcoin on-chain card turn on Never use custodial routes and ask again. 3. Turn that rule off, drag the facilitator whose route was listed second above the other in the list and ask again. 4. Drag it back and ask again
  Expected:  Step 1: the routes are in the order of their facilitators in the list, whatever their fees. Step 2: THORChain's route is listed last and dimmed, with the line that says which rule it breaks, Pay without the rule this once is offered, and Uniswap's route is neither dimmed nor moved. Step 3: the two routes have changed places and neither is dimmed. Step 4: the order of step 1
  Failure:   A rule that changes nothing: the sheet reads the rules of another payment type or none (the Ethereum card's rules must not touch THORChain's route, nor the Bitcoin card's Uniswap's). An order that does not follow the drag: the sheet reads a stale list of facilitators
  Evidence:  Screenshots of the sheet at steps 1 to 4
  Status:    open
````

### S8-13 Devnet end-to-end routes and step 8 close-out: gate, docs, ledger, merge to main

````
PT-S8-13-1  A real mainnet USDC payment via direct transfer (manual, owner)
  Added:     2026-11-04, S8-13, branch wip/int-S8-13
  Check:     A page's orivon.pay for one dollar in USDC on Ethereum mainnet, to an address of the owner's own, is paid through the built-in direct transfer: the sheet lists that route, the signature is asked once, the transaction is mined with a Transfer log of the pinned USDC contract to the payee for the exact amount, the page's receipt names that transaction, and a restart between Confirm and the receipt pays nothing twice
  Why here:  The unit tests use fake ports, the route specs run on a fork and a local chain, and the sheet's specs run over a fake node; only mainnet shows that the real USDC contract, the fee the sheet quoted, the light client's proven receipt and the nonce the network holds agree, and that the whole path from a page's click to the payee's balance pays exactly once. It spends real money, which no automatic run may
  Setup:     A build run from source or a package of this branch with a normal profile whose built-in Account holds at least 3 USDC and enough Ether for the gas of two transfers on its first Ethereum address (the owner funds it), the Ethereum light client on and synced (Settings shows it), and the direct transfer on in the Payments list of Integrations. A second Ethereum address of the owner's own as the payee. A page of the owner's own over https, a Web3site or an app, with a button that calls orivon.pay for 1.00 USD with one accept, ETH_0_1 with asset USDC and the payee's address, as docs/architecture/capability-api.md shows
  Steps:     1. Press the page's button, allow the site to ask for payments, and read the sheet: the rows, the route's fee and time, and under Details the whole payee address. 2. Press Pay and read the signature sheet: the asker, the headline and the rows. 3. Confirm, and watch the wallet's popover until it no longer lists a payment in progress; read what the page shows for the payment. 4. Open the transaction named by the receipt in an Ethereum block explorer and read the payee's USDC balance. 5. Press the page's button again and press Cancel on the sheet. 6. Press the button once more, Pay, Confirm, and quit the browser as soon as the signature sheet has closed; start it again with the same profile and wait. 7. Open the first address's activity on the explorer
  Expected:  Step 1: the direct transfer's route is listed first, from the Account's USDC to the payee's USDC, with a fee in the order of a transfer's gas at the day's price and the payee's address in full under Details. Step 2: one sheet, on the page's tab, naming the site, reading 'Send 1 USDC to' the payee's address, and no sheet for any other step. Step 3: the page's payment goes from asking to paying to paid, the receipt has a txid and no preimage, and the popover's line goes when the payment is done. Step 4: one transaction from the first address to 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 with status Success and a Transfer of exactly 1 USDC to the payee; the payee holds exactly 1 USDC more. Step 5: the page is answered denied and nothing is sent. Step 7: step 6 is one more transaction at the next nonce, or a payment that the browser reports as stopped before anything was signed; never two transactions for step 6
  Failure:   A route that is not the direct transfer's, or no row: the Account's USDC is not read, or the pinned contract is not the one the network holds. A sheet that names the browser and not the site. A receipt with a txid that is not the mined transfer's, or paid before the transaction is mined: the receipt was taken from the sent bytes and not from the chain. A second transfer after step 6's restart: the held bytes were not the ones sent again. A fee ten times the sheet's: the quote is not the network's price
  Evidence:  Screenshots of the sheet and of the signature sheet, the receipt the page showed, the explorer's pages for the transactions and the payee's balance before and after, and <profile>/payments/in-progress.json read before and after step 6
  Status:    open
````

### S8-14 Third-party payment facilitators over the integration channel, with a fixture

````
PT-S8-14-1  Moving the third-party facilitator first in Payments changes the sheet order
  Added:     2026-11-03, S8-14, branch wip/int-S8-14
  Check:     A person who has installed a site that offers payment routes can find its switch in the Payments view of orivon://integrations, move it above the browser's own route, and see the next payment sheet list its route first, still marked not rated and still asked for a signature the browser describes in its own words
  Why here:  The automated specs install the fixture facilitator, read the sheet rows and stop at the signature; whether a person finds the facilitator's line among the built-in ones, understands that moving it first changes which route the sheet offers first and not which is trusted, and reads "not rated" as a caution and not as a fault, can only be seen with a person looking at it
  Setup:     The e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own, ORIVON_TEST_ETH_RPC pointing at a node that reports a balance, and ORIVON_TEST_ETH_FIXTURES serving test/apps/integrations/swap-facilitator (testswap.eth) beside the site the tester pays on, as test/integrations/e2e-third-party-facilitator.test.ts does. A page of the tester's with a Pay button as in PT-S8-09a-1 for 25.00 USD. One person who has not seen the feature, asked to think aloud
  Steps:     1. Install the site testswap.eth and read the install sheet: say what it offers and what it reaches. 2. Open the Payments view and find the line ':: Test Swap (testswap.eth)' with its switch. 3. Press Pay on the page and read the rows; say which route is first and why. 4. Move Test Swap above the browser's own transfer in the Payments view and press Pay again; say what changed. 5. Choose the Test Swap row, press Pay and read the signature sheet: say what is being signed and whether anything on it was written by Test Swap. 6. Switch Test Swap off and press Pay again
  Expected:  The person reads from the install sheet that the site offers payment routes (swap ETH to USDC) and uses a node beside it; finds the Test Swap line with its switch in Payments; at step 3 names the browser's own transfer as first; at step 4 sees the Test Swap row first and says the order is theirs to set; at step 5 reads a contract call with a decoded amount and no words of the facilitator, and the row's 'not rated'; at step 6 the Test Swap row is gone
  Failure:   A person who takes 'not rated' for a fault, or the row's place for a rating: the words need changing. A signature sheet carrying a line the facilitator wrote (its name for the route, its promise of a refund): text from outside was shown as a fact. A Test Swap row still offered after step 6: the switch did not reach the registry the sheet reads
  Evidence:  The person's words at each step, and a screenshot of the Payments view and of the sheet at steps 3, 4 and 5
  Status:    open
````

### S8-15 window.webln with sendPayment only, routed as a payment; other methods 'not supported'

````
PT-S8-15-1  A real WebLN site pays a small invoice through Boltz, on Windows and macOS (manual, the owner funds the wallet)
  Added:     2026-11-03, S8-15, branch wip/int-S8-15
  Check:     A site that offers WebLN takes a small Lightning invoice paid from the person's on-chain Bitcoin through the Boltz swap: the payment sheet shows the invoice's amount, the swap locks the coins, the site's button resolves with the preimage, and the site marks its invoice paid
  Why here:  The unit and end-to-end specs end the payment with a fake Lightning leg that reveals a known preimage, and the Boltz leg's own spec runs against a regtest node; only a real site, the real Boltz service, the main Bitcoin network and a real wait for a block show that a site's own script accepts the page-side answer and that the preimage the browser returns settles the site's invoice
  Setup:     A release-shaped build of this branch on a Windows and a macOS computer, each with a fresh profile and an Account holding about 60,000 sats on the Bitcoin main network at the address the wallet shows (the owner funds it). A WebLN site that accepts a small payment (a tipping page or a test shop that creates invoices of a few hundred sats), opened in an ordinary tab
  Steps:     1. Open the site and choose its Lightning payment for 500 sats. 2. When the browser asks for the right to ask for payments, press Allow on this site. 3. Read the payment sheet: the amount, the Account, the Boltz row, the fee and the time. 4. Press Pay, and confirm the signature of the lockup in the sheet that follows. 5. Leave the tab open until the site says the invoice is paid, or an hour has passed. 6. Open orivon://wallet/activity and read the payment
  Expected:  The sheet reads 0.00000500 BTC and one row through Boltz with a fee of about a hundred sats; the site's page resolves its payment within the swap's confirmation time (about ten to sixty minutes); the activity page shows the payment done; the site's invoice reads paid. Pressing Cancel on the sheet instead leaves the site showing that the payment was not made and moves no coins
  Failure:   A site that stays waiting after the activity page shows the payment done: the answer the page reads is lost or never carries the preimage. A sheet that shows a description the site wrote in place of the browser's words. A coin that leaves the wallet with no row in the activity page
  Evidence:  A screenshot of the sheet and of the activity page, the site's invoice and the preimage it received, the lockup and claim transaction ids
  Status:    open

PT-S8-15-2  Record which sites break because getInfo rejects `not supported`
  Added:     2026-11-03, S8-15, branch wip/int-S8-15
  Check:     Of ten sites that offer WebLN, the ones that call getInfo after enable and refuse to show a Lightning button when it rejects, so the owner can judge whether `not supported` is enough
  Why here:  What a site does when a method rejects is that site's own script, and only a list of real sites shows how many give up
  Setup:     A test build of this branch on any computer, with a fresh profile. Ten sites that offer WebLN: the owner's list, among them a tipping button, a paywall, a streaming-sats page and a Lightning shop
  Steps:     1. Open each site in an ordinary tab. 2. Choose its WebLN payment. 3. Note whether the browser asked for the right to ask for payments, whether the payment sheet opened, and what the site did when it did not. 4. Open the tab's console and note any error that names getInfo, keysend, makeInvoice, signMessage or lnurl
  Expected:  A table of ten rows (site, the sheet opened or not, the console error, what the site showed). A site that never opens the sheet and names getInfo in its error is one that needs getInfo
  Failure:   More than three of ten sites that never open the sheet because of getInfo: `not supported` costs too many sites, and the owner decides whether getInfo should answer something
  Evidence:  The table, with the console error of each failing site
  Status:    open
````

### S9-01 Library modules: content-addressed store, install, page load path, timing-uniform fetch

````
PT-S9-01-1  Load time of a pinned Web3site is the same whether the shared copy of its library is present or absent, on Windows and macOS
  Added:     2026-10-29, S9-01, branch wip/int-S9-01
  Check:     A pinned Web3site that declares a library loads its module in the same time, to within the noise of the machine, whether the computer already holds a shared copy of it or not, so the time of a load tells a page nothing about what the computer holds
  Why here:  The unit tests prove the order of the reads (the site's own file is hashed before a shared copy is ever served, the same work in both cases) but a time is only meaningful on a real disk, with a real virus scanner and a cold cache, which differ between Windows and macOS and cannot be reproduced in a test run on one machine
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. The two sites of test/apps/integrations (library-a and library-b) served from a gateway the build reaches (the fixture gateway of test/apps/ipfs-gateway/gateway.mjs started with both), each pinned once by visiting it and answering Grant all, then closed
  Steps:     1. With the profile's libraries folder absent, open ipfs://<library-a root> 20 times (reload), noting the time from navigation start to the page title reading "library ok 42 <hash>" from performance.timing in the tab. 2. Confirm the libraries folder now holds one .wasm file named by its hash. 3. Open ipfs://<library-b root> once, then 20 more times, with the same note of the time. 4. Delete the .wasm and index.json from the libraries folder while Orivon is closed, start it again and repeat step 3 for library-b, so the copy is absent and the site's own file is read and offered to the store. 5. Compare the three series
  Expected:  The page title carries the same hash in every series; the median load time of the series with the copy absent and with it present differ by less than the run-to-run spread of one series (a few milliseconds), and the first load after step 4 does not stand out from the rest
  Failure:   A series that is consistently slower or faster when the copy is absent or present: the load path does different work in the two cases and a page could tell, which breaks the promise that a site cannot ask what the computer holds. A title with another hash: a file was served that is not the declared module
  Evidence:  The three lists of times, their medians, the folder listing before and after step 4
  Status:    open
````

### S9-02 Library linking in the socketless component runner

````
PT-S9-02-1  A call that hands a large buffer to a linked library costs time in proportion to its size, on Windows and macOS, and the Worker's memory stays level over many calls
  Added:     2026-10-30, S9-02, branch wip/int-S9-02
  Check:     A component that links a library answers a call that passes up to a megabyte through the library in a time that grows with the size and no faster, and a thousand such calls leave the memory of the integration host where they found it
  Why here:  The unit tests and the end-to-end spec call a library that hashes 256 KiB at most, in a fast headless run; a call copies its bytes into the library's memory and the answer out, and what that costs, and whether the library's memory is given back, only shows with the sizes a real library gets (a prover, a codec) on a real computer with the browser's other work running
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the test/apps/integrations/libraries site (component-site.mjs) served as library-component.eth by ORIVON_TEST_ETH_FIXTURES, and its standard, library and integration installed through the test build's hosting seam (install ['libhash-standard'], then ['hash', 'digest']). The seam is called as `seam` in test/integrations/component-page-support.ts calls it, through Playwright's `app.evaluate`: `callProvided(principal, 'LIBHASH_0_1@library-component.eth', fn, [bytes], 30000)` with the principal `integrationPrincipal('https://library-component.eth', 'digest')`, and `start`, `end` and `componentWorkers` with the same principal. The task manager or Activity Monitor shows the memory of the host's process
  Steps:     1. Start the host with the seam and call hex with 4 KiB, 64 KiB, 512 KiB and 1 MiB of bytes, twenty times each, noting the time of each series. 2. Note the memory of the integration host's process (the renderer named after library-component.eth) after the first call. 3. Make a thousand calls of hex with 64 KiB and note the memory again. 4. End the host with the seam and start it again, and repeat step 2
  Expected:  The median time of a series grows about as fast as the size (a 1 MiB call under a second), every answer is the SHA-256 the platform gives for the same bytes, the memory after a thousand calls is within a few megabytes of the memory after the first, and a restarted host starts from the memory of the first call
  Failure:   A time that grows faster than the size: the copy across the library's boundary does something worse than a copy. Memory that grows with the number of calls: a buffer is kept for each call, in the Worker or in the library's allocator. A restarted host with more memory than the first: the Worker was not ended
  Evidence:  The four series of times with their medians, the three memory readings
  Status:    open

PT-S9-02-2  Removing the shared copy of a linked library from Libraries leaves the component that links it working
  Added:     2026-10-30, S9-02, branch wip/int-S9-02
  Check:     After the person presses Remove twice on the library a component links, in orivon://integrations, Libraries, the component still answers its calls, because it runs from the files its site was accepted with and not from the shared copy
  Why here:  The unit tests give the host handler a pin and never a Libraries page, and the end-to-end spec never opens that page; only the two together show that what the person sees as a removal of a library does not reach the files a running component is held to
  Setup:     As PT-S9-02-1, with the library installed (a row in Libraries that reads hash 0.1.0 and is used by 1 Web3site) and the host started once so that a call has been answered
  Steps:     1. Open orivon://integrations, Libraries, and press Remove on the row that reads hash 0.1.0, then press it again to confirm. 2. Call hex through the seam with the bytes of "abc". 3. End the host with the seam and call hex again, so that it starts afresh. 4. Open Libraries again
  Expected:  Both calls answer ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad. After step 3 the row is still absent, since nothing of a component's run puts a copy back, and no call failed
  Failure:   A call fails unavailable after the removal: the host read the shared copy, or the removal reached the site's pinned files. A row that comes back: a run of the component kept a copy, which only a page of a site that declares the library does
  Evidence:  A screenshot of the Libraries page before and after, and the two answers
  Status:    open
````

### S9-03 sqlite3.wasm as the first shared library

````
PT-S9-03-1  The Lounge port loads with the shared sqlite3.wasm after the port is updated to declare it
  Added:     2026-10-30, S9-03, branch wip/int-S9-03
  Check:     The Lounge, built from a checkout of orivon-ports whose manifest declares the library the shim's bundler plugin states for sqlite3.wasm, loads and opens its scrollback database in a profile that holds the shared copy and in one that does not, and a second port that declares the same library adds no second file to the libraries folder
  Why here:  The unit and end-to-end tests prove a fixture site shaped as a port; only the real port, with its server forked as a child and its database kept in the app's files, shows that the declared path is the one the engine fetches and that the copy served by hash is the file the child's engine accepts. The manifest of the port is updated at release, in orivon-ports, so this cannot run before then
  Setup:     A build of this branch on a fresh profile, the Lounge built from orivon-ports with the manifest update (`sqliteLibraryDeclaration()` added to its integrations) and served the way the ports checkout runs it. A second port that carries the same engine, declared the same way, if one is built by then
  Steps:     1. With the profile's libraries folder absent, open the Lounge, pin it by visiting it and answering the question, visit it again, and join a channel so the scrollback database is written. 2. Look at the libraries folder: it should hold one .wasm file named by its hash, and orivon://integrations, Libraries, should read "sqlite3 3.53.4-build1 used by 1 Web3site". 3. Quit, start again, open the Lounge, and read the scrollback written in step 1. 4. Remove the copy from Libraries (two presses), open the Lounge again and read the scrollback. 5. Open the second port, if there is one, and read the Libraries row
  Expected:  The Lounge starts and shows its scrollback in steps 1, 3 and 4; step 2 shows one file and the row; step 4 puts the copy back after the visit (the site brings its own again); step 5 reads "used by 2 Web3sites" and the folder still holds one file
  Failure:   A Lounge that fails to start with the declaration but starts without it: the served file is not what the child's engine fetched (check the module path in the declaration against where the bundle's directory is served). A second .wasm in the folder: the two ports declare different hashes, so one carries another engine build
  Evidence:  The folder listing after steps 2, 4 and 5, a screenshot of the Libraries row, the scrollback read in steps 3 and 4
  Status:    open
````

### S9-04 Step 9 close-out: merge gate, docs, practice-test re-read, ledger, merge to main
none: it writes documents and changes no behaviour; each step 9 package has its own entry (S9-01 to S9-03, FX-50, FX-57). No end-to-end spec drives the install-time start of a network node that links a library: no fixture or shipped integration is one, the host spec it uses is unit-tested to link the libraries it is given (src/main/integration-host/tests/installed-host-spec.test.ts), and the Worker link is proved for a component by test/integrations/e2e-library-component.test.ts; a spec waits for the first such node.

### S10-01 Dashboard type: built-in new tab registered; an integration dashboard can replace it
none here: this package's entry is under its other heading, `S10-01 The new tab is the built-in dashboard, and an integration dashboard can replace it`, further down.

### S10-02 Widgets: S2-01's Manifest.widgets as additive Dashboard entries, WIDGETS_0_1, widget
none here: this package's entry is under its other heading, `S10-02 Widgets: pages of other Web3sites placed by the dashboard`, further down.

### S10-03 Built-in new tab widget area, fixture widget Web3site, e2e
none here: this package's entry is under its other heading, `S10-03 Widgets in Orivon's own new tab`, further down.

### S10-04 Step 10 close-out: merge gate, docs, practice-test re-read, ledger, merge to main
none: it writes documents, and moves the new tab's per-cell decision into the pure cellStep with no change of behaviour; widgets-model.test.ts and e2e-dashboard-widgets prove it; each step 10 package has its own entry or its reason.

### FX-08a IPFS keep budgets are per site: a pin cap, a pin slot and code-read mount slots one site cannot take from the rest

````
PT-FX-08a-1  The shipped node starts with the larger store and the smaller pin cap, and a full budget reads as full
  Added:     2026-10-27, FX-08a, branch wip/int-FX-08a
  Check:     the node Orivon ships starts when given --store-cap-bytes 1073741824 and --pin-cap-bytes 33554432, and a pin that passes the budget all sites share is told to the page as the space being full, not as the content being too large
  Why here:  the unit tests answer 507 from a stand-in node with the wording the real node uses; only the shipped node shows that it accepts both flags together and words its 507 pages the way the host reads them
  Setup:     an ordinary build on a profile with IPFS read from the node, a test page holding the IPFS_0_1 store grant, a content tree of about 40 MiB (over one site cap) that the node can fetch
  Steps:     1. Start the build headless with node scripts/run-headless.mjs and wait for the IPFS node to report ready. 2. From the page, add 1 MiB and pin it, then pin the 40 MiB tree. 3. From a second page with the same grant, pin the same 1 MiB CID. 4. Read the page results. 5. Run the shipped node directly with --store-cap-bytes 8388608 --pin-cap-bytes 4194304, pin more than 4 MiB across two partitions, and read the 507 page of the last pin
  Expected:  step 1 reaches ready; step 2 pins the 1 MiB CID and answers limit for the tree with the words about what the node keeps for one site; step 3 pins at once; step 5 answers 507 with a page that says the budget is across all partitions
  Failure:   a node that exits at start or never reports ready refuses a flag (the build ships a node older than the pinning one: fix the pin of the node); a limit answer on step 3 means the cap is counted across sites
  Evidence:  the main log lines about the node's start, and the three results as text
  Status:    open
````

````
PT-FX-08a-2  A pin the caller gave up on frees the node's one pin slot
  Added:     2026-10-27, FX-08a, branch wip/int-FX-08a
  Check:     after a pin ends at its caller's deadline, a pin by another site is run by the node at once, so the node does not go on holding its pin slot for a request nobody waits for
  Why here:  the unit tests end the request from the host's side with a stand-in node that lets go of its slot when the request is dropped; only the shipped node shows whether it does, since a node that went on pinning would answer 429 to the next site until its own ten-minute pin limit
  Setup:     an ordinary build with the IPFS node ready, two test pages holding the IPFS_0_1 store grant, a CID no peer serves, and content the node holds
  Steps:     1. From the first page, pin the CID nobody serves with the real 60 second pin deadline (src/standards/official/ipfs-0-1.json pin.deadlineMs). 2. When it answers (after about 60 seconds), at once pin the held content from the second page. 3. Read both results.
  Expected:  step 1 answers unavailable after about 60 seconds; step 2 pins the held content without a 429 (an unavailable answer that quotes status 429 is the failure)
  Failure:   step 2 answers unavailable with the node's 429: the node keeps pinning after the request is dropped, so the host's turn is free while the node's slot is not (the host must wait for the node's slot to open, or the node must stop the pin when its request ends)
  Evidence:  the two results as text
  Status:    open
````

### FX-08b A site's IPFS reads and its add read-back stay on its own node row, and its code partition is per profile

````
PT-FX-08b-1  Adding bytes with the gateways row above the node sends the CID of the bytes to no public gateway
  Added:     2026-10-27, FX-08b, branch wip/int-FX-08b
  Check:     with the person's node and the public gateways both On and the gateways placed above the node in the load order, a page's IPFS_0_1 add and the read of what it added send nothing to a public gateway
  Why here:  the unit tests record the requests that reach a gateway the test configured; only a run of the shipped node behind a logging proxy shows that no request for the new CID leaves the computer by any route
  Setup:     an ordinary build with the IPFS node ready, a logging proxy reached through a PAC file that sends only the configured gateway hosts to it and answers DIRECT for every other host (a proxy for all traffic makes the IPFS node refuse to start), or a packet capture with no proxy, a test page holding the IPFS_0_1 store and read grants, Settings under Web3 (Load sites from): Public gateways On and moved above Orivon's IPFS node
  Steps:     1. From the page, add 40 bytes nobody else has (a random string). 2. From the page, get the returned CID. 3. Read the proxy log, or the capture, for connections to the gateway hosts.
  Expected:  steps 1 and 2 answer with the CID and the bytes; the log shows no connection (CONNECT or TLS SNI) to any configured gateway host during steps 1 and 2
  Failure:   a connection to a gateway host during the add or the read: the add or the read still walks the person's order
  Evidence:  the two results as text and the proxy log or capture
  Status:    open
````

````
PT-FX-08b-2  A site moved into a tunnel's profile does not find the IPFS content it kept before the move
  Added:     2026-10-27, FX-08b, branch wip/int-FX-08b
  Check:     the same site, on the same grant, lists no pins in a tunnel's profile that it pinned outside it, and lists them again when moved back
  Why here:  the unit tests show the partition name each profile gets; only the browser shows the route switch moving a real tab into a real profile session and the grant being remembered across it
  Setup:     an ordinary build with the IPFS node ready, Settings: Use tunnel to run network nodes off, a SOCKS5 proxy the build can use (a local one will do), a test page at an http origin holding the IPFS_0_1 store grant, remembered for the site
  Steps:     1. On a direct visit, add 40 bytes and pin the CID, then list pins: one. 2. In the site info popover, turn on Use the tunnel for this site and choose the proxy; wait for the tab to reload. 3. From the page, list pins. 4. Pin another 40 bytes there and list pins. 5. Turn the tunnel off for the site and list pins.
  Expected:  step 3 lists none and asks no question; step 4 lists one pin, the new one; step 5 lists the first pin only, not the second
  Failure:   step 3 lists the first pin: the code partition is still keyed by the principal alone, and the tunnelled visit links to the direct identity
  Evidence:  the lists as text at each step
  Status:    open
````

### FX-03 Standards: a cancelled call keeps its in-flight place until the provider ends; a table with no maximum is refused

````
PT-FX-03-1  A page that cancels every IPFS read at once cannot keep more than 16 reads running in the node
  Added:     2026-10-27, FX-03, branch wip/int-FX-03
  Check:     A page holding the IPFS read grant that calls get on a CID nobody serves and abandons each call at once is refused with limit from the 17th call on, and a .eth load in another tab stays responsive
  Why here:  The unit tests give the router a provider that never ends; only the real verifier host shows that an abandoned read keeps running there until its own deadline, and that the cap, not the cancel, is what keeps the browser's own loads fast
  Setup:     A test build with the IPFS node on. ORIVON_ETH_LIGHT_CLIENT=on and ORIVON_SECURE_DNS=on. A fixture page on a loopback origin that has been granted the IPFS_0_1 read group, and a second tab on a published .eth site. A CID that no peer serves
  Steps:     1. In the fixture page, call get on the CID and abandon the call in the same tick, 40 times in a loop, and record how each call ends. 2. Straight away, load the .eth site in the second tab and time it. 3. Wait 35 seconds and repeat step 1 once. 4. Wait one second, then call get on the CID and cancel it once more
  Expected:  Step 1: the first 16 calls end closed; later ones may end closed or limit while the cancels are in transit. Step 2: the .eth site loads in the time it takes with the page idle, give or take a second. Step 3: as in step 1. Step 4: the call ends closed
  Failure:   Step 4 ends limit: a cancelled read is still running in the host (the cancel did not reach it), so its place is still held. The .eth site loads slowly during step 2: the reads of the page still crowd the verifier host, and the cap or the host's capacity needs a look. Every call of step 3 ends limit: the router never counts an ended read out
  Evidence:  The list of how each call ended, and the two load times
  Status:    open
````

````
PT-FX-03-2  A decoder whose table is typed and has no maximum is refused, and the Electron engine would have run it
  Added:     2026-10-27, FX-03, branch wip/int-FX-03
  Check:     The limits checker refuses a module with a typed-reference table that declares no maximum or one above 10,000, while the engine the host runs on still compiles and grows such a table
  Why here:  The unit test feeds the checker bytes; only the shipped Electron engine shows that the module it refuses really is one the engine would run, so the checker is the one bound on the table
  Setup:     A test build. A scratch script, kept outside the repository, that builds the modules of the steps by hand: a type section of two function types, a table section holding one table of (ref null 1) with the bytes 63 01 00 05 (no maximum) and one memory with a maximum of 2 pages exported with the table
  Steps:     1. Run the script through node scripts/run-headless.mjs so it runs on Electron's own Node. 2. Pass the bytes to checkWasmLimits from src/standards/wasm-limits.ts and print the result. 3. Compile and instantiate the same bytes with WebAssembly with an empty import object, then grow the exported table by 1,000,000 and print the new size. 4. Repeat step 2 with the table bytes 63 01 01 05 c0 84 3d (a maximum of 1,000,000) and with 63 01 01 05 08 (a maximum of 8)
  Expected:  Steps 2 and 4 print ok false for the first two modules, naming the table, and ok true for the third. Step 3 prints a size above 1,000,000, which shows the engine accepts what the checker refuses
  Failure:   ok true for the first or second module: the checker reads the table's element type wrongly again, and a hostile decoder grows its table without the declared bound. Step 3 throwing: the engine no longer runs typed tables, and the checker still refuses them, which is harmless but should be noted
  Evidence:  The printed lines of the script
  Status:    open
````

### FX-12 A cancelled or timed-out code call stops its work in the verifier host, and the browser's own calls count toward the in-flight limit

````
PT-FX-12-1  A read of IPFS that the page cancels stops asking the node at once, and its place is free again
  Added:     2026-10-27, FX-12, branch wip/int-FX-12
  Check:     A page that calls get on a CID nobody serves and cancels the call sees the node's block requests for that CID stop within a second of the cancel, and, a second after the last cancel, one more call ends closed, not limit
  Why here:  The unit tests give the supervisor a fake utility process and the host a fake fetch; only the real host shows that the cancel message crosses the parent port and that the abort reaches the request to the node
  Setup:     A test build with the IPFS node on, and the node's log open. A fixture page on a loopback origin granted the IPFS_0_1 read group. A CID that no peer serves
  Steps:     1. In the fixture page, call get on the CID and note the block requests the node's log shows for it over the next two seconds. 2. Cancel the call, wait one second and note the log again two seconds later. 3. Repeat steps 1 and 2 forty times in a loop and record how each call ends; wait one second and call and cancel once more
  Expected:  Step 1: block requests for the CID appear. Step 2: no new block request appears after the first second past the cancel. Step 3: the first 16 calls end closed, later ones closed or limit while cancels are in transit, and the final call ends closed
  Failure:   Requests keep arriving for a cancelled read: the host did not stop it (the cancel message is not handled, or the signal does not reach the fetch). The final call ends limit: the cancelled reads still hold their places
  Evidence:  The node's log lines for the CID with their times, and the list of how each call ended
  Status:    open
````

````
PT-FX-12-2  The browser's own calls on one code are held to the same in-flight limit as a page's
  Added:     2026-10-27, FX-12, branch wip/int-FX-12
  Check:     The 17th call by one internal principal on one code is refused limit while 16 are in flight, whatever request each serves, and a page's calls on the same code are unaffected
  Why here:  The unit tests use a fake clock and a hand-made provider; a real service with its real timers shows the count is released by the provider's own end and by the backstop, and that a page and the browser do not share a count
  Setup:     A script that creates a standards service with createStandardsService, adds a provider for ETH_NET_0_1 whose call returns a promise that never settles, and calls blockNumber through callInternal as internal:verifier with a different onBehalfOf each time and a signal it aborts at once
  Steps:     1. Make 17 such calls and print how each ends. 2. Make a call as internal:browser and a call through the page-facing door as a site, and print how each ends. 3. Print the elapsed time until the first call of a new batch is no longer refused limit
  Expected:  Step 1: the first 16 end closed, the 17th ends limit. Step 2: both end closed. Step 3: no later than twice USE_LIMITS.maxCallMs after the first batch, when the backstop lets the places of a provider that never ends go
  Failure:   The 17th call ends closed: the browser's own calls are not counted, and a page that drives an internal caller starts unbounded work. The call of step 2 ends limit: the count is shared between principals or with the page
  Evidence:  The script's printed lines
  Status:    open
````

### FX-10 Integration update facts: measured against what the person installed, with facets for what an integration supplies and reaches

```
PT-FX-10-1  An app pinned with a field this build refuses still opens, and a wider update still asks
  Added:     2026-10-27, FX-10, branch wip/int-FX-10
  Check:     An installed app whose pinned manifest carries "widgets": [] is served from its pin after the upgrade, and an update raising its fs.quotaBytes from 1 MiB to 100 GiB asks a capability question, not a bare re-consent.
  Why here:  The unit tests build the pin by hand in a memory store; only a profile written by a real earlier install, then opened by this build, shows the pin survives the upgrade in the served origin and in the prompt the person sees.
  Setup:     The e2e build; a fixture app served over loopback with fs.quotaBytes 1048576 and no integrations. Install it, quit, and add "widgets": [] to the cached manifest and its pin's manifest leaf as an earlier build would have pinned it (the profile's apps/<hash>/ folder), then start again.
  Steps:     1. Open the app's address. 2. Change the fixture's manifest to version 1.0.1 with fs.quotaBytes 107374182400 and reload.
  Expected:  1. The app opens from its pin with no error page. 2. The install prompt lists the storage limit as newly asked, as a capability question.
  Failure:   An error page naming the cached manifest means the pinned manifest was refused on re-read. A plain "the app changed" re-consent with no storage row means the old limit was lost.
  Evidence:  A screenshot of the app and of the prompt.
  Status:    open
```

### FX-16 The re-ask holds what unchecked bytes could misuse: camera and microphone, stored data, and confirmations per scheme and per grant

```
PT-FX-16-1  A name that holds a camera grant and moves to its server is asked about before the server's page runs
  Added:     2026-10-27, FX-16, branch wip/int-FX-16
  Check:     A real installed Web3site that was allowed the camera and the microphone at its first visit from IPFS lists both in the question when its name next loads from its server, and its server's page cannot open either before the answer.
  Why here:  The unit tests prove the camera and the microphone are in the re-ask set; only a real camera prompt, a real moved name and a page that calls getUserMedia show that the held grant is not used before the question is answered.
  Setup:     The ordinary build on a machine with a camera; a call-style Web3site published to IPFS and with a content.https record to a server the tester controls, its page calling getUserMedia on load. Open it from IPFS and allow the camera and the microphone.
  Steps:     1. Make the IPFS rows fail (the CID unpinned and the gateways Off), so the name loads from the server. 2. Read the question, press Not now, and look at the DevTools console of the page. 3. Reload, switch the microphone off in the question and press Load from the server.
  Expected:  1. The holding page shows with a question. 2. The question has a row for the camera and one for the microphone, both on; after Not now the server's log shows no request and no page script ran. 3. The page loads from the server with the camera open and the microphone refused.
  Failure:   The camera light turning on before the answer means the held grant was used with no question. A question with no media row means the re-ask set misses the kind.
  Evidence:  A screenshot of the question and of the holding page, and the server's request log.
  Status:    open

PT-FX-16-2  An answer given for the https server does not cover plain http, and a grant given again is asked about again
  Added:     2026-10-27, FX-16, branch wip/int-FX-16
  Check:     After the person keeps a broad grant for a name's https server, the same name loaded from its http record is asked about again, and so is a grant that was revoked and given back.
  Why here:  The unit tests prove the store keeps a transport with each answer and forgets an answer with its grant; only a name with both records, the http row On and a revoke made through site info show the person is asked at the moment an attacker on the path could change the page.
  Setup:     The ordinary build; a Web3site holding the secrets permission, given while it loaded from IPFS, with a content.https and a content.http record to servers the tester controls; the http row On in Integrations, under Loading.
  Steps:     1. Load it from the https server and press Load from the server. 2. Stop the https server, so the walk moves to the http record, and reload. 3. Press Load from the server, then switch the permission off in site info and back on while the site loads from IPFS, and move the name to the https server again.
  Expected:  1. The question appears once, with no plain-HTTP sentence. 2. A second question appears and says the page loads over plain HTTP; the http server's log shows no request until it is answered. 3. After the switch off and on, the question appears again for the https server.
  Failure:   No question at step 2 means the answer for https covered http. No question at step 3 means the answer outlived the permission.
  Evidence:  Screenshots of the three questions and the http server's request log.
  Status:    open

PT-FX-16-3  A site that kept data while it loaded from IPFS is offered its plain-HTTP server, and a site that kept nothing is not
  Added:     2026-10-27, FX-16, branch wip/int-FX-16
  Check:     On a network where the IPFS rows fail, a name the person used from IPFS (and so has cookies, local storage or IndexedDB) shows the page that offers its content.http server instead of loading from it, and a name never opened loads from the same kind of server with no offer.
  Why here:  The unit tests and the loopback spec prove the stamp, the walk and the offer; only a real network with the node's peers and the gateways blocked, a real IPFS site that writes IndexedDB and a plain server on a real address show that the reading of the site's storage and the wait for it are fast and right.
  Setup:     The ordinary build; the http row On in Integrations, under Loading; two names with a contenthash and a content.http record to servers the tester controls, one opened from IPFS once and left (its page writing to IndexedDB and local storage), the other never opened.
  Steps:     1. Block the IPFS node's peers and the gateways (a firewall rule, or an offline IPFS). 2. Open the first name. 3. Press the offer. 4. Open the second name. 5. Delete the first site's data in Settings, Web3sites, and open it again.
  Expected:  1. Nothing reaches the servers. 2. The tab shows "Cannot check this site right now" with a button "Load from its server over HTTP once", and the server's log is empty. 3. The page loads from the server and wears the red Unprotected mark. 4. It loads from its server at once. 5. It loads from the server with no offer, since the site keeps nothing now.
  Failure:   A page that loads at step 2 means the stored data was not read. An offer at step 4 or 5 means the read took an empty site for one that keeps data. A page load slower than a few seconds at step 2 means the read of the site's storage is slow.
  Evidence:  A screenshot of the offer page and the two servers' request logs.
  Status:    open
```
### FX-04 Verifier host: CCIP reads and http records stay inside the tunnel and the fence, record files are read within the buffer budget, a DDOC file is typed by the tree

````
PT-FX-04-1  The offchain lookup of a tunnelled website's eth_call leaves through its tunnel, not from the person's address
  Added:     2026-10-27, FX-04, branch wip/int-FX-04
  Check:     A website that has the Nym tunnel on, while "Use tunnel to run network nodes" is off, calls ETH_NET_0_1_READONLY on a contract that reverts with an OffchainLookup naming a server the tester runs, and that server sees the tunnel's exit address and never the tester's
  Why here:  The unit tests give the host fake fetches and say which one a lookup reached; only a real tunnel and a real server show the address a lookup arrives from
  Setup:     A test build with the Ethereum light client on (ORIVON_ETH_LIGHT_CLIENT=on) and Nym installed. A contract on mainnet or a devnet whose call reverts OffchainLookup with a URL on a server the tester controls, logging the address of every request. "Use tunnel to run network nodes" off in Settings under Tunnels. A page of a website with the Nym tunnel turned on in its site-info popover that holds the ETH_NET_0_1_READONLY grant and calls it. The same again with the whole browser on the tunnel
  Steps:     1. From the page, eth_call the contract and note the answer. 2. Read the lookup server's log. 3. Repeat with the whole browser on the tunnel
  Expected:  The call returns the gateway's answer; the log shows one request per call, from an address that is not the tester's own, in both runs
  Failure:   A request from the tester's own address: the lookup left outside the tunnel again, and the page's server can link the tunnelled visitor to the person
  Evidence:  The server's log with the tester's own address beside it, for both runs
  Status:    open
````

````
PT-FX-04-2  A page that embeds many subnames of a name whose records declare large files cannot grow the verifier host's memory past its budget
  Added:     2026-10-27, FX-04, branch wip/int-FX-04
  Check:     A page embedding images from 64 wildcard subnames, each of which declares a 16 MiB file in its DDOC tree and serves it slowly, keeps the verifier host's resident memory within a few hundred megabytes, and the other tab's .eth load stays responsive
  Why here:  The unit tests count what the budget is asked for; only a real host process shows its resident memory, and only real wildcard resolution gives 64 mounts
  Setup:     A test build with ORIVON_TEST_ETH_FIXTURES naming 64 subnames, each with content.https and content.ddoc records for a local server (recordUrlsOnLoopback on) that holds a 16 MiB file and answers it a megabyte a second. Another tab with a small published .eth site. A way to read the resident memory of the verifier host's process (its pid from the process list)
  Steps:     1. Note the host's memory. 2. Open a page that embeds <img src="https://sN.test.eth/big.bin"> for the 64 names and never reads them. 3. After a minute note the host's memory again. 4. Load the small site in the other tab and time it. 5. Close the first page and wait twenty seconds
  Expected:  Step 3 shows a rise of no more than about 200 MB; many of the images fail with a page that says the verifier is holding too many files, and step 4 loads in its usual time. Step 5 brings the memory back down
  Failure:   A rise of several gigabytes or the host exiting: a read is held outside the budget again, and every .eth, ipfs:// and bzz:// tab goes with it
  Evidence:  The memory figures of steps 1, 3 and 5 and the time of step 4
  Status:    open
````

````
PT-FX-04-3  A page that embeds another .eth site cannot tell from how it loads which source the person chose for that site
  Added:     2026-10-27, FX-04, branch wip/int-FX-04
  Check:     With "Load from" set to a source for good.eth, a page of evil.eth that embeds an image of good.eth loads it as it would with no choice, and the person's choice shows only when good.eth is opened itself
  Why here:  The unit test of the stamp fakes Chromium's request owner; only a real session shows which frame a request came from and what headers the verifier received
  Setup:     A test build with two test .eth names: good.eth serving a favicon from IPFS and from a content.https server on a loopback origin (recordUrlsOnLoopback on), and evil.eth whose page has <img src="https://good.eth/favicon.ico"> with onload and onerror handlers that record which fired and when. In Settings under Web3 the https row Off. In good.eth's site-info popover, Load from the https server
  Steps:     1. Open good.eth and confirm in the site info that it loaded from the https server. 2. Open evil.eth and read what the handlers recorded. 3. Clear the choice for good.eth and open evil.eth again
  Expected:  Step 2 and step 3 record the same thing: the image loads from the source the person's order gives it (IPFS here), the https server's log shows no request during evil.eth's load, and the timing does not differ between the two
  Failure:   The https server was asked while evil.eth loaded, or step 2 differs from step 3: the choice for good.eth reached a request made under evil.eth's partition
  Evidence:  The handlers' records for steps 2 and 3 and the https server's log
  Status:    open
````

### FX-17 Import checks what it shows and swaps only what no tab holds, and refuses every Windows device name

````
PT-FX-17-1  On Windows, a folder or an export that names a console or printer device with a superscript digit is refused
  Added:     2026-10-27, FX-17, branch wip/int-FX-17
  Check:     Import of a folder holding LPT2 (with the superscript two) and of an export holding files/sub/COM1 (with the superscript one) is refused with the name before any question, on the Windows runner, and both import on Linux and macOS
  Why here:  The unit tests pass the platform in; only a Windows machine shows that the same names are what its file system treats as devices, and that the refusal comes before a write
  Setup:     Windows runner with the e2e build. A folder with ok.txt and LPT followed by the superscript two; an export of a fixture Web3site that keeps files, with the entry files/sub/COM followed by the superscript one added by hand
  Steps:     1. Import the folder into the fixture's row. 2. Import the export into the same row. 3. Repeat both on macOS and Linux
  Expected:  On Windows both end with a notice naming the file and nothing is replaced; on macOS and Linux both import and the site reads the file
  Failure:   A question appears on Windows, or an error with no name: the name check was skipped, or the write reached the device
  Evidence:  The two notices on Windows and the file list on macOS or Linux
  Status:    open
````

````
PT-FX-17-2  A tab opened while a large import stages its files stops the swap and keeps the site's files
  Added:     2026-10-27, FX-17, branch wip/int-FX-17
  Check:     Opening the site while an import of a large export (about 500 MB of files) is still writing its staged folder ends the import with the site named as open, the old files still in the site's folder, no files.replaced-* or files.importing-* folder left beside it, and nothing of the browser storage touched
  Why here:  The unit test stands a busy answer in for the second check; only a real disk makes the staging take long enough to open a tab in the window, and only the real folder shows nothing is left behind
  Setup:     The e2e build or a packaged build on a slow disk. A fixture Web3site that keeps files and storage, exported with a 500 MB file added to its files folder first; every tab of the site closed
  Steps:     1. Press Import... in its row, choose Export file..., pick the zip and press Replace. 2. At once, open the site's address in a new tab. 3. When the import ends, list the parent of the site's files folder and read a file of the old files
  Expected:  The import ends with the site named as in use and nothing imported; the old file reads as before; the parent of the files folder holds only files/
  Failure:   The import reports success and the open tab then reads files it did not write: the second check was skipped. A files.importing-* folder is left: the staged folder was not removed on the busy path
  Evidence:  The import's notice, and the folder listing
  Status:    open
````

````
PT-FX-17-3  An export whose manifest understates its storage is asked about with the storage it really holds
  Added:     2026-10-27, FX-17, branch wip/int-FX-17
  Check:     Importing an export whose orivon-export.json lists storage as 0 cookies, 0 databases and 0 items, while its storage/ files hold cookies, local storage and an IndexedDB database, shows the real counts in the Replace question, and the site reads exactly those after Replace
  Why here:  The unit tests give the importer a storage check that answers the counts; only a real export file read by the real storage copy shows that the numbers on the question are the ones written into the site's session
  Setup:     The e2e build. A fixture Web3site that keeps 2 cookies, 3 local storage items and one IndexedDB database with 5 records; export it from its row, close its tab, then edit orivon-export.json in the zip so its storage inventory reads all zeros, and keep the zip
  Steps:     1. In Settings, Web3sites, open the row of the fixture and press Import..., choose Export file..., pick the edited zip. 2. Read the Browser storage line of the question. 3. Press Replace, open the site and read its storage
  Expected:  The line reads "Browser storage: 2 cookies, 1 database, 3 items", and the site holds 2 cookies, 3 items and the database with 5 records
  Failure:   The line reads zeros: the question is built from the manifest again and an export can hide what it plants. A line that matches the zip but a site that holds something else: the copy written differs from the copy checked
  Evidence:  A screenshot of the question and the storage read in step 3
  Status:    open
````

### FX-14 A site or app on a tunnel has every code call and record fetch on that tunnel, and the inventory lists what goes out

````
PT-FX-14-3  A routed app's reads of Ethereum, IPFS and Swarm are refused, and a tunnel-profile website's reads leave by its tunnel
  Added:     2026-10-27, FX-14, branch wip/int-FX-14
  Check:     An installed app routed through a SOCKS5 tunnel that calls ETH_NET_0_1_READONLY, IPFS_0_1 and SWARM_0_1 gets unavailable and the Ethereum RPCs see no request from this computer's address, and a website in the tunnel's profile that reads Ethereum shows the request in the tunnel's log and not on the direct route
  Why here:  The unit tests fake the route hub and the host; only a real tunnel with a log shows where the verifier's requests leave. The path from a page to the code needs the browser to ask the person for a code grant (S1-14a); until that exists the call answers that the browser cannot ask for a standard, and this entry stays open
  Setup:     An ordinary build with a logging SOCKS5 server as the tunnel, web3.lightClient on, "Use tunnel to run network nodes" off (the default), and S1-14a merged. An installed fixture app that holds ETH_NET_0_1_READONLY, IPFS_0_1 and SWARM_0_1, routed through the tunnel in its card. A fixture website on a loopback-served name that reads getBalance through ETH_NET_0_1_READONLY, put in the tunnel's profile
  Steps:     1. In the app, call getBalance, get and Swarm get once each and record how each ends. 2. Read the tunnel's log and capture the traffic of this computer for the Ethereum RPC hosts. 3. In the website, call getBalance and read the same two records. 4. Turn the whole browser onto the tunnel and repeat step 3 in a website with no entry of its own
  Expected:  Step 1: each ends unavailable. Step 2: no connection to an RPC host from this computer's address, and none through the tunnel for the app. Step 3: the tunnel's log shows the RPC hosts, and the capture shows no connection to them from this computer's address. Step 4: the same
  Failure:   A call in step 1 answers: the verifier host served an app's read on the direct route. An RPC host in the capture in step 3 or 4: the tunnel's own light client is not the one answering, and the setting for the nodes decides where a page's read leaves
  Evidence:  The tunnel's log, the capture's destination list, and how each call ended
  Status:    open
````

````
PT-FX-14-1  The HTTP row follows a proxy that applies to plain HTTP alone, and dials nothing around it
  Added:     2026-10-27, FX-14, branch wip/int-FX-14
  Check:     With a system proxy set for http: only, a .eth name whose record is content.http is fetched through that proxy by name, and the web server never sees this computer's own address
  Why here:  The unit tests give the host a recordHttpDirect flag; only a real system proxy setting shows that app.resolveProxy answers differently for http:// and https:// and that main reads the right one
  Setup:     An ordinary build (no test seam) on a machine whose only proxy setting is for HTTP (macOS: Web Proxy (HTTP); Linux: an http-only PAC file), pointing at a logging proxy you run. A published .eth name you control whose content.http record names a plain-HTTP web server you control and that logs the address of every connection. Settings under Web3, Load sites from: the HTTP row On
  Steps:     1. Start the browser and open the .eth name. 2. Read the logging proxy's log and the web server's log. 3. Turn the system proxy off, restart the browser, and open the name again
  Expected:  Step 2: the proxy log holds a GET for the server's address and the server's log shows the proxy's address, not this computer's. Step 3: the server's log shows this computer's address, from a dial that the fence checked
  Failure:   The server's log shows this computer's address in step 2 and the proxy log is empty: the HTTP row dialled around the proxy that applies to plain HTTP, because the host took the answer for https:// as the answer for both
  Evidence:  The two logs, with the browser's address bar after step 1
  Status:    open
````

````
PT-FX-14-2  What the Swarm node sends matches its row in the inventory, and a site's Swarm read is among it
  Added:     2026-10-27, FX-14, branch wip/int-FX-14
  Check:     Opening a bzz:// address makes the Swarm node ask its peers for chunks of that reference and nothing else leaves for Swarm, and with web3.swarmNode off nothing is asked
  Why here:  The inventory row is prose; only a capture of a real node shows that the destinations and the moment match what the row says, and that the switch stops them
  Setup:     An ordinary build with web3.swarmNode on (the default), on a network where you can capture traffic on this computer. A published Swarm reference of a small site
  Steps:     1. Start a capture. Open bzz://<reference> in a tab. 2. Stop the capture and list the destinations. 3. Turn the Swarm switch off in Available networks, capture again, and open the address
  Expected:  Step 2: connections to Swarm peers, started after the address was opened, and none to a public gateway; the row 21 of docs/privacy/outbound-requests.md names these. Step 3: no connection to a peer and the page says Swarm is switched off
  Failure:   Connections to a host the row does not name (a gateway, a telemetry host) mean the row is incomplete or the node leaks. Connections in step 3 mean the switch does not stop the node
  Evidence:  The two destination lists
  Status:    open
````

### FX-15 Bytes no check covered never install, never register a service worker, and never outlive the choice of a checked source

````
PT-FX-15-1  A service worker an earlier build registered from an unchecked server is gone once the person chooses another source
  Added:     2026-10-27, FX-15, branch wip/int-FX-15
  Check:     In a profile that already holds a service worker registered by a page loaded from a content.https record, choosing Orivon's IPFS node for the name takes the worker off and the next load comes from IPFS
  Why here:  The e2e spec registers its worker under a checked source, since this build refuses a worker script from an unchecked one; only a profile written by a build without that refusal holds the other kind
  Setup:     A profile from the build before this change, with a name that has a content.https record and an IPFS contenthash, loaded once from the https row so its page registered a worker that answers every navigation from its own cache; then this build started on that profile
  Steps:     1. Open the name: the worker still answers. 2. Open the site info, Where this site loads from, choose Orivon's IPFS node. 3. Open a second tab on the name before step 2 and keep it open
  Expected:  Both tabs reload and show the IPFS page, the site info reads the IPFS node as the source, and DevTools Application, Service workers lists none for the origin
  Failure:   A tab still showing the server's page, or a worker still listed: the clear missed that session (a tunnel profile's session is the likely one)
  Evidence:  The Application, Service workers panel before and after, and the site info
  Status:    open

PT-FX-15-2  A page holding slow reads from a record server does not stop another name on the same server from loading
  Added:     2026-10-27, FX-15, branch wip/int-FX-15
  Check:     While one tab holds eight slow streams from a server a name's record names, a second name whose record names the same server still loads
  Why here:  The unit test shares a loopback fixture between two fetches; the real shared servers (a gateway-style host many names point at), Chromium's own per-host limit and the record source's 30 s deadline together are what a person meets
  Setup:     A test build with two .eth names whose content.https records name one slow local server, a page of the first name that opens eight fetches of a large file and reads a chunk every 20 s
  Steps:     1. Open the first name and let its page start the reads. 2. In a second tab open the second name
  Expected:  The second name loads within a few seconds
  Failure:   The second tab ends in "did not answer in time" after about 30 s: the record fetch still shares a pool with the first page's streams
  Evidence:  The second tab's load time and the local server's connection count
  Status:    open
````

### FX-13 A page cannot fan out tabs without bound once new windows are refused

````
PT-FX-13-1  A page that replicates itself into every window and tab it opens stops at the bound, the log says so once, and the person's tabs still open
  Added:     2026-10-27, FX-13, branch wip/int-FX-13
  Check:     A page that shift-clicks a link to itself every 250 ms, in a profile where its site may open pop-ups, ends with about 20 tabs and windows it opened and 100 at most across all sites, and the + button and a middle click open tabs past that
  Why here:  The unit tests drive the open handler with fake windows; only a real run shows that the renderers stop being made, that the machine stays responsive, and that the page's own copies in the new tabs keep being refused without filling the log
  Setup:     A test build on the machine the owner uses, not the CI runner. Settings: pop-ups allowed for the fixture site. A fixture page on a loopback origin that dispatches a synthetic shift-click on a link to its own address every 250 ms and never stops. A second fixture page with a plain link. The task manager (orivon://task-manager) open in a window of its own
  Steps:     1. Open the replicating page from the address bar and wait 30 seconds. 2. Count the tabs and windows, and read the main log for the refusal line. 3. Wait another 30 seconds and count again. 4. Click the + button, load the second page in that tab and middle-click its link. 5. Close ten of the page's tabs and wait 10 seconds
  Expected:  Step 2: no more than 21 tabs and windows in all, some of them tabs of the first window, and exactly one log line beginning "refused a tab or window a page opened by itself". Step 3: the same count and still one line. Step 4: a tab for each, 23 in all. Step 5: the page opens new copies of itself until the count is back to what step 4 left, and the log gets a second line the next time it is refused
  Failure:   The count keeps growing in step 3: a tab or a window is not counted when it opens, or a destroyed tab is freed twice. A tab opened in step 4 is refused: the person's input is not read before the blocker spends it, or the + button reaches the page path. More than one log line before step 5: the line is not once per origin, and a flood fills the report's log
  Evidence:  The two counts, the log line, and the task manager showing the renderer count
  Status:    open
````

### FX-11 The Web3sites page and the load-order table cannot be spoofed by a site's name or version, and say truly what the IPFS node reveals

````
PT-FX-11-1  A site kept offline at a version the manifest check now refuses is not served from its pin and says why
  Added:     2026-10-27, FX-11, branch wip/int-FX-11
  Check:     A bundle kept offline by an earlier build at a version whose build part is free text (for example "1+ · No permissions") stops being served from its pin after the upgrade, and the person is told rather than shown a blank page
  Why here:  The specs write a version the check refuses and read the refusal; only a real profile that holds such a pin from before shows what the person sees at the next visit, in Settings > Web3sites and in the site's own tab
  Setup:     A build from before this change and one from after it, sharing one profile folder. A Web3site published to the fixture gateway whose manifest version is "1+ · No permissions", kept offline with the earlier build and visited once so its permission is granted
  Steps:     1. Quit the earlier build. 2. Start the later build on the same profile. 3. Open orivon://settings/apps. 4. Open the site's address. 5. Open orivon://settings/apps again
  Expected:  The site is still listed, its summary reads the permission count first and no version text from the site. Opening its address does not serve the kept copy: the page loads as an ordinary website or is refused with a sentence, and a visit does not loop between reinstalling and refusing
  Failure:   A blank tab or a request denied with no sentence means the refusal has no wording yet. A row that shows "No permissions" first means the count is not leading. A site still served from the pin means the pinned manifest is read without the stricter check
  Evidence:  A screenshot of the row, of the tab and the main log lines for the site
  Status:    open
````

### FX-19 The IPFS node with add and pin, rebuilt on the node's current public source

````
PT-FX-19-1  The rebuilt node looks up peers' names over TCP to 1.1.1.1 and 1.0.0.1 on port 53 on Windows and macOS
  Added:     2026-10-27, FX-19, branch wip/int-FX-19
  Check:     While the node with add and pin runs and an ipfs:// address loads, the node's process holds no UDP socket, and its port-53 connections are TCP to 1.1.1.1 and 1.0.0.1 only
  Why here:  e2e-local-node-direct samples the node's sockets with ss on Linux only; Windows and macOS have no sampler in the specs
  Setup:     Windows (netstat -ano, or Resource Monitor) and macOS (lsof -nP -i) with a test build of this branch with the node's files from the manifest; a fresh profile; the network up
  Steps:     1. Launch through the system's headless launcher and open ipfs://bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m. 2. Get the node's process id from app.getAppMetrics(), the entry whose serviceName is 'Orivon IPFS node' (every utility process shows the same command line). 3. Every second for 60 seconds list that process id's UDP and TCP sockets. 4. Quit Orivon
  Expected:  No UDP socket for the node's process id in any sample. TCP connections to peers and, when a peer was reached by a /dns or /dnsaddr name, short TCP connections to 1.1.1.1:53 or 1.0.0.1:53 and to no other port-53 address
  Failure:   A UDP socket means the node resolves or dials over datagrams again, and the egress rules (docs/architecture/egress.md) no longer describe it. A connection to port 53 of this computer's own resolver means the node uses the system resolver
  Evidence:  The kept socket lines and the process id
  Status:    open

PT-FX-19-2  The rebuilt node starts, answers /health with add and pin, and keeps a file across a restart on Windows and macOS
  Added:     2026-10-27, FX-19, branch wip/int-FX-19
  Check:     The node folder pinned in resources/ipfs-node/ipfs-node.json runs as a utility process on Windows and on macOS: /health answers with add and pin in x-orivon-node-features, and a 2 MB file added through POST /orivon/add and pinned reads back from the node's own store after a restart
  Why here:  The files are WebAssembly run by the host's JSPI bridge, whose behaviour differs by system; CI cannot run this branch's node on those systems, and the branch is not pushed
  Setup:     A Windows computer and a macOS computer with this branch checked out, npm install run, and the node's files in resources/ipfs-node (copy the rebuilt folder, or set ORIVON_IPFS_NODE_DIR)
  Steps:     1. On each system run ORIVON_IPFS_NODE_LIVE=1 npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-ipfs-node-live.test.ts through the system's headless launcher. 2. Read the four results
  Expected:  All four tests pass on both systems; the add, pin and read-back test needs no network
  Failure:   The node never answers /health: the component does not instantiate on that system; read the utility process log. A missing pin after the restart: the store or its lock directory behaves differently there
  Evidence:  The vitest output of each system
  Status:    open

PT-FX-19-3  A clean checkout fetches the pinned folder by its CID and every file matches the manifest
  Added:     2026-10-27, FX-19, branch wip/int-FX-19
  Check:     Once the folder is published at the CID in resources/ipfs-node/ipfs-node.json, node scripts/fetch-local-nodes.mjs --required in a clean checkout downloads seven files from the gateways and each matches its size and sha256
  Why here:  The CID was computed with ipfs add --only-hash and nothing was published from this machine, so only the published folder shows that the CID, the chunker and the files agree
  Setup:     The folder published and pinned under the owner's release call; a clean checkout with no resources/ipfs-node files; the network up
  Steps:     1. Delete resources/ipfs-node/ipfs-node.js and the four ipfs-node.core*.wasm files and the two LICENSE files. 2. Run node scripts/fetch-local-nodes.mjs --required. 3. List the folder
  Expected:  The command exits 0 and the folder holds the seven files with the sizes and hashes of the manifest
  Failure:   A not-found from every gateway: the folder is not pinned where the gateways look. A size or hash mismatch with a found folder: the manifest and the published folder differ, usually a folder added with other chunker settings or from another build
  Evidence:  The command's output
  Status:    open
````

### FX-20 One Web3site's code reads cannot starve another's: a per-partition share of the local node's block fetches

````
PT-FX-20-1  A site with sixteen reads of CIDs nobody serves does not keep another site's read waiting
  Added:     2026-10-27, FX-20, branch wip/int-FX-20
  Check:     While one page holding the IPFS read grant has sixteen reads of CIDs no peer serves open, a second page's read of content the node holds is answered within a few seconds, and the first page's own reads still end with an answer
  Why here:  The unit and host tests stand in for the node with a request that never answers; only the shipped node shows how long its lookups for CIDs nobody serves really hold a request, and whether the third of its request slots one page may hold (four of twelve) is enough for an ordinary read to run beside them
  Setup:     An ordinary build with the IPFS node ready and IPFS read from the node. Two test pages on different loopback origins, each holding the IPFS_0_1 read group. Sixteen raw CIDs of random bytes no peer has (sha2-256, codec 0x55), and a CID of content the node holds (added by the second page with the store group, or already in the node's store)
  Steps:     1. From the first page call get on the sixteen CIDs without waiting for any of them. 2. One second later, from the second page, call get on the held CID and time it. 3. Repeat step 2 every 5 seconds while the first page's calls are open, about a minute. 4. Read how each of the first page's calls ended
  Expected:  Every read of step 2 and 3 is ok in under 3 seconds. Step 4: each of the first page's calls ends unavailable (a lookup that finds nothing ends in 25 to 93 s, and the host asks again within about two minutes), none ok
  Failure:   A read of step 2 or 3 takes about 45 s or ends unavailable: the second page's fetch waited for a slot the first page's lookups held, so the partition does not reach the pool's share (`LOCAL_NODE_PARTITION_CONCURRENCY`, `partition-slots.ts`) or the node lets four hung lookups slow every other request
  Evidence:  The timings of the second page's reads and the node's request log, which shows at most four open requests carrying the first page's partition key at a time
  Status:    open
````

### S1-14b Missing-provider sheet, after Allow and never delaying the answer

````
PT-S1-14b-1  In a real private window the sheet says integrations cannot be added and offers no search
  Added:     2026-10-27, S1-14b, branch wip/int-S1-14b
  Check:     A site allowed a standard nothing provides, in a private window, is answered null and then shown a notice with the words "Integrations cannot be added in a private window.", with no Explore entry anywhere
  Why here:  The e2e launcher cannot start the separate private process a private window is; the unit tests build the question from a flag and the visual spec draws it through the test hook, so only a real private window shows the sheet reaching a real tab
  Setup:     A test build. A fixture Web3site on a loopback origin whose page calls orivon.use(['BTC_NET_0_1']) on a button. Start the browser with the new-private-window launch switch
  Steps:     1. In the private window open the fixture site. 2. Press its button and answer Allow on this site. 3. Read what the page printed. 4. Read the panel that follows. 5. Press OK
  Expected:  The page prints [null] without waiting for step 4. The panel's heading reads "<site> needs Bitcoin network (BTC_NET_0_1). Your browser has none yet." with the line "Integrations cannot be added in a private window." under it, one button OK, no radio rows. No new tab opens
  Failure:   A radio row "Look for one in Explore" means the private flag did not reach the sheet. No panel at all means the sheet was dropped with the asking tab (check the tab did not navigate). The page waiting on step 4 means the sheet runs before the answer is returned
  Evidence:  A screenshot of the panel and the page's printed value
  Status:    open

PT-S1-14b-2  The published Explore accepts the code in the address the sheet opens
  Added:     2026-10-27, S1-14b, branch wip/int-S1-14b
  Check:     The new tab "Look for one in Explore" opens, on the real explore.orivonstack.eth, shows its search view with the code in the search box and a result list or an empty-result message
  Why here:  The e2e proves the tab is sent to https://explore.orivonstack.eth/#/search?q=BTC_NET_0_1; the page itself needs the real ENS name, the IPFS route and the published Explore, which the e2e build does not reach. The parameter was checked against the source of Explore in the ports checkout, not against what is published
  Setup:     A normal profile with the light client and secure DNS on (ORIVON_ETH_LIGHT_CLIENT=on, ORIVON_SECURE_DNS=on) and network access
  Steps:     1. Open a fixture Web3site that calls orivon.use(['BTC_NET_0_1']), allow it. 2. In the sheet pick Look for one in Explore and press Continue. 3. Wait for the new tab to load
  Expected:  The new tab is in front, its address reads ipfs://explore.orivonstack.eth/#/search?q=BTC_NET_0_1, and Explore's search box holds BTC_NET_0_1 with its results (or its empty-result message) under it. The fixture site's tab is still open behind it
  Failure:   Explore's start page with an empty box means the published Explore does not read q from the hash (the template in the browser's Web3 search engines is wrong for it too). An error page means the name or the route failed, which is not this sheet
  Evidence:  A screenshot of the new tab and its address
  Status:    open

PT-S1-14b-3  A sheet for a tab the person has left waits for the tab and is shown when they come back
  Added:     2026-10-27, S1-14b, branch wip/int-S1-14b
  Check:     After Allow, switching to another tab before the sheet opens leaves the sheet waiting for its own tab, and it is drawn when the person returns to that tab; it is never drawn over the other tab
  Why here:  The e2e answers the sheet in the tab it was asked in; the wait for a background tab is the question panel's, and only a real switch shows it holds for a sheet that arrives after the answer
  Setup:     A test build and a fixture Web3site whose page calls orivon.use(['BTC_NET_0_1']) on a button, open in two tabs of the window: the site, and a second tab on any page
  Steps:     1. In the site's tab press the button and press Allow on this site. 2. At once press Ctrl+Tab to the second tab and wait three seconds. 3. Return to the site's tab
  Expected:  Step 2: no panel over the second tab. Step 3: the sheet for BTC_NET_0_1 appears in the site's tab. The page's printed value is [null] from step 1 on
  Failure:   A panel over the second tab names the wrong tab as its asker. No sheet on return means the wait for the tab ended it. A page still waiting means the sheet is held to the answer
  Evidence:  Screenshots of the second tab at step 2 and of the site's tab at step 3
  Status:    open
````

### FX-24 A private window hands an exclusive group back to its built-in only when the row the person had active was left out

```
PT-FX-24-1  A currency the person left with nothing active has no provider in a private window, and one whose active wallet stayed behind has the built-in
  Added:     2026-10-28, FX-24, branch wip/int-FX-24
  Check:     With the built-in wallet and an installed wallet for one currency, a private window has the built-in wallet active when the installed wallet was active and not allowed there, and has no active wallet when the person had switched the installed one to idle with the built-in idle too.
  Why here:  The unit tests build the private folder with the copier over temporary folders; only a real second launch reads the file the copier wrote and answers a call from a real page, and shows that the person's normal windows and the private window agree.
  Setup:     The e2e build; a profile with the built-in wallet and an installed wallet for BTC_0_1, a second currency with a built-in wallet and an installed one, an https fixture page that calls each currency.
  Steps:     1. Make the installed wallet active for the first currency, its Allow in private windows switch off, and leave the second currency with both wallets idle. 2. Open a private window and call both currencies from the fixture page. 3. In a normal window call both currencies. 4. Turn the first installed wallet's switch on, open a new private window and call the first currency again.
  Expected:  Step 2: the first currency is answered by the built-in wallet, the second has no provider. Step 3: the first is answered by the installed wallet, the second has no provider. Step 4: the installed wallet answers.
  Failure:   The second currency is answered by the built-in in step 2 (the private window does more than the person chose), or the first has no provider in step 2 (the group was not handed back).
  Evidence:  The provider that answered each call in each step
  Status:    open
```
### FX-22 A Worker an extension's content script starts on a code-grant site is never handed orivon, nor counted as the site's page code

````
PT-FX-22-1  A real extension's Worker on a site that holds a code grant finds no orivon, on each operating system
  Added:     2026-10-28, FX-22, branch wip/int-FX-22
  Check:     A Worker started from an extension's content script on a Web3site that holds a code grant has no `orivon` in its scope and cannot ask for a handle, from a `blob:` address and from a `data:` address
  Why here:  The e2e spec measures one fixture extension on one system (Linux, Electron 44); how a worker is attributed to an origin and which scripts a worker's scope receives can differ on Windows and macOS, and a real extension builds its worker in its own ways
  Setup:     A Web3site whose own script calls orivon.use(['WEB3_SCORE_0_1']) on a button press; press it, answer Allow on this site, then reload; an installed extension that runs a content script on the site (its context appears in the console's context list)
  Steps:     1. Open the page's developer tools and pick the extension's context in the console's context list. 2. Run `new Worker(URL.createObjectURL(new Blob(['postMessage(typeof orivon)'], { type: 'text/javascript' }))).onmessage = (e) => console.log('blob', e.data)`. 3. Run `new Worker('data:text/javascript,postMessage(typeof orivon)').onmessage = (e) => console.log('data', e.data)`. 4. Watch the tab for a question
  Expected:  Both lines print undefined and no question opens
  Failure:   A line that prints object or function means a Worker the extension starts is handed orivon, so an extension reaches the site's code grants without its own: stop and read the file the Worker's scope was built from. A line that never prints means the policy stopped the Worker (the owner's decision keeps these workers running)
  Evidence:  The two console lines and a screenshot of the tab with no question
  Status:    open
````

### FX-23 Delete in Web3sites forgets what a site kept on the IPFS node in every profile, not only outside one

````
PT-FX-23-1  A site that pinned files inside a tunnel's profile leaves none in the real node after Delete, and keeps the pins of a site that was not deleted
  Added:     2026-10-27, FX-23, branch wip/int-FX-23
  Check:     After Delete of a site that pinned in a SOCKS5 tunnel's profile, the real node lists no pin for that site's partition in the profile and none outside it, and the pins of a second site in the same profile are all still there
  Why here:  The unit tests and the end-to-end spec use a node that answers from a table keyed by the partition header; only the shipped node shows that its DELETE /orivon/pin/<cid> lets go of a pin listed under a profile's key, and that its own pin count falls
  Setup:     The rebuilt IPFS node that advertises add,pin in x-orivon-node-features. Two test pages on http origins that resolve to this computer (a host resolver rule), each granted the IPFS_0_1 store group and remembered. A SOCKS5 proxy the build can use (a local one will do). Settings: Use tunnel to run network nodes off
  Steps:     1. For each page, with the proxy tunnel turned on for it in the site info popover, add 40 different random strings and pin each; list pins: 40 each. 2. Turn the tunnel off for the first page and pin 5 more strings: list pins: 5. 3. Close both tabs. 4. In Settings, Web3sites, open the first page's row and press Delete twice. 5. Read the node's own pin count (its status page or database) and the second page's list of pins after opening it again in the tunnel
  Expected:  The row's notice reads "Deleted ...: its files, browser storage, permissions and offline copy." The node's pin count has fallen by 45 and holds the second page's 40 pins; the second page lists 40
  Failure:   A count short of 45 by 40: the pins kept inside the profile were not let go of (the log names "files kept through IPFS"); the second page lists fewer than 40: a forget reached a partition that is not the deleted site's
  Evidence:  The node's pin count before step 4 and after step 5, and the second page's list as text
  Status:    open

PT-FX-23-2  Remove its separate storage in Settings, Sites lets go of the pins the site kept in that profile and leaves those it kept outside it
  Added:     2026-10-27, FX-23, branch wip/int-FX-23
  Check:     Removing the separate storage a site has in a tunnel's profile leaves the node with no pin under that profile's key for the site and every pin it kept outside the profile
  Why here:  The unit tests give the removal a world that records its calls; only a real tab in a real profile session, the real node and the Settings button show the three agree about which partition is meant
  Setup:     As PT-FX-23-1 with one page. The page has pinned 10 strings outside the tunnel and 10 inside the proxy's profile, and its tabs are closed
  Steps:     1. In Settings, Sites, find the page's row, which lists the proxy profile, and press Remove its separate storage. 2. Open the page without the tunnel and list pins. 3. Turn the tunnel on for it again and list pins. 4. Stop the node, press Remove its separate storage again on a page that still has storage in a profile, and read the row
  Expected:  Step 2 lists 10; step 3 lists none. In step 4 the row stays listed and says its storage could not be removed
  Failure:   Step 2 lists none: the removal reached the partition outside the profile. Step 3 lists 10: the pins in the profile were not let go of. Step 4 removes the row though the node was not reached: the failure was swallowed
  Evidence:  The three lists as text and a screenshot of the row after step 4
  Status:    open
````

### FX-19b The IPFS node with add and pin, rebuilt on the node's source that fetches through a circuit relay

````
PT-FX-19b-1  A page loads content whose only provider is behind a relay, through the shipped node, on Windows and macOS
  Added:     2026-10-28, FX-19b, branch wip/int-FX-19b
  Check:     With the node folder pinned in resources/ipfs-node/ipfs-node.json running, an ipfs:// address whose only provider record carries a /p2p-circuit address loads, and the node's process holds a TCP connection to that relay
  Why here:  The node's native tests fetch a block through a relay on loopback; no spec runs the shipped WebAssembly node against a public relay, and Windows and macOS differ in how the host opens the node's sockets
  Setup:     A relay you run on a public address: Kubo with Swarm.RelayService.Enabled true and Swarm.RelayService.ConnectionDataLimit and ConnectionDurationLimit raised well past the file (for example 1 GiB and 1h), because a public relay's defaults end a relayed connection after 128 KiB or 2 minutes. A Kubo node on a computer behind a router that refuses incoming connections, with Swarm.RelayClient.Enabled true, Swarm.RelayClient.StaticRelays set to that relay and Routing.Type auto, so that it holds a reservation on it; a file of 1 MB added there and provided (ipfs routing provide <cid>), with ipfs id showing a /p2p-circuit address. A Windows computer and a macOS computer with a test build of this branch and the node's files from the manifest; a fresh profile on each, not on that router's network; netstat -ano (Windows) or lsof -nP -i (macOS)
  Steps:     1. Launch through the system's headless launcher and open ipfs://<the file's CID>. 2. Get the node's process id from app.getAppMetrics(), the entry whose serviceName is 'Orivon IPFS node'. 3. While the page loads and once it has loaded, list that process id's TCP sockets. 4. Quit Orivon
  Expected:  The page shows the 1 MB file within about a minute. The node's process held a TCP connection to the relay's address (the host in the /p2p-circuit address) and no UDP socket
  Failure:   A page that never loads while the same address loads from a public gateway: the node did not dial the relay; read the node's log for a circuit address it rejected. A transfer that stops after about 128 KiB means the relay is limited, not that the node failed. A UDP socket means the node dials over datagrams, and the egress rules (docs/architecture/egress.md) no longer describe it
  Evidence:  The kept socket lines, the node's process id and a screenshot of the loaded page
  Status:    open

PT-FX-19b-2  A provider record whose relay does not answer delays no load
  Added:     2026-10-28, FX-19b, branch wip/int-FX-19b
  Check:     When a provider's record names a relay that is down besides a direct address, the page loads from the direct address in about the time it takes without the relay, because circuit addresses rank after every direct one
  Why here:  The native tests prove the ranking and the refusal of an unusable circuit address; how long a relay that never answers holds a real lookup depends on the network and on the system's TCP connect timeout
  Setup:     A Kubo node with a public address that holds a file of 1 MB and provides it. On that node set Addresses.AppendAnnounce to a circuit address through a public IP you control that silently drops SYNs, for example a VM whose firewall DROPs tcp/4001: /ip4/<that IP>/tcp/4001/p2p/<any peer id>/p2p-circuit. The DHT and both lookup services then return the dead relay next to the direct address (a reserved range such as 192.0.2.1 is refused at once and measures nothing). A test build of this branch on Windows and on macOS with the node's files from the manifest; a fresh profile
  Steps:     1. Open ipfs://<the file's CID> and time the load. 2. Clear the site's data and repeat three times. 3. Remove AppendAnnounce, restart the node and provide the file again, then time three more loads
  Expected:  The loads of step 1 and 2 take no more than a few seconds longer than those of step 3
  Failure:   Every load of step 1 and 2 waits tens of seconds: the dial of the dead relay is attempted before the direct address, or blocks it
  Evidence:  The six timings and the announced addresses (ipfs id)
  Status:    open
````

### FX-26 The IPFS node with add and pin, rebuilt on the node source that finds a relayed provider and walks wider

````
PT-FX-26-1  A file announced a moment ago, whose only provider is behind a relay, opens in seconds through the shipped node on Windows and macOS
  Added:     2026-10-28, FX-26, branch wip/int-FX-26
  Check:     With the node folder pinned in resources/ipfs-node/ipfs-node.json running, an ipfs:// address of a file that was announced less than a minute ago, and whose only provider record carries a /p2p-circuit address, loads within about 30 seconds
  Why here:  The node's native tests find a provider on loopback; how long a fresh announcement takes to reach a node on a home network depends on the public DHT and on a relay, and Windows and macOS differ in how the host opens the node's sockets
  Setup:     The relay and the Kubo node of PT-FX-19b-1, with the relay limits raised and the Kubo node's ipfs id showing a /p2p-circuit address. Three files of 1 MB with random bytes, each added on the Kubo node and provided (ipfs routing provide <cid>) one after the other, just before it is opened. A Windows computer and a macOS computer with a test build of this branch and the node's files from the manifest; a fresh profile on each, not on the Kubo node's network
  Steps:     1. Launch through the system's headless launcher. 2. Provide the first file, then at once open ipfs://<its CID> and time the load. 3. Clear the site's data, provide the second file, open it and time the load. 4. Repeat with the third file. 5. Quit Orivon
  Expected:  Each of the three files shows within about 30 seconds (2 to 7 seconds on GitHub's runners), and none takes minutes
  Failure:   A load that takes minutes, or never ends while the same address loads from a public gateway: the lookup returned the provider without its relay address and dropped it, so the node is not the build this manifest names. Read the node's log for the lookup it walked
  Evidence:  The three timings, the provider addresses ipfs routing findprovs prints for each CID, and a screenshot of one loaded page
  Status:    open

PT-FX-26-2  The wider walk of a lookup that finds no provider stays inside the host's socket limit and leaves Orivon responsive on Windows and macOS
  Added:     2026-10-28, FX-26, branch wip/int-FX-26
  Check:     While the node walks the network for a CID nobody provides, its process holds at most 300 sockets (the limit the host sets for it), no UDP socket, and the browser answers clicks and tab switches meanwhile
  Why here:  The walk asks 10 peers at a time and holds up to 64 connections and 32 dials for each lookup (the earlier build: 3, 16 and 8); the 300-socket limit and the cost of that many sockets differ by system and are not measured by a spec on Windows or macOS
  Setup:     A Windows computer (netstat -ano) and a macOS computer (lsof -nP -i) with a test build of this branch and the node's files from the manifest; a fresh profile; the network up. A CID that no one provides: ipfs add --only-hash of 1 MB of random bytes
  Steps:     1. Launch through the system's headless launcher and open ipfs://<that CID> in three tabs at once. 2. Get the node's process id from app.getAppMetrics(), the entry whose serviceName is 'Orivon IPFS node'. 3. Every second for 60 seconds count that process id's TCP sockets and list its UDP sockets, and switch between the tabs twice. 4. Quit Orivon
  Expected:  The socket count never passes 300, there is no UDP socket in any sample, and every tab switch answers at once
  Failure:   A count above 300 means the host's limit no longer bounds the walks together. A stuck tab switch means the node's sockets starve the shell on that system. Either one sends the build back to a narrower walk
  Evidence:  The 60 samples (count and UDP lines) and the process id
  Status:    open

PT-FX-26-3  The rebuilt node still adds, pins and reads back after a restart on Windows and macOS
  Added:     2026-10-28, FX-26, branch wip/int-FX-26
  Check:     The node folder pinned in resources/ipfs-node/ipfs-node.json, now built on the source with the wider walk, answers /health with add and pin in x-orivon-node-features, and a 2 MB file added through POST /orivon/add and pinned reads back from the node's own store after a restart
  Why here:  PT-FX-19-2 ran this with the earlier build; the WebAssembly differs, and the host's JSPI bridge behaves differently on each system
  Setup:     A Windows computer and a macOS computer with this branch checked out, npm install run, and the node's files in resources/ipfs-node (copy the rebuilt folder, or set ORIVON_IPFS_NODE_DIR)
  Steps:     1. On each system run ORIVON_IPFS_NODE_LIVE=1 npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-ipfs-node-live.test.ts through the system's headless launcher. 2. Read the results
  Expected:  Every test passes on both systems; the add, pin and read-back test needs no network
  Failure:   The node never answers /health: the component does not instantiate on that system; read the utility process log. A missing pin after the restart: the store or its lock directory behaves differently there
  Evidence:  The vitest output of each system
  Status:    open
````

### FX-29 Every question that draws a connection line waits for the providers' rating first

````
PT-FX-29-1  The first visit's question for a code the site declares reads a provider's connection rating, named, on the first draw
  Added:     2026-10-28, FX-29, branch wip/int-FX-29
  Check:     When a site declares a code that an installed integration answers, the first visit's question draws the row's line as "Connection L1 · <provider>" the first time it opens, not "Connection not rated" until a later one
  Why here:  The unit tests give the question a rating that arrives when asked; whether a provider on a public host answers inside the wait the question allows (1.5 seconds), with the question in a real tab, is only seen on the network
  Setup:     The branch's build on a fresh profile. A Web3 Score provider on a public https host whose connection bucket rates the bundle hash of a real Web3site's integration at Level 1, installed and on. That integration installed from its Web3site. A test page whose manifest declares, in `standards`, the code the integration answers
  Steps:     1. Open the test page for the first time. 2. Read the row the question draws for that code
  Expected:  Step 2 reads "Answered by <the integration> (<where>) · Connection L1 · <provider>"
  Failure:   Step 2 reads "Connection not rated" while a second opening of the page reads a level: the question was drawn before the providers were asked
  Evidence:  A screenshot of the question, and the Network list of the report page after step 2 (one connection bucket per provider on)
  Status:    open
````

### FX-25 Two fetches of one Web3site's bundle never share a staging area, so one clearing it cannot delete the other's staged files

````
PT-FX-25-1  A Web3site opened twice while its first download runs is kept offline whole, on Windows and macOS
  Added:     2026-10-28, FX-25, branch wip/int-FX-25
  Check:     When a second tab asks for the same Web3site while the first visit's download is still staging files, the site is kept offline with every file byte-identical to the published one, and no staged file is left in its folder
  Why here:  The unit tests run the two fetches against a temporary folder on the machine that runs them; whether deleting one fetch's staged files can reach the other's depends on how the system removes a folder whose files are open or being scanned, which differs on Windows and macOS
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A Web3site of 40 files of about 1 MB each besides its manifest (which declares a capability, so the first visit asks), published to a gateway the build reaches (the fixture gateway of test/support/web3sites-kept-support.ts will do) and slowed to about 1 MB per second, for example with a throttling proxy in front of it. A file hash tool (sha256sum, shasum -a 256 or Get-FileHash)
  Steps:     1. Launch through the system's headless launcher and open ipfs://<the site's root> in one tab; the question appears. 2. Open the same address in a second tab; do not answer yet. 3. Answer Grant all in the first tab, and 5 seconds later reload the second tab. 4. Wait until Settings, Web3sites lists the site as kept offline, or 3 minutes. 5. Quit Orivon and list the site's folder in the profile (apps/<sha256 of the origin>/): its code/ and staging/ folders. 6. Hash every file under code/ and compare with the published files
  Expected:  Step 4 lists the site. Step 5 shows no staging/ folder, or an empty one. Step 6 shows 41 files (40 and the manifest), each equal to its published bytes. The log has no line naming a staging area that could not be cleared, and none with ENOTEMPTY
  Failure:   A site never listed, with a log line "the bundle for ... could not be written to local storage": a fetch lost its staged files to the other one. A staging/ folder that still holds folders: an area nobody ended; read the log for the install that did not reach its clear. A file whose hash differs: the other fetch's bytes were committed under this one's tree
  Evidence:  The log lines for the origin, the listing of staging/ and the hash comparison
  Status:    open
````

### FX-38 An installed component integration answers the codes it provides to a page, through the router

````
PT-FX-38-1  A page of a site calls a code that a component of its own site provides, on Windows and macOS, and a failure of the component reaches it as unavailable
  Added:     2026-10-29, FX-38, branch wip/int-FX-38
  Check:     A page of a Web3site that defines a code and offers a logic component that provides it gets a handle from orivon.use, calls a function on it and is answered by the component; a call the component fails rejects with unavailable
  Why here:  The end-to-end spec runs on Linux; whether a hidden host's Worker starts a WebAssembly component at the first call that arrives through the router, with the page's tab open, on Windows and macOS, is only seen there
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The site test/apps/integrations/component-logic/ served as a fixture .eth name (the spec test/integrations/e2e-component-integration.test.ts shows how), installed with the test build's install seam
  Steps:     1. Open the site in a tab and answer Grant all on the first visit; wait until the tab has reloaded as the app. 2. From the tab's page script call orivon.use for CALC_0_1@component-logic.eth and call add(2, 40) on the handle. 3. Call divide(1, 0) on the same handle. 4. End the integration's host with the seam and call add(20, 22) again
  Expected:  Step 2 answers 42. Step 3 rejects with unavailable. Step 4 answers 42 from a host started again by the call
  Failure:   A null handle in step 2: the router has no provider for the component's row. A call that never settles in step 2: the Worker did not start on this system. Step 4 answering unavailable: the host is not started by a call that finds none
  Evidence:  What the page recorded for each call, and the host's log lines for its start and exit
  Status:    open
````

### S10-01 The new tab is the built-in dashboard, and an integration dashboard can replace it

````
PT-S10-01-1  An integration dashboard survives session restore, on Windows and macOS, and a window that is restored opens Orivon's new tab when the dashboard cannot be shown
  Added:     2026-10-29, S10-01, branch wip/int-S10-01
  Check:     A dashboard the person chose is the page the first tab and each new tab open after the browser quits and starts again, with the list of installed integrations drawn from the browser; and when its files are missing at that start, the tab shows Orivon's new tab with the reason
  Why here:  The end-to-end spec restarts on Linux; whether the sealed session of the dashboard is ready before the first tab of a restored window asks for its page, and what a window restored from the previous session shows, differs by system and by how long the system takes to start the process
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The site test/apps/integrations/dashboard-fixture/ served as a fixture .eth name (the spec test/integrations/e2e-dashboard-replace.test.ts shows how), added with the test build's install seam
  Steps:     1. Open orivon://integrations/type/dashboard, choose the fixture dashboard in the list, press Use, and in the question press Use this dashboard twice, the second press soon after the first, as the question says. 2. Open a new tab and read the page's JSON. 3. Quit Orivon with the dashboard tab open and start it again on the same profile; look at the first tab and open a new one. 4. Quit, delete the pinned home.html under integrations/bundles/<sha256 of the origin>/, start again and open a new tab
  Expected:  Step 2 shows orivon as object, newTab as undefined and a list with Orivon's new tab and the fixture dashboard. Step 3 shows the fixture page in the first tab (or Orivon's new tab there, then the page in the new one) and never an empty tab. Step 4 shows Orivon's new tab with "Your dashboard (<site>) could not load. Showing Orivon's new tab." and the buttons Try again and Change
  Failure:   A blank first tab at step 3: the session was not ready when the tab asked, and nothing replaced the view when it was. A banner at step 3 with the files present: a load failure was kept across the start. No banner at step 4: the missing page was shown as a document
  Evidence:  The page's JSON at step 2, a screenshot of the first tab at step 3 and of the banner at step 4
  Status:    open
````

### S10-02 Widgets: pages of other Web3sites placed by the dashboard

````
PT-S10-02-1  Scroll sync on a long dashboard, on Windows and macOS
  Added:     2026-10-30, S10-02, branch wip/int-S10-02
  Check:     A widget placed inside a long page moves with the page while it scrolls by wheel, trackpad and scrollbar drag, stays cut at the top and bottom of the page's area, never draws over the address bar or the tab strip, leaves the window instead of showing as a strip once less of it is left than it declared it needs, and stays below the site info popover when one opens
  Why here:  The end-to-end spec scrolls with a script under a virtual display and reads the views' bounds; it cannot see a trailing or flickering widget, how the compositor orders a view that sits over a page that is repainting, or how a smooth scroll of a trackpad looks, and these differ by system
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The files of test/apps/integrations/widget-fixture/ served by two loopback servers (the spec test/integrations/e2e-widget-host.test.ts shows how), the widget site's two widgets added with the test build's widget hook, and the page long.html opened from the second server after its WIDGETS_0_1 question was answered with Allow on this site
  Steps:     1. Wait for a box with a border and the title Weather inside it, 300 by 200 and 400 pixels down the page (scroll until it shows if the window is short). 2. Scroll the page slowly with the wheel by a little more than 400 pixels, watching the box pass the top edge, then quickly to the bottom, then back to the top. 3. Do the same with the scrollbar dragged and, on a computer with a trackpad, with a two-finger scroll. 4. With the box half scrolled out under the top edge, open the site info popover from the key button. 5. Resize the window narrower than the box's right edge
  Expected:  The widget sits in the box at step 1. At steps 2 and 3 it follows the box, a frame behind at most, with no flicker; half of it shows at the top edge, it is out of the window rather than a strip once less than 80 of its 200 pixels are left (the Weather widget declares a minimum of 120 by 80), none of it shows once the box has gone, and it is back in the box at the top. At step 4 the popover is drawn over the widget. At step 5 the widget is cut at the right edge of the page and never outside it, and leaves the window if less than 120 pixels of its width are left
  Failure:   A widget that stays where it was while the page scrolls: the page's scroll report did not reach the browser, or the host's check did not run. A widget drawn over the address bar: the cut was taken from the wrong area. A popover drawn under the widget: the widget was put above it. A strip of the widget left at the top edge when the box has nearly gone: the part that remained was not measured against what the widget declared
  Evidence:  A screen recording of steps 2 and 3, and a screenshot of steps 4 and 5
  Status:    open
````

### S10-03 Widgets in Orivon's own new tab

````
PT-S10-03-1  Widgets follow the new tab when it scrolls, is zoomed and is resized, and its menu stays readable, on Windows and macOS
  Added:     2026-10-31, S10-03, branch wip/int-S10-03
  Check:     Widgets in the Widgets row of Orivon's new tab stay in their cells while the page scrolls by wheel, trackpad and scrollbar, when the page is zoomed with the browser's zoom keys and when the window is resized, never draw over the address bar or the tab strip, leave the window rather than show as a strip when the page cuts them under what they need, and the cell's menu opens along the header without being hidden behind a widget
  Why here:  The end-to-end spec reads the views' bounds under a virtual display at one zoom and one size; it cannot see a widget that trails or flickers while a page scrolls, how a view lines up with a cell at a zoom of a system's own scale (a display scaled to 125 percent or 200 percent), or how the compositor draws the menu over the header beside views
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The files of test/apps/integrations/widget-fixture/ served by a loopback server (the spec test/integrations/e2e-dashboard-widgets.test.ts shows how), its two widgets added with the test build's widget hook, a window about 1280 by 600 so the new tab scrolls, and a display scaled to more than 100 percent
  Steps:     1. Open a new tab and read the Widgets row under Featured. 2. Scroll the page by the wheel, by the scrollbar and, where there is a trackpad, with two fingers; watch the cells' edges. 3. Press the zoom-in key twice, scroll, then reset the zoom. 4. Make the window narrow, 600 pixels wide or less, then wide again. 5. Press the three dots of the first cell, press Move down, press the three dots of the cell that is now second, then press Remove
  Expected:  Step 1 shows two cells with the widget pages filling the part under their headers. At step 2 each page stays inside its cell, a frame behind at most, is cut at the top edge of the page area and never covers the tab strip or the address bar; under the edge a page is out of the window, its cell still shown, once less of it is left than it needs (80 of its 180 pixels for Weather, 48 for Clock). At step 3 the pages grow with their cells and stay in them. At step 4 the cells become one column and the pages follow. At step 5 the menu lies along the header with the page under it untouched, Move down swaps the two cells and their pages, and Remove closes the page and the cell
  Failure:   A page that stays still while the cell scrolls: the new tab's position report did not reach the browser. A page offset from its cell at a scaled display or a zoom: the zoom or the display scale was applied twice or not at all. A menu hidden behind a page: it opened over the place instead of along the header
  Evidence:  A screen recording of steps 2 and 3, and screenshots of steps 4 and 5
  Status:    open
````

### P2-12 The 'Load sites from' drag table (Integrations, under Loading)

````
PT-P2-12-1  Drag feel in Integrations > Loading
  Added:     2026-10-26, P2-12, branch wip/int-P2-12
  Check:     Moving the rows of the load order by the grip feels right with a mouse and a touchpad, and a keyboard move is spoken.
  Why here:  Feel (the threshold, where the drop line lands against the pointer, a touchpad) and a screen reader cannot be judged by a spec that only asserts where rows end up.
  Setup:     Run by a person on a real display, with a screen reader on for step 6. A profile with the load order at its default, Integrations open under Loading.
  Steps:     1. Press the grip of the HTTPS row and move less than 5 px: nothing starts. Move further: the row lifts with a shadow and the cursor shows a grab. 2. Move up over the list: a line shows the gap the row would land in, on the edge nearest the pointer. Release over the gap above Swarm: the row lands there and the order is saved at once. 3. Start another drag and press Escape: the row sets down where it was and nothing is saved. 4. Start a drag, then change a setting from another window (the Swarm switch in Settings, under Web3, in a second tab) and finish the drag: it is not broken by the change, and the page shows the change afterwards. 5. Repeat steps 1 and 2 with a touchpad. 6. Focus a grip and press Alt+Up and Alt+Down.
  Expected:  Every step behaves as written, with no jump when a drag starts. The grip keeps the keyboard after each Alt move, and a screen reader says, for example, "IPFS Public gateways moved to 3 of 6".
  Failure:   A line that lands a row away from the pointer, a row left lifted after Escape or a drop, a page that redraws under the pointer and drops the drag, a grip that loses focus after Alt+Up, or a move nobody hears means the table fails people who move it.
  Evidence:  A short screen capture of steps 2 to 4, and the screen reader's output for step 6.
  Status:    open
````
### FX-42 A network node packaged as a component passes its tests at install, then runs

````
PT-FX-42-1  A component node is tested in its own host before the question and added only when it passes, on Windows and macOS
  Added:     2026-10-29, FX-42, branch wip/int-FX-42
  Check:     Adding a site that offers a network node as a WebAssembly component starts the component's host and Worker with no network, runs the tests of its code against the standard the site defines, shows how many passed, and leaves nothing when the component answers other than the standard says
  Why here:  The end-to-end spec runs on Linux; whether the hidden host's Worker starts a WebAssembly component over just-pinned files and is ended with its storage cleared, on the file systems and process model of Windows and macOS, is only seen there
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The site test/apps/integrations/component-node/ served as the fixture name component-logic.eth, once as it is and once with wrong answers in its standard (test/integrations/e2e-third-party-component-node.test.ts shows how), each in a fresh profile, and a way to start an install, as that spec does
  Steps:     1. Start the install of the site as it is and read the question: it should show Checked: 3 tests passed. 2. Press Add to browser. 3. From a page of another site holding the compute group of CALC_0_1@component-logic.eth, call add(2, 40) through orivon.use. 4. In a fresh profile, start the install of the site with wrong answers. 5. List the processes of the build and the folders of the profile's integrations/bundles after step 4
  Expected:  Step 1 shows the question with 3 tests passed. Step 3 answers 42. Step 4 asks nothing and refuses with: Calculator node did not pass the tests for CALC_0_1@component-logic.eth: 2 of 3 failed. Step 5 shows no host process of the site and no pin or staging folder for it
  Failure:   A question that never appears in step 1: the component's host did not start on this system; read the log for the host. A host process left in step 5: the test host was not ended. A pin folder left: the early pin was not released
  Evidence:  The text of the question and of the refusal, the process list and the folder listing
  Status:    open
````

### FX-39 A component integration's relayed call brings the provider's answer back, and the consent words name a component host in plain words

````
PT-FX-39-1  A component that holds no keys returns the text a page of its own site answered, and the first visit's question names the component's host in plain words, on Windows and macOS
  Added:     2026-10-29, FX-39, branch wip/int-FX-39
  Check:     A logic component declared as a network node, which uses a code that a hidden page of the same site provides, returns the text that page answered to a call of its own; a text the page refuses reaches the caller as unavailable; the first visit's question and the site's Uses page say "a hidden program of <the site's name>" for the component
  Why here:  The end-to-end spec runs on Linux; the call crosses two hidden hosts (the component's Worker and the page's document) and whether both start and answer in order on Windows and macOS, and whether the words fit their rows at those systems' fonts, is only seen there
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. The site test/apps/integrations/component-logic/ built with echo: true (the spec test/integrations/e2e-component-integration.test.ts shows how), served as a fixture .eth name and installed with the install seam in two steps: first the ids calc-standard, echo-standard and relay-standard, then calc, echo and relay; then start the Relay integration's host with the seam's start
  Steps:     1. With the test build's seam call the relay function of the Relay integration, asking ECHO_0_1@component-logic.eth for echo with the text "héllo". 2. Call it again with the text "refuse". 3. Open the site in a tab for the first time and read the dim line under the row of CALC_0_1@component-logic.eth in the question. 4. Answer Grant all, call add from the page, then open the key button and the Uses row
  Expected:  Step 1 answers "echo:héllo". Step 2 fails with unavailable. Step 3 reads "Answered by Calculator (a hidden program of component-logic.eth)" followed by the connection rating, whole inside the card. Step 4 lists the same words as the provider of the row, inside its row
  Failure:   Step 1 answering unavailable: the component did not accept the page's text answer, or the router found no provider for the echo code. Step 3 or 4 naming "code of" or "run sealed": the words of an older build. An install refused as "Orivon does not know what it reaches": the standards were not installed first
  Evidence:  The answers of steps 1 and 2, and a screenshot of the question and of the Uses page
  Status:    open
````
### FX-34 The site info popover shows its whole main page and stops at the window's lower edge

````
PT-FX-34-1  The main page of a Web3site's site info popover is whole in a tall window and scrolls inside a short one, on Windows and macOS
  Added:     2026-10-29, FX-34, branch wip/int-FX-34
  Check:     The site info popover opened on a Web3site served by a verifier shows every row of its main page, Site settings last, with no scrollbar and no empty band under it when the window is tall enough, and when the window is too short the popover ends 8 px above the window's lower edge and scrolls its rows
  Why here:  The unit tests size the popover from numbers; the page's real height depends on the system's font and on the scrollbars, and only a real window of each system shows whether the last row is whole or cut and whether the popover stays inside the window
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A name mapped to a site served by the fixture IPFS node of the visual QA (test/qa/e2e-qa-visual-loading.test.ts), opened in a window about 1280 by 800
  Steps:     1. Open the name and press the key button in the address pill. 2. Look at the last row. 3. Make the window 420 px tall and press the key button again. 4. Scroll the popover with the wheel
  Expected:  Step 2 shows Certificate, Permissions, Cookies and site data and Site settings whole, the popover's lower edge just under Site settings and no scrollbar. Step 3 shows the popover ending above the window's lower edge with its scrollbar, and step 4 reaches Site settings
  Failure:   A last row cut by the popover's lower edge while the window is empty under it, a popover that runs past the window's lower edge, or a scroll that cannot reach the last row
  Evidence:  A screenshot of each window size on each system
  Status:    open
````

### FX-37 A Web3site's Delete forgets the Swarm chunks the verifier host kept for it

````
PT-FX-37-1  Delete of a site read from Swarm leaves none of its chunks in the verifier's file and keeps another site's
  Added:     2026-10-29, FX-37, branch wip/int-FX-37
  Check:     After Delete of a Swarm site while the verifier host runs, the rows of the chunk file fall by exactly the chunks that site had fetched, and a second Swarm site read the same way keeps all of its own
  Why here:  The end-to-end spec reads two small fixture sites on a fresh profile; only a profile with real Swarm content, a real node and a file that has been in use for days shows the delete at a realistic size, with the host's file open beside the browser's other work
  Setup:     A test build of this branch, a fresh profile, and two Swarm sites of about 50 chunks each at different references (the fixture Swarm gateway of test/apps/swarm-gateway will do), opened by their bzz:// address. A tool that reads SQLite (the sqlite3 command) and a copy of the profile's verifier/swarm-chunks-*.db taken with the browser closed or the host idle
  Steps:     1. Open each site once and wait a minute. 2. Close both tabs, and read the number of rows of the table chunk in a copy of the file (n). 3. In Settings, Web3sites, open the first site's row and press Delete twice, within ten minutes of step 1 so the host still runs. 4. Read the log for a line naming the chunk store, then take a copy of the file again and read the rows of chunk and of age. 5. Open the second site and check from the log that its chunks were read from the file
  Expected:  The row count falls by the number of chunks the first site had fetched (read it from a run that fetched only that site) and chunk and age hold the same number of rows. The second site opens with its chunks read from the file, none fetched again
  Failure:   The count is unchanged after the host ran: the request did not reach the host, or its key is not the one the page's chunks are stored under; the log names a failure to delete the Swarm chunks. The second site fetches its chunks again: a key reached more than the first site
  Evidence:  The two row counts of chunk and of age, the log lines from step 4 and step 5
  Status:    open

PT-FX-37-2  Delete while the verifier host sleeps leaves the rows until the host next starts, then deletes them, and a site that was never read from Swarm starts nothing
  Added:     2026-10-29, FX-37, branch wip/int-FX-37
  Check:     A Delete made more than ten minutes after the last verified page leaves the chunk file as it was and starts no host; the next verified page the person opens starts the host, and within seconds the rows of the deleted site are gone
  Why here:  The unit tests give the delivery a host that listens or does not at the test's choice; only the real sleep of the host and its real start show that the queue on disk survives the host's exit, is read by the next process and is handed over as it listens
  Setup:     As PT-FX-37-1 with a third page, an ordinary web page that never touched Swarm, in the same profile
  Steps:     1. Open the first Swarm site, wait a minute, close its tab, and leave the browser idle for eleven minutes (the host sleeps; the status page says it does). 2. In Settings, Web3sites, Delete the third page, and read whether the host started. 3. Delete the first Swarm site and read it again, then copy the file and count the rows of chunk. 4. Quit and start the browser again. 5. Open any ipfs:// address, wait ten seconds, copy the file and count the rows of chunk
  Expected:  The host stays asleep through steps 2 and 3, and the count in step 3 is unchanged. After step 5 the count has fallen by the first site's chunks. verifier/code-partitions.json holds no site's name at any step
  Failure:   The host started at step 2 or 3: Delete woke it. The count is unchanged after step 5: the queue was lost at the quit or never handed over. The file names a site: the keys were written in clear
  Evidence:  The status page after step 1 and step 3, the three row counts and the contents of the file's "chunks" list (keys only)
  Status:    open
````

### S4-09a Third-party data sources: the gather protocol, and the install gate lifted for a source that runs as a page

````
PT-S4-09a-1  A real Arweave source integration loads a known arw site; the site info names the source and arw:<id>
  Added:     2026-10-29, S4-09a, branch wip/int-S4-09a
  Check:     With a real data-gathering integration for Arweave records installed from a public https site, a name whose only record is an `ar://` transaction of a known site loads that site through the integration, and the site info names the integration as the source, while the page is assessed under the identity `arw:<transaction id>` the source reported
  Why here:  The e2e spec serves the transaction from a store on loopback and the source is a fixture page; only a real source integration reading a real Arweave gateway shows that its identity answer, its ranges and its type guesses hold for content nobody wrote for the test
  Setup:     The branch's build on a fresh profile, with a network. A public https site that offers a data-gathering integration for `arw` records whose entry is a page implementing the gather group of `DATA_GATHERING_0_1` over a public Arweave gateway; a `.eth` name (or a developer fixture name, `ORIVON_TEST_ETH_FIXTURES`) whose `content.arw` record is the `ar://` transaction id of a static site whose files are all in that one transaction's manifest; `ORIVON_TEST_INTEGRATION_LOOPBACK` is not set
  Steps:     1. Open the site that offers the integration and add it (Add to browser). 2. In Settings under Web3, Load sites from, read that the source's row is On. 3. Open the name. 4. Open the site info and read the Loaded from block. 5. Open a folder of the site with no index file, and a path the site does not have
  Expected:  Step 3 shows the site's own page with its stylesheet and images, at the name's own origin. Step 4 reads the integration's name after "Loaded from", and the Record line names the name's `content.arw` record (or the owner's own record). The Web3 Score request in the report page's Network list asks for the bucket of `arw:<transaction id>`. Step 5 reads the source's own not-found answer as a not-found page, not a blank one
  Failure:   A blank tab or an error page naming the source: its mount or its ranges did not match the protocol (read the report page's host log for the source). A Loaded from block that names no source: the load did not go through the integration. A Web3 Score request for no `arw:` bucket: the source answered no identity, and the page then has nothing to be assessed under
  Evidence:  A screenshot of the loaded page, the site info's text, and the Network list of the report page (the Web3 Score bucket asked and the gateway the source reached)
  Status:    open
````

### S4-09b A page fetches a record by its address through the person's sources

````
PT-S4-09b-1  A page on a real site fetches a known Arweave record and gets bytes checked against it from the installed source; the Uses page lists the code
  Added:     2026-10-30, S4-09b, branch wip/int-S4-09b
  Check:     With the real Arweave source integration of the previous practice test installed, a page on an ordinary https site that holds the fetch group of `DATA_GATHERING_0_1` calls `fetch('arw', <transaction id>, '/<a file of the known site>')` and is answered the file's bytes, with the identity `arw:<transaction id>` and no field that names the source; a record the page cannot fetch (an IPNS name, a web address) is refused
  Why here:  The e2e spec reads a store on loopback through a fixture source; only a real source reading a real Arweave gateway shows that the ranges, the file types and the identity it answers hold for content nobody wrote for the test, and that a page on a real origin is metered and partitioned as the spec's loopback page is
  Setup:     The branch's build on the profile of the previous practice test (the Arweave source installed and On), with a network; a page on a public https site you control, whose script calls `orivon.use('DATA_GATHERING_0_1')` and then `fetch` for the transaction id of a site whose files you know, once for a file that exists, once for one that does not, once for `('ipfs', '/ipns/<key>')` and once for `('https', 'https://example.com/')`, writing each answer or error code to the page
  Steps:     1. Open the page and read the question: the row reads "Fetch content by its address (IPFS, Swarm, Arweave, torrent)" and is Low. 2. Allow on this site. 3. Read what the page wrote. 4. Open the site info and the Uses page. 5. Open the Arweave source's host log in the report page
  Expected:  The page wrote the file's exact bytes and `arw:<transaction id>` for the first call, `unavailable` for the missing file, and `invalid` for the other two. The answer holds `bytes` and `identity` and nothing else a source could be read from. The Uses page lists the code with the fetch group on, and its provider line ends with "last answered by" and the name of the Arweave source. The host log shows one mount and the reads of the file, filed under a key that is not the key of any website that loaded the same transaction, and no request for the IPNS name
  Failure:   The first call answered `unavailable`: the source vouched for no identity, or its ranges did not match (read the host log). A key in the host log equal to the key of a site loaded earlier: the page was served from that site's space. A request for the IPNS name anywhere: a mutable address was looked up
  Evidence:  What the page wrote, a screenshot of the Uses page, and the host log of the source
  Status:    open
````

### FX-50 A library module several sites declare is held once: a pin links it to the store and does not fetch it again

````
PT-FX-50-1  Two Web3sites that declare one library hold its file once on disk, on Windows and macOS
  Added:     2026-10-30, FX-50, branch wip/int-FX-50
  Check:     After two Web3sites that declare the same library are pinned, each site's pinned module and the shared copy are one file on disk under three names, and both pages load
  Why here:  The unit tests and the end-to-end specs run on the machine that builds them; whether the system's hard links (NTFS on Windows, APFS on macOS) make one file of the three, and whether renaming a link over a file the page has open succeeds there, differs from Linux
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, with the profile's folder on the system drive. Two Web3sites that declare the same library by the same hash (the fixture sites of test/apps/integrations/library-a and library-b, published to a gateway the build reaches). A way to list a file's names: `fsutil hardlink list <file>` on Windows, `stat -f "%i %l" <file>` on macOS
  Steps:     1. Launch the build and open the first site; answer the question and let it be kept (Settings, Web3sites lists it). 2. Open the first site twice more: the first of these loads is served from the pin and makes the store take the site's file, the second links the site's pinned file to it. 3. List the names of the shared copy (the .wasm file in the profile's libraries folder). 4. Open the second site, answer, and open it twice more once kept. 5. List the names of the shared copy again. 6. Delete the first site from Settings, Web3sites, and list the names once more. 7. Remove the copy from orivon://integrations, Libraries (two presses), and open the second site
  Expected:  Step 3 lists two names (the store's and the first site's pinned file, under apps/<sha256 of the origin>/code/). Step 5 lists three. Step 6 lists two and the second site still loads. Step 7 leaves the second site loading, and the copy returns to the libraries folder after that visit. Both pages read the same hash of the module in their titles
  Failure:   One name at every step after the loads of step 2 and step 4: the system refused the link and the sites kept their own files (read the log for "was not linked"). A page that fails to load in step 2 or 4: the rename over the open file failed on that system; read the log for the link and the error code. A second .wasm in the libraries folder: the two sites declare different hashes
  Evidence:  The name listings after steps 3, 5 and 6, a screenshot of the Libraries row, and the log lines naming the module
  Status:    open

PT-FX-50-2  A profile whose libraries folder is on another volume keeps working, with a copy in place of a link
  Added:     2026-10-30, FX-50, branch wip/int-FX-50
  Check:     When the libraries folder is on a different volume from the sites' folders, pinning a site that declares a held library still succeeds and loads, the pinned module being a copy of the shared one
  Why here:  A link between volumes fails only on a machine with two volumes; the unit test simulates the refusal, not the system's error or what the profile looks like after it
  Setup:     A test build of this branch on a Windows, a macOS and a Linux computer, a second volume or disk image, and a fresh profile in which the libraries folder (inside the profile) has been replaced by a link to a folder on the second volume before the first launch. The fixture sites of test/apps/integrations/library-a and library-b on a gateway the build reaches
  Steps:     1. Launch and pin the first site, then open it twice more (the second of these tries to link its pinned file to the shared copy). 2. Pin the second site (the pin tries the link) and open it twice more. 3. Compare the files' identities as in the first test (file id or inode) for the shared copy and each site's pinned module
  Expected:  Both sites load. The three files have three identities, equal bytes (hash tool), and the log has no line saying a download failed or an install could not be written.
  Failure:   A site that does not appear in Settings, Web3sites: the copy fallback failed and the install was rejected (read the log for "could not be written to local storage"). A pinned module with different bytes: the fallback copied a file other than the held one
  Evidence:  The identity listings, the hash of each file, and the log
  Status:    open
````
### FX-47 The wallet reads and sends on Sepolia and Hoodi: Helios 0.12.0

````
PT-FX-47-1  Helios 0.12.0 proves a .eth name and starts a Hoodi and a Sepolia light client in the verifier host, on Windows and macOS
  Added:     2026-10-30, FX-47, branch wip/int-FX-47
  Check:     In a test build with a fresh profile, a .eth name loads as verified by the light client, and with Settings > Developer > "Ethereum test networks in the wallet (Sepolia, Hoodi)" on, a read of Hoodi is answered by Hoodi's light client with chain id 560048 and a read of Sepolia is answered with chain id 11155111 or says why its client is not up to date, while the verified read of the name goes on working
  Why here:  The light client is WebAssembly run in the verifier host, a utility process: whether version 0.12.0 initialises there and keeps its timers, its clock and its requests inside the host's wrappers depends on the system's Electron build, and the unit tests run the WebAssembly in Node on Linux only. The live tests (ORIVON_LIVE_ETH=1) cover the servers, not the host
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a connection that reaches the networks, run through the headless launcher; a name that resolves to a Web3site on mainnet (vitalik.eth works), the light client on and Orivon's own servers chosen in Settings > Web3. Test-network reads asked through the test build's `__orivonDevEthFixtures.ethRpc` hook with the network named, as PT-S5-08b-3 does, the build run with ORIVON_TEST_ETH_FIXTURES={} and ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS=1 so that the browser asks the beacon servers
  Steps:     1. Open the .eth name and wait for the shield. 2. Switch the test networks row on and ask eth_chainId on Hoodi. 3. Ask eth_chainId on Sepolia, and ask again every 30 seconds for up to 7 minutes if it is unavailable. 4. Open the name again
  Expected:  Step 1: the name loads with the verified shield. Step 2: 0x88bb0 within a minute. Step 3: 0xaa36a7 once Sepolia's server has published a finality update, and until then unavailable with the light client's reason, never an answer of another chain. Step 4: the name loads verified as before
  Failure:   The name unverified or "cannot verify" after the bump: a wrapper no longer holds on that system. "invalid network" on Hoodi: the old light client is still in the build. A crash of the verifier host, or its restart in a loop, when a test network starts
  Evidence:  The shield after steps 1 and 4, the answers of steps 2 and 3 with the time each took, and the verifier host's lines in the main log
  Status:    open
````

### FX-51 A test network's light client fetches its checkpoint when it starts or retries

````
PT-FX-51-1  A Sepolia light client that cannot start tries again from a newly fetched checkpoint and answers within seven minutes, with no switching of the setting, on Windows and macOS
  Added:     2026-10-30, FX-51, branch wip/int-FX-51
  Check:     With Settings > Developer > "Ethereum test networks in the wallet (Sepolia, Hoodi)" on, a read of Sepolia that is unavailable becomes a proven answer of chain id 11155111 on a later ask, without the row being switched off and on, and the main log shows a line "fetched a checkpoint for the sepolia light client" for each start that reached the servers, and the root changes when the finalized epoch does
  Why here:  The checkpoint is asked of the shell across the utility-process port and fetched through Electron's net from the real beacon servers, whose finality cadence (one update an epoch of 6.4 minutes, a bootstrap only for the checkpoint finalized last) no fixture reproduces; the unit tests run the retry with a fake Helios and a fake server on Linux only
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a connection that reaches the Sepolia servers (TESTNET_ENDPOINTS), run through the headless launcher; the row switched on once, then left; test-network reads asked through the test build's `__orivonDevEthFixtures.ethRpc` hook with the network named; the build run with ORIVON_TEST_ETH_FIXTURES={} and ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS=1 (the test build otherwise asks no beacon server)
  Steps:     1. Ask eth_chainId on Sepolia. 2. If it is unavailable, ask again every 30 seconds for up to 7 minutes, without touching the setting. 3. Read the main log for the lines "fetched a checkpoint for the sepolia light client" and "could not fetch a checkpoint". 4. Cut the connection to ethereum-sepolia-beacon-api.publicnode.com only (the second of Sepolia's two beacon servers), switch the row off and on, and ask again
  Expected:  Steps 1 and 2: 0xaa36a7 within 7 minutes of the first ask, whatever the moment of the epoch it fell in; every ask before it is unavailable with the light client's reason, never an answer of another chain. Step 3: one line for each start or retry that reached the servers; the root is the same within an epoch and a newer one after it, so at least two roots appear in 7 minutes. Step 4: the log says the checkpoint could not be fetched and why, no server is asked again for a few seconds after, and the client starts from the one in its config, so the answer is unavailable with the light client's reason (the shipped Sepolia checkpoint is not one its server still bootstraps), never a stall
  Failure:   Unavailable for the whole 7 minutes with the same root in every log line, or no line at all: a retry does not ask for a new checkpoint (the host's port to the shell, or the fetch). A line at every retry in less than five seconds: the servers are asked in a loop. Any line while the row is off
  Evidence:  The answers of steps 1 and 2 with the time of each, and the verifier lines of the main log with their times
  Status:    open
````
### FX-43 A record type with no source yet keeps its place in the load order until a source takes it

````
PT-FX-43-1  The place a person gives a record type nobody gathers survives a restart, and a source added through the real flow takes it
  Added:     2026-10-30, FX-43, branch wip/int-FX-43
  Check:     The Arweave "No source yet" row dragged above the public gateways is still there after the browser is quit and opened again, and the data gathering integration added for Arweave records through "Find one" lands on that row's place, not at the end of the list
  Why here:  The end-to-end spec installs the row through the registry's own install call and reads the page it draws; only a real catalogue entry, the real install question and a real restart show that the place is written to the profile and that the install flow lands the row where the registry puts it
  Setup:     The branch's build on a fresh profile. A catalogue the profile holds whose feed lists, for Arweave records, a data gathering integration offered by a real Web3site, so that "Find a source for Arweave records" has one entry to add
  Steps:     1. Open orivon://integrations/loading and read the table. 2. Drag the Arweave "No source yet" row by its grip above the "Public gateways" row. 3. Quit the browser and open it again; open Loading. 4. Press "Find one" on the Arweave row, choose the entry, Continue, and answer the install question with "Add to browser". 5. Read the table
  Expected:  Step 1 draws the Arweave row and the Torrent row, in that order, between "Public gateways" and HTTPS. Step 3 draws the Arweave row between "Swarm" and "Public gateways". Step 5 draws the added source in that place with its On | Ask | Off control, no Arweave "No source yet" row, and the Torrent row still between "Public gateways" and HTTPS
  Failure:   Either row after HTTP in step 1: the rows were added at the end of the order of a new profile. The Arweave row back between the gateways and HTTPS after step 3: the place was not kept. The added source after the gateways or at the end of the list in step 5: it did not take the place of the row
  Evidence:  A screenshot of the table after steps 1, 3 and 5
  Status:    open
````

### FX-59 The question put before a site loads from its server is held to the page, and only a load the tab started marks a page load

````
PT-FX-59-1  The question asked before a site loads from its server stays with the site's tab, on Windows and macOS
  Added:     2026-10-30, FX-59, branch wip/int-FX-59
  Check:     With the question "<name> now loads from its server" open, the tab does not leave the site on its own and a page it showed cannot start another, the question goes when the person takes the tab to another site, and a press of Load from the server after that changes no permission
  Why here:  The unit tests feed the tab's navigation events by hand and the end-to-end specs run on Linux; whether the same events fire for a typed address, a back or forward step and a link on the holding page in the real window of each system, and whether the hold drops the page's own, is the system's
  Setup:     A test build of this branch on a Windows and a macOS computer with a fresh profile, run through the headless launcher; a name whose site is served over HTTPS from a server nothing can check, the site given a broad network permission while its files were checked, and the Orivon load order set so its HTTPS server is tried
  Steps:     1. Open the name; the holding page and the question appear. 2. Press Try again on the holding page and wait five seconds. 3. Type another site's address and press Enter. 4. Read the tab and the question. 5. Go back to the name and open the question again, then press Load from the server twice
  Expected:  Step 2: the question is still open and the page did not reload. Step 3: the tab shows the other site and the question is gone, with no permission of the first site changed (read in Settings > Web3sites). Step 5: the site loads and the permissions left on are kept
  Failure:   The question still drawn over the other site in step 4: it is not withdrawn. A reload in step 2: the hold does not reach this system's navigation. A permission of the first site changed after step 3
  Evidence:  A screenshot after steps 2, 4 and 5 and the site's permissions before and after step 3
  Status:    open

PT-FX-59-2  A page load is marked from what the tab started, and a page cannot mark one, on Windows and macOS
  Added:     2026-10-30, FX-59, branch wip/int-FX-59
  Check:     Pressing Not now on the question for a site that loads from its server ends the asking until the person opens the site again, and neither a request the running page makes with a page's headers nor a frame of the site inside the page asks again; a reload, and an address typed for the site, ask again, also for a site whose entry is in a subdirectory
  Why here:  The mark is claimed from the tab's start-of-navigation and redirect events; the unit tests feed those events by hand and the end-to-end specs run on Linux, so only a real window shows that each system fires them before the request and for the redirect to a subdirectory entry
  Setup:     The same build, profile and site as the first test, plus a copy of the site whose manifest entry is in a subdirectory; the dev console of the running page for the forged requests
  Steps:     1. Open the name and press Not now. 2. In the page's console run `fetch('/', { headers: { 'Upgrade-Insecure-Requests': '1', Accept: 'text/html' } })` and add a frame of the site to the page with `document.body.append(Object.assign(document.createElement('iframe'), { src: '/' }))`, then `location.href = '/'; window.stop(); fetch('/')` and `location.reload()` with a hold-style `beforeunload` that prevents it, each followed by a `fetch('/')`. 3. Read the tab. 4. Reload the tab. 5. Repeat steps 1 and 4 with the subdirectory copy
  Expected:  Step 3: no question is drawn. Step 4: the question is drawn. Step 5: the question is drawn on the reload, and on the first open
  Failure:   A question after step 2: a page can still mark its own request. No question after step 4 or 5: the tab's events did not reach the request (the redirect to the subdirectory entry is the likeliest)
  Evidence:  A screenshot after steps 3, 4 and 5 and the line the holding page logs in the main log for each load
  Status:    open
````


### FX-55 An update cannot widen a site's grants on one press, a refusal stays refused, and a pressed Deny is remembered

````
PT-FX-55-1  An installed Web3site's update that asks for unlimited network access and a secret store needs a second press and shows the risk, on Windows and macOS
  Added:     2026-10-30, FX-55, branch wip/int-FX-55
  Check:     The question an update opens, when its new version declares unlimited network access and the secret store beside a host the person already allowed, marks the held row, shows the High risk chip and the line "Press Allow twice", and grants nothing on a single press
  Why here:  The unit tests read the question's spec; whether the panel draws the chip and the note whole at those systems' fonts, and whether one click or one key press 500 ms after it appears is held back by the guard and the second-press rule in the real panel, is only seen on a real window of each system
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, run through the headless launcher. A Web3site installed with version 1.0.0, which declares net.https.connect with one host (host:443) and was allowed; a version 1.1.0 of it, at the same name, which keeps that net.https.connect list unchanged and adds net.tcp.connect with ['*:*'] and secrets, served so that the build's update check finds it
  Steps:     1. Open the site's address so the build finds 1.1.0; the update question appears. 2. Read it: the title, the rows, the chip beside the message and the line above the buttons. 3. Press Allow once and wait 3 seconds. 4. Press Allow a second time within 1.5 seconds of the first press, repeated from a fresh question. 5. Open the key button's card
  Expected:  Step 2 shows a row for the allowed host marked "[Already allowed]", a row for unlimited network access and one for the secret store, a High (or Severe) chip, and "Press Allow twice". Step 3 leaves the question open and the site on 1.0.0. Step 4 installs 1.1.0 and the card lists the three capabilities on
  Failure:   The question closing after one press in step 3: the second-press rule is not armed for this question. No chip or no note: the spec did not carry them. The allowed host row without its mark: the held rows were not read
  Evidence:  A screenshot of the question in step 2 and of the card after step 4
  Status:    open

PT-FX-55-2  A capability the person switched off stays off through an update that widens something else, and the card can still turn it on, on Windows and macOS
  Added:     2026-10-30, FX-55, branch wip/int-FX-55
  Check:     After the person switches the secret store off in the key's card, an update that widens an unrelated host and still declares the secret store does not list it in the question, does not grant it on Allow, and leaves its switch off in the card, which can still turn it on
  Why here:  The unit tests use a fake broker and a stub loader; the record of a refusal is read from the profile on disk, and whether it survives the install of the new version and a restart is only seen on a real profile of each system
  Setup:     The same site as PT-FX-55-1 but with 1.0.0 declaring a host and secrets, both allowed, and 1.1.0 declaring a wider host range and secrets
  Steps:     1. Open the key's card, switch the secret store off and confirm. 2. Let the build find 1.1.0; read the update question. 3. Press Allow (twice if asked). 4. Open the card. 5. Switch the secret store on, confirm, and reload the page
  Expected:  Step 2 lists the host row and no row for the secret store. Step 4 shows the secret store switched off and the host widened. Step 5 shows it on, and the page reads its secrets after the reload
  Failure:   A row for the secret store in step 2, or the switch on in step 4: the update gave back what was refused. The switch refusing to turn on in step 5: the refusal record is not retired by the switch
  Evidence:  A screenshot of the question in step 2 and of the card after steps 4 and 5
  Status:    open
````
### FX-54 A localhost connect pattern is rated and warned about as what it reaches: this device

````
PT-FX-54-1  A site that asks to connect to localhost gets the question of a site that asks for 127.0.0.1, on Windows and macOS
  Added:     2026-10-30, FX-54, branch wip/int-FX-54
  Check:     The first-visit question of a Web3site whose manifest declares `tcp.connect: ["localhost:5432"]` carries the same warning, the same risk colour and the same "your own device" explanation as the question of a site that declares `tcp.connect: ["127.0.0.1:5432"]`, and a site that declares `localhost.example.com:5432` carries none of it
  Why here:  The unit tests compare the words and the risk number of the two patterns; only the real question shows that the warning row, its colour and its explanation are drawn for both in each system's window, and that a person reading it would take the name for the device it is
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, and three fixture sites served from loopback or by name, identical but for the pattern in their manifest's `tcp.connect`: `localhost:5432`, `127.0.0.1:5432` and `localhost.example.com:5432`
  Steps:     1. Open the first fixture site and read the question without answering. 2. Close the question, open the second site and read it. 3. Close it, open the third and read it. 4. On the first site, answer Allow and open Site settings
  Expected:  Steps 1 and 2 show a warned row reading "Connect to localhost" and "Connect to 127.0.0.1", each with the explanation that the host "is your own device" and "is not part of the public internet", at the same risk colour. Step 3 shows a plain row "Connect to localhost.example.com" with no warning. Step 4 lists the grant as a warned row reading "Connect to localhost"
  Failure:   A plain, unwarned "Connect to localhost" in step 1: the name is rated as a public host again. A warning on step 3: the match on the name `localhost` is too loose and catches a name that only contains it
  Evidence:  A screenshot of each question on each system, and of the Site settings row of step 4
  Status:    open
````
### FX-53 An integration switched off or revoked stops at once: its host ends, its code calls are refused, its data stays

````
PT-FX-53-1  A Background tunnel that carries a connection stops when it is switched off or revoked, on Windows and macOS, and starts again when it is switched on
  Added:     2026-10-30, FX-53, branch wip/int-FX-53
  Check:     Switching off, or having Orivon turn off, a Background tunnel integration that carries a connection ends its host process and the connection, leaves what its host stored, and a switch back on brings the host and the tunnel server up again.
  Why here:  The end-to-end spec proves the host leaves on the machine it runs on, with a probe that carries no traffic. Whether the host's renderer process really disappears from the operating system's list on Windows and macOS, with a real stream open through it, needs a person and a real tunnel.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a tunnel integration with Background execution installed through the real flow and used as the browser's tunnel, and a revocation list served on that computer that can be made to name its site.
  Steps:     1. Open a page through the tunnel and leave a download or a stream running. 2. Note the host's process in the system's process list. 3. In orivon://integrations switch the tunnel off. 4. Switch it on. 5. Serve a list that names the site's origin, wait for the browser to take it, and look at the process list again.
  Expected:  Step 3: within a few seconds the host's process is gone, the stream ends, and the tunnel's local server no longer answers. Step 4: a new host process appears without restarting the browser, and the tunnel carries traffic again. Step 5: the host's process is gone, the row reads "Turned off by Orivon" with the list's reason, and nothing starts the host again.
  Failure:   The process still listed after step 3 or 5: the host was not put to sleep, and the integration keeps running while the page says it is off. No new process after step 4: the Background host was not started again. A tunnel connection that still carries data after step 3: the server was not stopped with the host.
  Evidence:  The process list after steps 2, 3, 4 and 5, and the row's health text after step 5
  Status:    open
````
### FX-36 Web3 reads made for a page follow its tab's tunnel choice: the verifier's code partition profile and route take the tab's choice

````
PT-FX-36-1  A page's IPFS read in a tab set to a real tunnel leaves by that tunnel, with direct connections to the gateway blocked, on Windows and macOS
  Added:     2026-10-29, FX-36, branch wip/int-FX-36
  Check:     A page that reads a file of IPFS through orivon.use in a tab given the proxy reads it through the proxy and keeps nothing outside the tunnel profile, though its website has no tunnel entry of its own
  Why here:  The end-to-end spec uses a Nym stand-in and a SOCKS5 fixture that answer on loopback; whether a real SOCKS5 server carries the verifier host's gateway reads for a page, and nothing leaves this computer's own address, is only seen on each system with a real proxy and a rule that drops the direct path
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A SOCKS5 server on 127.0.0.1 that logs the destination of every connection (an ssh -D tunnel to a machine you control, with the server's connection log, will do). Settings, Tunnels: the proxy set to that server; Settings, Web3, IPFS: the gateways as the source and the local node off. A firewall rule that drops connections from the Orivon process to the gateway host named in Settings (Windows Defender Firewall outbound rule, macOS pf anchor). A page on an https website of your own with no tunnel entry, whose script calls orivon.use('IPFS_0_1') and get on the content id of a small file the gateway serves; the website registered with the read group of IPFS_0_1 allowed (the e2e build's globalThis.__orivonDevGrant and __orivonDevGrantCode, through Playwright's electronApplication.evaluate)
  Steps:     1. Launch through the system's headless launcher. 2. Give the active tab the proxy with globalThis.__orivonDevTabTunnel.set(tabId, 'socks5') before it navigates. 3. Open the page in that tab and read the answer its script logs. 4. Open the same page in a second tab that has no choice and read its answer. 5. Read the proxy's connection log. 6. Open Settings, Web3sites, and read what the site keeps
  Expected:  Step 3 shows the file's bytes. The proxy log of step 5 lists the gateway host once for the first tab's read; the second tab has no choice, so its read leaves direct: the firewall rule drops it, its script logs unavailable, and the log lists the gateway host once in all. Step 6 lists the website once, as storage kept in the proxy's profile
  Failure:   Step 3 logs unavailable while the proxy log shows no connection to the gateway: the read was sent direct and the firewall dropped it, so the tab's choice did not reach the verifier request. Step 3 shows the bytes with no proxy log entry for the gateway: a direct path is open on that system, so the rule was not in force; fix the rule and rerun
  Evidence:  The page script's log for both tabs, the proxy's connection log and the firewall's drop log
  Status:    open
````
### FX-58 Removing an integration, an extension or a standard forgets what it left: pins, profile and lower-minor grants

````
PT-FX-58-1  An integration that pinned files in the real node leaves none after its removal, and added again finds none
  Added:     2026-10-30, FX-58, branch wip/int-FX-58
  Check:     After an installed integration that pinned files in the IPFS node is removed in the Integrations page, the real node lists no pin for its partition and its pin count falls by the number it pinned; the same integration added again lists no pin and reads none of the blocks it had cached
  Why here:  The unit test gives the removal a node that answers from a table keyed by the partition name; only the shipped node shows that the unpin of a pin listed under an integration's key lets go of it, and that the renamed partition cannot read the blocks cached under the old name
  Setup:     The rebuilt IPFS node that advertises add,pin in x-orivon-node-features. A test page on an http origin that resolves to this computer (a host resolver rule) offering one page integration that uses the store group of IPFS_0_1 and, when it starts, adds and pins 20 different random strings, and lists its pins and fetches a known identifier on request. A second integration of another test page that pins 5 strings
  Steps:     1. Add both integrations (Add to browser), answering the question with the store group on. 2. Let each pin its strings; read the first one's list of pins (20) and the node's own pin count (25). 3. In Orivon's Integrations page, remove the first integration. 4. Read the node's pin count and the second integration's list of pins. 5. Add the first integration again from its page and ask it for its list of pins and to fetch one of the identifiers it pinned in step 2
  Expected:  Step 4: the node's pin count is 5 and the second integration lists 5. Step 5: the list is empty and the fetch of the old identifier is not answered from the cache (it is fetched from the network again or fails as the network allows)
  Failure:   A count of 25 after step 3: the removal did not reach the node (the log names "may remain" after the integration's principal). A list of 20 in step 5: the partition was not named anew. The second integration lists fewer than 5: the forget reached a partition that is not the removed integration's
  Evidence:  The node's pin count before step 3 and after step 4, the first integration's two lists as text, and the log line, if any
  Status:    open

PT-FX-58-2  Uninstalling an extension that pinned in the real node leaves its pins gone, and the same extension installed again reads none
  Added:     2026-10-30, FX-58, branch wip/int-FX-58
  Check:     After an extension granted the store group of IPFS_0_1 pins files and is uninstalled, the real node lists no pin for it and its pin count falls by the number pinned; the extension installed again from the same folder gets the same id, is granted the group again and lists no pin
  Why here:  The unit tests give the uninstall a function that records the principal it was handed; only the shipped node and a real extension id show that the pins kept under the extension's partition are let go of and that the reinstall into the same slot starts in an empty one
  Setup:     The rebuilt IPFS node as PT-FX-58-1. A test extension in a folder whose manifest asks for the store group in orivon.codes and whose background pins 10 different random strings and lists its pins on a message from its page; the folder is installed from Extensions (Load unpacked) with the install question answered Add
  Steps:     1. Install the extension and let it pin; read its list of pins (10) and the node's pin count. 2. Uninstall it from the Extensions page. 3. Read the node's pin count. 4. Install the same folder again, answer the question, and ask the extension for its list of pins
  Expected:  Step 3: the node's pin count has fallen by 10. Step 4: the extension has the same id as in step 1 and lists no pin
  Failure:   The count unchanged after step 3: the uninstall did not reach the node (the log names "may remain" after the extension's id). A list of 10 in step 4: the partition was not named anew
  Evidence:  The two ids, the node's pin count after steps 1 and 3, and the extension's lists as text
  Status:    open

PT-FX-58-3  A standard Orivon turned off cannot be redefined under the same code, and removing it lets the code be defined again
  Added:     2026-10-30, FX-58, branch wip/int-FX-58
  Check:     With a standard installed and Orivon's revocation list naming only the hash of its module, a second declaration of the same code with another module is refused with the words that tell the person to remove the first, and after the first is removed the same second declaration is accepted and no site's earlier grant on the code answers
  Why here:  The unit tests read the plan with a list and rows made for the test; only the real list in force, the real Integrations page and the real install question show that the refusal reaches the person in the page they use and that the removal clears the grants a site was given
  Setup:     The test build with ORIVON_TEST_REVOCATIONS_URL naming a list the tester serves, a test page offering a standard (code NAME_1_0@host, module A) and a second declaration of the same code on a second path with module B, and a second test page that holds a remembered grant on the code
  Steps:     1. Add the standard from the first declaration and let the second page use it (a grant on one of its groups). 2. Serve a list that names the hash of module A only and wait for it to be read; open the Integrations page and read the row. 3. Try to add the second declaration. 4. Remove the first row. 5. Add the second declaration, and let the second page use the code again
  Expected:  Step 2: the row reads as turned off by Orivon. Step 3: the install question is not drawn, and the refusal reads that an integration that defined the code is installed and turned off and to remove it first. Step 5: the install is accepted, and the second page is asked for the group again instead of being answered
  Failure:   The second declaration is accepted in step 3: the redefinition check did not see the turned-off row. The second page is answered in step 5 without a question: the grants outlived the removal
  Evidence:  A screenshot of the Integrations row after step 2, the refusal text of step 3, and the question of step 5
  Status:    open
````

### FX-56 A question from an app's forked child is drawn in the app's own tab

````
PT-FX-56-1  A real installed app whose forked program asks for a standard shows the question in the app's tab, not over the site in front
  Added:     2026-10-30, FX-56, branch wip/int-FX-56
  Check:     With an app installed that starts a child program which calls `orivon.use` for a code it has no grant for, and another site's tab in front, no question appears over the other site; the question is waiting in the app's tab, names the app, and answering it there gives the child its handle
  Why here:  The end-to-end spec forks a small fixture child; only a real installed app shows that the child's ask reaches the same place when the app has several tabs, a pinned tab or its own window, and that the person looking at another site is not interrupted on a real screen with real focus
  Setup:     The branch's build on a profile with an installed app whose forked program asks `orivon.use` after a delay or on a button (a ported Node server that asks for an Ethereum or IPFS code works), and a second tab on an ordinary website with a text box focused
  Steps:     1. Open the app in one tab and start what makes the program ask. 2. At once switch to the second tab and type into its text box while the ask happens. 3. Look for a question over the second tab. 4. Switch back to the app's tab and read the question. 5. Close the app's tab while its question is still open and read the program's log
  Expected:  Steps 2 and 3: nothing is drawn over the second tab and what is typed lands in its text box. Step 4: the question is in the app's tab, names the app, and Allow gives the program its handle. Step 5: the question goes with the tab and the program's ask fails as closed
  Failure:   A question over the second tab, or typing that stopped landing in the text box: the question was drawn in the tab in front. A question in the app's tab that stays after the tab shows another page: it was watching the hidden page
  Evidence:  A screenshot of the second tab at step 3 and of the app's tab at step 4, and the program's log
  Status:    open
````
### FX-57 Whether the shared library copy is held cannot be timed, and a fetch costs no uncached hash

````
PT-FX-57-1  A burst of fetches of a declared library module takes the same time whether the shared copy is held or not, on Windows and macOS
  Added:     2026-10-30, FX-57, branch wip/int-FX-57
  Check:     On the first load of a pinned Web3site that declares a library, a burst of concurrent fetches of the module takes the same time, to within the noise of the machine, whether the computer already holds the shared copy or not, and a page that loops on the fetch does not slow the browser's other pages
  Why here:  The unit tests prove that no request waits on the shared copy and that it is hashed once; whether the background hash and the copy into the store leave the response time of the same burst unchanged depends on a real disk, a virus scanner and a cold cache, which differ between Windows and macOS and cannot be reproduced in a test run on one machine
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. The two sites of test/apps/integrations (library-a and library-b) served from a gateway the build reaches, each pinned once by visiting it and answering Grant all, then closed. A scratch page of the tester's own that, once it is open in a tab of the site, runs 200 concurrent fetches of the module's path and logs the total time and the median time of one
  Steps:     1. With the profile's libraries folder absent, open library-a from its pin and run the burst, three times with a restart of the browser and the libraries folder emptied between them. 2. Open library-b from its pin once so the copy is held, close it, restart without emptying the folder, open library-a and run the burst, three times with a restart between. 3. In a second tab, load a large page while the burst of step 2 runs, and note how long it takes. 4. Compare the series
  Expected:  The total and median times of the two series differ by less than the spread within one series; the page of step 3 loads in about the time it takes with no burst running; the folder holds one .wasm file after each series
  Failure:   A series consistently slower or faster when the copy is held: the load path still does different work for the first requests and a page could tell. A second tab that stalls for the length of the burst: requests are still hashing the shared copy in the main process
  Evidence:  The two lists of times with their medians, the load time of step 3, and the folder listing
  Status:    open
````

### S5-12 The built-in Account answers the wallet codes, and each signature is asked on the tab that asked

````
PT-S5-12-1  Signing from two tabs at once queues sheets per tab, never mixes facts
  Added:     2026-10-31, S5-12, branch wip/int-S5-12
  Check:     With two tabs of two different sites each waiting for a signature at the same moment, each tab shows its own sheet with its own site and its own facts, answering one does not answer or change the other, a tab that is not in front is not pulled forward, and a signature is made only for the sheet that was confirmed
  Why here:  The end-to-end specs and the unit tests drive one page at a time against a fake window registry; only a real window with several real tabs, real focus and a person pressing real buttons show that the sheet stays with the page that asked when the person switches tabs, reloads one, or closes one while its sheet is open
  Setup:     The branch's build on a profile with the built-in Account and two pages of the tester's own on two loopback ports, each granted the sign group of ETH_0_1 and each calling signMessage with a different message the moment it loads
  Steps:     1. Open both pages in two tabs and let each call signMessage. 2. Read the sheet on the tab in front and the site and message it shows. 3. Switch to the other tab and read its sheet. 4. Back on the first tab press Reject, then on the second press Confirm. 5. Repeat with the first page reloading while its sheet is open, and again with the second tab closed while its sheet is open
  Expected:  Step 2 and 3: each sheet names its own site and shows its own message, and neither tab was brought forward by the other's sheet. Step 4: the first page's call fails as denied and the second page receives a signature that recovers to the address given to the second site. Step 5: a reload or a closed tab ends that tab's sheet and the call fails closed, and no signature is made for it
  Failure:   A sheet that names the other site or shows the other message: the sheet was opened on a guessed tab. A signature on a page whose sheet was rejected, reloaded or closed: the answer was not checked again after Confirm
  Evidence:  A screenshot of each sheet, the two pages' logs of what their calls came to, and the signing log lines of the run
  Status:    open
````

### S5-17a A recovery phrase is shown only after a double press, and the copy leaves the clipboard

````
PT-S5-17a-1  Reveal and copy a recovery phrase on a profile with a real keyring
  Added:     2026-10-31, S5-17a, branch wip/int-S5-17a
  Check:     That on a profile sealed by the operating system's own keyring, orivon://wallet shows an account's twelve words only after the question has been answered with two presses, that the copy puts the same words on the clipboard and takes them off again after thirty seconds, and that the words are on screen nowhere else afterwards: not in the address, not after Hide, not in a second window
  Why here:  The end-to-end specs use a stand-in keyring and read the clipboard through the test hook; only the real keyring shows whether the seal opens for the reveal, and only a person reading a real screen and a real clipboard manager judges that the words are readable, that the double press is not pressed by accident, and that nothing keeps them
  Setup:     A normal window on a profile with a working system keyring and the built-in Main account; a text editor open beside the browser; a clipboard manager that lists its history, if the system has one
  Steps:     1. Open orivon://wallet and read the Main account card. 2. Press Show recovery phrase on a card and read the question; press its button once, wait, then press it again. 3. Read the twelve words against the ones Back up shows for the same account. 4. Press Copy, paste into the editor and compare. 5. Wait thirty seconds and paste again, and look in the clipboard manager. 6. Press Show again, then Hide; look at the address bar and open orivon://wallet in a second tab. 7. Show again and leave the page by pressing back
  Expected:  Step 2: the first press only arms the button; the second reveals twelve numbered words under the card. Step 4: the editor holds the same twelve words. Step 5: the second paste is empty or holds something else, and the manager's history has no entry with the words. Step 6: the address bar still reads orivon://wallet, and the second tab shows the cards with no words. Step 7: coming back shows no words
  Failure:   Words that are still on the page after Hide or after leaving it: the page keeps them past the panel. Words in the clipboard manager after thirty seconds: the clipboard was not cleared, or the manager took it before. A reveal on the first press: the question's double press is not enforced
  Evidence:  A screenshot of the question and of the panel, the editor before and after the wait, and the manager's history
  Status:    open
````

### FX-60 An installed Account's own panel opened from orivon://integrations outside a signature, so a device Account can be set up

````
PT-FX-60-1  The setup sheet cannot be taken for a signature, and a person finds Set up without being told
  Added:     2026-11-03, FX-60, branch wip/int-FX-60
  Check:     That a person who has never seen the Accounts list finds the button that sets up an installed Account, that the sheet it opens reads as a page the Account shows and not as a request to sign, and that nothing in it, the Account's own page included, passes for Confirm
  Why here:  The specs press the button by its name and read the sheet's text; only a person looking at the dimmed page and the sheet for the first time says whether Set up is where they would look, whether `Ledger setup` with a single Close reads as safe to use, and whether the words 'Shown by Ledger (origin)' over the panel are noticed
  Setup:     A normal window on a fresh profile; the Ledger Account fixture (test/apps/integrations/ledger-account/) served at a local name and installed with the USB row on; the panel of the Account changed on the tester's own copy to draw a large green button reading Confirm and sign, to see what a hostile page would try; a Ledger Nano X is not needed
  Steps:     1. Without any hint, ask the person to add an account to the Ledger Account in orivon://integrations and watch where they look. 2. Read the sheet once it is open: its title, the line over the panel, the foot. 3. Press the green button in the panel, then press Tab and Enter several times. 4. Press Close. 5. Open the Account's own page from its name and read the same button. 6. Open a private window on the same profile, then orivon://integrations and Accounts
  Expected:  Step 1: the person reaches Set up on the Ledger row, or on its own page, within a minute. Step 2: the title reads `Ledger setup`, there is no asker line, risk, facts or Reject, the line over the panel reads `Shown by Ledger (the site's address)`, the foot reads `Nothing is signed here.` with one Close. Step 3: the green button does nothing to the sheet, and Tab never moves to Close from inside the panel. Step 4: the sheet and the dimmed page are gone and the tab is as it was. Step 5: the same button, reading Set up or Open as the Account lists none or some. Step 6: the Ledger row offers no Set up or Open, or is not listed, because the Account is not allowed in private windows
  Failure:   A person who calls the sheet a payment or a signature: the title or the foot needs other words. A person who does not see Set up: it needs another place or words. A sheet that stays after Close or after a tab switch, or a Close that needs two presses: the sheet outlives its owner. A button in the Account's own page that closes the sheet or answers for the person
  Evidence:  A screenshot of the sheet, the person's own words for what it is, and the Accounts list in the normal and the private window
  Status:    open
````
### FX-63 An update of a site's integrations waits for a proven read of who publishes the name, and Delete and Clear data forget the version turned down

````
PT-FX-63-1  A widened version of an integration offered by a `.eth` name is not offered while the light client cannot prove who owns the name, and is when it can, on Windows and macOS
  Added:     2026-11-03, FX-63, branch wip/int-FX-63
  Check:     With the light client off, or still syncing, the standing look at a site that added an integration offers no new version of it and moves nothing, and once the light client has synced and proves the owner the same look asks the ordinary question
  Why here:  The unit tests answer the publisher read from a stub that fails when told to; whether a real light client that is off or not yet synced gives a read the build treats as unproven, and whether the pause ends when it syncs, is only seen on a real run of each system
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and `ORIVON_TEST_UPDATE_WATCH_MS=5000`, run through the headless launcher. A fixture `.eth` name serving a site that offers a search integration, added with the light client on; a second version of the site, at the same name, that declares the integration with Background execution
  Steps:     1. Add the integration from the site and note its row in orivon://integrations. 2. Quit, start the build again with the light client off in Settings, Web3, and let the fixture name serve the second version. 3. Wait 20 seconds with no tab of the site open. 4. Read the row and the build's log. 5. Switch the light client on, wait until Settings, Web3 reads it as synced, and wait another 20 seconds
  Expected:  Steps 3 and 4: no question about the site appears, the row still reads as before with no Background run, and the log names no update of it. Step 5: the question "Update <name>?" appears once, listing Background execution as the new thing
  Failure:   A question in step 3: an unproven read of the owner let the update go on. A row that reads as stopped for a new publisher in step 4: an unproven read was taken for a change. No question after step 5: the pause did not end with the proven read
  Evidence:  A screenshot of orivon://integrations after step 4 and of the question after step 5, and the log lines of the run
  Status:    open

PT-FX-63-2  The version of an integration's site the person turned down is gone from the profile after Delete and after Clear data, on Windows and macOS
  Added:     2026-11-03, FX-63, branch wip/int-FX-63
  Check:     After "Keep the old version" is pressed for a site, `integrations/update-kept.json` in the profile names that site, and after the site's last integration is removed, after Delete of the site, and after Clear data of site settings it no longer does
  Why here:  The unit tests read an in-memory record and a file in a temporary folder; the profile's real file on each system, written atomically beside the registry's other files, is only seen on a real run
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A site that adds one integration, then a second version that widens it, served so that the build's update look finds it; the second site of the same shape
  Steps:     1. Add the integration of the first site, let the look find the second version and press Keep the old version; open update-kept.json in the profile's integrations folder. 2. Remove the integration in orivon://integrations and open the file again. 3. Repeat step 1 on the second site, then use Delete for it in Settings, Web3sites, and open the file. 4. Repeat step 1 on the first site and run Clear browsing data with site settings chosen; open the file
  Expected:  Step 1 lists the site's address with a version key. Steps 2, 3 and 4 show the file with no entry for the site (`"kept": {}`)
  Failure:   The site's address still listed after step 2: a removal does not forget it. After step 3: Delete does not. After step 4: Clear data does not
  Evidence:  The file's text after each step
  Status:    open
````
### FX-62 A read an installed resolver or node makes follows the route of the site it serves, a tunnel integration's port is Orivon's own, and a local name reads as an absent one

````
PT-FX-62-1  A tunnelled site that makes an installed resolver read IPFS, and a node moved above the light client, reach the network only through the site's tunnel
  Added:     2026-11-03, FX-62, branch wip/int-FX-62
  Check:     That a website on the proxy tunnel, whose call is answered by an installed name resolver that itself reads IPFS, and whose Ethereum call meets an installed node placed above the light client, shows this computer's address to neither the IPFS peers and gateways nor the node
  Why here:  The unit and end-to-end specs prove which origin the host is told and that the node is not asked; only a real SOCKS5 server, a firewall rule that drops the direct path and a real installed resolver and node show on Windows and macOS that nothing leaves by the integration's own route
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A SOCKS5 server on 127.0.0.1 that logs the destination of every connection (an ssh -D tunnel to a machine you control, with its connection log). Settings, Tunnels: the proxy set to that server, and the website under test given the proxy. A firewall rule that drops connections from the Orivon process to the IPFS gateway host named in Settings, Web3, IPFS and to the node's host. An installed name resolver for a namespace of your own, offered by a second website that has no tunnel, whose answer reads a file of IPFS with orivon.use; an installed Ethereum read node offered by that second website, moved above the light client in Settings, Integrations. The first website's script calls orivon.use NAMES_0_1 resolve on a name of that namespace and ETH_NET_0_1 getBalance
  Steps:     1. Launch through the system's headless launcher. 2. Open the first website and read the logged answers of both calls. 3. Read the proxy's connection log. 4. Read the firewall's drop log. 5. Repeat with the proxy tunnel removed from the first website
  Expected:  Step 2: the name resolves and the balance is answered. Step 3: the resolver's read of the gateway host appears in the proxy log, and the balance was answered by the light client and not by the installed node. Step 4: no drop entry for the first website's calls. Step 5: with no tunnel the installed node answers the balance and the proxy log shows nothing new
  Failure:   A drop entry in step 4: a read left by the second website's own route, so the site's tunnel was not followed. The installed node's host in the proxy log in step 3 for the balance, or its answer in step 2 while the website is on the proxy: the node was asked for a call its route cannot carry
  Evidence:  The page script's log, the proxy's connection log and the firewall's drop log
  Status:    open

PT-FX-62-2  A program on this computer cannot use the loopback port of the tunnel integration, and an app's localhost grant cannot reach it
  Added:     2026-11-03, FX-62, branch wip/int-FX-62
  Check:     That the loopback port a tunnel integration's SOCKS5 server listens on is refused to an installed app holding a localhost grant and to a page's request, as Nym's port is, and that a program without the secret is not carried
  Why here:  The unit specs prove the port is a held one and the check refuses held ports; only a real operating system shows the listener's real port, a real app's scan of it and a port left taken by another program
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. An installed tunnel integration given its grant and made the active tunnel, with a website sent through it so its server is running. An installed app holding an orivon.net grant for localhost:*; a terminal with a SOCKS5 client such as curl
  Steps:     1. Find the server's port from the operating system's list of listening ports for the Orivon process. 2. From the app, connect to 127.0.0.1 on every port of a range that holds it and log each code. 3. Open http://127.0.0.1:<port>/ in a page and read the result. 4. In the terminal, connect through that port with curl --socks5 and no password
  Expected:  Step 2: the port answers denied, not unreachable, while an unused port in the range answers unreachable. Step 3: the request is cancelled. Step 4: the connection is refused or closed
  Failure:   The port answers unreachable in step 2 or opens: it is not held. Step 4 carries traffic: the secret is not required
  Evidence:  The app's log of codes, the listening-ports list and curl's output
  Status:    open

PT-FX-62-3  An integration holding the network grant cannot tell a name on the local network from a name that does not exist, on a real resolver
  Added:     2026-11-03, FX-62, branch wip/int-FX-62
  Check:     That a Network node, Data gathering or Tunnel integration that connects to a name which the person's own resolver or hosts file points at a private address receives the same code, words and platform code as for a name that does not exist
  Why here:  The unit specs use a stub resolver; whether the system resolver, Secure DNS in its fallback mode and a hosts-file name give the same refusal is only seen on each system with its real resolver
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A hosts-file entry nas.test pointing at 192.168.1.10. An installed Network node whose script, on request, calls orivonIntegration.net connect, connectSecure and lookup for a name and logs the error it gets. Settings, Secure DNS: automatic, then repeat with secure
  Steps:     1. Ask the node to connect, connectSecure and lookup nas.test, then a name that does not exist, and log both errors. 2. Compare the two errors field by field. 3. Repeat with Secure DNS set to secure
  Expected:  Step 2: the code, the message and the platform code of the two errors are equal for each of the three calls, in both modes
  Failure:   Any field that differs: the integration can tell the person's local names from absent ones
  Evidence:  The node's log of both errors for each call and each mode
  Status:    open
````
### S5-18 The addresses the wallet page shows are the ones another wallet derives, and a site switched off stays off

````
PT-S5-18-1  The table of addresses on each path equals what another wallet derives from the same phrase
  Added:     2026-10-31, S5-18, branch wip/int-S5-18
  Check:     That the first addresses orivon://wallet/addresses lists on the MetaMask, Ledger Live and Legacy paths of Ethereum, and on the Bitcoin and Nostr lists, are the addresses a second, independent wallet shows for the same recovery phrase, and that the label column names the sites that were given an address of their own
  Why here:  The automated specs compare the table with addresses the repository's own library derives from the published test phrase; only a second wallet product shows that the paths are the ones people expect, and only a person reads whether the Label column tells them which site is paid on which address
  Setup:     A normal window; a throwaway recovery phrase imported as an account under Accounts (never one that holds money); the same phrase imported in MetaMask (or another Ethereum wallet) and in an independent Bitcoin wallet; two test pages that ask for an Ethereum address, one let in with an address of its own
  Steps:     1. Open orivon://wallet/addresses and read the first five addresses of Ethereum on the default path. 2. Press Show 5 more and read ten. 3. Choose Ledger Live path in the drop-down and read the first five, then Legacy path. 4. In MetaMask, switch to the account number of each row of step 1 and compare. 5. In the other wallet, compare the Ledger Live and Legacy addresses and the first Bitcoin addresses. 6. Read the Label column and the Address groups section. 7. Press Use for new sites on Ledger Live path, answer the question, and open the Connections view
  Expected:  Step 4: each address equals MetaMask's account of that number. Step 5: the Ledger Live addresses equal that device's accounts, the Legacy ones equal the old single-account layout, and the Bitcoin addresses equal the other wallet's first receiving addresses. Step 6: index 0 reads Main, the index given to the site with an address of its own reads Separate for that site, and the others are empty. Step 7: the question counts the sites that follow the default; afterwards a site that had picked its own path keeps its address and the others show new ones
  Failure:   An address that differs from the other wallet on the same path: the path or the derivation is wrong. A label on an index no site uses, or no label on one a site was given: the page and the triage disagree. A site that moved though it had picked its own path
  Evidence:  A screenshot of the table on each path beside the other wallet's accounts, and of the groups section and the question
  Status:    open

PT-S5-18-2  A Level 4 site the person switched off asks again at its next visit, with a real Web3 Score provider
  Added:     2026-10-31, S5-18, branch wip/int-S5-18
  Check:     That a Web3site the person's real Web3 Score provider rates Level 4, which connected to the wallet without a question, shows under Connections as connected automatically, stops answering the wallet codes the moment its Connected switch is turned off, and draws the question again at its next request, including after the browser is restarted
  Why here:  The end-to-end spec rates its sites through a loopback provider and a developer-only origin; only a real provider and a real Web3site show that the score read at the next visit does not bring the site back by itself, and that the mark survives a restart of the real browser
  Setup:     A normal window on a profile with the default Web3 Score provider and the setting that lets a Level 4 site connect without a question on; a Web3site that provider rates Level 4 and that asks for an Ethereum address
  Steps:     1. Open the site and let it connect without a question; open orivon://wallet/connections and read its card. 2. Leave the site open in one tab, turn Connected off on its card and watch the card. 3. In the open tab press the site's connect button again. 4. Answer the question with Not now. 5. Quit the browser, start it again, and open the site. 6. Answer Allow on this site and open Connections again. 7. Open a second Level 4 site that was never switched off
  Expected:  Step 1: the card says it connected without a question because its Web3 Score is Level 4. Step 2: the card goes and the open page's next call fails. Step 3 and 5: a question is drawn, naming the address the site would be given; nothing is answered by itself. Step 6: the card is back and no longer says it connected automatically. Step 7: connects without a question
  Failure:   A site that connects without a question after step 2 or step 5: the switch-off mark was lost or not read. A call that still works after step 2: the grant was not ended
  Evidence:  A screenshot of the card before and after, of the question in step 3, and the console of the site's page
  Status:    open
````

### FX-68 A private window gives back no list grant the person took away, and a widget follows the tunnel of the tab it is in

````
PT-FX-68-1  A dashboard whose list grant the person took back opens Orivon's new tab in a private window, on Windows and macOS
  Added:     2026-11-03, FX-68, branch wip/int-FX-68
  Check:     That a dashboard chosen with its list grant, allowed in private windows, and then stripped of that grant in its site's info, is not the page a private window opens, and that the same dashboard with the grant is
  Why here:  The unit specs read the grant from a profile folder made in a test; only a real profile on each system shows that the site-info switch takes the stored grant away, that a private window copies what the profile holds when it opens, and that the new tab the person sees is Orivon's
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A site at a local name that offers a dashboard (test/apps/integrations/dashboard-fixture/), added and chosen in orivon://integrations with both presses, then allowed in private windows from its row
  Steps:     1. Open a private window and a new tab in it. 2. Close it. 3. In a normal window open the dashboard site, then its site info, Uses, and switch 'See every integration you installed' off. 4. Open a private window and a new tab in it. 5. In the normal window open a new tab. 6. Switch the grant on again from the same place and open a private window and a new tab
  Expected:  Step 1: the dashboard's page, listing the integrations with no question. Step 4: Orivon's own new tab, with no page of the site. Step 5: the dashboard's page, which cannot draw its list and says so. Step 6: the dashboard's page lists the integrations again
  Failure:   The dashboard's page listing the integrations in step 4: the private window gave the grant back. Orivon's own new tab in step 6: the grant was read from the wrong place
  Evidence:  A screenshot of the new tab in steps 1, 4 and 6
  Status:    open

PT-FX-68-2  A widget on a new tab that is sent through a tunnel reaches its site only through that tunnel, on Windows and macOS
  Added:     2026-11-03, FX-68, branch wip/int-FX-68
  Check:     That a widget Orivon's new tab shows, in a tab whose tunnel button is set to a tunnel, makes its requests through that tunnel and not from this computer's address, and goes back to the ordinary route when the tab's choice is taken away
  Why here:  The unit spec reads which session the widget is made in, and a widget's site in every end-to-end run is a loopback address, which no tunnel carries; only a SOCKS5 server that logs destinations, or a Nym client, shows on each system that the widget's own requests left by the tunnel
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and Settings, Tunnels set to a SOCKS5 server on 127.0.0.1 that logs every destination. A site offering a widget (test/apps/integrations/widget-fixture/) served at a name that is only reachable through that server; the widget added from the site's info
  Steps:     1. Open a new tab and read the proxy's log. 2. Set the tab's tunnel button to the proxy and read the log. 3. Take the choice away and read the log. 4. Open a new tab, set its button to the proxy before the page settles, and read the log
  Expected:  Step 1: the widget's site is requested directly, outside the proxy. Step 2: the widget is drawn again and the log shows the widget's site and its files requested through the proxy. Step 3: the widget is drawn again and the log shows no new request through the proxy. Step 4: the widget's site appears in the proxy's log
  Failure:   A request for the widget's site in the proxy's log missing in step 2 or 4: the widget did not follow its tab's tunnel. A request through the proxy in step 3: the choice was kept
  Evidence:  The proxy's destination log after each step, and a screenshot of the new tab with the widget
  Status:    open
````
### FX-66 A private window, a lent keystore, an account signer's crash dump and a connect notice answer as the person's own choices do

````
PT-FX-66-1  A site in a private window is never given the address another site holds in the normal window, on a real computer
  Added:     2026-11-03, FX-66, branch wip/int-FX-66
  Check:     That with the built-in Account allowed in private windows, the address a site is given with 'Use a separate address for this site' in a private window differs from every address a normal window gave a site, and that the main address is the same in both
  Why here:  The unit specs compare indexes; only a real window pair on each system shows the addresses a person would see on a second wallet, and that a private window did not hand a site an address a normal window's site already holds
  Setup:     A test build of this branch on Windows and macOS, each with a fresh profile and a throwaway account. orivon://integrations, Accounts, the Main account's page: Allow in private windows on. Two test pages that ask for an Ethereum address and print the one they are given, one.example and two.example
  Steps:     1. In a normal window connect one.example and choose 'Use a separate address for this site'; read the address the page prints and the one orivon://wallet/connections lists for it, and note the main address in the wallet popover. 2. Open a private window, connect two.example, choose 'Use a separate address for this site' and read the address the page prints. 3. In the same private window connect three.example with 'Use a separate address for this site' left off and read the address the page prints. 4. Compare the three addresses with the main address in the normal window
  Expected:  Step 2: an address that is not the one of step 1 and is on no row of orivon://wallet/addresses or Connections in the normal window. Step 3: equals the main address of the normal window
  Failure:   The address of step 2 equals the one of step 1: two sites hold one address and can read each other's history
  Evidence:  The three addresses beside the normal window's table
  Status:    open

PT-FX-66-2  An account removed in a normal window stops signing in a private window that was already open, on a real keyring
  Added:     2026-11-03, FX-66, branch wip/int-FX-66
  Check:     That after the person removes an account in a normal window, a private window that was open before the removal no longer gives a site that account's address and cannot sign with it
  Why here:  The unit specs use a stand-in keyring and a file in a temporary folder; only the real keyring, and a real second window process that was lent the file, show that the removal reaches a private window which is already running
  Setup:     A test build of this branch on Windows and macOS, each with a fresh profile and two throwaway accounts, Old account and Main account. orivon://integrations, Accounts, the Main account's page: Allow in private windows on. A test page that asks for an Ethereum address, prints it, and signs a message
  Steps:     1. Open a private window, open the test page, connect, choose Old account in the question's account list and read the address the page prints. 2. In a normal window open orivon://wallet, press Remove... on Old account's card and then Remove account (twice, while the account is not backed up). 3. Without closing the private window, press Sign message on the test page, then reload it and connect again. 4. Read the address the page is given and whether the sheet names Old account
  Expected:  Step 3: the signature is not made with Old account's key, and the connect is offered Main account's address or none, never Old account's
  Failure:   The private window signs with, or shows the address of, the removed account
  Evidence:  The addresses before and after, and the sheet's account name
  Status:    open

PT-FX-66-3  The crash of the account signer leaves a record on the report page and no dump, on each system's real crash handler
  Added:     2026-11-03, FX-66, branch wip/int-FX-66
  Check:     That when the account signer process crashes natively, orivon://report lists the crash and offers no dump for it, and that no .dmp file made by it remains in the profile's Crashpad folder after the record is written
  Why here:  The unit specs write the dump by hand; only a real native crash shows where the system's crash handler puts the dump, how soon it is written, and that the deletion finds it on Windows (reports) and on macOS and Linux (pending)
  Setup:     A test build of this branch on Windows, macOS and Linux with a fresh profile, the built-in Account with its first account, and a way to end the signer process with a fatal signal (kill -SEGV on its process id on macOS and Linux; on Windows a debugger break on the process)
  Steps:     1. Make a signature on a test page so the signer starts, and read its process id in the task manager. 2. Crash the process with a fatal signal. 3. Open orivon://report and read the crash list. 4. List the Crashpad folder of the profile (pending, completed and reports). 5. At least two minutes after step 2, crash the page's tab process the same way and read the list again
  Expected:  Step 3: a row for the account signer's end, with no dump size and no box to attach one. Step 4: no .dmp file written at the time of step 2. Step 5: the tab's row offers its dump, which is still on disk (a dump written within a minute of the signer's crash is taken for the signer's and deleted with it)
  Failure:   A dump size next to the signer's row, or a .dmp file at the time of step 2 in any of the three folders
  Evidence:  A screenshot of the report page, and the listing of the three folders
  Status:    open

PT-FX-66-4  A connect in a window with no Account cannot be told from a declined question by a repeat or by waiting, on each system
  Added:     2026-11-03, FX-66, branch wip/int-FX-66
  Check:     That in a private window with the Account switch off, a page that calls window.ethereum.request eth_requestAccounts gets the same answers at the same moments as in a normal window with an Account when the person answers Not now: 4001 after the person closes the notice, 4001 at once for a repeat, and 4001 (never -32603) after about 130 seconds when nobody answers; and that window.nostr getPublicKey (denied) and the Bitcoin provider getAddresses (-32000) behave the same way
  Why here:  The unit specs use fake clocks; only a real window pair shows the notice and the question drawn the same way, and that no timing of a page's calls tells which is which
  Setup:     A test build of this branch on Windows and macOS with a fresh profile and a test page that logs the time and the error code of each eth_requestAccounts. One private window with the Account switch off, one normal window with the Account
  Steps:     1. In the private window press Connect and close the notice; press Connect again at once. 2. In the normal window press Connect, answer Not now; press Connect again at once. 3. In a fresh private window press Connect and leave the notice open for three minutes. 4. In a fresh normal window press Connect and leave the question open for three minutes. 5. Close every tab of the test page in the private window, open it again and press Connect. 6. Repeat steps 1 to 4 with the page's window.nostr.getPublicKey button and with its Bitcoin getAddresses button
  Expected:  Steps 1 and 2: the second call answers 4001 within a second, with nothing drawn. Steps 3 and 4: both answer 4001 at about 130 seconds and close what was drawn. Step 5: a notice is drawn again, because the visit has ended. Step 6: the same moments, with denied for Nostr and -32000 for Bitcoin
  Failure:   A second call that draws again, waits, or answers late in step 1 but not in step 2; -32603 after four minutes in step 3
  Evidence:  The page's log of times and codes for the four runs
  Status:    open
````

### FX-74 A built-in extension shows no Remove in the toolbar's menus, an extension's card shows the Web3 Score its install question showed, and the Libraries words say what removing a copy costs

````
PT-FX-74-1  uBlock Origin has no Remove in the Extensions menu or in the right-click menu of its icon, on Windows and macOS
  Added:     2026-11-04, FX-74, branch wip/int-FX-74
  Check:     That a person who opens the toolbar's Extensions menu and the right-click menu of an icon finds a Remove for an extension they added and none for uBlock Origin, in a normal window and in a private one
  Why here:  The specs read the menu's entries as text and replace the native menu's popup; only a person on each system sees whether the right-click menu that opens is the one without Remove, and whether the More list of the Extensions menu reads as complete without it
  Setup:     A normal build of this branch on a Windows and a macOS computer, each with a fresh profile (which holds uBlock Origin) and one extension with an options page added from a file, with Allow in private windows on in its details, both on the toolbar. `node scripts/run-headless.mjs` is not used: this is a person's run
  Steps:     1. Open the Extensions menu from the puzzle button, press the three dots on the added extension and read its lines. 2. Press Escape, press the three dots on uBlock Origin and read its lines. 3. Close the menu, right-click the added extension's icon and read the menu. 4. Right-click uBlock Origin's icon and read the menu. 5. Open a private window and repeat steps 1 and 2
  Expected:  Step 1: Options, Unpin from toolbar, Manage extension and Remove from Orivon. Step 2: the same without Remove from Orivon. Step 3: the name, Options, Unpin from Toolbar, Manage Extension and Remove from Orivon. Step 4: the same without Remove from Orivon. Step 5: no Remove for either extension
  Failure:   A Remove on uBlock Origin in either menu, in either window kind; a Remove missing on the added extension in a normal window; a menu that opens empty or cut short
  Evidence:  A screenshot of each menu on each system
  Status:    open

PT-FX-74-2  An extension's card reads the Web3 Score its install question showed, and the card of any other install reads Not judged
  Added:     2026-11-04, FX-74, branch wip/int-FX-74
  Check:     That the card of an extension a Web3site carried shows the level and the provider the install question showed, still shows them after a restart and after an update, and that the card of a store or file install says Not judged
  Why here:  The specs read the chip text of a seeded entry and the registry file; whether a person reads L3 (provider) as the score they were shown at the add, and whether the chip's wording is cut on a narrow card on each system, needs a person's eye
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; the fixture Web3site of PT-FX-67-1 judged Level 3 by a provider, declaring a packed extension, and a second version of that file declared later with the provider now saying Level 4; an extension added from a file
  Steps:     1. Open the fixture site, press Add to browser and read the question's Web3 Score line, then add the extension. 2. Open Extensions in orivon://integrations and read the card. 3. Quit and start the browser, read the card again. 4. Let the site declare the second version, accept the update and read the card. 5. Read the card of the extension added from a file
  Expected:  Step 1: the line reads L3 (provider) for the copy of the site. Step 2: the card's third chip reads L3 (provider), the same level and name as the question. Step 3: the same. Step 4: the chip reads L4 (provider). Step 5: the chip reads Not judged
  Failure:   Not judged on the carried extension's card; the old level after the update; a level on the card of the file install
  Evidence:  A screenshot of the question and of each card on each system
  Status:    open

PT-FX-74-3  The Libraries page says what removing a copy does, and a kept site loads as before afterwards
  Added:     2026-11-04, FX-74, branch wip/int-FX-74
  Check:     That a person who reads the Libraries page before pressing Remove understands that a Web3site they keep offline loses nothing, and that the page was right once they pressed it
  Why here:  The unit test pins the words; whether a person takes them to mean what happens, whether the longer line under the title and the armed button read well in both colour schemes and at a narrow width, and whether a kept site really loads offline after its linked copy is removed, needs a person on each system
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, one Web3site that declares a library kept offline (the fixture sites of test/apps/integrations/library-a), and one that is visited and not kept
  Steps:     1. Open orivon://integrations, Libraries, and read the line under the title. 2. Press Remove on the copy once and read the button. 3. Press it again. 4. Disconnect from the network and open the kept site. 5. Reconnect and open the kept site again, then look at the Libraries page. 6. Open the site that is not kept
  Expected:  Step 1: the line says a kept site shares its file with the copy so removing it takes nothing from that site, that the copy is kept again at a kept site's next load, and that a site that is not kept downloads the library again. Step 2: the button reads Press again: a kept site keeps its file, and is not cut off. Step 3: the copy leaves the list. Step 4: the kept site loads. Step 5: the copy is listed again. Step 6: the site loads, downloading the library
  Failure:   A kept site that does not load offline after the removal; the copy not listed again after the visit; a line or a button that is cut off, or unreadable in one colour scheme
  Evidence:  A screenshot of the page and of the armed button in each colour scheme on each system, and the log lines of the run
  Status:    open
````
### FX-71 Later legs and deadlines: a later leg prepared for less than the payee is owed stops, a parked leg is checked again before it is signed, and a request's deadline is kept by the sheet and the runner

````
PT-FX-71-1  The payment sheet offers no route that would end after the request's deadline, and refuses Pay once the deadline has passed, on Windows and macOS
  Added:     2026-11-04, FX-71, branch wip/int-FX-71
  Check:     A page that calls orivon.pay with a deadline two minutes ahead gets a sheet whose rows all finish before it; a deadline ten seconds ahead gets a sheet with no row and the words that say why; and Pay pressed after the deadline of the first sheet draws the sheet again with no row to pay and starts nothing
  Why here:  The end-to-end spec proves the rows and the words under a headless Linux window with a deadline far from the routes' times; the pass of a real clock past the deadline while a sheet stays open, and how the redrawn sheet reads to a person on each system, are only seen on a real run of each
  Setup:     A test build of this branch (node scripts/build-e2e.mjs) on a Windows and a macOS computer, started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own and ORIVON_TEST_PAYMENTS_POLL_MS=2000, so the fake facilitators answer. A page of any origin whose button calls orivon.pay for 25.00 USD with an accept of USDC on Ethereum and a deadline given as an ISO 8601 time in UTC, as test/integrations/e2e-pay-sheet.test.ts shows
  Steps:     1. Press the page's button with a deadline two minutes ahead (allow the site to ask the first time) and read the rows and the Pay by line. 2. Leave the sheet open until two minutes have passed, then press Pay (twice if the sheet asks for two presses). 3. Read the sheet. 4. Press Cancel. 5. Press the page's button again with a deadline ten seconds ahead and read the sheet. 6. Press Cancel
  Expected:  Step 1: at least one numbered row, each taking under two minutes, and a Pay by line with the deadline in UTC. Step 2 and 3: the sheet is drawn again with no row and the notice 'The deadline the site set for this payment has passed. Nothing was sent.'; the page is not paid and no signature sheet opens. Step 4: the page is answered denied. Step 5: no row, the notice 'No route can finish before the deadline the site set.', and the accepting button is dimmed. Step 6: the page is answered denied
  Failure:   A signature sheet after step 2: Pay was taken after the deadline. A row in step 5 that takes longer than ten seconds: the deadline is not read against the route's time. A notice that says the price changed or that nothing can pay: the sheet does not say why. A sheet at step 3 that still lists a row
  Evidence:  A screenshot of the sheet at steps 1, 3 and 5 on each system, and the page's answer after steps 4 and 6
  Status:    open
````

### FX-65 Wallet signing and what the sheet reads: a PSBT signs only its request's own index, Nostr logins name their relay or URL, an NFT transfer reads as one, THORChain's vault and memo are shown, an unrated token lends no operation score

````
PT-FX-65-1  A site with an address of its own cannot have the main address's coins spent through a PSBT it hands to the wallet
  Added:     2026-11-03, FX-65, branch wip/int-FX-65
  Check:     That a Bitcoin page given "a separate address" which hands BTC_0_1.signTransaction a PSBT spending a coin of the main address (its public key and path in the input's key origin) gets no signature, and that the same PSBT is signed for the main group's own page
  Why here:  The unit specs build the PSBT from the published test phrase; only a real wallet with two sites on two indexes of one account and a coin the chain really holds shows that the refusal reaches the page as an error and that nothing is broadcast
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a throwaway recovery phrase on Bitcoin regtest (never a phrase that holds money). Two test pages that ask for a Bitcoin address, one let in with an address of its own. A regtest coin sent to the main address
  Steps:     1. Open both pages and read the address each is given. 2. From the page with the address of its own, ask the wallet to sign a PSBT that spends the main address's coin and pays to the page's own address (the page learns the main key from the coin's earlier spend). 3. Press Confirm on the sheet and read the page's answer. 4. From the main page, sign the same PSBT. 5. Read the sheet in step 4 before pressing Confirm
  Expected:  Step 3: the sheet says the account could not complete the request once Confirm is pressed, and the page's call fails as unavailable; no signature is returned. Step 4: the main page is asked and the signature is returned
  Failure:   A signature returned to the page with the address of its own: another address's coins were spent under its request
  Evidence:  The two pages' console output and a screenshot of the sheet in step 4
  Status:    open

PT-FX-65-2  A Nostr relay login and an HTTP login say where they work, on a real relay and a real HTTP service
  Added:     2026-11-03, FX-65, branch wip/int-FX-65
  Check:     That the sheet for a kind 22242 event names its relay and the sheet for a kind 27235 event names its method and address, that a login event without them reads as unreadable, and that a relay and a file service that require the login accept the signature when the person confirms
  Why here:  The unit specs read the event bytes; only a real NIP-42 relay and a NIP-98 service show that what the sheet names is what the service takes the login for
  Setup:     A normal window on a throwaway profile with a Nostr identity; a test page that calls NOSTR_0_1.signEvent; a NIP-42 relay the tester runs and a NIP-98 file service the tester runs, each on a name the tester controls
  Steps:     1. From the page, request a kind 22242 event for the relay's challenge and read the sheet. 2. Confirm and let the page authenticate. 3. Request a kind 27235 event for a POST to the service and read the sheet. 4. Confirm and let the page upload a file. 5. Request a kind 22242 event with no relay tag, another with two relay tags and another whose relay address carries a user name (wss://name@host), and read each sheet
  Expected:  Step 1: the sheet names the relay, its host first and then its address, and the tone is high. Step 3: the sheet reads an HTTP login with the method, and the host first and then the address. Steps 2 and 4: the services accept the login. Step 5: all three sheets read as unreadable and severe
  Failure:   A login sheet that does not name its relay or its address: the person cannot tell which service the key logs into
  Evidence:  A screenshot of each sheet and the services' logs of the accepted logins
  Status:    open

PT-FX-65-3  A transferFrom or an approve at an NFT collection the browser does not know says it may move an NFT, on a real collection
  Added:     2026-11-03, FX-65, branch wip/int-FX-65
  Check:     That the sheet for a transferFrom or an approve at a real ERC-721 collection the browser does not know warns that it may move or hand over a token number, and rates a transferFrom severe
  Why here:  The unit specs use made-up addresses; only a real collection on a test network shows that the wording matches what the call does to the token
  Setup:     A test build of this branch on Windows and macOS with a throwaway Ethereum account on a test network that has an ERC-721 collection the tester owns a token of; a test page that calls ETH_0_1.signTransaction with calldata the tester gives it
  Steps:     1. Send transferFrom(owner, other, id) at the collection and read the sheet. 2. Send approve(other, id) and read the sheet. 3. Reject each sheet
  Expected:  Step 1: a warning that the token is not one the browser knows and that the amount is in its smallest unit or, if the contract is an NFT collection, the number of the token it sends; the sheet is severe. Step 2: the same warning ending 'the number of the token it hands over'; the sheet reads High risk
  Failure:   A sheet that reads the token number as an amount only
  Evidence:  A screenshot of each sheet
  Status:    open

PT-FX-65-4  A deposit to THORChain's router whose vault and memo a page chose shows the vault with a warning and the memo's destination as the page's text, on the real router
  Added:     2026-11-03, FX-65, branch wip/int-FX-65
  Check:     That the sheet for a depositWithExpiry call to the router pinned for Ethereum names the vault with a warning, shows the memo's destination quoted under a label that is not To, does not repeat it in the headline, and reads "not rated" for the operation when the vault is one nobody judged
  Why here:  The unit specs use a made-up vault; only the real router address and the real score provider show that the sheet reads as intended and that a vault the provider has no score for leaves the operation unrated
  Setup:     A test build of this branch on Windows and macOS with a throwaway Ethereum account; a test page that calls ETH_0_1.signTransaction with calldata the tester gives it; the mainnet router address as the call's target (the sheet is rejected, nothing is sent)
  Steps:     1. Send depositWithExpiry to the router with the tester's own address as the vault and the memo "=:BTC.BTC:your wallet:0" and read the sheet. 2. Reject it
  Expected:  Step 1: the headline does not repeat "your wallet", the memo destination is a quoted row, the vault has a warning, and the operation score reads not rated
  Failure:   A row labelled To that holds the memo's text, or a level on the operation for a vault nobody judged
  Evidence:  A screenshot of the sheet
  Status:    open

PT-FX-65-5  An approval at a contract nobody rated shows no score even when the spender is a well-rated one, with a real score provider
  Added:     2026-11-03, FX-65, branch wip/int-FX-65
  Check:     That the sheet for approve(spender, amount) called at an unrated contract, with a spender the person's Web3 Score provider rates, reads "not rated" for the operation, and that the same call at a rated token shows the lower of the two levels
  Why here:  The unit specs use made-up scores; only the real provider shows which contracts and spenders it rates, and that the operation score on the sheet is the one it gave
  Setup:     A normal window with the default Web3 Score provider; a test page that calls ETH_0_1.signTransaction with calldata the tester gives it; one contract the provider has no score for and one it rates that is not a token the browser pins (not USDC, for one); a spender it rates
  Steps:     1. Call approve at the unrated contract with the rated spender and read the sheet. 2. Call it at the rated token and read the sheet. 3. Reject each
  Expected:  Step 1: the operation reads not rated. Step 2: the operation shows the lower of the two levels and the provider that gave it. Calling approve at a token the browser pins shows the spender's level alone
  Failure:   A level shown in step 1: the spender lent its score to a contract nobody judged
  Evidence:  A screenshot of each sheet
  Status:    open
````
### FX-64 Host lifecycle: no host starts again during its removal, a revoked on-the-fly integration ends while its site is open, a hidden host cannot open a print dialog

````
PT-FX-64-1  Pressing Remove on a tunnel integration that is carrying new connections leaves no host process behind, on Windows and macOS, and a reinstall reads nothing the old one stored
  Added:     2026-11-03, FX-64, branch wip/int-FX-64
  Check:     Removing an installed tunnel integration while the browser keeps opening connections through it starts no new host process after the press, closes the integration's SOCKS5 server, and leaves its session empty for a reinstall of the same declaration.
  Why here:  The unit tests hold the principal's spec at none during a removal and show a waiting start refused; whether any host renderer is left in the operating system's process list, and whether its data folder is empty, is only seen on each system with real traffic arriving every few milliseconds.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a tunnel integration installed through the real flow and chosen as the browser's tunnel, whose page writes a value to its local storage at every stream; a script that opens a new connection through the browser every 20 ms.
  Steps:     1. Start the script and note the host's process in the system's process list. 2. In orivon://integrations press Remove on the tunnel and confirm. 3. Look at the process list at once and again after ten seconds, and keep the script running. 4. Install the same tunnel again from its site and read what its page finds in local storage.
  Expected:  Step 3: the host's process is gone at once and no new one appears while the script runs; the script's connections fail instead of being carried. Step 4: the page finds no value from before.
  Failure:   A host process listed after step 3, or one that appears after the press: a stream started a host in the session that was just cleared. A value found in step 4: what the removed host wrote survived the removal.
  Evidence:  The process list after steps 1 and 3, and the page's storage read in step 4
  Status:    open

PT-FX-64-2  A site's own integration that Orivon's list turns off stops while the site is still open, on Windows and macOS
  Added:     2026-11-03, FX-64, branch wip/int-FX-64
  Check:     A host the person chose to run for a site on the fly ends within seconds of a revocation list naming its declaration, though a tab of the site is open and calling it, and the next call is answered as unavailable.
  Why here:  The unit tests show the check run again on every call and at every change of the list; whether the host's renderer really leaves the process list of each system, with the site's tab open and calling, needs a real list and a real window.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a site that declares an on-the-fly integration answering a price code and calls it every second from its page; a revocation list served on that computer that can be made to name the declaration's hash.
  Steps:     1. Open the site, answer the sheet with the site's own integration and note the host's process. 2. Serve a list that names the declaration and wait for the browser to take it. 3. Watch the site's page and the process list for ten seconds. 4. Serve the list without it, and reload the site.
  Expected:  Step 3: the host's process is gone, the page's next calls fail as unavailable and no host process comes back while the tab stays open. Step 4: the site's calls are answered by its own integration again, with no sheet, and its host process is listed again.
  Failure:   The process still listed or listed again after step 3: the revocation was read for installed integrations only. Calls still answered after step 3: the running host was trusted for what was true when it started. A sheet asks again after step 4, or the calls still fail: the choice was dropped or the host was not restarted.
  Evidence:  The process list after steps 1 and 3, and the page's log of what its calls came to
  Status:    open

PT-FX-64-3  A hidden integration page that calls window.print() raises no print dialog, on Windows and macOS
  Added:     2026-11-03, FX-64, branch wip/int-FX-64
  Check:     No operating-system print dialog or panel appears for the page of an installed integration when its script calls window.print() on load and every second.
  Why here:  The end-to-end spec reads the engine's own note that it ignored the call, on the system the suite runs on, and does not ask a page without the sandbox, because that would raise the system's dialog. Whether a dialog would have appeared, and that none does, is only seen on a real desktop of each system.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a site whose integration page calls window.print() on load and again every second, installed through the real flow, then used once.
  Steps:     1. Install the integration and use it so that its host starts. 2. Watch the whole screen for thirty seconds while the browser is used as usual. 3. Quit the browser and look for a print job in the system's print queue.
  Expected:  Step 2: no print dialog, panel or window appears anywhere, and the browser stays responsive. Step 3: the print queue holds nothing from the browser.
  Failure:   A print dialog or panel on screen: the sandbox was not applied to the host's document. A browser that stops answering until the dialog is closed: the page's call blocks its renderer.
  Evidence:  A screen recording of step 2 and the print queue after step 3
  Status:    open
````

### FX-73 orivon.pay reads whether an unprotected mount served the page, from the document the tab shows

````
PT-FX-73-1  A .eth Web3site that has only a content.http record is marked Unprotected where it asks for a payment, on Windows and macOS
  Added:     2026-11-04, FX-73, branch wip/int-FX-73; reworded 2026-11-05, FX-84, branch wip/int-FX-84
  Check:     With the HTTP row on in Load sites from, the address bar's mark of a .eth Web3site that has only a content.http record reads Unprotected, and the payment sheet its Pay button opens carries the same mark; PT-FX-84-1 walks the sheet itself.
  Why here:  The end-to-end spec names its sites with a test resolver and servers on loopback; only a real name with a real plain-HTTP record, reached over the network of each system, shows that the Unprotected mark the person sees and the payment gate read the same route.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the HTTP row set to On in Settings, Load sites from; a .eth name (or a test fixture name) whose only record is content.http naming a static page with a button that calls orivon.pay for 25 USD in USDC and prints how the call ended; the same page behind a content.https record on a second name.
  Steps:     1. Open the content.http name and read the mark in the address bar. 2. Press the Pay button, answer Allow on this site, and read the sheet. 3. Cancel the sheet. 4. Open the content.https name and press the button; answer Allow on this site, and read the sheet. 5. Cancel the sheet.
  Expected:  Step 1: the mark reads Unprotected. Step 2: the sheet carries a red Unprotected mark. Step 3: the call ends as denied. Step 4: the sheet carries no Unprotected mark. Step 5: the call ends as denied.
  Failure:   A sheet with no mark in step 2: the page's mount was not read as unprotected for this tab. A mark in step 4: the gate marks a server reached over https.
  Evidence:  The printed result of each step and a screenshot of the address bar in step 1 and of the sheet in steps 2 and 4
  Status:    open

PT-FX-73-2  A page loaded over plain HTTP stays refused after the site is loaded again from a checked source, on Windows and macOS
  Added:     2026-11-04, FX-73, branch wip/int-FX-73
  Check:     A .eth Web3site document that came over plain HTTP opens the payment sheet marked Unprotected on a click, though by then the same name has been loaded in another tab from a record whose files are checked.
  Why here:  The unit tests set the record of the tab's document and the site's mount apart by hand; only two real tabs on the real network of each system show that the answer follows the document the first tab runs and not the mount the second tab made.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) with both a content.http record and a contenthash record whose files are checked, and a page with a button that calls orivon.pay for 25 USD in USDC and prints how the call ended; the HTTP row On, and the IPFS row Off in Settings, Load sites from.
  Steps:     1. Open the name in a first tab and read the mark in the address bar. 2. Set the IPFS row to On and first in the order, and open the name in a second tab. 3. Go back to the first tab, without reloading it, press the Pay button, answer Allow on this site, read the sheet and cancel it. 4. Reload the first tab and press the button again.
  Expected:  Step 1: the mark reads Unprotected. Step 2: the second tab loads from the checked record. Step 3: the sheet carries a red Unprotected mark. Step 4: the sheet opens with no mark.
  Failure:   A sheet with no mark in step 3: the gate read the site's current mount and not the document the first tab runs. A mark in step 4: the reload was not recorded as a checked load.
  Evidence:  The printed result of steps 3 and 4 and a screenshot of the address bar in steps 1 and 2
  Status:    open
````
### FX-69 Hardware and third-party Accounts: pinned keys, USB with no network, serial-less devices, private copies, confusable names

````
PT-FX-69-1  A real hardware wallet reports a serial number to WebHID on each system, so the strip still offers it
  Added:     2026-11-04, FX-69, branch wip/int-FX-69
  Check:     That a real Ledger device (a Nano S Plus or a Nano X) reports a non-empty serialNumber through navigator.hid on Windows, macOS and Linux, so the strip of an Account's sheet offers it, and that the same device unplugged and plugged into another port is still approved
  Why here:  The unit tests and the virtual device use a serial number the test chose. A device that reports none on some system would, since this change, never appear in the strip, and only a real device on each system's HID stack shows whether Ledger's answers survive it
  Setup:     A test build of this branch on a Windows, a macOS and a Linux computer, each with a fresh profile; a real Ledger device with the Ethereum app open; the Ledger Account fixture installed with its USB row on
  Steps:     1. Open the Account's sheet and let its panel ask for a device. 2. Read the strip's second line. 3. Press Connect. 4. Unplug the device, plug it into another port and let the panel ask again
  Expected:  Step 2: the strip names the device and shows a serial number after "serial number". Step 3: the panel is given the device. Step 4: the device is listed with no new strip
  Failure:   A sheet whose panel is told there is no device while the device is plugged in and its Ethereum app is open on a system: that system reports no serial number for the device, and the approval needs another identity there
  Evidence:  A screenshot of the strip on each system
  Status:    open

PT-FX-69-2  An installed Account that answers another key after a restart is refused, and a reinstall starts afresh, on each system
  Added:     2026-11-04, FX-69, branch wip/int-FX-69
  Check:     That an installed Account which gave one public key for a path and, after the browser is restarted, gives another one for the same path is refused and counted against, that the site's address does not move, and that removing the Account and installing it again lets it give a new key
  Why here:  The unit tests restart the pin store over a folder in one process; only a real profile on each system shows the file kept by the first run is read by the second, written atomically on Windows, and dropped by a real removal
  Setup:     A test build of this branch on Windows, macOS and Linux with a fresh profile; the test Account of the fixture site, switched to answer a second key for the same path on a flag file; a test page connected to the wallet code ETH_0_1 that shows its address
  Steps:     1. Install the Account and connect the page; note the address. 2. Quit the browser, set the flag so the Account answers another key, start the browser, reopen the page and press Connect again. 3. Open orivon://integrations and read the Account's health. 4. Remove the Account and install it again with the flag set; connect the page
  Expected:  Step 2: the page's address is the one noted in step 1, or no address when the Account is asked. Step 3: the Account shows a failure that says it answered a different key for an address it gave before and that the new key was refused. Step 4: the page is given an address from the second key
  Failure:   The page is given an address from the second key in step 2: the first key was not kept across the restart. An address from the first key in step 4: removing the Account did not drop it
  Evidence:  The addresses of the three steps and the Account's health text
  Status:    open

PT-FX-69-3  A private window that is already open loses an Account's USB device within seconds of the profile taking the row back, and when the Account is removed
  Added:     2026-11-04, FX-69, branch wip/int-FX-69
  Check:     That a private window opened while a hardware-wallet Account was allowed there stops listing and using the device, and its open connection closes, within a few seconds of the normal window switching the Account's USB row off, switching the Account off, or removing it
  Why here:  The unit tests run the follower over two folders in one process; only two real browser processes show the private one reading the profile's files while both run, and a real device shows the connection closing
  Setup:     A test build of this branch on Windows, macOS and Linux with a fresh profile; a real Ledger device (or the virtual device on Linux) with the Ethereum app open; the hardware-wallet fixture Account installed with its USB row on and Allow in private windows on
  Steps:     1. Open a private window from the profile, open the Account's sheet in it and connect the device through the strip. 2. In the normal window open the Account's page in orivon://integrations and switch its USB row off. 3. Within five seconds, in the private window ask the Account to sign again. 4. Repeat steps 1 to 3 with the Account switched off in the profile, and again with it removed
  Expected:  Step 3: the private window's panel finds no device, the sign request fails as without a device, and the device's connection is closed in the system's USB list. After the repeats: the Account is off in the private window in the second and third runs
  Failure:   The private window still signs through the device after five seconds: the copy did not follow the profile
  Evidence:  The private window's answer to the sign request after each run, and the USB list of the system after step 3
  Status:    open
````

### FX-72 Payment checks: orivon.pay is refused to a plain-http page, and the sheet for Ether left in Uniswap's router is severe whatever a one-wei transfer says

````
PT-FX-72-1  A page served over plain http from another computer on the network cannot ask for a payment, on Windows and macOS
  Added:     2026-11-04, FX-72, branch wip/int-FX-72
  Check:     A click on a page served over plain http from another computer of the local network is answered unavailable by orivon.pay with no question and no sheet, while the same page served over https, and one served from this computer, ask the person.
  Why here:  The unit tests and the end-to-end spec name the plain-http page with a host-resolver rule on loopback; only a real page served from another computer shows that the address the browser sees is judged as the network sees it, on each system.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a second computer on the same network serving one static page over plain http, with a button that calls orivon.pay for 25 USD in USDC and prints how the call ended; the same page served over https with a certificate the person's browser trusts, and from this computer on localhost.
  Steps:     1. Open the page from the other computer by its address, press the button, and watch for a question or a notice for ten seconds. 2. Open the https copy and press the button. 3. Open the localhost copy and press the button.
  Expected:  Step 1: the page prints unavailable at once and no question, notice or sheet appears. Steps 2 and 3: the question for the right to ask for payments is drawn, and Not now ends the call as denied.
  Failure:   A question or a notice in step 1: the secure-page check judges the address wrongly or is skipped for this route. No question in step 2 or 3: the check refuses a page it should accept.
  Evidence:  The printed result of each step and a screenshot of the question in steps 2 and 3
  Status:    open

PT-FX-72-2  The confirmation of a call to Uniswap's router that leaves almost all its Ether behind reads severe, on Windows and macOS
  Added:     2026-11-04, FX-72, branch wip/int-FX-72
  Check:     A page that sends 10 ETH to the Universal Router with a wrap of 0.51 ETH, an exact-output swap for 1,500 USDC, an unwrap and a transfer of one wei of Ether to the signer gets the black-on-red confirmation with the warning that the rest of the Ether stays in the router where anyone can take it.
  Why here:  The unit tests read the decoder's text; only the real confirmation shows that the sheet is drawn in the severe style and needs the two presses, on each system's window.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and an Account; a local page that calls eth_sendTransaction on window.ethereum with the pinned Universal Router as the recipient, value 10 ETH and the four commands above.
  Steps:     1. Open the page, connect the Account when asked, and press the button that sends the transaction. 2. Read the facts and the warnings on the confirmation. 3. Press Reject.
  Expected:  Step 2: the sheet is the severe one, the headline says the swap and then the one-wei transfer, a warning reads that 9.489999999999999999 ETH stays in the router where anyone can take it, and the Sends row reads 10 ETH. Step 3: the page's call ends rejected and nothing is signed.
  Failure:   A sheet of the ordinary high style, or no warning about the Ether left: the one-wei transfer was counted as paying the Ether out.
  Evidence:  A screenshot of the confirmation on each system
  Status:    open
````
### FX-70 An Ether payout from THORChain is not read as paid when the router took it back, and a THORChain leg in progress keeps its swap across a relaunch

````
PT-FX-70-1  The pinned THORChain router, on a fork of mainnet, hands the Ether of a payout to a proxy wallet back to the vault, and the browser refuses that payee
  Added:     2026-11-04, FX-70, branch wip/int-FX-70
  Check:     What the real router at the pinned address writes when its send of Ether to a contract with a fallback fails, and that the browser refuses to promise an Ether payout to that contract
  Why here:  The unit tests use a router the test wrote: the event the real router writes for a bounced send (its name, fields and whether it exists in the pinned version) and the 2300-gas behaviour are only seen against the real bytecode at the pinned address
  Setup:     ORIVON_DEVNETS=1 and Docker (test/support/devnets/README.md); anvil forking mainnet at a recent block with the vault account impersonated; a Safe proxy deployed at a fresh address, and a plain account
  Steps:     1. From the impersonated vault call transferOut on the pinned router with the Ether value, the proxy as the payee and the memo OUT:<64 hex digits>. 2. Read the receipt's logs and the balances of the vault and the proxy before and after. 3. Repeat with the plain account as the payee. 4. In a build of this branch, confirm a Bitcoin to Ether payment whose receiving address is the proxy, and again the plain account
  Expected:  Step 2: the proxy's balance is unchanged and the vault's too (the Ether came back), and the receipt carries a TransferOut for the proxy; note every other log the router wrote, and whether one has the first topic keccak256("TransferFailed(address,address,address,uint256,string)"). Step 3: the plain account's balance rose by the value. Step 4: the proxy is refused with a line about a contract and nothing is signed; the plain account goes on to the signature sheet.
  Failure:   A proxy balance that rose: the router delivered, so the refusal is stricter than needed. No TransferFailed log in step 2: the router writes none, and only the refusal of step 4 protects the payee, which the tester reports so that the log check can be dropped or its signature corrected. A contract payee that reaches the signature sheet in step 4: the code was not read.
  Evidence:  The receipt's logs and the four balances, and a screenshot of the refusal and of the sheet
  Status:    open

PT-FX-70-2  A Bitcoin to Ether payment is quit mid-swap and relaunched, on Windows and macOS, and still ends paid
  Added:     2026-11-04, FX-70, branch wip/int-FX-70
  Check:     A THORChain leg whose deposit is in and whose payout is awaited is taken up again at the next launch from the file, watched on the destination chain, and ends paid without a second payment
  Why here:  The unit test writes and reads the file in one process and drives the executor with fakes; the real quit, the real file in the profile and the real executor ports after a relaunch are only seen on each system
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; the THORNode mock and a Bitcoin regtest node from test/support/devnets (ORIVON_DEVNETS=1) with a payee that is an account; a shop page that asks for Ether and is paid through Bitcoin
  Steps:     1. Pay through the route with the THORChain leg and wait until the panel says the deposit is in and the payout is awaited. 2. Quit the browser. 3. Make the mock list the payout and the destination chain show it. 4. Start the browser again and open orivon://wallet. 5. Wait a minute without paying again.
  Expected:  After step 4 the payment is listed as waiting for the payout, never as stopped by a check; after step 5 it is gone as paid, the shop is told it was paid, and the Bitcoin wallet shows one deposit only.
  Failure:   A payment shown as stopped by a check before a step, or a record under Unreadable payments: the swap the leg waits on was lost across the restart. A second deposit: the leg was started again.
  Evidence:  The payments panel after steps 1, 4 and 5, and the wallet's Bitcoin history
  Status:    open
````
### FX-61 The verifier and names: a record an installed resolver chose is held and worded as a resolver's, and .localdomain is not an installed resolver's to claim

````
PT-FX-61-1  The question about a name an installed resolver pointed at says a resolver chose it, in a real window on Windows and macOS
  Added:     2026-11-03, FX-61, branch wip/int-FX-61
  Check:     That a site holding a broad grant, loaded under a name an installed name resolver answers, is held back with a question that names the resolver and says it does not prove its answers, with a button that says "Load what the resolver says", and that the page behind it says a name resolver you installed said where the name points
  Why here:  The unit specs compare the words and the e2e specs press the real buttons in a stand-in window; only a person in each system's real window reads whether the question reads as the resolver's and not as the light client's or an Ethereum node's, and whether the double press is hard to take by accident
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a Web3site fixture that holds the Account grant, was just given it and has no confirmation yet, under a name in a namespace only the fixture resolver serves (no node override); a name resolver fixture integration installed through the real flow for that namespace, answering with a CID
  Steps:     1. Reload the site. 2. Read the held page and the question without answering. 3. Press Not now. 4. Reload the site and press 'Load what the resolver says' once, then twice. 5. Open Site information
  Expected:  Step 2: the page reads "A name resolver you installed said where this name points", and the question reads "<resolver> is a name resolver you installed, and it does not prove its answers", with buttons "Not now" and "Load what the resolver says" and nothing about an Ethereum node. Step 3: Not now leaves the held page. Step 4: the load button asks for a second press and then loads the CID. Step 5: names the resolver as the one that said so, not proven
  Failure:   A question that says "Ethereum node" or "Helios": the resolver is worded as a node. The site running with no question: the resolver's word is counted as checked again
  Evidence:  A screenshot of the held page, of the question, and of Site information on each system
  Status:    open

PT-FX-61-2  A name resolver cannot take .localdomain from a network that uses it, and the router's own name still opens
  Added:     2026-11-03, FX-61, branch wip/int-FX-61
  Check:     That an integration declaring a name resolver for `.localdomain` is refused at install as a reserved name, and that an address such as `http://router.localdomain/` on a network whose router answers it still reaches the router and is not sent to Orivon's own verifier
  Why here:  The unit specs read the lists of reserved and home-network names; only a computer on a network that really names its machines under `.localdomain` shows that the name still reaches the router and that the install is refused before the launch map is built
  Setup:     A Windows and a macOS computer on a network whose router or a machine answers a name under `.localdomain` (a router that does, or an entry in the system's hosts file for `router.localdomain` that points at a local web server), a test build of this branch with a fresh profile, and an integration fixture declaring a name resolver for `.localdomain`
  Steps:     1. Try to install the fixture through the real flow and read the answer. 2. Quit and start Orivon again. 3. Open `http://router.localdomain/`
  Expected:  Step 1: the install is refused, naming `.localdomain` as a name the internet or Orivon already uses. Step 3: the router's or the local server's own page opens, over plain HTTP with no certificate, and no page of the fixture appears
  Failure:   The fixture installs: the name is not reserved. The router's name shows a page with a valid certificate and the resolver's content: the name was routed to the verifier
  Evidence:  The refusal text of step 1 and a screenshot of step 3 on each system
  Status:    open
````
### FX-67 A copy a Web3site carries is asked about as that site's, a wildcard over a top-level name reads as every site, and an extension the revocation list names stops running

````
PT-FX-67-1  A person adding an extension a Web3site carries can tell the question from a Chrome Web Store add, judged or not
  Added:     2026-11-03, FX-67, branch wip/int-FX-67
  Check:     That a person who reads the question for an extension a Web3site carries, with no Web3 Score for the site, says whose copy it is and that the Chrome Web Store did not publish it, before they press Add extension
  Why here:  The specs read the title and the facts as text; only a person says whether 'Add "X" from <site>?' and the first line 'Carried by: <site>, not from the Chrome Web Store' are noticed, and whether a long site name or a long extension name pushes the site out of sight on each system's font
  Setup:     A normal window on a fresh profile on Windows and on macOS; a fixture Web3site at a local name that declares a packed extension and is judged by no Web3 Score provider; a second run with a provider that judges it Level 3; the Chrome Web Store page of any extension open in another tab to compare
  Steps:     1. Open the fixture site, open its site info and press Add to browser on the extension. 2. Without pressing anything, ask the person where the extension comes from. 3. Repeat on the second run. 4. Add an extension from the Chrome Web Store and compare the two questions. 5. Repeat step 1 with an extension whose name is 60 letters long
  Expected:  Steps 1 to 3: the person names the site, and says it is not the store's. The title names the site, the first line under the message reads 'Carried by', and the score line reads 'not judged, for the copy <site> carries' or the level. Step 4: the two questions differ in the title and the first line. Step 5: the title may cut the site off, and the first line still names it
  Failure:   A person who takes the extension for one of the store's, or who does not see the first line, or a first line that is cut so that the site is not named
  Evidence:  A screenshot of each question on each system, and the person's own words for where the extension comes from
  Status:    open

PT-FX-67-2  An extension a Web3site carries that the revocation list names is not running after a restart, and cannot be switched back on, on Windows and macOS
  Added:     2026-11-03, FX-67, branch wip/int-FX-67
  Check:     After the revocation list names the file or the site of an extension a Web3site carries, the extension does nothing on any page, in a normal and a private window, after a restart of the browser, its row reads 'Turned off by Orivon', and its switch in Extensions and in the integrations list will not turn it on
  Why here:  The specs swap the list between two fetches of a fixture and read the registry; only a real extension on a real page, on each system, shows that nothing of it still runs before the pass that switches it off, and that the private window starts without it
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the revocation list served from this computer (`ORIVON_TEST_REVOCATIONS_URL`); a fixture Web3site that carries an extension which writes its name on every page it runs on, added from the site; a page at another address, open in a tab
  Steps:     1. With an empty list, open the other page and read the name the extension writes. 2. Serve a list that names the hash of the carried file, wait for the next fetch, and reload the page. 3. Open Extensions and orivon://integrations and try to switch the extension on. 4. Quit and start the browser, open the page and a private window on the page. 5. Serve a list that no longer names it, restart, switch the extension on, and reload the page. 6. Remove the extension
  Expected:  Step 1: the name is on the page. Step 2: it is gone after the reload, and the row reads 'Turned off by Orivon: <reason>'. Step 3: the switch does not turn it on, in either place. Step 4: nothing is written, in the normal and in the private window. Step 5: switching it on works and the name is back. Step 6: removing it works at every point
  Failure:   The name on the page after step 2 or 4: the extension still runs. A switch that turns it on while the list names it. An extension that is still off in step 5 with no way to turn it on
  Evidence:  A screenshot of the page and of the row after steps 1, 2 and 4, and the log lines of the run
  Status:    open
````


### FX-75 A Boltz leg whose coins are locked always reaches its refund or its end: one missed read never fails it, a crowded swap address never blocks the refund, a late claim ends it paid, the refund key is the swap's own, a lapsed invoice is never locked again

````
PT-FX-75-1  A Lightning leg Boltz never pays is taken back by the refund the person signs once the refund height is reached
  Added:     2026-11-04, FX-75, branch wip/int-FX-75
  Check:     That a payment whose lockup is mined and which Boltz never pays reaches its refund height, asks the person for the refund signature, sends a refund that confirms, and ends refunded, with the payment never shown as failed on the way
  Why here:  The unit tests replay each missed read, a crowded swap address and a late claim against fakes of the node and of Boltz; only a regtest chain with a stand-in for Boltz shows that the refund the wallet signs is accepted at the height, that the sheet is found with no tab open, and that the panel reads as a person expects while the leg waits
  Setup:     A test build of this branch (node scripts/build-e2e.mjs) with ORIVON_DEVNETS=1, the bitcoind regtest with Esplora of test/support/devnets, and the Boltz regtest stand-in of test/integrations/e2e-pay-boltz-regtest.test.ts made to take the swap and never pay the invoice; a profile whose built-in Account is funded on regtest; a local page that calls orivon.pay for a Lightning invoice of 5,000 satoshis
  Steps:     1. Request the payment, confirm and sign the lockup, then close the page's tab. 2. Mine one block so the lockup confirms, and read the payment in the wallet's popover. 3. Mine to the swap's refund height. 4. Read the sheet that opens over orivon://wallet/activity (payee and amount), decline it once, read the payment in the popover, press Ask again, then sign it. 5. Mine one block. 6. Read the payment in the popover and the explorer's page of the refund
  Expected:  Step 2: the payment reads as paying, never as stopped. Step 3: the payment reads 'Now: your refund is waiting for your signature' and not before the height. Step 4: the sheet is anchored on the wallet's page with the asker line 'A payment in progress', reads the person's own address and an amount a fee below the lockup; declining keeps the payment waiting for the refund with Ask again offered, and signing sends it. Step 5 and 6: the payment reads that the funds came back to the wallet, and the explorer shows the refund paying the person's own address
  Failure:   A payment shown as stopped (the network did not carry a step) at step 2 or 3: a missed read ended a leg whose coins are locked. No refund sheet after the height: the leg did not become refund-pending. A refund the network refuses: the height, the sequence or the key is not the swap's
  Evidence:  A screenshot of the popover at steps 2, 3 and 6, the sheet of step 4, and the explorer's page of the refund
  Status:    open
````
### FX-76 The payment sheet keeps its tab held across a navigation the page starts, the page learns nothing from focus about a failed leg, a lowered first leg is not offered again, and a later leg's payee is checked before any funds move

````
PT-FX-76-1  A page that navigates itself while the first leg's sheet is open cannot put a transaction sheet of its own ahead of the next leg, on Windows and macOS
  Added:     2026-11-04, FX-76, branch wip/int-FX-76
  Check:     That a two-leg payment keeps its tab to itself when the paying page starts a navigation the person did not ask for: the next leg's sheet is the payment's own with its step line, no sheet of the page opens before it, and the page learns only the fixed unreachable answer if the payment fails
  Why here:  The unit specs drive the hold with a stand-in tab's events and a stand-in sheet; only a person in each system's real window reads which sheet came up next, whether it says "Step 2 of 2", and whether the dimmed page behind it was ever left live between the sheets
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a fixture page on a connected site that asks for a payment over the test build's two-leg fake facilitators, then navigates itself to a same-origin address that answers 204 while the first leg's sheet is open, and asks for a transaction through window.ethereum for a different amount at the same moment
  Steps:     1. Press Pay in the route sheet and confirm Step 1 of 2 in its sheet. 2. Let the page start its navigation and read the sheet that comes up next without pressing anything. 3. Confirm that sheet. 4. Read the page's log of what it was answered, and whether any sheet of its own came up before the end of the route. 5. Repeat with the page reloading itself instead, and once more with the first leg's sheet cancelled by the page's navigation.
  Expected:  Step 2: the sheet is the payment's second leg, headed "Step 2 of 2", and the page's own transaction has no sheet yet. Step 4: the page's own sheet is asked only after the route has ended, and the page was told nothing but the fixed unreachable answer or its receipt. Step 5: the same each time, and a leg whose tab sheet the page cancelled is asked again at once over the wallet's activity page, naming "A payment in progress" and the site.
  Failure:   A sheet of the page's own ahead of the second leg, or a second-leg sheet without its step line: the page ended the hold. The page's window blur and focus events counted per sheet: the sheets gave focus back to the page.
  Evidence:  A screenshot of the sheet after step 2 on each system, and the page's log of its events and answers
  Status:    open
````

### FX-78 A code grant is recorded under, and a question is softened by, the document the asking tab shows, not the mount the site holds now

````
PT-FX-78-1  A question asked by a page that came over plain HTTP is not softened after the site is loaded again from a checked source, on Windows and macOS
  Added:     2026-11-05, FX-78, branch wip/int-FX-78
  Check:     With the HTTP row On, a .eth Web3site document that came over plain HTTP asks for a risk-8 code in its first tab after a second tab has loaded the same name from its checked source: the question is drawn at its full risk (red, two presses) and the grant, once allowed, is not asked about again when the name next loads over plain HTTP.
  Why here:  The unit tests set the tab's record of its document and the mount the site holds apart by hand; only two real tabs on each system's network, a real provider rating the name Level 4, and a real question drawn in the first tab show that the red and the two presses follow the document the first tab runs and not the mount the second tab made.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the HTTP row On and the IPFS row Off in Settings, Load sites from, and Soften the questions of a Level 4 site on (the default); a .eth name (or a test fixture name) with both a content.http record and a contenthash record whose files are checked, that the first Web3 Score provider in the order rates Level 4 and no provider warns about, and a page with a button that calls orivon.use for a code with a risk-8 group.
  Steps:     1. Open the name in a first tab and read the mark in the address bar. 2. Set the IPFS row to On and first in the order, and open the name in a second tab. 3. Go back to the first tab, without reloading it, and press the button. 4. Read the question, then press Allow. 5. Close both tabs, set the IPFS row to Off again, and open the name.
  Expected:  Step 1: the mark reads Unprotected. Step 2: the second tab loads from the checked record and its mark reads the level the provider gave. Step 3: the question for the code is drawn. Step 4: its risk-8 row is red with the double press, with no softening, and Allow keeps the grant. Step 5: the page loads over plain HTTP with no question about the grant, because it was given on a page that was already served over plain HTTP.
  Failure:   An amber row with one press in step 4: the question was softened by the mount the second tab made. A question in step 5: the grant was recorded as one given while the files were checked.
  Evidence:  A screenshot of the address bar after step 1 and of the question in step 4 on each system
  Status:    open
````
### FX-77 A THORChain deposit, a Uniswap swap and a Boltz lockup are not sent after the request's deadline, and a refund that waits for another Account says which Account signs it

````
PT-FX-77-1  A Boltz lockup signed and not sent before the site's deadline passed is never sent afterwards, and the coins never leave
  Added:     2026-11-04, FX-77, branch wip/int-FX-77
  Check:     That a Lightning payment whose lockup was signed and held, and which the browser takes up again only after the request's deadline, ends past its deadline with nothing sent, the coins still in the wallet, and the panel saying so
  Why here:  The unit tests replay the held lockup against fakes of the node and of Boltz; only a stopped and restarted browser over a regtest chain shows that the file really holds the signed bytes, that the relaunch sends none of them, and that the panel reads as a person expects
  Setup:     A test build of this branch (node scripts/build-e2e.mjs) with ORIVON_DEVNETS=1, the bitcoind regtest with Esplora of test/support/devnets and the Boltz regtest stand-in of test/integrations/e2e-pay-boltz-regtest.test.ts; a profile whose built-in Account is funded on regtest; a local page that calls orivon.pay for a Lightning invoice of 5,000 satoshis with a deadline a few minutes away
  Steps:     1. Request the payment, confirm and sign the lockup, and stop the browser at once (before it is sent). 2. Wait until the deadline has passed, and a further ten minutes. 3. Start the browser again and open the wallet's popover. 4. Read the funds of the Account on the explorer
  Expected:  Step 3: the payment reads 'It stopped: the deadline the site set for this payment passed.' and 'Nothing was sent.', with Dismiss offered and no signature sheet asked. Step 4: the lockup is not on the chain or in its mempool and the Account holds what it held before the payment
  Failure:   A lockup on the chain after the deadline: the held bytes were sent late. 'A transaction was sent' on the card: the panel does not know the leg was given up before its first send. A signature sheet at step 3: the browser asked for something it must not
  Evidence:  A screenshot of the popover at step 3 and the explorer's page of the Account
  Status:    open

PT-FX-77-2  A refund that falls due while another Account is main says which Account signed the swap and to make it main, and is signed once it is
  Added:     2026-11-04, FX-77, branch wip/int-FX-77
  Check:     That a Boltz refund due while another Account is the main Account names the Account the swap was made with, says to make it the main Account, signs nothing, and is signed once that Account is main again
  Why here:  The unit tests replay the refusal with a wallet that answers another key; only a profile with two Accounts shows the name the person knows the Account by, that nothing is asked while the other Account is main, and that Ask again then signs the refund the network accepts
  Setup:     The setup of PT-FX-77-1, a profile with a second Account of the built-in wallet with its own name, and the Boltz stand-in made to take the swap and never pay the invoice
  Steps:     1. With the first Account main, request the payment, sign the lockup and mine a block. 2. Make the second Account the main Account. 3. Mine to the swap's refund height and open the payment in the popover. 4. Press Ask again and read the popover. 5. Make the first Account the main Account again, press Ask again, and sign the refund. 6. Mine one block and read the popover
  Expected:  Step 3 and 4: the card reads that the refund waits for the first Account, by the name it has in the wallet, and to make it the main Account to sign the refund; no refund sheet opens. Step 5: the sheet opens and the refund goes out. Step 6: the card reads that the funds came back to the wallet
  Failure:   The card reading 'your refund is waiting for your signature' with no Account named: the refusal is shown as an ordinary wait. A sheet at step 3 or 4: a refund was asked of the wrong Account's key. No Account name at step 3 for a payment made after this change: the swap did not keep the Account it was made with
  Evidence:  A screenshot of the popover at steps 3, 4 and 6, and the sheet of step 5
  Status:    open
````

### FX-79 A broad-risk code a page that came over plain HTTP uses is asked about again at its use, and the shield of a page a content.https server sent stays at that server's level after the site is loaded again from a checked source

````
PT-FX-79-1  A code allowed in another tab is asked about again when a page that came over plain HTTP uses it, on Windows and macOS
  Added:     2026-11-05, FX-79, branch wip/int-FX-79
  Check:     With the HTTP row On, a .eth Web3site document that came over plain HTTP in a first tab is asked, before it gets the handle, whether to use a risk-8 code that the person allowed in a second tab of the same site loaded from its checked source; Load from the server keeps the grant as given under plain HTTP so it is not asked again, and Not now takes it back.
  Why here:  The unit tests put a stand-in for the question and set the tab's record by hand. Only two real tabs on each system, a real name with a checked record and a content.http record, and the real question drawn in the first tab show that the second tab's grant does not reach the first tab's page unasked.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the HTTP row On in Settings, Load sites from, and the IPFS row Off at first; a .eth name (or a test fixture name) with both a content.http record and a contenthash record whose files are checked; a page of it with a button that calls orivon.use for a code with a risk-8 group and then a function of the handle.
  Steps:     Run A. 1. Open the name in a first tab and read the mark in the address bar. 2. Set the IPFS row to On and first in the order, open the name in a second tab, press the button there and press Allow on the question. 3. Go back to the first tab, without reloading it, and press the button. 4. Read the question and press Load from the server. 5. Press the button in the first tab again. Run B. 6. Close both tabs, take the site's grant of the code back in site info (or start from a fresh profile), and repeat steps 1 to 3 in new tabs. 7. Press Not now. 8. Press the button in the first tab again, then in the second tab. 9. Close both tabs, open the name again (IPFS row On) and press the button.
  Expected:  Step 1: the mark reads Unprotected. Step 2: the second tab loads from the checked record and the code is allowed there, with no second question in that tab about the group just allowed. Step 3: the question that a load over an unchecked source asks is drawn in the first tab, naming the server and listing the risk-8 group with its switch on. Step 4: the handle is answered and the function runs. Step 5: it runs with no question. Step 7: the button answers denied, as for a Not now, and the grant is gone. Step 8: both tabs are answered null with no question, for the rest of the visit. Step 9: the code is asked about as for a first use.
  Failure:   A handle in step 3 with no question: the use did not look at the document the first tab runs. A question in step 5: the confirmation was not kept. A handle in step 8, or a question in either tab: the refusal was not kept for the visit. No question in step 9: the grant was not taken back. A switch left off in the question that Load from the server did not take back: the revoke missed the kind.
  Evidence:  A screenshot of the question in step 3 and of the denied answer in step 7 on each system, and the page's log of its answers
  Status:    open
````

````
PT-FX-79-2  The shield and the questions of a page a content.https server sent stay at that server's level after the site is loaded again from a checked source, on Windows and macOS
  Added:     2026-11-05, FX-79, branch wip/int-FX-79
  Check:     A .eth Web3site document that a content.https server sent in a first tab keeps the server's level (Level 1, the Web2 mark) on its shield and in site info after a second tab loads the same name from its checked source, and a risk-7 question asked in the first tab is not softened.
  Why here:  The unit tests give the tab's record and the mount the site holds by hand. Only two real tabs on each system, a real https server and a real provider rating the name Level 4 show that the first tab's shield and the colour and press count of its question follow the document it runs and not the mount the second tab made.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the IPFS row Off at first and Soften the questions of a Level 4 site on (the default); a .eth name (or a test fixture name) with a content.https record on a server with a valid certificate and a contenthash record whose files are checked, that the first Web3 Score provider rates Level 4 and no provider warns about; a page with a button that calls orivon.use for a code with a risk-7 group.
  Steps:     1. Open the name in a first tab and read the shield and site info. 2. Set the IPFS row to On and first in the order, and open the name in a second tab; read its shield. 3. Go back to the first tab, without reloading it, read the shield and site info again, press the button and read the question.
  Expected:  Step 1: Website Level 1 with the Web2 mark, naming the server. Step 2: the second tab reads the level the provider gave, from the checked files. Step 3: the first tab's shield and site info still read Level 1 and the server, and the risk-7 row is shown in full, with the double press and without the softening.
  Failure:   The first tab's shield reading the level of the second tab: the shield followed the mount the site holds. An amber row with one press in step 3: the question was softened by the mount the second tab made.
  Evidence:  A screenshot of both tabs' shields after step 2 and of the question in step 3 on each system
  Status:    open
````

### FX-83 A failed Boltz swap is refunded to a fresh address from the person's own Bitcoin list, taken when the refund falls due, and the signer proves the address is theirs

````
PT-FX-83-1  A Lightning payment whose invoice never gets paid is refunded to a new address of the person's own Bitcoin list, taken when the refund is due and not before, and not to the address that funded the lockup, on Windows and macOS
  Added:     2026-11-05, FX-83, branch wip/int-FX-83
  Check:     That a swap takes no address of the wallet's when it is made or when it is paid; that the refund of one whose invoice never got paid goes to a new address of the main Bitcoin Account's own list (an index no site or group of addresses holds), taken right before the refund is signed, which the sheet reads as coins taken back; and that the address that funded the lockup receives nothing
  Why here:  The unit tests replay the signer with a seed of their own and a wallet that answers by hand. Only a real profile with a real Account, a regtest chain and the service's stand-in show that the address the swap kept is the next unused index when the refund falls due, that the sealed signer proves it from the real seed, that the sheet reads it as the person's own, and where the coins land
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account is funded on regtest (node scripts/build-e2e.mjs with ORIVON_DEVNETS=1, the bitcoind regtest with Esplora of test/support/devnets and the Boltz stand-in of test/integrations/e2e-pay-boltz-regtest.test.ts, made to take the swap and never pay the invoice); a local page that calls orivon.pay for a Lightning invoice of 100,000 satoshis; a second run of the same page whose invoice the stand-in does pay
  Steps:     1. Open the wallet's Addresses view and note the Bitcoin address and the next indexes. 2. Request the payment, confirm it and sign the lockup, mine a block, and read the Addresses view again. 3. Mine to the swap's refund height and open the payment in the popover. 4. Press Ask again, read the sheet, and confirm it. 5. Mine one block and read the popover, the Addresses view and the explorer's page of the funding address and of the Bitcoin address at the next unused index of the list. 6. Quit the browser between steps 3 and 4 on one run, start it again, and repeat steps 4 and 5. 7. On the run whose invoice is paid, read the Addresses view after the payment ends
  Expected:  Step 2: the Addresses view shows no new index. Step 4: the sheet reads that coins are taken back to the person, naming an address that is not the one noted in step 1, and the payment is the person's own. Step 5: the popover reads that the funds came back; the explorer shows the refund on the address at the next unused index of the person's Bitcoin list and nothing new on the funding address; the popover's Bitcoin total grows by the refunded amount even when that index lies past the twenty main addresses (give a site a separate address before step 2 to make it so); the Addresses view labels that index "Kept for a refund". Step 6: the same address, after the restart, and no second new index. Step 7: no index was taken
  Failure:   A new index in the Addresses view at step 2 or 7: the address was taken when the swap was made or paid. A popover total that does not grow after the refund: the refund address is not among the addresses the balance reads. The refund on the funding address: the wallet gave no address, and the log of orivon://report names why. A sheet that states a payment to the address instead of taking coins back: the address was not recognised as the person's own. A different address after the restart: the address was not kept with the swap
  Evidence:  A screenshot of the sheet at step 4, of the Addresses view at steps 2 and 5 and of the explorer's page of both addresses at step 5, on each system
  Status:    open

PT-FX-83-2  After a refund went to an address of the person's own, the wallet's total and the payment sheet count its coins alike, and the report says why a refund went to the funding address, on Windows and macOS
  Added:     2026-11-05, FX-83, branch wip/int-FX-83
  Check:     That the Bitcoin a payment can spend is the receive address it pays from, its change address and the refund's address, so the planner funds no route for an amount the wallet's total does not hold; and that a refund which could not take a fresh address went to the funding address and says why in the report
  Why here:  The unit tests fake the node's coin lists. Only a real profile shows the popover total, the payment sheet's routes and the report side by side after a real refund
  Setup:     The profile left by PT-FX-83-1 after its refund, with the refunded coins as the only Bitcoin the Account holds besides a small balance on the funding address; then a second profile in which the wallet already keeps 100 addresses of its own for refunds (made by taking addresses with refunds of earlier swaps until `triage.json` lists 100 `ownIndexes`; the Addresses view labels those it shows "Kept for a refund"), with a swap whose invoice never gets paid
  Steps:     1. Open the popover and read the Bitcoin total. 2. Request a payment from the local page for more Bitcoin than the total of step 1, and read the routes the sheet offers. 3. In the second profile, take the swap's refund through to confirmation and open orivon://report
  Expected:  Step 1: the total includes the refunded coins. Step 2: no route is offered that starts from Bitcoin for that amount, and a payment for less than the total is offered one. Step 3: the refund went to the funding address, and the report holds a line naming the swap and saying the wallet already keeps 100 addresses of its own
  Failure:   A route offered at step 2 for more than the total, or one that fails when Pay is pressed: the holdings counted coins a payment cannot spend. No line at step 3: the fallback was not logged. A refund that never completes at step 3: it waited for an address instead of falling back
  Evidence:  A screenshot of the popover and of the sheet at steps 1 and 2, and the report's line, on each system
  Status:    open
````

### FX-85 Deleting a Web3site offers each integration and extension installed from it, to remove or keep

````
PT-FX-85-1  The Delete of a Web3site lists what it added to the browser, unticked, and removes only what is ticked, on Windows and macOS
  Added:     2026-11-05, FX-85, branch wip/int-FX-85
  Check:     After an integration and an extension are installed from a Web3site, the armed Delete in Settings > Web3sites lists both with an empty box each; the site's data goes whatever is ticked, the ticked extension is removed from Extensions, and the integration that was not ticked is still in Integrations, working.
  Why here:  The unit and end-to-end tests drive the page with a fixture site and a stubbed file manager; only a real site's integration and extension on each system's own Settings page show that the rows read well, that a box ticked with the mouse survives the page drawing again, and that the extension leaves the toolbar when its row is ticked.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares one integration (a Web3 Score provider or a search engine) and one extension; the site opened once and given a permission, so that Settings > Web3sites lists it.
  Steps:     1. Add both from the site (Brings its own, Add to browser, and the extension's own question). 2. Open Settings > Web3sites, open the site's row and press Delete once. 3. Read the rows under the button, tick the extension's box only, and wait ten seconds without pressing anything. 4. Press Click again to delete. 5. Open the Integrations page and its Extensions view.
  Expected:  Step 2: the button reads Click again to delete, and under it a line saying what the site added stays in the browser unless ticked, then one row each for the integration and the extension, each with an empty box and its kind in grey. Step 3: the extension's box is ticked, the integration's is not, and Delete is still armed after the wait. Step 4: the row leaves the list, and the line at the top says it was deleted and that the extension was removed from the browser too. Step 5: the integration is still listed, on, with the site's address as its source; the extension is not listed and its icon has left the toolbar.
  Failure:   The integration gone with the site: the default of its box was not kept. The extension still listed: the ticked box was not sent. Delete no longer armed after the wait: the wait did not start over at the tick.
  Evidence:  A screenshot of the rows in step 2 and of the list in step 4 on each system, and of the Integrations page in step 5
  Status:    open
````

````
PT-FX-85-2  A dashboard the Delete of its site leaves installed still fills the new tab, and a library goes with the last integration, on Windows and macOS
  Added:     2026-11-05, FX-85, branch wip/int-FX-85
  Check:     After a Web3site's dashboard is installed and chosen as the new tab, the site's Delete with the dashboard's box unticked leaves the new tab drawing its page with the list of installed integrations; a site that also brought a shared library loses the library only with its last integration, and the line after the Delete names it.
  Why here:  The unit tests give the dashboard its list again over a fake broker; only a real dashboard on each system's own new tab shows that the page still reads the list after the site's permissions are gone and does not fall back to Orivon's new tab with an empty list.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares a dashboard, a second integration and a shared library, the site opened once and given a permission so that Settings > Web3sites lists it.
  Steps:     1. Add everything the site brings and choose its dashboard on the Integrations page (Dashboards, Use). 2. Open Settings > Web3sites, open the site's row and press Delete, then again with every box unticked. 3. Open a new tab. 4. Open the site and allow a permission it asks for, so that its row is listed again; open the row, press Delete, tick the second integration only and press again. 5. Allow a permission once more and Delete, ticking the dashboard, which is now the site's last integration.
  Expected:  Step 3: the new tab shows the dashboard's page with the integrations listed, as before the Delete. Step 4: the line after the Delete names the second integration and no library, and the Integrations page still lists the library. Step 5: the line names the dashboard and the library, and the Integrations page lists nothing from the site (the new tab is Orivon's own again).
  Failure:   A new tab with the dashboard's page empty or Orivon's own new tab with a notice: the list was not given back. The library listed with a row of its own in the question, or still installed after the last integration went: the library was taken for an item.
  Evidence:  A screenshot of the new tab in step 3 and of the line after the Delete in steps 4 and 5 on each system
  Status:    open
````

````
PT-FX-85-3  A list the person switched off stays off after the Delete of its site, and a library goes with a widget that is the last thing left, on Windows and macOS
  Added:     2026-11-05, FX-85, branch wip/int-FX-85
  Check:     After a Web3site's dashboard is installed and its list switched off, the site's Delete with every box unticked leaves the list off and the dashboard installed; a site that brought a shared library and a widget loses the library with the widget when the widget is the last thing ticked, and the line after the Delete names it.
  Why here:  The unit tests give the list back only when the site held it, and sweep the library after a widget over fakes; only the real Permissions page of a site and the real Integrations page on each system show that the list is still off, and that no library row is left behind a widget.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares a dashboard, a widget, an integration and a shared library, the site opened once and given a permission so that Settings > Web3sites lists it.
  Steps:     1. Add everything the site brings and choose its dashboard as the new tab. 2. On the site's Permissions row, switch off the list of the integrations you installed. 3. Press Delete, then again with every box unticked, and read the site's permissions after allowing one again. 4. Open the site and allow a permission it asks for, so that its row is listed again, and Delete, ticking the integration and the dashboard but not the widget. 5. Do the same once more, ticking the widget.
  Expected:  Step 3: the list is still off and the dashboard is still installed. Step 4: the library is still on the Integrations page, and the line does not name it. Step 5: the line names the widget and the library, and the Integrations page lists nothing from the site.
  Failure:   The list on again after step 3: the Delete gave it back although the person had switched it off. The library still listed after step 5, or named in the line of step 4: it was swept or named with the wrong row.
  Evidence:  A screenshot of the permissions in step 3 and of the line after the Delete in steps 4 and 5 on each system
  Status:    open
````

### FX-84 orivon.pay from a page a plain-HTTP content.http server sent opens the payment sheet marked Unprotected

````
PT-FX-84-1  The payment sheet of a page a plain-HTTP server sent carries the red Unprotected mark and takes two presses, and a plain http:// page is still turned away, on Windows and macOS
  Added:     2026-11-05, FX-84, branch wip/int-FX-84
  Check:     That a .eth name whose only reachable record is content.http (the HTTP row on) opens a payment sheet with the red Unprotected mark the address bar shows and a line saying its files came from a server nothing could check, that Pay on it takes two presses, that Cancel leaves nothing paid, and that a page whose own address is plain http:// to another computer is answered unavailable with no question and no sheet.
  Why here:  The end-to-end spec draws the sheet on loopback sites under a test resolver and reads its text; only a real name with a real plain-HTTP record on each system shows whether the mark, the line and the second press read as a warning to a person, and whether the sheet's header holds the mark without cutting the origin.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the HTTP row set to On in Settings, Load sites from, and some holdings in the Account; a .eth name (or a test fixture name) whose only record is content.http naming a static page with a button that calls orivon.pay for 25 USD in USDC; the same page served as http://<a name on the local network> on a second computer or a hosts-file name.
  Steps:     1. Open the .eth name and read the mark in the address bar. 2. Press the Pay button, answer Allow on this site, wait for the sheet's guard, and read the sheet in the light theme and again in the dark theme. 3. Press Pay once and read the button, then wait out the window for the second press. 4. On a fresh sheet press Pay twice within the window, and reject the first signature that is asked. 5. Press Cancel on a fresh sheet. 6. Open the plain http:// page and press its button.
  Expected:  Step 1: the mark reads Unprotected. Step 2: the sheet's facts strip shows a solid red Unprotected plate with white text, the same word and colour as the address bar, and under it the line that the page's files came over plain HTTP from a server nothing could check; the strip's stripe and risk word are red (High risk); in both themes the plate and the line are readable and the origin is not cut off. Step 3: the first press changes the button to ask for another press and pays nothing; it goes back after the window. Step 4: the second press within the window starts the payment. Step 5: the page ends as denied and nothing is paid. Step 6: the page prints unavailable at once and no question or sheet appears.
  Failure:   A sheet without the plate or its line in step 2: the trust was not read as unprotected for this tab. A single press that pays in step 3: the sheet did not take the red rows' double press. A question or a sheet in step 6: the gate let a page whose own address is plain http through.
  Evidence:  A screenshot of the sheet in each theme on each system, the printed result of each step
  Status:    open

PT-FX-84-2  A bitcoin: link and window.webln.sendPayment on the same unprotected page open the same marked sheet, on Windows and macOS
  Added:     2026-11-05, FX-84, branch wip/int-FX-84
  Check:     That a bitcoin: link the person follows on a page a plain-HTTP content.http server sent, and a window.webln.sendPayment call it makes, each open a payment sheet with the red Unprotected mark and its line, take two presses, and leave nothing paid when cancelled.
  Why here:  The end-to-end specs draw each sheet on loopback names under a test resolver; only a real name with a real plain-HTTP record, with a real wallet protocol handler on each system, shows that the link reaches the sheet inside Orivon rather than a wallet application of the system.
  Setup:     The setup of PT-FX-84-1, and on the page a bitcoin: link with an amount and a button that calls window.webln.sendPayment with a BOLT 11 invoice of a few thousand sats.
  Steps:     1. Open the .eth name. 2. Follow the bitcoin: link and read the sheet. 3. Press Pay once if the sheet offers a route, and cancel. 4. Press the WebLN button, answer Allow on this site, and read the sheet. 5. Press Pay once and cancel.
  Expected:  Step 2: the sheet opens inside Orivon at once, with no question, wearing the red Unprotected mark and its line. Step 3: the first press asks for another and pays nothing. Step 4: the sheet wears the same mark and line. Step 5: the same as step 3, and the page's call rejects with the words of a payment that was not made.
  Failure:   A notice that Orivon could not start the payment, or no sheet, in step 2: the link was refused for the page's source. A sheet without the mark in step 2 or 4: the trust of the page was not read as unprotected on that path.
  Evidence:  A screenshot of each sheet on each system
  Status:    open
````

### FX-88 An integration row this build cannot read is kept, byte for byte, through every save of the registry

````
PT-FX-88-1  A row of an integration that this build cannot read is still in the file after the browser changed the registry, and its site is not released, on Windows and macOS
  Added:     2026-11-06, FX-88, branch wip/int-FX-88
  Check:     After a row of the profile's installed.json is made unreadable to this build, installing, switching off and removing other integrations leaves the row in the file exactly as it was, and deleting its site does not remove the site's files.
  Why here:  The unit tests change the registry over a temporary folder; only a real profile on each system, written by two runs of the browser, shows the file still holds the row after the first run saved, and that the second run, which reads the file again, leaves the site's files where they are.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares one integration (a Web3 Score provider or a search engine); the site opened once and given a permission, so that Settings > Web3sites lists it, and its integration added to the browser, then the browser quit. In the profile folder, open integrations/installed.json in a text editor and change the word "type" of the site's row to "teleport" (the row is then one this build cannot read), keeping a copy of that row's text.
  Steps:     1. Start the browser and open the Integrations page. 2. Install a second integration from another site, switch it off and remove it. 3. Quit the browser and read installed.json. 4. Start the browser, open Settings > Web3sites, open the first site's row and press Delete, then again, with every box unticked. 5. Quit the browser and read installed.json and the folder integrations/bundles. 6. Put the word "type" back in the row and start the browser.
  Expected:  Step 1: the first site's integration is not listed. Step 3: the file holds the row exactly as it was typed, with its spacing and the word "teleport", beside the rows of the integration that is installed. Step 4: the Delete finishes and says nothing about libraries or files. Step 5: the row is still in the file, and the first site's folder is still under integrations/bundles. Step 6: the first site's integration is listed again, on, with everything it had.
  Failure:   The row missing from the file after step 3 or 5: a save wrote only the rows it could read. The site's folder gone after step 4: the release treated the site as one that holds nothing. The integration listed with other settings in step 6: the row was rewritten, not kept.
  Evidence:  The row's text before step 1 and after steps 3 and 5 on each system, and a screenshot of the Integrations page in step 6
  Status:    open
````

````
PT-FX-88-2  A key the browser does not know on an integration's row stays through a switch, and the site cannot add the integration of a row the browser cannot read again, on Windows and macOS
  Added:     2026-11-06, FX-88, branch wip/int-FX-88
  Check:     After installed.json is edited by hand, a row that the browser can read keeps an added key through switching the integration off and on, a row the browser cannot read is refused when its site offers the same integration, and neither row is changed in the file.
  Why here:  The unit tests write and read the file over a temporary folder; only the browser quit and started on each system, with a real site offering the integration again, shows the file as the person would find it and the words the refusal gives.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares two integrations, a search engine and a Web3 Score provider, both added to the browser, then the browser quit. In integrations/installed.json add the member "futureKey": {"a": [1, 2]} to the search engine's row, and change the word "type" of the Web3 Score provider's row to "teleport"; keep a copy of both rows' text.
  Steps:     1. Start the browser, open the Integrations page, switch the search engine off and on again, and quit the browser. 2. Read installed.json. 3. Start the browser and open the site again, so that it offers its integrations. 4. Quit the browser and read installed.json.
  Expected:  Step 1: the search engine is listed and switches; the Web3 Score provider is not listed. Step 2: the search engine's row still holds "futureKey": {"a": [1, 2]} and the provider's row is exactly as typed. Step 3: the offer is refused with the words "This version of Orivon cannot read the entry it holds for" followed by the provider's name, and no question is asked. Step 4: the file is as it was after step 2.
  Failure:   "futureKey" missing in step 2: the row was written from the keys the browser knows. A second row of the provider, or the original gone, in step 4: the browser added the integration over the row it could not read.
  Evidence:  Both rows' text after steps 2 and 4 on each system, and a screenshot of the refusal in step 3
  Status:    open
````
````
PT-FX-88-3  A site that holds a row the browser cannot read keeps its libraries and its files through a Delete, and another site is still released, on Windows and macOS
  Added:     2026-11-06, FX-88, branch wip/int-FX-88
  Check:     After installed.json is edited by hand so that the library row of one site is one the browser cannot read, Delete of that site, with its integration ticked, leaves the site's library copies and files in place, and Delete of another site that left files behind still releases them.
  Why here:  The unit tests use fakes of the library store and of the files folder; only the real folders of a profile on each system show the copies and the files still there after the Delete, and the Delete of the second site releasing its own.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; two .eth names (or test fixture names), the first whose manifest declares an integration and a library, the second an integration and a library, all added to the browser, then the browser quit. In integrations/installed.json change the word "type" of the first site's library row (its id ends with the library's id) to "teleport"; keep a copy of its text and of the folder of the library copies.
  Steps:     1. Start the browser and open Settings, Web3sites. 2. Press Delete on the first site, read the question, tick the site's integration and confirm. 3. Quit the browser and read installed.json and the folder of library copies. 4. Start the browser and press Delete on the second site, tick its integration and confirm. 5. Quit the browser and look at the folder of the second site's files and of the library copies.
  Expected:  Step 2: the question lists the integration and names no library; the Delete finishes and says nothing about libraries or files. Step 3: the library's row is in the file exactly as typed, the first site's integration is gone from the file, and every library copy is still in its folder. Step 5: the second site's files folder is gone, and so is the copy of its library.
  Failure:   A library named in step 2, or a copy missing in step 3: the Delete let go of what a row it cannot read may need. The second site's folder still there in step 5: the rows of the other site were treated as unread.
  Evidence:  The question in step 2 as a screenshot, the row's text and the list of copies after step 3 on each system
  Status:    open
````

````
PT-FX-88-4  A row the browser cannot read that names no site holds every site through a Delete, and the report says what the browser kept, on Windows and macOS
  Added:     2026-11-06, FX-88, branch wip/int-FX-88
  Check:     After installed.json is edited by hand to hold a row that names no site, Delete of any site with its integration ticked leaves the site's library copies and files in place, the row stays exactly as typed, and orivon://report lists a note that says the browser kept a row it cannot read.
  Why here:  The unit tests use fakes of the library store and of the files folder; only the real folders of a profile on each system show the copies and the files still there, and only the report page shows the note a person would send.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares an integration and a library, both added to the browser, then the browser quit. In integrations/installed.json add a last element to the list "entries": {"type": "teleport"}, and, as a second case, {"id": "x.eth#y", "origin": "x.eth", "type": "teleport"}; keep a copy of both texts and of the folder of the library copies.
  Steps:     1. Start the browser and open orivon://report. 2. Open Settings, Web3sites, press Delete on the site, tick its integration and confirm. 3. Quit the browser and read installed.json and the folder of library copies and of the site's files. 4. Remove both elements from installed.json, start the browser and press Delete on the site again.
  Expected:  Step 1: the report lists a note that the browser kept 2 installed integration entries it cannot read. Step 2: the question names no library and the Delete finishes. Step 3: both rows are in the file exactly as typed, and the library copy and the site's files are still in their folders. Step 4: the site is no longer listed, or the Delete finishes and says what it removed.
  Failure:   The library copy or the files gone after step 2: a row that names no site was read as no one's. A note missing in step 1: the kept rows are only in the log.
  Evidence:  The report in step 1 as a screenshot, and both rows' text and the list of copies after step 3 on each system
  Status:    open
````
### IX-01 The integration status chip sits before the Web3 mark in the address pill

````
PT-IX-01-1  The status chip stands left of the level mark with an even gap, reads in both themes at three widths, and Tab reaches it first, on Windows and macOS
  Added:     2026-11-05, IX-01, branch wip/int-IX-01
  Check:     That "Asking your Ethereum node..." sits to the left of the Web2 / Web2.5 / Web3 mark in the address pill, with the same small gap as the other chips and no overlap, in the light and dark themes at a wide window, at 700 px and at the 500 px floor, and that the Tab key reaches the chip before the mark.
  Why here:  The end-to-end spec compares the two rectangles and the visual spec compares pixels on Linux; only a real name that is slow to resolve on each system shows whether the order and the gap read well beside the system's own font rendering and window frame, and whether the keyboard order feels right to a person.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose resolution the test holds for about 30 seconds; a tab already showing an ordinary website, so the mark is drawn.
  Steps:     1. In the light theme, type the slow .eth name in the address bar of the tab that shows the website and press Enter; wait one second and read the pill. 2. Press Tab from the address field and note which control takes focus first and second in the pill. 3. Shrink the window to 700 px wide, then to 500 px wide, and read the pill at each. 4. Repeat steps 1 to 3 in the dark theme.
  Expected:  Step 1: the chip, a ring and the words, stands to the left of the mark, then the tunnel button, with a gap about the width of the one between the mark and the tunnel button, and nothing overlaps. Step 2: the chip takes focus before the mark. Step 3: at 700 px the words are cut short with an ellipsis and the mark still shows to the chip's right; at 500 px the chip is the ring alone and the mark is gone. Step 4: the same, with the words readable on the dark plate.
  Failure:   The mark to the left of the chip: the order of the pill's controls is the old one. The ring touching the mark, or a wide empty space beside it: the gap between the two is wrong. The mark and the chip both showing at 500 px: the narrow rule stopped hiding the mark.
  Evidence:  A screenshot of the pill at each width in each theme on each system
  Status:    open
````
### IX-07 One Web3 mark style that every surface imports, so a change in one place changes all

````
PT-IX-07-1  The mark and the shield look the same in the address bar, the Web3 Score card, the payment sheet, the question panel and the site info, in both themes, on Windows and macOS
  Added:     2026-11-05, IX-07, branch wip/int-IX-07
  Check:     That the Web2, Web2.5, Web3, Web? and Unprotected marks and the four level colours of the shield read the same on every surface that draws them, from the one stylesheet, on each system's own fonts and display
  Why here:  The end-to-end specs and the pixel comparison run on Linux only; the stylesheet is shared by six entries, and only a person on Windows and on macOS sees whether the card's smaller mark (18px, with the dot's ring) and the bar's mark (20px) read as one style, and whether the colours hold in both themes
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a Web3 Score provider that scores a site at Level 3 or 4 (a fixture name will do), a plain http:// page served over a .eth name's content.http record for Unprotected, and the system theme switched between light and dark
  Steps:     1. Open a standard https site and read the mark in the address bar. 2. Press the mark and read the Web3 Score card: the four level rows, each with its shield and its mark, and the gray Web? mark in the note. 3. Open a site scored Level 3 or 4 and read the bar's mark and the shield's colour. 4. Open the Unprotected page, press Pay to open the payment sheet, and read the red mark there and in the bar. 5. Open a question a site raises (an install or a code grant) from a scored site and read the shield beside the asker. 6. Open the site info on each page and read the shield. 7. Repeat in the other theme
  Expected:  The same colours on every surface: Level 1 red, 2 orange, 3 yellow, 4 green; Web2 orange, Web2.5 yellow, Web3 green, Web? gray, Unprotected a solid red plate with white text and a white dot. The card's marks are two pixels lower than the bar's and carry the same ring round the dot; nothing else differs between the card and the bar
  Failure:   A mark or a shield without its colour on one surface: that entry does not import the shared stylesheet. A mark in the card without the ring round its dot, or taller than the bar's: the card lost its small modifier
  Evidence:  A screenshot of each surface in each theme on each system
  Status:    open
````
### IX-06a Built-in integrations show the real service's mark, readable in both themes

````
PT-IX-06a-1  Each built-in's mark is the right service's and reads on the light and the dark theme, on Windows and macOS
  Added:     2026-11-05, IX-06a, branch wip/int-IX-06a
  Check:     That every built-in row on orivon://integrations, the page of one integration, a Health card and the cards of the Available networks popup show the mark of the service the row is (Orivon's own mark for a feature of Orivon's), that no mark vanishes or turns muddy on either theme, and that a search engine whose mark is not bundled (Google, Bing, Ecosia) shows its letter tile.
  Why here:  The end-to-end specs prove a mark is drawn from a file the build bundles and that a missing one falls back to the tile; only a person looking at real screens can tell whether it is the right brand, whether a thin or dark mark reads on a dark surface, and whether a plate or a 32 px mark looks blurred or cut at the 32 and 44 px sizes.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; the light theme and the dark theme in turn (Settings, Appearance); to see a card on Health, an installed integration that fails or a built-in switched off and its dependants.
  Steps:     1. Open orivon://integrations and read each type's list in turn: Network nodes, Name resolution, Loading, Tunnel, Search, Scores, Payments, Crypto, Address lists, Accounts, Extensions, Standards and Libraries. 2. Open Helios's page and read its header. 3. Open Health with the Ethereum light client's switch off and a failing row, and read the cards. 4. Open the Available networks popup. 5. Repeat steps 1 to 4 in the other theme.
  Expected:  Step 1: each service row carries its own mark (Helios, IPFS, Swarm, mempool.space, Chainlink, THORChain, Boltz, ENS, Nym, uBlock Origin, Uniswap, SQLite, Bitcoin, Ethereum, Ledger, Nostr, and DuckDuckGo, Startpage, Brave, Mojeek and Qwant among the search engines), Orivon's mark sits on Orivon's own features (Standards, link schemes, Passwords, the Orivon Account, Loading's owner, HTTPS and HTTP rows, the new tab and Orivon Featured, Attila), Google, Bing and Ecosia show a coloured tile with a letter, and every mark is 32 px, square-edged or rounded as its file is, and not stretched. Step 2: the same mark, larger, beside the name. Step 3: each card shows the mark of its row. Step 4: the Helios, IPFS, Swarm and Nym cards carry theirs at 20 px. Step 5: the black Swarm hexagons sit on a light plate and the white Qwant mark on a dark plate, and no other mark disappears into the page's background.
  Failure:   A letter tile where a mark is expected: the row's id is not in the table of marks or its file did not load. A broken-image icon or an empty gap: the file was not served to the page (the page's content policy). A mark that vanishes in one theme: a plate is missing. The wrong brand on a row: the table of marks names the wrong file.
  Evidence:  A screenshot of Network nodes, Search and Payments, of one integration's page and of the popup, in each theme on each system
  Status:    open
````
### IX-13a EthFS as pure code: a file is read and every byte checked against its pointer, and a write is planned as ordered transactions

````
PT-IX-13a-1  Ethereum's own contracts accept the transactions the library plans, at the pointers it names
  Added:     2026-11-05, IX-13a, branch wip/int-IX-13a
  Check:     That the creation code and the calldata src/protocols/ethfs plans are what the Safe Singleton Factory and the FileStore accept, and that the pointers it names before anything is sent are the addresses they deploy to
  Why here:  The unit tests run a plan against a model of the factory and the store written from their source, and read their vectors from files. Only a node running the real contracts shows that the model is right about the creation code, the CREATE2 address and the encoding of createFileFromPointers.
  Setup:     This branch's tree, the URL of an Ethereum mainnet (or Sepolia) node, reads only: nothing is signed or sent. A scratch vitest spec kept outside the commit that builds an EthfsReader over that node's eth_call, eth_getCode and eth_getStorageAt and imports planWrite from src/protocols/ethfs/write.ts; run it through the heavy wrapper.
  Steps:     1. Plan a write of 1,500 random bytes under a filename nobody has used. 2. Send the first transaction's data to the factory with eth_call and compare the 20-byte answer with the transaction's pointer. 3. Send the plan's second transaction with eth_call and read the error. 4. Read an existing file with readEthfsFile (a two-chunk one such as absence-0.0.1.js.gz), plan a write of the bytes it returned under a new filename, and check the plan has only the file transaction. 5. Send that transaction with eth_call and decode the answer as the result of createFileFromPointers; compare its pointer with the plan's filePointer and with the pointer the file read from. 6. Send both transactions of steps 1 and 4 with eth_estimateGas and compare with estimatedGas.
  Expected:  Step 2: the answer ends with the planned pointer. Step 3: a revert, because the chunk the file lists has no code yet. Step 4: one transaction and two existing chunks. Step 5: the same pointer three times. Step 6: each figure within about 3 percent of the node's.
  Failure:   A different address in step 2: the creation code or the salt is not the FileStore's. A success in step 3: the file call does not need its chunks. A different pointer in step 5: the File is encoded differently from the store's, so an eth:// address named before sending would be wrong. A figure far from the node's in step 6: the gas model has drifted from the contracts.
  Evidence:  The scratch spec's printed pointers and gas figures
  Status:    open
````

````
PT-IX-13a-2  A file planned and signed with a test account is stored on Sepolia and reads back verified
  Added:     2026-11-05, IX-13a, branch wip/int-IX-13a
  Check:     That the whole plan, sent in its order from an account, creates a File that readEthfsFile reads back chunk by chunk with every slice verified, at the pointer the plan named
  Why here:  Nothing in the unit tests spends gas or waits for a block; only a real chain shows that each transaction's limit is enough, that the order is the one the store needs, and that a file written this way is read by the store's own readFile as well.
  Setup:     The scratch spec of PT-IX-13a-1, a Sepolia node URL, and a throwaway account holding a few Sepolia ether (never a real key). A file of about 60,000 bytes from encodeUpload with gzip on, so the plan has three chunks.
  Steps:     1. Plan the write with chainId 11155111 and a filename under a folder from inFolder. 2. Sign each planned transaction with the account and send them in order, waiting for each receipt. 3. Read the file back with readEthfsFile over the same node and decode it with decodeStored and uploaderEncoding. 4. Call the store's readFile for the filename and compare its text with the bytes read in step 3. 5. Plan the same write again.
  Expected:  Step 2: every receipt succeeded and none used more than the transaction's gas. Step 3: verified is true, filePointer equals the plan's, and the decoded bytes equal the original. Step 4: the same text. Step 5: alreadyPublished is true and there are no transactions.
  Failure:   A receipt that ran out of gas: a gas model is too low. A revert on the file transaction: the chunks were not all on chain, or the order is wrong. A different text in step 4: the chunks are cut or joined differently from the store's.
  Evidence:  The receipts' hashes and gas used, and the printed pointers
  Status:    open
````
### IX-02 The built-in Ethereum node is called Helios wherever the person reads its name

````
PT-IX-02-1  Helios is the one name of the Ethereum light client in Integrations, Available networks, a question and Settings, on Windows and macOS
  Added:     2026-11-05, IX-02, branch wip/int-IX-02
  Check:     That the row in Integrations > Network nodes, the card in Available networks, the line "Answered by ..." of a site's first read of Ethereum, the Settings > Web3 rows and the .eth error page all call the Ethereum light client Helios, with no "Ethereum light client" left as a name.
  Why here:  The unit tests compare the strings and the end-to-end specs run with the light client forced off; only a real run with Helios on shows the card's live status words and the question a real site draws read as one name, in both themes and in the words of each system's window.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile, internet reachable, Helios switched on in Settings > Web3. A test page that calls orivon.use for ETH_NET_0_1 and reads the chain id.
  Steps:     1. Open orivon://integrations, choose Network nodes, and read the row for the Ethereum node and the heading of its page. 2. Open the Available networks popup and read the first card while Helios syncs and again once it runs. 3. Open the test page and read the first question. 4. Open orivon://settings/web3 and read the rows about Helios, the Ethereum servers and its state. 5. Switch Helios off in Settings and open a .eth name.
  Expected:  Step 1: the row and the heading read Helios. Step 2: the card is headed Helios and its sentence says Helios, the Ethereum light client, proves what a .eth name points to. Step 3: the question reads "Answered by Helios (this computer)". Step 4: the rows say Helios where they said the light client, and the state row is labelled Helios. Step 5: the error page names Helios, the Ethereum light client, and says why nothing unverified is shown.
  Failure:   "Ethereum light client" or "Orivon's Ethereum light client" as a name in any step: a string was left behind in that surface. A row name that differs from the name in the question: the row and the provider no longer share their one constant.
  Evidence:  A screenshot of each step on each system
  Status:    open
````
### IX-09b Orivon asks the providers about each integration and keeps their verdicts

````
PT-IX-09b-1  A bug report says, for each integration, whether a provider judged it and otherwise why not, naming no site, on Windows and macOS
  Added:     2026-11-05, IX-09b, branch wip/int-IX-09b
  Check:     That the technical details of a report made from orivon://report hold one line for each integration, built-in or installed, that says which provider in the person's order gave the verdict shown and the level, or the reason there is none, and that no line names a site, an integration, a provider or an identifier.
  Why here:  This package keeps the verdicts and the report states them, but nothing reads a verdict until the Integrations surface of the package after this one, so on this package alone every line reads `asking`; the test stays open until that surface is in the build. The unit tests steer a fake provider and the end-to-end specs serve one over loopback; only a real provider on a real network, asked from the page that lists the integrations, shows that the answers land in the time a person waits, that a row never reads asking for good, and that the report preview shows what a person would be willing to send.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, Attila on (the default) and, in one run, a second provider added in Settings, Web3 Scores; two sites' integrations installed, one of them a catalogue and a Web3 Score provider (data only), the other a node with files; the page that lists integrations open (a row reads its verdict only once that page asks for it, so nothing is asked while it is closed).
  Steps:     1. Open the Integrations page and wait ten seconds. 2. Open orivon://report, tick Technical details, and read the integration lines of the preview. 3. Turn Web3 Score mixing off and read the lines again after the page is open another ten seconds. 4. Turn Attila off, with no other provider on, and read them again. 5. Turn Attila on, take the network offline, keep the page open for eleven minutes (the time the files are kept), and read them again.
  Expected:  Step 2: a line for each built-in naming its row (`builtin:` and a name), and a line for each installed integration reading only `installed` and its type; each line says what it is filed under (a bundle, a file, a declaration or a built-in row) and either `judged` with a level and a place in the order, or `no-score`; no line is `asking` after ten seconds, and the report names no site, provider or hash. Step 3: only the first provider's place appears in any line. Step 4: every line reads `no-provider`. Step 5: a line that was judged still reads `judged` (the last verdict stays while no provider can be asked) and one that never was reads `no-answer`.
  Failure:   A line still `asking` after the wait: the ask did not run or did not finish, or a redraw was lost. A name, a site or a hash in a line: the report's reading copies more than it may. A `judged` line gone in step 5: the settled verdict was dropped while the provider could not be asked.
  Evidence:  The preview's integration lines after each step, on each system
  Status:    open
````
### FX-86 A payment spends the coins a Boltz refund paid to the person's own fresh address

````
PT-FX-86-1  The coins a failed Lightning payment's refund brought to a fresh address of the person's own are spent by a later direct Bitcoin payment, in the same transaction as the main address's coins when the amount needs both, with the change back at the main address, on Windows and macOS
  Added:     2026-11-05, FX-86, branch wip/int-FX-86
  Check:     That the Bitcoin a payment can spend includes the coins at the addresses the wallet took for the person's refunds, so the planner offers a route the refund's coins fund and the payment signs and sends; that the sheet shows the change as the person's own; and that a page cannot have the wallet spend those coins by a call of its own
  Why here:  The unit tests replay the signer with a seed of their own, a fake chain and a wallet built by hand. Only a real profile with a real Account on a real chain (signet or mainnet, with a small amount) shows that the sealed signer signs the coin at the refund's index from the real seed, that the node accepts the transaction, and that the popover, the payment sheet and the explorer agree on what was spent
  Setup:     A build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds a little Bitcoin on signet or mainnet; a refund taken by the steps of PT-FX-83-1 (a Lightning payment whose invoice is never paid, taken back at the refund height), after which the Account holds the refunded coins at a fresh address and next to nothing at the main address; a local page that calls orivon.pay for a Bitcoin address of the tester's and, in a second tab, one that calls BTC_0_1.signTransaction with a PSBT it builds for the refund's address
  Steps:     1. Open the wallet popover and the Addresses view and note the refund's address and the Bitcoin total. 2. Request a payment from the local page, in Bitcoin to an address of the tester's, for an amount only the refunded coins hold, and read the routes the sheet offers. 3. Confirm the payment, read the sheet that asks for the signature, confirm it, and mine or wait for one block. 4. Read the popover, the Addresses view and the explorer's pages of the refund's address, the main address, its change address and the payee. 5. Request a second payment for an amount larger than the refunded coins and the main address hold together. 6. In the second tab, ask the wallet to sign the PSBT that spends the refund's coin and read the sheet and the result
  Expected:  Step 2: the sheet offers a Bitcoin route for that amount. Step 3: the sheet reads the payment with its change as coming back to the person, and the transaction is accepted. Step 4: the explorer shows the refund's coin spent, the payee paid exactly the amount and the change at the change address of the main index; the popover total fell by the amount and the fee. Step 5: no route is offered that starts from Bitcoin. Step 6: the sheet for the page's PSBT is shown as for any page, and the wallet signs nothing of the refund's coin: the result is an unfinished transaction or a refusal, never a finished transaction that spends it
  Failure:   No route at step 2: the holdings did not count the refunded coins. A signature that fails at step 3 with the Account refused: the signer did not take the index the request named. A change output sent to the refund's address: the build chose the wrong change address. A finished transaction at step 6: a page reached the refund's coins
  Evidence:  A screenshot of the sheet at steps 2, 3 and 6, of the explorer's pages at step 4, and the page's result at step 6, on each system
  Status:    open
````

### IX-09d A standard's built-in row is filed under an identifier a provider can judge

````
PT-IX-09d-1  A provider's verdict on a Standard's built-in row shows in the list of integrations, on Windows and macOS
  Added:     2026-11-06, IX-09d, branch wip/int-IX-09d
  Check:     That the row Orivon holds for a Standard boundary module (the Standard ETH_0_1, for one) reads the level and mark a Web3 Score provider gave it under the lower-case identifier `integration:builtin:std-eth_0_1`, like any other integration, and that the report names the row as before.
  Why here:  The unit tests compare the identifier a row is filed under; only a real provider that files verdicts under that form, asked from the page that lists the integrations, shows that the row is judged at all.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, and a Web3 Score provider (Attila, once it files built-in verdicts under the lower-case form) that holds a verdict for `integration:builtin:std-eth_0_1`; the page that lists the integrations open.
  Steps:     1. Open the Integrations page, choose Standards, and wait ten seconds. 2. Read the row of ETH_0_1. 3. Open orivon://report, tick Technical details, and read the line of that row.
  Expected:  Step 2: the row reads the provider's level, named, and its mark when the verdict names one, as a built-in named in lower case does. Step 3: the line names the row (`builtin:std-ETH_0_1`) as it is written, says it is filed by a built-in row and reads `judged` with the level.
  Failure:   The row still reads no score while the provider holds the verdict: the row is filed under a form the provider does not hold, or the provider files it under another. A lower-case code in the report's row name: the report renamed the row.
  Evidence:  A screenshot of the row and the report preview's line, on each system
  Status:    open
````

### FX-90 A grant record this build cannot read is kept, byte for byte, through every save of grants.json, and holds its site and its principal

````
PT-FX-90-1  A record of what the person accepted that this build cannot read is still in grants.json after the browser changed the registry, and its site's files stay when the site is deleted, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     After the record of an integration in the profile's grants.json is made unreadable to this build, installing, switching off and removing other integrations leaves the record in the file exactly as it was, and deleting its site does not remove the site's files.
  Why here:  The unit tests change the stores over a temporary folder; only a real profile on each system, written by two runs of the browser, shows the file still holds the record after the first run saved, and that the second run, which reads the file again, leaves the site's files where they are.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares one integration that asks for a permission (a Web3 Score provider), the site opened once and given a permission, so that Settings > Web3sites lists it, and its integration added to the browser, then the browser quit. In the profile folder keep a copy of integrations/installed.json and replace its rows with an empty list ("entries": []). In integrations/grants.json change the number after "grantedAt" in the site's record to the word "yesterday" in quotes, and add after it the key "future": {"a": [1.0, 2]}, keeping a copy of the record's text.
  Steps:     1. Start the browser and open the Integrations page. 2. Install a second integration from another site, switch it off and remove it. 3. Quit the browser and read grants.json. 4. Start the browser, open Settings > Web3sites, open the first site's row and press Delete with every box unticked. 5. Quit the browser and read grants.json and the folder integrations/bundles. 6. Put the copy of installed.json back and the number back after "grantedAt", and start the browser.
  Expected:  Step 1: the first site's integration is not listed. Step 3: the file holds the record exactly as it was typed, with its spacing, the word "yesterday" and the key "future". Step 4: the Delete finishes and says nothing about libraries or files. Step 5: the record is still in the file, and the first site's folder is still under integrations/bundles. Step 6: the first site's integration is listed, on, with every permission it had.
  Failure:   The record missing from the file after step 3 or 5: a save wrote only the records it could read. The site's folder gone after step 4: the Delete treated the site as one that holds nothing. The integration listed with fewer permissions in step 6: the record was rewritten, not kept.
  Evidence:  The record's text before step 1 and after steps 3 and 5 on each system, and a screenshot of the Integrations page in step 6
  Status:    open
````

````
PT-FX-90-2  A site cannot add the integration whose record the browser cannot read, and the record is not changed, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     With a record in grants.json that the browser cannot read and no row for it, the site's offer of the same integration is refused in words that say the browser cannot read what it holds, and the file is left as it was.
  Why here:  The unit tests refuse in the store and in the install plan over a temporary folder; only a real site offering the integration on each system shows the words the person reads and that no second record is written beside the first.
  Setup:     The setup of PT-FX-90-1, with the browser quit.
  Steps:     1. Start the browser and open the .eth name so that it offers its integration. 2. Open the Integrations page and press Add from a site for the same name. 3. Read the notice. 4. Quit the browser and read grants.json.
  Expected:  Step 2: the integration is not offered for adding, or is refused. Step 3: the notice says that this version of Orivon cannot read the entry it holds for the integration's name, and that the entry is left as it is. Step 4: the record is exactly as typed in the setup and no second record is beside it.
  Failure:   A second record in step 4, or the first gone: the install wrote over the record it could not read. An integration listed after step 2: it was added without the record that grants its permissions.
  Evidence:  A screenshot of the notice on each system, and the text of grants.json after step 4
  Status:    open
````

````
PT-FX-90-3  A site that offers other files is not updated or added to while the browser holds a record it cannot read that runs from the files now pinned, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     With a record in grants.json that the browser cannot read and that names the bundle the site's integrations run from, an update of the site to other files, and the adding of another of its integrations from other files, are refused in words that say an integration the browser cannot read runs another version of the files, and the pinned files and the record are left as they were.
  Why here:  The unit tests refuse in the install and the update over a temporary folder and a stub of the site; only a real site that changes its files between two visits, on each system, shows the words the person reads and that the files on disk under the profile are the same afterwards.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares two integrations that run from its files, the first added to the browser and the browser quit. In integrations/grants.json add after the first record a copy of it with a new "principal" and "declarationId", the word "yesterday" in quotes after "grantedAt", and the key "future": 1. Then change one file of the site and its version, so that the site offers other files.
  Steps:     1. Start the browser, open the Integrations page and wait for the update check of the site, or press Check for updates. 2. Read the notice. 3. Press Add from a site for the second integration. 4. Read the notice. 5. Quit the browser and compare integrations/bundles and grants.json with their copies from before step 1.
  Expected:  Steps 2 and 4: the notice says that an integration of the site that this version of Orivon cannot read runs another version of its files, so the files are left as they are. Step 5: the folder of the site under integrations/bundles and the file grants.json are the same as before.
  Failure:   The site's files replaced in step 5: the pin moved under a record that runs from the old files, so after an upgrade that integration would be refused. The second integration listed after step 3.
  Evidence:  A screenshot of each notice on each system, and the listing of integrations/bundles before and after
  Status:    open
````

````
PT-FX-90-4  A file of Lightning swaps that the browser can neither read nor set aside is not written over, is named in the report, and is read again once it can be, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     When the profile's payments/boltz-swaps.json is not one the browser reads and the browser cannot move it aside (or cannot open it at all), the report page says so and the file is not written over; a refund that falls due says the same cause; and once the file can be read again, within a minute and without a restart, Lightning payments work.
  Why here:  The unit tests refuse the read and the rename with a folder in the file's place and a folder whose mode forbids it; only a real system shows the failure a locked file gives on Windows and macOS, that the report page lists it, and that releasing the lock is enough.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a Lightning payment ready to make, the browser quit. Replace payments/boltz-swaps.json with the text {"version":9 and lock it: on Windows keep it open in a program that does not share it (the browser then cannot read it either), on macOS lock it with chflags uchg (the browser reads it but cannot rename it).
  Steps:     1. Start the browser. 2. Open the page orivon://report and read the entries for payments. 3. Ask for a Lightning payment that needs a swap. 4. Release the lock and, after a minute, ask for the payment again. 5. Quit the browser and read the file.
  Expected:  Step 2: an entry says that Orivon could not read or set aside its file of Lightning swaps, that it writes nothing over it, and that Lightning payments and refunds wait. Step 3: the payment is not started and says the swaps could not be kept. Step 4: with the lock released on macOS the file is set aside and the payment starts; on Windows the file is read, is not a file of swaps, and is set aside. Step 5: nothing of {"version":9 was written over; a copy of it is beside the swaps file.
  Failure:   The file holds a new swaps file in step 5 while it was locked: the browser wrote over what it could not read, and a refund of an earlier swap could not be found. The payment still refused after step 4: the read was not tried again. The entry missing from the report page: the cause is known only to the console.
  Evidence:  The report entry and the text of the file after step 5, on each system
  Status:    open
````

````
PT-FX-90-5  While the file of site connections cannot be read, a connect is asked and holds for this time only, and Delete and Clear data say they failed, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     With the profile's wallet/connections.json neither readable nor movable aside, a site rated Level 4 that asks for a wallet code is asked about it (not connected without a question), the question offers only Only this time, a Delete of the site and Clear data's site settings report the wallet step as failed and forget nothing, and the file is the same afterwards.
  Why here:  The unit tests put a folder where the file is, which fails the read on every system; only a real locked file on each system shows the question the person is asked, the buttons it draws and the report of the Delete.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a site rated Level 4 by the first Web3 Score provider that asks for an Ethereum address and signing, connected once with the automatic connection on, and then the group Sign switched off for it in the site info; the browser quit. Lock wallet/connections.json as in PT-FX-90-4 and keep a copy of it.
  Steps:     1. Start the browser and open the site so that it asks for the Ethereum code. 2. Read the question. 3. Press Only this time. 4. In Settings > Web3sites press Delete for the site with every box unticked and read the result. 5. In Settings > Clear data choose Site settings and permissions and read the result. 6. Quit the browser, release the lock and compare the file with its copy.
  Expected:  Step 2: the question is drawn, says Orivon could not read which connections were switched off and that an answer holds for this time only, and has only Not now and Only this time. Step 3: the site is connected for this visit, and not at the next one. Steps 4 and 5: each says the wallet connections were not forgotten and names the step; neither says it is done. Step 6: the file is the same as the copy; after a restart without the lock the group Sign is still off for the site.
  Failure:   The site connected without a question in step 1: the switch-off was taken as not set. A button that remembers the answer in step 2. A Delete or Clear data that says it is done in step 4 or 5, and the site connecting again after a restart: its records were never removed.
  Evidence:  A screenshot of the question and of each result on each system, and the file before and after
  Status:    open
````

````
PT-FX-90-6  An update of a site whose integration the browser cannot read is held back without a question, and says so once, and a record whose bundle hash is in a new form still stops the files from moving, on Windows and macOS
  Added:     2026-11-06, FX-90, branch wip/int-FX-90
  Check:     With a record in grants.json that the browser cannot read and that names the bundle the site's integrations run from, the update check of the site asks nothing, the site's entry on the Integrations page says the update is held back, orivon://report has one entry for it, and the same holds when the record's bundle hash is not text; adding another integration of the site from other files is refused.
  Why here:  The unit tests plan the update and the install over a temporary folder; only a real site that changes its files, on each system, shows that no question is drawn on each check, the line on the entry, the one report entry and the files on disk afterwards.
  Setup:     The setup of PT-FX-90-3. For a second run, change the record's "bundleHash" to an object such as {"cid": "bafy"}.
  Steps:     1. Start the browser and wait for the update check of the site, or press Check for updates, three times. 2. Open the site's entry on the Integrations page and read the Updates section. 3. Open orivon://report and read the entries for integrations. 4. Add another integration of the site. 5. Quit the browser and compare integrations/bundles and grants.json with their copies from before step 1.
  Expected:  Step 1: no question is drawn. Step 2: the section says the update is held back because an integration this version cannot read runs the files now kept. Step 3: one entry for it, however many checks ran. Step 4: refused in the words of PT-FX-90-3. Step 5: the same files and the same grants.json.
  Failure:   A question on any check, accepted and then refused: the person is asked again every time. No line on the entry and no report entry: nobody can tell why the site did not update. The files moved in the second run: a hash in a form this version does not read was taken as naming no files.
  Evidence:  A screenshot of the entry and of the report on each system, and the listing of integrations/bundles before and after
  Status:    open
````

### FX-102 A site the person switched off is never connected silently or remembered while the connections file is not read

````
PT-FX-102-1  A wallet connection the person switched off is not made again without a question, and not remembered, while the connections file holds a record the browser cannot read, on Windows and macOS
  Added:     2026-11-06, FX-102, branch wip/int-FX-102
  Check:     With a record in the profile's wallet/connections.json that the browser cannot read, a site rated Level 4 that asks for a wallet code is asked about it, the question offers only Only this time and says why, the answer is not remembered, the record is in the file exactly as it was after the browser saved, and the report page says how many records are kept.
  Why here:  The unit tests and the headless spec write the file over a temporary folder and read it back; only a real profile on each system shows the question the person is asked, the buttons it draws, the report page's list, and that a record is still in the file after a real quit.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a site rated Level 4 by the first Web3 Score provider that asks for an Ethereum address and signing, connected once with the automatic connection on and then the group Sign switched off for it in the site info; the browser quit. Keep a copy of the profile's wallet/connections.json as before.json. In the file add to the record of the site a key the browser does not know ("future": 1) and change its "how" to "trusted", and keep a copy of that as after.json.
  Steps:     1. Start the browser and open the site so that it asks for the Ethereum code. 2. Read the question and press Only this time. 3. Close the tab of the site and open the site again in a new tab. 4. Open orivon://report and open the list that names what the browser noticed. 5. Quit the browser and compare the file with after.json. 6. Put before.json back as the file, start the browser, and open the site again.
  Expected:  Step 1: the question is drawn, not answered by the rule. Step 2: it says Orivon cannot tell which connections were switched off for the site and that the connection holds for this time only, and has only Not now and Only this time. Step 3: the question is drawn again; a reload of the tab would not draw it, because what was given for this time only lasts until the last tab of the site closes. Step 4: the list names one record kept of the file of wallet connections. Step 5: the record of after.json is in the file as it was there, with its key and its "trusted", and beside it a record of the site that the browser wrote for the connect, with no group switched off. Step 6: the question is drawn, as the group Sign is still off, and this time has all three buttons.
  Failure:   The site connected without a question in step 1 or 3: the switch-off was taken as not set. A button that remembers the answer in step 2. The record of after.json missing from the file in step 5, or the mark of Sign missing in step 6: the file was written over without it. No entry in step 4: nobody can tell why the questions say this time only.
  Evidence:  A screenshot of the question and of the report list on each system, and the file before and after
  Status:    open
````

````
PT-FX-102-2  The Connections view lists what the connections file keeps and does not use, and sets it aside only after a copy of the file, on Windows and macOS
  Added:     2026-11-06, FX-102, branch wip/int-FX-102
  Check:     With an item in wallet/connections.json that the browser cannot read, orivon://wallet at Connections lists it with the site it may stand for and says which sites are not connected on their own; "Set these items aside..." asks a question with a second press, a copy of the whole file is then in the wallet folder under the name the page gives and stays named above the card, the item is gone from the file, and a site rated Level 4 is connected without a question again. A record the browser reads but that has a key it does not know, and a member of the file it does not know, are listed the same way and leave the same way. A file that is not JSON at all gets a card of its own with the same way out.
  Why here:  The unit tests and the headless specs use a temporary folder; only a real profile on each system shows that the copy is made under the name the page says, in the folder of the profile, and that the file can be replaced while the browser holds it open.
  Setup:     The setup of PT-FX-102-1 up to after.json. For the second run, replace the file by the text {"version": (a colon is missing) and keep a copy. For the third run, replace the file by one whose record of the site is a record the browser reads ("how": "asked", "switchedOff": ["sign"]) with the extra key "future": 1, and whose top level has the extra member "paused": true.
  Steps:     1. Start the browser and open orivon://wallet/connections. 2. Read the card above the sites. 3. Press "Set these items aside...", read the question, and press Cancel. 4. Press it again and press the second button twice. 5. Read the line under the heading and look in the wallet folder of the profile. 6. Open the site so that it asks for the Ethereum code. 7. For the second run: read the card, press "Set the file aside...", press the second button twice, then switch a site off from the Connections view before and after, and quit and start the browser. 8. For the third run: read the card, press "Set these items aside..." and the second button twice, leave the Connections view and open it again, and open the file.
  Expected:  Step 2: the card names the site and says it is in a form this version does not know, and that the site is not connected on its own and offers no Allow on this site, while a connection already remembered stays. Step 3: the file is unchanged and there is no copy. Step 4: the card goes. Step 5: the line names the copy, which is in the wallet folder and holds exactly the text of after.json; connections.json holds no item it could not read. Step 6: the site is asked for the first time only if Sign is still switched off, and connected without a question when nothing was switched off. Step 7: the card says the file cannot be read and that a switch-off lasts only until the browser restarts; the copy holds the broken text; the new file holds what was switched off since the start; after the restart the site is not asked about, and no site is held for the unknown file. Step 8: the card lists two items, the site with "has a key this version does not know" and "the file itself" with "has a member this version does not know"; after the second press the copy named above the card holds the old text, still named after leaving and coming back, and the file holds the record with "switchedOff": ["sign"] and without "future" and without "paused".
  Failure:   A copy missing, or under another name than the page says. The item still in the file after step 4. The file replaced before the second press. The card in step 7 saying nothing of the restart. The key or the member still in the file after step 8, or the copy no longer named above the card after the view was left.
  Evidence:  A screenshot of the card and of the question on each system, and a listing of the wallet folder before and after
  Status:    open
````

````
PT-FX-102-3  A connections file saved with a byte-order mark is read, on Windows
  Added:     2026-11-06, FX-102, branch wip/int-FX-102
  Check:     A wallet/connections.json that Notepad saved as "UTF-8 with BOM" is the same file: its switch-offs are known, nothing is set aside, and orivon://wallet at Connections shows no card.
  Why here:  Only a real editor on Windows writes the mark; the unit test builds the bytes itself.
  Setup:     A test build of this branch on a Windows computer with a fresh profile; a site rated Level 4 connected once and then the group Sign switched off for it in the site info; the browser quit. Open wallet/connections.json in Notepad, choose File > Save As, pick "UTF-8 with BOM", and save over it.
  Steps:     1. Start the browser and open orivon://wallet/connections. 2. Open the site so that it asks for the Ethereum code. 3. Look in the wallet folder.
  Expected:  Step 1: no card above the sites. Step 2: the question is drawn because Sign is switched off, with all three buttons. Step 3: connections.json and no file whose name ends in .corrupt.
  Failure:   A card that says the file cannot be read, or a .corrupt copy: the mark was not taken for a mark of a file the browser reads.
  Evidence:  A screenshot of the Connections view and a listing of the wallet folder
  Status:    open
````
### FX-82 A THORChain swap is signed only when two independent THORNode operators agree on its vault

````
PT-FX-82-1  A swap through THORChain is not offered while the two operators name different vaults, and is signed once they agree
  Added:     2026-11-05, FX-82, branch wip/int-FX-82
  Check:     That with the THORNode mock serving two operators, a payment that can be made by swapping Bitcoin for Ether through THORChain has no THORChain route while the operators name different vaults (or one does not answer), that a leg quoted before the difference is refused at Pay with nothing signed, that the log says what each operator named, and that the same payment is a route and is signed once they agree
  Why here:  The unit tests and the spec run the quorum with answers in memory and the mock over the client; only the running shell shows that the payment sheet drops the route, that Pay on a route quoted earlier ends with the notice and no signature sheet, and that a report carries the line that says why
  Setup:     A test build of this branch (scripts/build-e2e.mjs), the setup of test/integrations/e2e-pay-routes-devnets.test.ts for a Bitcoin and Ether payment (a Bitcoin regtest node with a funded Account, anvil on chain id 1 and the light client on), the THORNode mock started with startThorchainMock() from test/support/devnets/thorchain-mock.ts in a scratch script that keeps it open, and the build launched with ORIVON_TEST_THORNODE_URL set to the two origins of mock.urls joined by a comma. A page of the tester's own that asks the browser to pay a small amount in Ether
  Steps:     1. With both operators agreeing, ask for the payment and read the sheet: a THORChain route is listed. Close it. 2. Set operators[1].btcVault in the scratch script to another Bitcoin address and ask again. 3. Set it back and set operators[1].down to true, and ask again. 4. Set it back and ask again, so that the THORChain route is listed; with the sheet still open set operators[1].btcVault to another Bitcoin address, and press Pay on the THORChain route. 5. Open orivon://report, read the log, and send nothing. 6. Set every operator setting back and ask again, press Pay and Confirm the signature sheet
  Expected:  Step 1: the THORChain route is listed. Steps 2 and 3: no THORChain route is listed, whatever else is. Step 4: the sheet is drawn again with 'Orivon could not prepare this payment. Nothing was sent.' and no signature sheet opens; the Bitcoin Account's coins are unspent. Step 5: the log holds a line from the THORChain node naming the chain and what each operator said (the first operator's address and the second's), and one naming the operator that did not answer. Step 6: the route is listed, the signature sheet shows the vault as the address paid, and the deposit is output 0 of the Bitcoin transaction
  Failure:   A THORChain route in step 2 or 3: a vault one operator named was taken. A signature sheet in step 4: the deposit was built on a vault fewer than two operators vouch for. No line in the log in step 5: the disagreement is not recorded where a report finds it. No route in step 6: the operators are asked in a way that cannot agree, or the mock answers them differently
  Evidence:  The sheet of steps 1, 2 and 4, the log lines of step 5, and the signature sheet of step 6
  Status:    open
````

````
PT-FX-82-2  The operators the browser lists name the same vaults THORChain shows, today
  Added:     2026-11-05, FX-82, branch wip/int-FX-82
  Check:     That the operators in src/payments/clients/thornode-operators.ts, asked for the inbound addresses at one moment, name the same Bitcoin and Ether vaults and the same router, that they are the ones the THORChain explorer lists, that Liquify's gateway answers without a key and is run by a party independent of Nine Realms, and that a swap through THORChain is offered with them
  Why here:  The unit tests and the mock agree by construction; only the real operators show whether their answers are the same bytes at the same moment (vaults rotate, and an operator that lags names the last one), whether each answers inside the node's time limit, and whether the list holds two parties that are independent of each other
  Setup:     A computer with a network; a build of this branch without ORIVON_TEST_THORNODE_URL, so the node asks the operators in the list; the THORChain explorer open in an ordinary browser; the seam that calls a code below the router (the spec test/integrations/e2e-thornode-net.test.ts shows how)
  Steps:     1. Count the operators in the list and note who runs each (Nine Realms at thornode.ninerealms.com, Liquify at gateway.liquify.com/chain/thorchain_api). 2. Call inboundAddresses and read agreedBy for the BTC and the ETH entry. 3. Open each operator's address followed by /thorchain/inbound_addresses in an ordinary browser and compare the BTC and ETH address and the ETH router with the answer and with the explorer's. 4. Repeat step 2 five times over an hour, and again around a churn of THORChain's vaults if one is announced
  Expected:  Step 1: at least two operators, run by different parties. Step 2: both operators in agreedBy of both entries. Step 3: the same addresses and router everywhere, and each operator's address answering without a key or a sign-in. Step 4: the entries stay agreed except for a short moment around a rotation, in which the chain has no vault and the log has the line that says what each operator named
  Failure:   One operator in the list: no swap is ever offered. Liquify's address asking for a key, or the two operators found to be one party: the second operator is no check, and the list is wrong. Operators in step 4 that stay apart for many minutes: one lags, and the list is wrong for a payment that cannot wait. A disagreement in step 3 that the browser did not log
  Evidence:  The answer of step 2, each operator's page of step 3 and the explorer's, and the log lines of step 4
  Status:    open
````

### FX-87 A direct payment whose send timed out is never reported unsent while the network may still carry it

````
PT-FX-87-1  A payment whose send the node took but never answered is paid once, reads as sent, and its nonce is not given to the next payment
  Added:     2026-11-05, FX-87, branch wip/int-FX-87
  Check:     That an Ether payment whose broadcast reaches the node and whose answer is held back past the node's time limit, while a lagging index does not list the transaction, is not reported as refused or unsent, is mined once, reads as paid, and leaves the Account's next payment on the next nonce
  Why here:  The unit tests time out the send and the read of the node with fakes; only a running shell in front of a real node shows that a node holding the transaction in its pool answers the leg's second send with "already imported", which the light client's send reports as taken (`single-send.ts`), so the resend is stamped while the transaction list still lags, that the person is told nothing false meanwhile, and that the Account's second payment really signs the next nonce. The refusal path (a "nonce too low" answer with no receipt) is the unit tests' alone: this check does not reach it
  Setup:     A test build of this branch (scripts/build-e2e.mjs) with ORIVON_DEVNETS=1 and the anvil devnet of test/support/devnets/anvil.ts on chain id 1, with the light client on and automine switched off (anvil_setAutomine false); a scratch JSON-RPC proxy in front of the node's address that forwards eth_sendRawTransaction and holds the answer of the first one only, for longer than the node's time limit for a send, so that every later send passes through and meets the node's "already known" refusal, and answers eth_getTransactionByHash with null for the first twelve minutes after the forward; a page of the tester's own that asks the browser to pay 0.01 Ether, twice
  Steps:     1. Ask for the first payment and confirm it. 2. Read the payment in the wallet's popover for the next twelve minutes, without closing the browser. 3. Let the proxy answer normally, mine a block with evm_mine, and read the popover. 4. Ask for the second payment, confirm it, and read the nonce on the signature sheet and on the node
  Expected:  Step 2: the card reads that the payment is being sent, never that the network did not accept it or that nothing was sent. Step 3: the card reads that the payment arrived, and the payee holds 0.01 Ether once. Step 4: the second payment is signed at the nonce after the first, and is mined
  Failure:   'The network did not accept the payment' or 'Nothing was sent' in step 2 while the node holds the transaction: a send that timed out was counted from signing. The payee holding the Ether while the card reads failed: the same, with the payment paid. A second payment at the first one's nonce in step 4: the nonce was handed back while the first transaction could still be mined
  Evidence:  A screenshot of the card at minutes 1, 10 and 12 of step 2 and at step 3, the proxy's log, and the node's transaction list
  Status:    open
````
### IX-03 Every group of Integrations lists the rows that serve its code

````
PT-IX-03-1  A group lists the rows that serve its code as real rows, and one switch acts on both places, on Windows and macOS
  Added:     2026-11-05, IX-03, branch wip/int-IX-03
  Check:     That a row stored under one code and listed under another it serves is drawn as a row with its name, health, switch and menu, that its switch changes the one stored row from either place, that the keyboard reaches each drawn copy and stays on a control across a redraw, and that a code nobody serves still says so.
  Why here:  The unit tests prove the rule and the keys; the end-to-end specs run one window at a fixed size with the pointer. Only a real run on each system shows the copy of a row in its group at the system's text size, the focus ring after a redraw by keyboard, and a screen reader reading two rows of one name.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile and Helios on. Open orivon://integrations and choose Network nodes.
  Steps:     1. Read the group Ethereum network . ETH_NET_0_1_READONLY and the group Ethereum network . ETH_NET_0_1. 2. In the first group, press Tab until the switch of the Helios row has focus, then press Space. 3. Press Space again. 4. In the first group open the menu of the Helios row, then close it and open the menu of the Helios row in the second group. 5. Read the group Bitcoin network . BTC_NET_0_1_READONLY.
  Expected:  Step 1: Helios is a row in both groups, with a grip and a number in the first and neither in the second. Step 2: Helios switches off, focus stays on its switch, and the second group reads Nobody provides this yet because a row that is off serves nothing. Step 3: the switch is on again, focus stays on it, and the second group lists Helios again. Step 4: both menus offer Details; only the first offers moves, and the second row has no Remove because Helios is built in. Step 5: the group reads Nobody provides this yet with a Find one button.
  Failure:   A dashed box reading Answered by Helios, or no row in the second group in step 1: the old box is back. A second group that does not follow the first in step 2 or 3: the two places are not one stored row. Focus lost in step 2 or 3: the two copies are keyed alike. A grip on the second copy: a drag could place the row under a key it is not stored under.
  Evidence:  A screenshot of the page after steps 1, 2 and 3 on each system, and the screen reader's reading of the two Helios rows
  Status:    open
````
### FX-89 A payment route is offered only when what the person holds also covers the network fee the build will need

````
PT-FX-89-1  A Bitcoin payment of the whole sum an Account holds is not offered, one that leaves room for the fee is, and the sheet says why the first is not, on Windows and macOS
  Added:     2026-11-06, FX-89, branch wip/int-FX-89
  Check:     That the sheet offers a Bitcoin way to pay only when the coins the Account holds also cover the transaction's fee, so no offered payment is refused after Pay for want of it, and that when a way is left out for the fee alone the sheet says so in words that are true of what the person holds
  Why here:  The unit tests give the planner a holding and the executor fake coins, and pin that the two agree at the satoshi. Only a real profile holding real coins on a real chain shows the sheet's own words beside the ways it offers, that the node's fee rate the sheet priced is the rate the build then used, and that the payment offered at the edge is accepted by the network and not refused after the confirmation sheet
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds exactly one confirmed coin of 60,000 satoshis at its receive address, on signet or on mainnet with a small sum; a page of the tester's own that asks the browser to pay in Bitcoin, with an address of the tester's, and lets the tester set the amount
  Steps:     1. Ask for a payment of 60,000 satoshis (0.0006 Bitcoin) and read the sheet. 2. Ask for 59,900 satoshis and read the sheet. 3. Ask for 50,000 satoshis, read the sheet, confirm it, and open the transaction in a block explorer
  Expected:  Steps 1 and 2 (at any fee rate of a satoshi per virtual byte or more): the sheet offers no Bitcoin way, and its notice reads that nothing the person holds can pay this and its network fee right now, naming Bitcoin as covering the amount and not the fee. Step 3 (at a fee rate under 80 satoshis per virtual byte): the sheet offers the payment, shows a network fee, and the transaction is accepted and pays 50,000 satoshis to the tester's address with the change coming back to the Account
  Failure:   A Bitcoin way offered at step 1 or 2 and refused after Pay (the sheet closes with the Account's coins not enough for the payment and its fee): the planner priced less than the build needed. No way offered at step 3 while the Account holds far more than the amount and the fee: the planner priced more than the build needs. A notice at step 1 that reads there is nothing to pay with, or that names another asset: the words do not say what is true
  Evidence:  A screenshot of the sheet at steps 1, 2 and 3 on each system, the explorer's page of the transaction at step 3, and the fee rate the explorer shows against the rate the sheet's fee line implies
  Status:    open

PT-FX-89-2  A token is not offered to a person who holds it and no Ether for the gas, and is offered once the Ether is there, on Windows and macOS
  Added:     2026-11-06, FX-89, branch wip/int-FX-89
  Check:     That the sheet leaves out a USDC payment while the Account holds no Ether to pay the gas with, names USDC as covering the amount and the network fee as paid in ETH (Ethereum), and offers it once the Account holds the gas, so a token payment is never offered and then refused after Pay for want of Ether
  Why here:  The unit tests give the planner holdings and pin the gas reserve to the wei; only a running shell with the person's own Ethereum node shows that the fee cap the sheet priced is the cap the executor then signs under, that the Ether read counts the same Account that holds the token, and that the notice reads naturally beside a route that is offered
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds 30 USDC and no Ether (mainnet with a small sum; or, on Sepolia, the e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own whose first Ethereum address holds the USDC, ORIVON_TEST_ETH_RPC set, bare, to the loopback origin `http://127.0.0.1:<port>` of a node that answers Sepolia (a local forwarder to a Sepolia JSON-RPC server: the setting takes only a loopback origin, and payments read the bare entry, never `sepolia=<origin>`) and test networks switched on in the developer setting, since the built-in node answers mainnet only and nothing held on Sepolia is read without that node); a page of the tester's own that asks the browser to pay 25 USDC to an address of the tester's
  Steps:     1. Ask for the payment and read the sheet. 2. Send 0.01 Ether to the Account, wait for the browser to show it in the wallet's popover, and ask for the payment again. 3. Confirm the payment and read the transaction on a block explorer
  Expected:  Step 1: no way to pay with USDC, and the notice reads that nothing the person holds can pay this and its network fee right now, that what is held in USDC (Ethereum) covers the amount but not the network fee, paid in ETH (Ethereum). Step 2: the sheet offers the payment with a network fee in Ether. Step 3: the transfer is mined, the payee holds 25 USDC, and the Account has paid the gas in Ether under the fee cap the sheet showed
  Failure:   A USDC way offered at step 1 and refused after Pay for want of Ether: the planner did not ask for the gas. No way offered at step 2 although the Ether covers the gas: the reserve is larger than the cap the executor signs under, or the Ether is not read for the same Account. A notice at step 1 that names USDC as the asset the fee is paid in: the words do not say what is true
  Evidence:  A screenshot of the sheet at steps 1 and 2 on each system, and the explorer's page of the transaction at step 3
  Status:    open

PT-FX-89-3  An Ether payment to a contract is offered only when the Account also holds the gas a contract may need, and nothing of the payment but the payee reaches a node before Pay, on Windows and macOS
  Added:     2026-11-06, FX-89, branch wip/int-FX-89
  Check:     That the sheet reads one thing about the payee before Pay, the code at its address, reserves the gas a contract may need when the payee holds code, leaves the payment out while the Account holds the amount and a plain transfer's gas and not that, says so in the words for a fee, and offers it once the Account holds the reserve, so no payment to a contract is offered and then refused after Pay for want of gas; and that the payment's gas is never estimated, nor the paying address or the amount sent anywhere, until Pay is pressed
  Why here:  The unit tests give the planner a node and pin that the planner reserves what the executor will sign; only a running shell with a node of the tester's own that logs its requests shows which requests the sheet makes before Pay, that the reserve is a cap the executor then signs under, and that the sheet does not wait on the read of the code past a person's patience
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds a small sum of Ether on Sepolia with test networks switched on in the developer setting, the e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own whose first Ethereum address holds the Ether, and ORIVON_TEST_ETH_RPC set, bare, to the loopback origin `http://127.0.0.1:<port>` of a node that answers Sepolia (a local forwarder to a Sepolia JSON-RPC server: the setting takes only a loopback origin, and payments read the bare entry, never `sepolia=<origin>`) that logs every request it receives (the built-in node answers mainnet only); a contract of the tester's own on that network that accepts Ether and does some work when it does (a Safe wallet does), and a page of the tester's own that asks the browser to pay 0.001 Ether to it
  Steps:     1. Ask for the payment and read the node's log without confirming. 2. Fund the Account with exactly the amount and 26,250 gas at the fee cap, ask again, and read the sheet. 3. Fund it with the 123,750 gas more a contract may need at that cap (150,000 in all), ask again, confirm the payment and read the transaction on a block explorer
  Expected:  Step 1: the log holds the read of the going fee and one read of the code at the contract's address, and no gas estimate, no call carrying the paying address and no request naming the amount. Step 2: no way to pay, and the notice reads that what is held in ETH (Ethereum) covers the amount but not the network fee, paid in ETH (Ethereum). Step 3: the sheet offers the payment, the transfer is mined and the contract holds the 0.001 Ether, and the node's log shows the estimate of the payment only after the confirmation
  Failure:   A way offered at step 2 and refused after Pay (the sheet closes with the stop for a network fee not covered): the planner reserved less than the executor will sign. No way offered at step 3 although the Account holds the amount and 150,000 gas at the fee cap: the reserve is larger than the cap. An estimate, or a request carrying the paying address or the amount, in the log at step 1: something is asked of a node before consent. The sheet waiting more than a few seconds before it draws: the read of the code holds up the plan
  Evidence:  A screenshot of the sheet at steps 2 and 3 on each system, the node's log at steps 1 and 3, the gas used and the fee cap of the transaction on the explorer at step 3
  Status:    open
````
### FX-94 The wallet's keystore, key pins, Account (specific) grants and signing log keep every record this build cannot read through every save

````
PT-FX-94-1  An account of the wallet that the browser cannot read stays in keystore.json, byte for byte, and the accounts it can read keep working, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With one account record in the profile's wallet/keystore.json that the browser cannot read between two it can, the Wallet page lists the two, a rename and a removal of a listed account leave the unreadable record in the file exactly as it was, and no keystore.json.unreadable-* file appears.
  Why here:  The unit tests use a fake keyring over a temporary folder; only a real profile on each system, whose keyring seals the phrases, shows that the real keyring still opens the readable accounts after the file was saved around a record it cannot read, and that the sealed bytes of that record are copied untouched.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the system's keyring unlocked. Open orivon://wallet, create a second account beside Main account, quit. In wallet/keystore.json copy the whole text of the second account, put the copy between the two accounts, change its "id" to "future" and its "words" to 36, and add after "sealed" the key "kdf": [1.0, 2]. Keep a copy of the file.
  Steps:     1. Start the browser and open orivon://wallet. 2. Rename the second account. 3. Press Show phrase on Main account and confirm, then close the phrase. 4. Remove the second account. 5. Quit the browser, read keystore.json and list the folder wallet.
  Expected:  Step 1: the page lists Main account and the second account, and no third. Step 3: the phrase of Main account is shown. Step 5: keystore.json holds the copied record exactly as typed, with its spacing, between the places the accounts it can read had; the second account is gone from it; the folder holds no file whose name starts with keystore.json.unreadable.
  Failure:   A file named keystore.json.unreadable-<time> in step 5, or the page showing no accounts in step 1: the one record set the whole file aside. The record missing or its "kdf" key gone in step 5: a save wrote only what it could read. A third account listed in step 1: a record the browser cannot read was shown as an account.
  Evidence:  The text of keystore.json before step 1 and after step 5, the listing of the folder, and a screenshot of the wallet page in step 1, on each system
  Status:    open
````

````
PT-FX-94-2  An installed Account whose held key the browser cannot read is held to no key until it is removed, and the entry stays in the file meanwhile, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With the entry for an installed Account in the profile's wallet/account-keys.json written so that the browser cannot read it, the Account answers no address, the other Accounts' entries and the keys of the file it does not know stay as typed after the browser saves, and removing the Account takes its entry out and lets it be held to a new first key.
  Why here:  The unit tests call the key store directly; only a real installed Account answering over its channel on each system shows that it is refused rather than held to whatever key it answers first, and what the person reads when it is.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a test fixture Account (an Account integration that answers a public key) installed and used once, for instance by opening its address on orivon://wallet, so that wallet/account-keys.json holds its entry, then the browser quit. In the file change one letter of the hex of its key to "z", and add after the last member of the file the key "future": {"a": [1.0, 2]}. Keep a copy of the file.
  Steps:     1. Start the browser and open orivon://wallet. 2. Open the fixture Account's address. 3. Mark Main account backed up, if it is not, so that the browser saves. 4. Quit the browser and read account-keys.json. 5. Start the browser, remove the fixture Account and install it again, and open its address. 6. Quit the browser and read account-keys.json.
  Expected:  Step 2: the address is not shown, and the row of the fixture Account on orivon://integrations needs setup, in words that say its saved keys are in a form this version cannot read and to remove the Account and add it again. Step 4: the entry of the fixture Account is exactly as edited, with the "z", and the key "future" is exactly as typed. Step 5: the address is shown. Step 6: the entry holds the key the Account now answered, without the "z", and the key "future" is still there.
  Failure:   An address shown in step 2: the Account was held to the first key it answered, so a key the person had checked could be replaced. The entry missing in step 4, or the file renamed to account-keys.json.unreadable-<time>: the entry was dropped or the whole file set aside. The entry still holding the "z" after step 5: removing the Account did not take its entry out.
  Evidence:  The text of account-keys.json before step 1 and after steps 4 and 6, and a screenshot of the row of the fixture Account in step 2, on each system
  Status:    open
````

````
PT-FX-94-3  A grants file of an integration that runs for one site, which the browser can neither read nor copy, is not written over, and the signing log keeps a line it cannot read through a cut, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     When integrations/account-specific.json is not one the browser reads and a copy of it cannot be made, an Account use the person remembers holds for the run and the file is the same afterwards; and a line of wallet/signing-log.jsonl that the browser cannot read is still in the file, with the bytes it had, after the browser cuts the log back.
  Why here:  The unit tests refuse the copy with a folder where the copy should be and cut a log of a few lines; only a real system shows the failure a locked file gives on Windows and macOS, and a log of ten thousand lines cut back by a real run.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile, the browser quit. Replace integrations/account-specific.json with the text {"version":9 and make a folder named account-specific.json.corrupt beside it. In wallet/signing-log.jsonl make 10100 lines: copies of one line the browser wrote, except the 5000th, which is the text {"outcome":"escrowed"}, so that the file passes the limit by a hundred lines with its next line.
  Steps:     1. Start the browser and let a site's integration that runs for one site ask to use an Account; choose Remember. 2. Use the Account once more on the same visit. 3. Cause one signature, so that the log gets its next line. 4. Quit the browser, read account-specific.json and open the signing log.
  Expected:  Step 1: the question is asked and answered. Step 2: the integration uses the Account without asking again. Step 4: account-specific.json holds {"version":9 exactly. The signing log holds 10000 lines, the 5000th line of the old file among them exactly as typed, and the other lines are the bytes they were.
  Failure:   account-specific.json holding a new file in step 4: the browser wrote over what it could not read. The line with "escrowed" missing from the signing log, or the log with other than 10000 lines: the cut dropped the line it could not read or rewrote the lines.
  Evidence:  The text of account-specific.json and the line count of the signing log and the line with "escrowed" after step 4, on each system
  Status:    open
````

````
PT-FX-94-4  A wallet whose saved accounts the browser cannot use says so on the accounts page and on its row, and removing an account takes every record of its id with it, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With every account record of the profile's wallet/keystore.json changed so that the browser cannot read it, the accounts page lists none and says how many are kept, and the row of the built-in Account on orivon://integrations needs setup in words that say the saved accounts could not be read; and with a second record that repeats the id of a readable account, removing that account leaves neither record in the file.
  Why here:  The unit tests call the keystore and the health directly; only the real pages show the notice and the row in the words a person reads, and only a real keyring shows that the readable account still opens after a removal rewrote the file around the records it keeps.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the system's keyring unlocked. Open orivon://wallet, create a second account, quit. Keep a copy of wallet/keystore.json. First file: change "words" to 36 in every account record. Second file (from the copy): copy the whole record of the first account to after the second and change its "label" to "Repeat" and the first character of its "sealed" to another letter.
  Steps:     1. With the first file, start the browser, open orivon://wallet and then orivon://integrations, and read the row of the built-in Account. 2. Quit, put the second file in place, start the browser, open orivon://wallet and remove the first account. 3. Quit and read wallet/keystore.json.
  Expected:  Step 1: the accounts page lists no account and says that two saved accounts are in a form this version cannot use and stay in the file; the row needs setup with the words "the saved accounts could not be read by this version of Orivon (2 kept as they are)". Step 2: the page lists the two accounts and no "Repeat". Step 3: keystore.json holds the second account only, with no record labelled "Repeat".
  Failure:   The page listing no account and saying nothing in step 1: the kept accounts are invisible. The record "Repeat" in the file in step 3: a second key can take the id over at the next start. A file named keystore.json.unreadable-<time>: a record set the whole file aside.
  Evidence:  A screenshot of the accounts page and of the row in step 1, the text of keystore.json after step 3 and the listing of the folder, on each system
  Status:    open
````

````
PT-FX-94-5  Accounts the wallet keeps beside the listed ones fill its limit, a new account is refused in words that say so, and the question to remove an account says that a record of it by another version stays, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With wallet/keystore.json holding 70 accounts the browser can read, it lists 64; after one is removed a new account is refused with words that say the accounts it keeps but does not list count against the limit, and after enough are removed a new account is made, listed after a restart, and shows its recovery phrase. With a record of a listed account's id that the browser cannot read, the question to remove it says that the record stays and can be removed with the other version.
  Why here:  The unit tests use a fake keyring; only a real keyring on each system shows that the phrase of the account made after the removals opens after a restart, and the real question shows the words in full.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the system's keyring unlocked. Open orivon://wallet, create an account, quit. In wallet/keystore.json copy the record of that account 69 times and give every copy an "id" of its own (the same "sealed" is fine). Keep a copy of the file. For the second part, add to the file a record {"id": <the id of the first account>, "words": 36, "sealed": "AAAA", "kdf": "v2"}.
  Steps:     1. Start the browser, open orivon://wallet and count the accounts. 2. Remove one account and press Create account. 3. Remove six more and press Create account, name it, and write its recovery phrase down from the page. 4. Quit, start the browser, open orivon://wallet and open the new account's recovery phrase. 5. With the file of the second part, press Remove on the first account, read the question and cancel it.
  Expected:  Step 1: 64 accounts. Step 2: refused, with words that say the saved accounts it keeps but does not list here are counted and that removing an account makes room. Step 3: the account is made. Step 4: it is listed and the phrase shown is the one written down. Step 5: the question says that a record of the account that another version of Orivon wrote stays in the file and can be removed with that version.
  Failure:   The new account missing after the restart in step 4: it was written beyond the accounts the browser reads, and its phrase can no longer be shown. No refusal in step 2, or "This browser already holds as many accounts as it can" when fewer than 64 are listed: the words do not say what fills the limit. No sentence about the record in step 5: the person is not told that the removal leaves it.
  Evidence:  A screenshot of the refusal in step 2 and of the question in step 5, and the count of records in keystore.json after step 3, on each system
  Status:    open
````

````
PT-FX-94-6  Removing an installed Account takes its saved keys with it even when a file of the integrations holds something the browser cannot read, and a record of the integration that runs for one site takes its Account use with it when the site is deleted, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With a row the browser cannot read in integrations/installed.json that names no integration, removing an installed Account and installing it again lets its first answer be held as the new first key, the page shows no "answered a different key", and the saved keys of the other Accounts stay; and with a record in integrations/account-specific.json that the browser cannot read and that names a site and an integration, Delete for the site takes the record out of the file.
  Why here:  The unit tests call the stores; only the real Integrations page, Remove and Delete show that the removal reaches the keys and the record in a running browser, and that an Account whose key changed after a device reset starts clean.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a test fixture Account installed and used once so that wallet/account-keys.json holds its entry, a second fixture Account the same way, the browser quit. Add to installed.json a row {"future": true} and to account-specific.json (create it with {"version":1,"grants":[]}) the record {"principal": "integration:<the fixture site's origin>#future", "origin": "<the fixture site's origin>", "scope": "all"}. Keep copies.
  Steps:     1. Start the browser. 2. Remove the first fixture Account on orivon://integrations, make the fixture answer another key, and install it again. 3. Open its address. 4. Delete the fixture site's data from the Web3sites page. 5. Quit the browser and read account-keys.json and account-specific.json.
  Expected:  Step 3: the address is shown and the row does not say the Account answered a different key. Step 5: account-keys.json holds the new key of the first Account, the entry of the second Account as it was, and the keys of the file it does not know; account-specific.json no longer holds the record.
  Failure:   "Answered a different key" on the row in step 3: removing the Account left its old key because a file of the integrations was in doubt. The entry of the second Account missing: a removal of one Account erased the keys of the others. The record still in account-specific.json: a newer version of Orivon would find a grant the person deleted.
  Evidence:  The text of account-keys.json and account-specific.json before step 1 and after step 5, and a screenshot of the row in step 3, on each system
  Status:    open
````
````
PT-FX-94-7  A wallet whose keystore file is of a version the browser does not read keeps it, creates and imports nothing over it, and offers one way out that keeps a copy and says where it is, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With the profile's wallet/keystore.json at "version": 2, the browser leaves the file as it is with a copy beside it, the accounts page lists no account, says so and offers no Create account or Import, the Account's row on orivon://integrations needs setup in words that say to open the Wallet page, and Set the saved accounts aside and start again (two presses) moves the file onto its copy, names the copy, and lets an account be made whose phrase opens after a restart.
  Why here:  The unit tests use a fake keyring over a temporary folder; only a real profile on each system shows that the real keyring seals the new account beside the kept file, that the move works on a file a newer version wrote, and what the person reads on the page and on the row.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the system's keyring unlocked. Open orivon://wallet, create a second account, quit. Keep a copy of wallet/keystore.json, then change "version": 1 in it to "version": 2.
  Steps:     1. Start the browser, open orivon://wallet and then orivon://integrations, and read the row of the built-in Account. 2. On orivon://wallet press Set the saved accounts aside and start again, read the question, cancel it, and read the folder wallet. 3. Press it again and press the second button twice. 4. Press Create account, write the words down and confirm. 5. Quit, start the browser, open orivon://wallet and show the phrase of the new account. 6. Quit and read the folder wallet.
  Expected:  Step 1: the accounts page lists no account, says the file was left as it is and names its copy, and shows no Create account or Import; the row needs setup. Step 2: keystore.json is unchanged and one file named keystore.json.unreadable-<time>-<digits> holds the same bytes. Step 3: the page lists no account and says a file of saved accounts is kept in the wallet folder, naming it. Step 5: the phrase shown is the one written down. Step 6: keystore.json holds the new account only, and the file named keystore.json.unreadable-* holds the edited text exactly.
  Failure:   A new account in step 1 or an Import that works: the browser wrote over a file a newer version wrote, or took it for a first start. Two copies after the cancelled question in step 2: a copy is made at every look. No file with the edited text in step 6: the move lost the file. The phrase in step 5 not the one written down: the account was written beyond what a start reads.
  Evidence:  A screenshot of the accounts page in steps 1 and 3, the listing of the folder wallet in steps 2 and 6, and the text of the copy
  Status:    open
````

````
PT-FX-94-8  A file of the keys of installed Accounts that the browser does not read holds every Account to no key until it can be used, the file is the same afterwards, and a copy stands beside it, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With wallet/account-keys.json at "version": 2 and an installed Account pinned in it, the Account answers no address, even when it answers another key than the one the file holds; the file is the same after the browser saves other things, a copy of it stands beside it, and the row of the Account says to restart and, if this stays, to move the file out of the profile folder; after the file is moved away, the Account is held to the first key it answers.
  Why here:  The unit tests call the key store directly; only a real installed Account on each system shows that the browser refuses the key it answers rather than believing it as the first, that the row says why, and that the file survives a run with other saves.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a test fixture Account (an Account integration that answers a public key) installed and used once so that wallet/account-keys.json holds its entry, the browser quit. Change "version": 1 in the file to "version": 2 and keep a copy. Make the fixture answer another key than before.
  Steps:     1. Start the browser and open the fixture Account's address on orivon://wallet. 2. Rename Main account. 3. Open orivon://integrations and read the row of the fixture Account. 4. Quit and read wallet/account-keys.json and the folder wallet. 5. Move account-keys.json out of the profile folder, start the browser and open the fixture Account's address.
  Expected:  Step 1: no address is shown. Step 3: the row needs setup, in words that say the file of saved keys could not be used and was left as it is, to restart, and if this stays to move wallet/account-keys.json out of the profile folder. Step 4: account-keys.json holds the edited text exactly and one file named account-keys.json.unreadable-<time> holds the same bytes. Step 5: the address is shown, and the file holds the key the Account now answers.
  Failure:   An address in step 1: the Account was held to the first key it answered, so the key the person had checked was replaced silently. A new account-keys.json in step 4 with no version 2 text: the file was renamed and carried on empty. Two copies of the same bytes: a copy is made at every start.
  Evidence:  The text of account-keys.json and the folder listing before step 1 and after steps 4 and 5, and a screenshot of the row in step 3, on each system
  Status:    open
````

````
PT-FX-94-9  A site that asks to sign with an Account that needs setup is told so, and the sheet says so when the Account turns to need setup after Confirm, on Windows and macOS
  Added:     2026-11-06, FX-94, branch wip/int-FX-94
  Check:     With the saved keys of an installed Account in a form the browser does not read, a site's request for an address or a signature with that Account fails with words that say the Account needs setup and where to read why, opens no sheet and signs nothing.
  Why here:  The unit tests run the call path over fakes; only a running browser shows what the site receives and that no sheet opens for an Account that cannot answer.
  Setup:     The setup of PT-FX-94-8, with the fixture Account chosen for the site by Settings, and a page of the tester's own that calls the Ethereum code for its address and then asks to sign a message.
  Steps:     1. Open the page and ask for the address. 2. Ask to sign a message. 3. Read orivon://integrations.
  Expected:  Steps 1 and 2: the page receives an error that says the Account needs setup before it can answer and to open the Integrations page and read the row of the Account; no sheet opens. Step 3: the row says why.
  Failure:   A bare "no provider can answer this call now": the reason did not reach the page. A sheet in step 2: a key was believed that the browser could not check.
  Evidence:  The error the page received, and a screenshot of the row
  Status:    open
````
### FX-97 The shared-library index never removes a file it cannot account for

````
PT-FX-97-1  The shared copies of libraries are still on disk, and the index is not changed, after the browser starts with an index it cannot read, on Windows and macOS
  Added:     2026-11-06, FX-97, branch wip/int-FX-97
  Check:     With the index of the shared libraries replaced by one of another version, starting the browser removes none of the copies beside it, writes nothing over the index, says on the Libraries page and in the report that the list cannot be read and what can be done, offers no removal, and a site that declares the library still loads from its own file.
  Why here:  The unit tests start the store over a temporary folder; only a real profile on each system, started twice, shows the copies still in the folder after a start that used to sweep them, that a pinned site loads while the store holds nothing, and what the page and the report read.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; the library-a site of test/apps/integrations served from the fixture gateway of test/apps/ipfs-gateway/gateway.mjs, pinned once by visiting it and answering Grant all, then the browser quit. In the profile's libraries folder there is one .wasm file named by its hash and an index.json; change the number after "version" in index.json from 1 to 2 and keep a copy of the file.
  Steps:     1. Start the browser and open orivon://integrations, Libraries. 2. Open ipfs://<library-a root>. 3. Open orivon://report and read the list of problems. 4. Quit the browser and list the libraries folder. 5. Compare index.json with the copy. 6. Put the number back to 1 and start the browser, open Libraries again.
  Expected:  Step 1: the page says the list of libraries cannot be read, that the browser leaves the file and the copies beside it as they are and keeps no new library, and that closing the browser and mending the file or moving it out of the folder leaves the copies either way; it does not say "Nothing here yet" and has no Remove button. Step 2: the page title reads "library ok 42 <hash>". Step 3: a problem for libraries says the list could not be read and that one copy is left in place. Step 4: the .wasm file is there with its size, and beside the index there is an index.json.corrupt. Step 5: index.json is the same as the copy. Step 6: the list shows the library with the site that uses it.
  Failure:   The .wasm file gone in step 4: the sweep took the copies of an index it could not read, and every integration that runs one would have to fetch it again. A new index.json in step 5: the browser wrote over a file it could not read. The title missing in step 2: a site could not load while the store held nothing. "Nothing here yet" in step 1, or no problem in step 3: the person and the report could not tell a store that cannot work from an empty one. No words on what to do in step 1: the person is left with a page that says there is a problem and no way out.
  Evidence:  The listing of the libraries folder before step 1 and after step 4, the problem in step 3, and a screenshot of the Libraries list in steps 1 and 6, on each system
  Status:    open
````

````
PT-FX-97-2  The copies in the libraries folder stay after the index is moved away and the browser has kept a new copy, across two more starts, on Windows and macOS
  Added:     2026-11-06, FX-97, branch wip/int-FX-97
  Check:     When index.json is moved out of the shared libraries folder, no start removes a copy that lies there, the Libraries page shows the copies that lie there and the list does not show, the browser lists the copies it keeps afterwards, and the copies that lay in the folder are written into the new index as inherited.
  Why here:  The unit tests start the store over a temporary folder; only a real profile on each system shows the files still in the folder after two more real starts, with the names the system gave them, and what the page reads of them.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; the library-a site of test/apps/integrations served from the fixture gateway of test/apps/ipfs-gateway/gateway.mjs, pinned once by visiting it and answering Grant all, then the browser quit. In the libraries folder copy the .wasm file to a file named by 64 times the letter a followed by .wasm. Move index.json to the desktop.
  Steps:     1. Start the browser and open orivon://integrations, Libraries. 2. Open ipfs://<library-a root> and wait a minute. 3. Quit the browser and list the libraries folder. 4. Start the browser and quit it, twice, and list the folder again. 5. Open the new index.json. 6. Start the browser and open Libraries.
  Expected:  Step 1: the list is empty, and the page says that 2 copies are in the folder and not in the list, with the space they take and a button to remove them; it does not say "Nothing here yet". Step 3: both .wasm files are there, and there is a new index.json. Step 4: both .wasm files are still there. Step 5: the list of copies names library-a, and a member "inherited" names the hash of 64 letters a and no other. Step 6: the list shows library-a, and the page says that one copy is in the folder and not in the list.
  Failure:   The file named by 64 letters a gone in step 3 or 4: a start removed a copy that lay beside an index the browser did not read. "Nothing here yet" in step 1: the copies on disk are invisible to the person. No "inherited" member in step 5, or one naming the hash of library-a: the new index did not record the copies that lay beside it, or listed one it keeps.
  Evidence:  The listing of the libraries folder in steps 3 and 4, the text of the new index.json, and a screenshot of the Libraries page in steps 1 and 6, on each system
  Status:    open
````

````
PT-FX-97-3  Copies in the libraries folder that the list does not show are removed only by the person, after a second press, on Windows and macOS
  Added:     2026-11-06, FX-97, branch wip/int-FX-97
  Check:     The Libraries page counts the copies in the folder that the list does not show and the space they take, removes none of them at the first press of Remove all, removes all of them and no copy the list shows at the second press, and says "Nothing here yet" only afterwards.
  Why here:  The unit tests call the store and draw the view with a stand-in page; only the real page on each system shows the words, the button, the second press and the folder after it.
  Setup:     The setup of PT-FX-97-2, with the browser quit.
  Steps:     1. Start the browser and open Libraries. 2. Press Remove all once and read the button and the folder. 3. Press the button again. 4. Quit the browser and list the folder.
  Expected:  Step 1: the page names the number of copies and their size. Step 2: the button reads "Press again to remove 2" and both .wasm files are still in the folder. Step 3: the page says "Removed 2 copies that the list did not show." above the list, and then "Nothing here yet". Step 4: no .wasm file is in the folder, and no index.json was made for it.
  Failure:   A file gone after step 2: one press removed what the person did not confirm. "Nothing here yet" in step 1: the page hid copies that take disk. A file left after step 3, or the page unchanged: the removal did not run. No words after step 3, or words that give a count other than the files that went: the person cannot tell what the press did.
  Evidence:  The page in steps 1 and 3 and the listing of the folder after steps 2 and 4, on each system
  Status:    open
````

````
PT-FX-97-4  A list of libraries nearly as large as the browser reads says so, says that removing a library frees little of it, and gives the way out that works, on Windows and macOS
  Added:     2026-11-06, FX-97, branch wip/int-FX-97
  Check:     With index.json grown to within a few bytes of 8 MB by a member the browser does not know, the Libraries page says the list is full and that nothing in the window empties the rest, the report names it at start, no new library is kept, and the one way the page gives (close the browser, move index.json out of the folder, start again) lets the next visit keep the library.
  Why here:  The unit tests build the file in memory; only a real profile on each system shows the page words and the folder through the way out the page names.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the library-a site pinned as in PT-FX-97-1, then the browser quit. Delete the .wasm file, empty the list of libraries in index.json ("libraries":[]) and add after it a member "filler" holding letters, so that the file is 8388500 bytes long.
  Steps:     1. Start the browser and open Libraries. 2. Open orivon://report. 3. Open ipfs://<library-a root>. 4. Quit the browser, move index.json to the desktop and start the browser. 5. Open ipfs://<library-a root> and wait a minute. 6. Open Libraries.
  Expected:  Step 1: the page says the list of libraries is full, that removing a library from it frees little of it, and that closing the browser, moving index.json out of the folder and starting again is the way. Step 2: a problem for libraries says the file is nearly as large as this version reads. Step 3: the site loads, and the folder gets no .wasm file. Step 5: the site loads. Step 6: the list shows library-a.
  Failure:   A page that says to remove a library to make room: it would not. No words on how to go on: the person cannot use the store again. A .wasm file in step 3: the copy was written with no entry to list it, because the full list was not asked before the file was written.
  Evidence:  A screenshot of the page in step 1, the problem in step 2 and the listing of the folder after steps 3 and 5, on each system
  Status:    open
````

### FX-97b A Delete whose shared-library list has no room to protect what it would drop still takes the site out and leaves its copies listed, and a wrong shared copy is shown to the person

````
PT-FX-97b-1  A Delete whose list of shared libraries has no room to protect what dropping the site would take out still takes the site out, leaves its copies listed with no site and removes none, and the person removes them from Libraries, on Windows and macOS
  Added:     2026-11-06, FX-97b, branch wip/int-FX-97b
  Check:     With the list of shared libraries a few hundred bytes short of 8 MB, an entry used only by the site that holds a key the browser does not know, and four or more copies lying in the folder unlisted, Delete of the site finishes, the site leaves Settings, Web3sites and index.json no longer names it, the entry stays with its unknown key and an empty list of sites, and no copy is removed; the Libraries page lists the copy as used by 0 Web3sites, and the person removes the copies from there.
  Why here:  The unit tests build the list in a temporary folder and call the Delete steps with a stand-in plan; only a real profile on each system shows the Settings, Web3sites list after the Delete, the file the Delete left and the row it leaves in Libraries.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the library-a site pinned as in PT-FX-97-1, then the browser quit. In the libraries folder add five more files named by 64 hex characters followed by .wasm (copies of the library file with a different name are enough), give the one entry in index.json a member "mirror": 7, and add after the list a member "filler" of letters so that the file is 8388300 bytes long. Keep a copy of index.json.
  Steps:     1. Start the browser, open Settings, Web3sites, open the row of library-a and press Delete, then confirm. 2. Quit the browser and compare index.json with the copy and list the libraries folder. 3. Start the browser, open orivon://settings/integrations, Libraries, read the row of the copy, and press Remove all twice. 4. Press Remove twice on the row of the copy.
  Expected:  Step 1: the Delete finishes with no sentence about the libraries, and the row of library-a is gone from the list. Step 2: index.json differs from the copy only in that the entry's list of sites is empty; the member "mirror", the filler and every .wasm file are still there. Step 3: the row reads "used by 0 Web3sites", and the page says the five copies the list did not show were removed. Step 4: the row goes and the copy leaves the folder.
  Failure:   The site still named in index.json in step 2, or still listed in step 1: the Delete did not take it out when the list had no room. A missing .wasm file or a dropped member in step 2: an entry was dropped without the room to keep the copies beside it safe. A Remove in step 4 that is refused: the five copies were not removed in step 3.
  Evidence:  The list of Web3sites after step 1, the listing of the libraries folder and the comparison of index.json in step 2, and the row in step 3, on each system
  Status:    open
````

````
PT-FX-97b-2  The Libraries page marks the row of a damaged copy in words, and a Remove the list has no room for says so and says how to make room, on Windows and macOS
  Added:     2026-11-06, FX-97b, branch wip/int-FX-97b
  Check:     A listed copy whose file was cut short is marked on its own row with words saying it is damaged or missing and that no Web3site uses it; with the list a few hundred bytes short of 8 MB and copies lying beside it, pressing Remove twice on a row says nothing was removed because the list has no room, and how to make room, never only that the change could not be saved.
  Why here:  The unit tests draw the page with a stand-in and call the domain with a stub store; only the real page on each system shows the mark on the row, the error bar and the folder afterwards.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and the library-a site pinned as in PT-FX-97-1, then the browser quit. Cut the .wasm file short by a few bytes.
  Steps:     1. Start the browser and open orivon://settings/integrations, Libraries. 2. Quit the browser, put the file back and prepare the list as in PT-FX-97b-1 (the member "mirror", the five extra files and the filler). 3. Start the browser, open Libraries and press Remove on the row twice. 4. Read the page and list the folder.
  Expected:  Step 1: the row of library-a has a third line saying this copy is damaged or missing, so no Web3site uses it, that a kept Web3site that loads the library with a good copy of its own puts it back, and that it can be removed; it keeps its Remove button. Step 3: the page shows a red bar saying nothing was removed because the list of libraries has no room left to keep safe the copies beside this one, that removing copies the page shows as not in the list may make room, and that otherwise closing the browser, moving index.json out of the libraries folder of the profile and starting again leaves the copies listed as not in the list. Step 4: the row is still there and every file is still in the folder.
  Failure:   No mark on the row in step 1: the person cannot tell which copy is wrong. A bar that reads only "That change could not be saved." in step 3: the person has no way out. A file gone in step 4: a removal was made that the list had no room to keep safe.
  Evidence:  A screenshot of the page in steps 1 and 3 and the listing of the folder after step 4, on each system
  Status:    open
````

### FX-104 A list of installed integrations or of grants that cannot be used is never written over: nothing starts empty

````
PT-FX-104-1  A list of installed integrations that another version wrote is kept as it is for the whole run, the Integrations page says so and what to do, and an offered integration is refused in the same words, on Windows and macOS
  Added:     2026-11-06, FX-104, branch wip/int-FX-104
  Check:     With integrations/installed.json holding a list of a version this build does not read, the Integrations page shows the words that name the file and the way out above every view and in a card of Health, a site's offer of an integration is refused in those words with no question drawn, and the file is the bytes it was, with a copy beside it, after the browser quit and was started again.
  Why here:  The unit tests and the e2e specs seed the file in a temporary profile and read the words from the page's own data; only a real profile on each system, started twice, shows the file untouched by the second start, the banner and the card as a person reads them, and that the Report this problem button opens the report page at this problem.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a .eth name (or a test fixture name) whose manifest declares one integration, the site opened once and its integration added to the browser, then the browser quit. In the profile folder keep a copy of integrations/installed.json, then replace its text with {"version":2,"entries":[{"id":"https://site.example#other","future":true}]} and keep a copy of that text.
  Steps:     1. Start the browser and open orivon://integrations. 2. Read the top of the page, open Health and read its card. 3. Press Report this problem. 4. Open the .eth name so that it offers its integration and press Add from a site on the Integrations page. 5. Quit the browser, compare integrations/installed.json with its copy, and list the folder integrations. 6. Start the browser again and open Health. 7. Quit the browser, start it again, open Health, press Start with a new list for the list of integrations you installed, read what it says, press Cancel, press Start with a new list again and then press the second time to confirm, and read the card. 8. Press Show the file. 9. Quit the browser, list the folder integrations, and start the browser.
  Expected:  Step 2: a red banner over the first view says that Orivon cannot use the list of integrations you installed (integrations/installed.json), that it leaves the file as it is and writes nothing over it, and that to go on you open the version of Orivon that can read it, or start with a new list from Health, which Orivon uses after you quit it and start it again; Health has no banner, and its first card is titled "Your integrations are kept as they are" with the same words and the button Report this problem; the Health item has an amber dot. Step 3: the report page opens with a problem selected whose words say Orivon could not use a file of the integrations you installed, and they name no path. Step 4: no question is drawn and the page shows the same words, never "Try again". Step 5: installed.json is exactly the text typed in the setup, and the folder holds installed.json.corrupt with the same text. Step 6: the banner and the card are there again, and no second copy of the file was made. Step 7: the first press asks nothing of the disk and shows what this version stops listing (the integrations you installed) and what it may forget (the Account key pins and the records kept for them); Cancel closes it with nothing moved; the second press moves integrations/installed.json to integrations/installed.json.set-aside- and the time, and the card says that the old file is now called that and that Orivon is to be quit and started again. Step 8: the file manager shows the set-aside file selected, in the integrations folder of the profile. Step 9: the folder holds installed.json.corrupt and installed.json.set-aside-<time> with the typed text and no installed.json yet or a new one with the version this build writes; after the start the page lists the browser's own integrations, no banner, and the offered integration can be added.
  Failure:   installed.json with other text in step 5: a save wrote over what it could not read, and the integration the first list held is lost to the version that wrote it. A banner missing or a Try again in step 4: the person is not told. The report page naming the path or a file of the profile: the report leaks a path. A move in step 7 after the first press or after Cancel: the confirmation was not a second press. A banner in step 9: the file was still in the profile folder. A Show the file that opens nothing or a folder other than the profile's integrations folder.
  Evidence:  The text of installed.json before step 1 and after step 5, the listing of the folder integrations after steps 5 and 9, and a screenshot of the banner, of the card in Health, of the confirmation, of the card once the file was moved and of the report page, on each system
  Status:    open
````

````
PT-FX-104-2  A record of what the person allowed that cannot be read is kept as it is, a removal and a grant switch are refused in words, and the integration that was removed is still listed, on Windows and macOS
  Added:     2026-11-06, FX-104, branch wip/int-FX-104
  Check:     With integrations/grants.json changed to text that is not JSON, removing an installed integration, switching what it may do and adding another are refused in the words that name integrations/grants.json, nothing of the registry changes, and grants.json is the bytes it was after the browser quit.
  Why here:  The unit tests refuse in the service over a temporary folder; only a real run on each system shows that a removal which was pressed does not take the integration's row and its site's files before the refusal, and that the person reads the way out in the page rather than a failed button.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; two .eth names (or test fixture names) that each declare one integration, both added to the browser, then the browser quit. Replace integrations/grants.json with the text "not json at all" and keep a copy.
  Steps:     1. Start the browser and open orivon://integrations. 2. Open the first installed integration and press Remove, then read what the page says. 3. Switch off one of its permissions in its page. 4. Open the second .eth name and press Add from a site for its other integration. 5. Quit the browser, read integrations/grants.json, compare integrations/installed.json with its copy from before step 1 and list the folder integrations/bundles.
  Expected:  Step 1: a banner and the Health card say that Orivon cannot use the record of what you allowed each of them (integrations/grants.json) and what to do. Steps 2 to 4: each is refused in those words, and none says Try again. The first integration is still listed after step 2, with every permission it had. Step 5: grants.json is exactly the text typed, installed.json is the bytes it was, and the folders of both sites are still under integrations/bundles.
  Failure:   The integration gone from the list or from installed.json after step 2: the removal began before it found it could not record the loss of its permissions. grants.json holding a new file in step 5: the browser wrote over a record it could not read. A button that fails with no words.
  Evidence:  A screenshot of the page after steps 2 and 4, and the text of grants.json and the listing of integrations/bundles after step 5, on each system
  Status:    open
````

````
PT-FX-104-3  A site's Delete, a built-in's switch and a new-tab widget are refused in words while a file of the registry cannot be used, and a new list for it is used after a restart, on Windows and macOS
  Added:     2026-11-06, FX-104, branch wip/int-FX-104
  Check:     With integrations/builtins.json changed to a version this build does not read, Delete of a site with an installed integration and Clear data say they could not finish and why, a built-in's switch and a dashboard choice are refused before any question, and Start with a new list for builtins.json is used from the next start with the built-ins as Orivon ships them.
  Why here:  The unit tests and the e2e spec drive the service and the Health card over a temporary profile; only a real run on each system shows the sentences in Settings, the shell dialogs that the questions would have drawn, and that Show the file opens the file manager at the right folder.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; one .eth name (or a test fixture name) that declares one integration, its integration added to the browser and the site's data kept, one installed dashboard from another site, then the browser quit. Replace integrations/builtins.json with the text {"version":2,"entries":[]} and keep a copy.
  Steps:     1. Start the browser and open orivon://integrations, then Health: read the card for the built-in choices. 2. Switch a built-in integration off. 3. Choose the installed dashboard to use for the new tab page. 4. In Settings, Web3sites, Delete the site with its integration ticked, and read what the page says. 5. Press Start with a new list for the built-in choices twice, and read the card. 6. Quit the browser, compare integrations/builtins.json.set-aside-<time> with the copy, and start the browser. 7. Open Health and switch a built-in off.
  Expected:  Step 1: the card says that Orivon cannot use your choices for the built-in integrations (integrations/builtins.json), that the built-ins run as Orivon ships them so one you turned off may run until the list is mended, and that none of your choices about them can be changed. Steps 2 and 3: refused in those words, with no question drawn and no permission asked for the dashboard's site. Step 4: the page says that Orivon could not remove the integrations you chose, so they are still installed, and gives the words with the way out, and never says Try again; the integration is still listed. Step 5: the second press moves the file and the card says to quit and start again. Step 6: the set-aside file holds the text typed, and after the start no banner is shown. Step 7: the switch is made and the choice is kept after another restart.
  Failure:   A question drawn in step 3, or the dashboard's site listed as allowed afterwards: a permission was given for a change that could not be saved. Try again in step 4: the person is told to retry what cannot succeed. A banner after step 6: the file was not moved. A built-in that was off before and is on in step 1 without any word saying so: the shipped state is not described.
  Evidence:  A screenshot of the card in step 1, of the page after step 4 and of the card after step 5, and the listing of the folder integrations after step 6, on each system
  Status:    open
````
### IX-11b A provider's marks dress the verdicts it gave, beside Orivon's own, and are named after the provider

````
PT-IX-11b-1  A provider's restyled Web3 mark and its added chip read well, and name the provider, in the address bar, the Web3 Score card and the site info, in both themes, on Windows and macOS
  Added:     2026-11-05, IX-11b, branch wip/int-IX-11b
  Check:     That a provider's restyle of Web3 (its own colour, a small icon) and the chip its evaluation names are drawn beside each other, whole and readable, in the address pill, on the Web3 Score card's row for this site and in the site info; that hovering either names the provider; and that Orivon's own Web?, Unprotected and red "!" never take the provider's look
  Why here:  The end-to-end specs and the pixel comparison run on Linux; only a person on each system sees whether a chip and an icon read at the mark's small size beside that system's fonts and display scaling, in both themes, and whether the tooltip and a screen reader's name make the provider obvious
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; a Web3 Score provider (a fixture will do) whose marks.json restyles Web3 and adds one mark, judging one page at Level 4 and naming that mark, one page at Level 3 with no mark, and a page it does not judge; one page that provider also warns about; the system theme switched between light and dark
  Steps:     1. Open the Level 4 page and read the address pill. 2. Hover the mark and the chip and read the tooltips. 3. Press the mark and read the card's row for this site. 4. Press the shield and read the site info. 5. Open the warned page and read the pill. 6. Open the Level 3 page and the page the provider did not judge and read the pill. 7. With a screen reader on, move to the mark and the chip. 8. Repeat steps 1 to 6 in the other theme
  Expected:  Steps 1 to 4: the Web3 mark in the provider's colour with its icon, and the chip beside it, whole and readable on the pill, the card's row and the site info; the shield stays green. Step 2: each tooltip says it is a mark from the provider, by name. Step 5: the same marks and Orivon's own red "!" after them, unchanged. Step 6: the Level 3 page wears Orivon's yellow Web2.5, with the chip only if its evaluation names one, and the unjudged page Orivon's gray Web? and no chip. Step 7: each is announced with the provider's name. Step 8: the same, with the labels readable on the dark plates
  Failure:   A label that cannot be read on its plate: the ink check measured the wrong ground. A provider's colour on Web?, Unprotected or the "!": a surface applied a look it should not. A mark with no provider named anywhere: that surface skipped the name
  Evidence:  A screenshot of the pill, the card and the site info in each theme on each system
  Status:    open
````
### IX-08b Integrations live in orivon://settings/integrations, and orivon://integrations opens there

````
PT-IX-08b-1  The types sit under Integrations in the one Settings sidebar and read as places of the section, in both themes, at three widths, with the keyboard, on Windows and macOS
  Added:     2026-11-05, IX-08b, branch wip/int-IX-08b
  Check:     That the Settings sidebar lists the types (Network nodes, Name resolution, Loading, Scores, ... Health) indented under Integrations while that section is open, with the count at the right of a line and the amber dot where something needs the person, that the line of the place shown is marked, that the list is gone when another section opens, and that the strip at the narrow widths keeps the open place in view.
  Why here:  The end-to-end specs read the lines, their order, counts and the marked line from the page's tree, and the visual specs compare pixels on Linux; only a person on each system sees whether the indent, the counts and the dot read as one sidebar beside the system's own fonts and scroll bars, whether Tab and the arrow keys move through the lines in a sensible order, and whether the page keeps the keyboard where the person left it when the sidebar is drawn again.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; one installed integration that fails, or a built-in switched off, so Health carries its dot; the light and the dark theme in turn.
  Steps:     1. Open orivon://settings/integrations and read the sidebar. 2. Press the line Network nodes, then Loading, then Health, and read the address bar and the marked line after each. 3. Press Tab from the line Loading and note where the keyboard goes; press Shift+Tab back. 4. Press the Back button of the window twice and read the page and the marked line. 5. Type "extensions" in the search box and press the hit Extensions, then clear the search. 6. Open Appearance and come back to Integrations. 7. Narrow the window to 900 px, then to 600 px, and read the sidebar and the page. 8. Repeat steps 1 to 7 in the other theme.
  Expected:  Step 1: the lines sit under Integrations, indented, none with an icon yet, the counts to the right of their lines, the dot on Health, and the line of the first type marked. Step 2: the address reads orivon://settings/integrations/type/network-node, then .../loading, then .../health, the marked line follows, and the page scrolls back to its top. Step 3: the keyboard moves from line to line down the sidebar and never leaves it unexpectedly. Step 4: each Back returns to the place before it, with its line marked. Step 5: the search finds the line and Settings opens the Extensions type of Integrations in the same tab, and the sidebar's lines return once the search is cleared. Step 6: the lines are gone while Appearance is open, and the same place is drawn on return. Step 7: at 900 px the page is one column with no empty gutter on the right, and the strip keeps the open line in view at 600 px.
  Failure:   A second sidebar inside the page: the old two-column layout was kept. A marked line that stays behind the address: Back or Forward did not reach the section. A line that loses the keyboard when a count changes: the sidebar is drawn again without giving the keyboard back. A page that does not scroll to its top on a new place: the scroller is the wrong element.
  Evidence:  A screenshot of the sidebar and the page at each width in each theme on each system
  Status:    open
````

````
PT-IX-08b-2  Every old way to the Integrations and Extensions pages lands inside Settings in the same tab, on Windows and macOS
  Added:     2026-11-05, IX-08b, branch wip/int-IX-08b
  Check:     That orivon://integrations, orivon://extensions, chrome://extensions, the extensions menu of the toolbar, the Available networks popup, the site info's "Load from" link and the links in Settings > Web3, Apps and Shortcuts each open the matching place of Settings > Integrations, and that the ones inside Settings move the open tab in place and Back returns to where they were pressed.
  Why here:  The end-to-end specs drive each of these from the page's own tree and the address bar of the test window; only a person on each system sees whether the toolbar menu, the system's own back gesture and a link opened in a new tab or window all arrive at the right place with the right line marked, and that no second Settings tab appears.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile; one extension installed; a Web3site loaded so the site info has a "Load from" link.
  Steps:     1. Type orivon://integrations in the address bar of a new tab, then orivon://extensions, then chrome://extensions, and read the address bar after each. 2. Open the extensions menu of the toolbar and press "Manage extensions". 3. Open the Available networks popup and press the link to the Integrations page. 4. Open the site info of the Web3site and press "Load from". 5. Open orivon://settings/web3 and press "Change in Integrations"; read the address bar, then press Back. 6. Open Settings > Apps and press the link to link schemes; press Back. 7. Open Settings > Shortcuts and press the link to the extensions' shortcuts; press Back. 8. Count the tabs that show Settings.
  Expected:  Step 1: the three addresses end at orivon://settings/integrations, .../type/extension and .../type/extension, in the same tab, with Integrations selected and the right line marked. Steps 2 to 4: Settings opens (or the open Settings tab is raised) at the Extensions type, the Integrations page and Loading. Steps 5 to 7: the tab moves to .../loading, .../type/link-scheme and the shortcuts view, and Back returns to the section that was open. Step 8: one tab for Settings.
  Failure:   A tab titled Integrations or Extensions: a page that was removed is still served for that address. A second Settings tab after step 5, 6 or 7: the link still opens the other tab instead of moving this one. Back that leaves Settings altogether: the link replaced the entry instead of adding one.
  Evidence:  A screenshot of the address bar and sidebar after each step, and the count of Settings tabs
  Status:    open
````

### IX-06c An installed integration shows its own icon, vetted by the browser

````
PT-IX-06c-1  Icons made by real tools are drawn, in the question and on the page, on Windows and macOS
  Added:     2026-11-05, IX-06c, branch wip/int-IX-06c
  Check:     That an icon exported by a design tool or a favicon generator, in each of the four formats the contract names, is accepted by the browser's check and drawn crisply beside the integration in the question and on orivon://integrations, in both themes
  Why here:  The end-to-end spec builds its PNG byte by byte and its SVG by hand. Only files from real tools show whether the check, which reads headers and looks for active content in text, refuses something an ordinary export carries (a DOCTYPE, metadata, a style block, an embedded font reference, a very small WebP) and whether each system draws a data URL of each format sharply at 28 px and 32 px.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile. A site served at a .eth name (or the icon-site fixture of test/apps/integrations/icon-site/ extended by hand) that declares one search engine per file, each naming one icon: a PNG exported at 64 px from Figma, a WebP made with cwebp, an ICO from a favicon generator holding 16, 32 and 48 px images, an SVG exported by Inkscape (with its sodipodi and metadata elements), an SVG exported by Illustrator (with its DOCTYPE-free prolog and generator comment), an SVG run through SVGO, and a 60 KiB PNG.
  Steps:     1. Add each engine in turn from its own question and read the picture beside the title. 2. Open orivon://integrations, choose Search, and read each row's tile. 3. Open one engine's page and read its header. 4. Switch the system theme between light and dark and read the tiles again. 5. Repeat steps 1 to 4 for an SVG that links a font or a picture by address (a stock export that kept a link) and for a PNG of 70 KiB.
  Expected:  Steps 1 to 4: every file of the first group is drawn beside its engine, square on its tile, not stretched or blurred, in the question at 28 px and on the page at 32 and 44 px, and the ICO shows one of its images. Step 5: the two files are not drawn and their engines show a letter tile; the engines are still added.
  Failure:   A letter tile for a file of the first group: the check refuses something an ordinary export contains, and the entry should say which tool and which construct, so the check can be narrowed with a unit test for it. A broken-image icon: the data URL was handed to the page in a form it cannot draw. An icon of an SVG drawn with a missing font or picture: the file was not vetted as the check says.
  Evidence:  A screenshot of the question, the Search list and one engine's page in each theme on each system, and the list of files that were refused with the tool that made them
  Status:    open
````

````
PT-IX-06c-2  A set of hostile icons runs nothing, reaches no address and is never drawn beside a built-in's name
  Added:     2026-11-05, IX-06c, branch wip/int-IX-06c
  Check:     That a site cannot use its icon to run a script in the browser's pages, make the browser fetch an address, or look like a built-in, however it writes the file
  Why here:  The unit tests cover the constructs the check was written to find. Only a person who writes new ones, against the real renderer with its content policy, can find a spelling the text check misses, and only a real run shows that even a file that got through would not run or fetch when drawn as an image.
  Setup:     A test build of this branch on a Linux, Windows and macOS computer, each with a fresh profile, and a local server that logs every request. A site at a .eth name whose files hold twenty SVGs, each declared as the icon of an engine of its own: a script, a script in another namespace, an onload attribute spelled with entities, a style that imports or fetches a url at the logging server, an image or use with an href at the logging server, an href with a leading control character, a CSS escape, a DOCTYPE with an external entity, an animate on href, a foreignObject with a form, and the same with a BOM, with UTF-16 text, and with a very long attribute. Also the ENS mark copied byte for byte, the same re-indented, and the same with one colour changed; and an engine named Helios, one named hel1os, and one named Helios with a trailing space.
  Steps:     1. Add each engine and read the question and the page row. 2. Read the logging server's requests. 3. Open the developer tools of orivon://integrations and of the question panel, if the build offers them, and read the console. 4. Look at the copy of the ENS mark with one colour changed.
  Expected:  Step 1: no hostile file is drawn, no engine named Helios (in any spelling that compares equal) shows a picture, and the byte-for-byte and re-indented ENS copies show a letter tile; every engine is still added. Step 2: the logging server saw no request from the browser for any icon. Step 3: no script ran and the console holds no policy violation from an icon. Step 4: it is drawn (the check is on content, not on appearance), and the entry records that the lookalike is the limit of the check.
  Failure:   A hostile file drawn: the check has a hole, and the spelling goes into a unit test with the fix. A request at the logging server: something fetched an address, which is a fault in the check and in the renderer's content policy alike. A picture beside the name hel1os is expected; beside Helios it is a hole.
  Evidence:  The list of files and what each did, the logging server's request log, and a screenshot of the Search list on each system
  Status:    open
````
### IX-04 Every integration row says what it uses

````
PT-IX-04-1  Built-in rows say which codes they use, and say so in amber when nothing answers one, on Windows and macOS
  Added:     2026-11-05, IX-04, branch wip/int-IX-04
  Check:     That the line "Uses ..." sits under the name of every row that uses a code, the same in Network nodes, Name resolution, Crypto and Address lists, that it names the code as the row declares it, and that it turns amber with "nothing answers it" when a needed code has no answer.
  Why here:  The unit tests prove the facts and the words, and the end-to-end specs read the text at one window size. Only a run on each system shows how the line wraps or is cut at the system's text size, whether the amber reads on the system's theme, and that the rows of the three lists keep their edges with a second grey line.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile and Helios on. Open orivon://integrations.
  Steps:     1. Open Network nodes and read the Chainlink prices row. 2. Open Name resolution and read the ENS row. 3. Open Crypto and read Orivon Ethereum and Orivon Bitcoin. 4. Open Network nodes and switch Helios off, then read the Chainlink prices row, then Name resolution and read the ENS row. 5. Switch Helios on.
  Expected:  Step 1: under "Built in" the grey line reads Uses ETH_NET_0_1_READONLY, and no line reads "through your Ethereum node". Step 2: the ENS row reads Uses ETH_NET_0_1_READONLY. Step 3: Orivon Ethereum reads Uses ETH_NET_0_1_READONLY and Orivon Bitcoin reads Uses BTC_NET_0_1_READONLY when there is one, in grey. Step 4: both rows read Uses ETH_NET_0_1_READONLY: nothing answers it, in amber, and their status reads Needs setup. Step 5: both lines go back to grey with no "nothing answers it".
  Failure:   A row of one list with no line while the others have it: that list draws its rows its own way. The old words "through your Ethereum node" anywhere: the hand-written note is back. An amber line while the status of the row is Working, or the reverse: the list and the health read different facts.
  Evidence:  A screenshot of each step on each system
  Status:    open
````

````
PT-IX-04-2  An integration chosen for another alone is named on its row, and the row goes back to the code when the chosen one stops answering, on Windows and macOS
  Added:     2026-11-05, IX-04, branch wip/int-IX-04
  Check:     That a row of an installed integration reads the name of the integration the person chose for it, not the code, that its page and its row say the same, and that a chosen integration that is switched off leaves the row reading the code with an amber line naming the one that stopped answering.
  Why here:  The end-to-end spec drives the choice and the switch with the pointer on Linux. Only a person on each system sees the amber line at the system's text size beside the row's other lines, and reads whether the two places tell one story.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile, Helios on and a second Ethereum node installed (any node that provides ETH_NET_0_1_READONLY). An installed integration that uses ETH_NET_0_1_READONLY, with the person's grant for it. Open orivon://integrations.
  Steps:     1. Open the integration's page, press Change under its use of the Ethereum network and choose the second node. 2. Go back to its type's list and read its row. 3. Switch the second node off and read the row, then open the integration's page. 4. Switch the second node on, and on the integration's page choose the browser default.
  Expected:  Step 1: the use reads answered by the second node, and "Chosen for this integration alone." appears. Step 2: the row reads Uses and the name of the second node. Step 3: the row reads Uses ETH_NET_0_1_READONLY with an amber line "<node> is chosen for ETH_NET_0_1_READONLY but is not answering"; the page says answered by Helios and carries the same amber sentence. Step 4: the row reads Uses ETH_NET_0_1_READONLY with no amber line.
  Failure:   The row naming the second node in step 3: the list ignores that the router no longer asks it. The row reading the code in step 2: the list does not read the integration's grant. An amber line on the row with none on the page, or the reverse: the two do not share their facts.
  Evidence:  A screenshot of the row and of the page after each step on each system
  Status:    open
````
### IX-13c The EthFS integration: ETHFS_0_1 reads and writes files through the browser-wide Ethereum standards

````
PT-IX-13c-1  A folder is stored on Sepolia from a real page with one confirmation and reads back verified, on Windows and macOS
  Added:     2026-11-05, IX-13c, branch wip/int-IX-13c
  Check:     That a page granted the write group of ETHFS_0_1 stores a two-file folder on Sepolia with the built-in Account, that the one sheet matches what is then sent, and that the folder reads back from the chain through the page.
  Why here:  The end-to-end specs run the real shell against a model of the FileStore and against the real FileStore bytecode on a local node; only a real window on each system shows the sheet read as a person reads it, a real node's fee and nonce, and a real Sepolia block time under the sending of the series.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile and internet, Settings > Developer "Ethereum test networks in the wallet" on and the node (Your own servers) set to a Sepolia execution server, so the chain id the browser reads is 11155111; the Account holding a throwaway phrase funded with a few Sepolia ether (never a real one); a test page on loopback whose script calls orivon.use("ETHFS_0_1") and uploadFolder("pt-13c-<unique>", [index.html, css/app.css]).
  Steps:     1. Open the test page and allow ETHFS_0_1 with the write group. 2. Press the page's upload button and read the sheet: its headline, the Files, Transactions, Gas, Fee, Nonces and Kept rows. 3. Press Sign all. 4. Watch the page's progress (uploadStatus) until it ends. 5. Read both files back with readFile and the manifest "pt-13c-<unique>/.ethfs-folder.json". 6. Press the upload button again.
  Expected:  Step 2: one sheet, "Store 4 files on EthFS with N transactions", with the first three filenames and "and 1 more" (the sheet cuts the list), an "All under" row naming the folder every file sits under, N as the sum of the chunks and the four files, nonces in a run from the account's count, and a row that says it is public and cannot be removed. Step 3: no second sheet. Step 4: the steps go waiting, sent, mined one after the other and the upload ends done. Step 5: the same bytes, and a manifest listing css and index.html. Step 6: no sheet; the page is told nothing-to-send.
  Failure:   A second sheet, or a sheet that lists a different number of transactions from the ones the node then shows for the account: the series is not the one that was signed. A step stuck at sent: the browser waits for a receipt it cannot read. A read that differs: the plan and the store disagree.
  Evidence:  A screenshot of the sheet and of the page's progress on each system, and the transaction hashes of the account on a Sepolia explorer
  Status:    open
````

````
PT-IX-13c-2  An upload that is rejected, cancelled or refused leaves nothing behind and says why in the report
  Added:     2026-11-05, IX-13c, branch wip/int-IX-13c
  Check:     That Reject sends nothing, that uploadCancel stops a running upload after the transaction already sent, and that a chain without EthFS (Hoodi) is refused with a reason a person can read in orivon://report.
  Why here:  The unit and end-to-end specs read the page's answers; the reason a person is given when something goes wrong is in the report page, and only a run with the real window shows that the line is there and says what to do.
  Setup:     The build and test page of PT-IX-13c-1, and a second profile whose Ethereum node is a Hoodi execution server (chain id 560048).
  Steps:     1. Start an upload of a 60,000-byte file and press Reject on the sheet; read the account's nonce on an explorer. 2. Start it again, press Sign all, and call uploadCancel from the page after the first step shows sent. 3. Read uploadStatus. 4. Open orivon://report and read the lines that start with "ethfs:". 5. In the Hoodi profile, start an upload and read the page's answer, then orivon://report.
  Expected:  Step 1: the page is told it was denied and the nonce has not moved. Step 3: the state is cancelled, the first step sent or mined and every later one skipped, and the account's nonce rose by the number of steps that were sent. Step 4: the line "ethfs: uploadFile failed as denied" for the Reject, which is the person's answer and no fault, no line for the cancel, and a line for any step that stopped on its own. Step 5: the page gets invalid, and the report says the chain has no EthFS.
  Failure:   A nonce that moved after Reject, or a step sent after the cancel: the series was not held to what the person answered. A Hoodi upload that asks for a signature: the chain list does not hold.
  Evidence:  The page's printed answers, the report text and the explorer's nonce before and after
  Status:    open
````
### FX-98 The small stores of the registry and the verifier keep every record this build cannot read, and a forget takes everything under its key

````
PT-FX-98-1  A site's load choice that the browser cannot read stays in the file after the browser saves, and Clear data takes the entry of every site, that one included, and leaves a member that names no site, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With one entry for another site in verifier/load-choices.json that the browser cannot read and one member that names no site, choosing where the fixture site loads from leaves both as typed, and Clear data for the load choices takes the unreadable entry with the others and leaves the member that names no site.
  Why here:  The unit tests change the store over a temporary folder; only a real profile on each system, saved by the running shell, shows the file still holds what was typed after the debounced write ran, and that the page's Clear data reaches the entry of a site the browser cannot read.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a test fixture site served over https (or http on localhost), opened once, then the browser quit. In verifier/load-choices.json add to "sites" the member "https://future.example": { "from": {"kind": "node",  "n": 1.0} } with that spacing, and a member "not an origin": 3. Keep a copy of the file.
  Steps:     1. Start the browser, open the fixture site and in its site information choose a source to load it from. 2. Quit the browser and read the file. 3. Start the browser, open Settings > Clear data, tick the load choices and press Clear. 4. Quit the browser and read the file again.
  Expected:  Step 1: the fixture site loads from the source chosen. Step 2: the file holds "https://future.example", "not an origin" and the object after "from" exactly as typed, with the spacing, and the fixture site's choice. Step 4: the file holds "not an origin" exactly as typed and no member for the fixture site or for "https://future.example".
  Failure:   Either typed member missing or re-spaced in step 2: a save wrote only what it could read. A file named load-choices.json.corrupt: the whole file was set aside for one entry. "https://future.example" still in the file in step 4: Clear data left a choice for a site the person asked to forget, and a restart could act on it. "not an origin" gone in step 4: Clear data took a member that names no site.
  Evidence:  The text of the file before step 1, after step 2 and after step 4, and a screenshot of the fixture site's information popover in step 1, on each system
  Status:    open
````

````
PT-FX-98-2  A site owed a release is released at start while an entry of releases-owed.json that the browser cannot read stays in the file, and an update choice and a run-on-the-fly choice it cannot read stay in theirs until their site is forgotten, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With releases-owed.json holding a site that owes nothing and an entry the browser cannot read, the start releases the site and rewrites the file with the unreadable entry exactly as typed, update-kept.json and on-the-fly.json keep the entries typed in them that the browser cannot read after a choice is made on the fly, and Delete of the site named in them takes those entries.
  Why here:  The release at start runs against the real registry and the real files of the profile, in a process that has quit before the file is read; the unit tests show the file only after a call, not after the shell ran its sweep, its debounced writes and a Delete on each system.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a test fixture site that declares one integration the person may run on the fly, then the browser quit. In integrations/releases-owed.json put {"version":1,"origins":["https://nothing.example", { "origin": "https://future.example",  "since": 1.0 }]}. In integrations/update-kept.json put {"version":1,"kept":{"https://future.example": { "version": "root-9" }}}. In integrations/on-the-fly.json put {"version":1,"sites":{"https://future.example":[{ "declarationId": "future", "declarationHash": "sha3:feed", "name": "Future", "codes": ["PRICE_0_9"] }]}}. Keep a copy of the three files.
  Steps:     1. Start the browser and wait a minute. 2. Open the fixture site, choose to run its integration on the fly and confirm. 3. Quit the browser and read the three files. 4. Start the browser, open orivon://report and read the problems listed for the three stores. 5. Press Clear data for the integrations' choices and quit the browser, then read on-the-fly.json again.
  Expected:  Step 3: releases-owed.json holds the entry with "since" exactly as typed and no "https://nothing.example"; update-kept.json holds the object after "https://future.example" exactly as typed; on-the-fly.json holds the choice for the fixture site and, under "https://future.example", the choice with "sha3:feed" exactly as typed. Step 4: the report lists, for each of the three stores, a line that says how many entries it keeps because it cannot read them, with the file name and no site name. Step 5: on-the-fly.json holds no choice for the fixture site and none under "https://future.example".
  Failure:   releases-owed.json with the typed entry missing, or still holding "https://nothing.example": the sweep dropped what it cannot read or did not run. update-kept.json or on-the-fly.json with the typed member missing or re-spaced in step 3: a save wrote only what it could read. The fixture site's integration not offered in step 2: the unreadable choice was taken for the site's. A store missing from the report in step 4, or a site's name in a line: the report cannot say what is kept. A choice for "https://future.example" still in the file in step 5: a forgotten choice could start a host after a restart.
  Evidence:  The text of the three files before step 1 and after step 3, the lines of orivon://report in step 4, and the text of on-the-fly.json after step 5, on each system
  Status:    open
````

````
PT-FX-98-3  Code storage stops, and a Delete says so, while code-partitions.json is of another version, and starts again after Clear data, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With verifier/code-partitions.json written as {"version":3,"generations":{}}, the browser neither names a partition of code from it nor writes over it, a Delete of the fixture site reports that it could not finish, and Clear data starts code storage again.
  Why here:  The unit tests call the store directly; only the running shell shows that the Delete of a site, which retires the site's partitions in the node, reports a stopped store to the person and leaves the file untouched on each system, and that Clear data replaces the salt and the file.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a test fixture site that was opened and has stored files for its code, then the browser quit. Replace verifier/code-partitions.json with {"version":3,"generations":{}}. Keep a copy of the file.
  Steps:     1. Start the browser and open orivon://report. 2. In Settings > Web3sites press Delete for the fixture site and confirm. 3. Quit the browser and read verifier/code-partitions.json. 4. Start the browser, press Clear data for the cached data and quit the browser, then read the file again.
  Expected:  Step 1 or 2: the report lists one line that says code storage is stopped because the file of the code partitions cannot be used and that clearing the cached data starts it again. Step 2: the Delete says it could not finish a step of the fixture site's code. Step 3: the file is exactly as typed. Step 4: the file has no "version":3 and the report no longer lists the line after a Delete of the fixture site.
  Failure:   The file rewritten in step 3: a save wrote over a file of a version this build does not know. A Delete that ends with no word about code in step 2: the store named a partition from generation 0 and reused the name a Delete retired. The line still listed after step 4: the clear did not replace the file.
  Evidence:  The text of verifier/code-partitions.json before step 1, after step 3 and after step 4, the lines of orivon://report and a screenshot of the Delete's answer in step 2, on each system
  Status:    open
````

````
PT-FX-98-4  An install is refused, and nothing is released later, while releases-owed.json is of another version and names the site, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With integrations/releases-owed.json written as {"version":2,"origins":["<the fixture site's origin>"]}, installing a library alone from the fixture site is refused with a word that it could not be saved, the file stays as typed, and after a restart the library of another installed site is still there.
  Why here:  The refusal belongs to the install the person starts and the release belongs to the sweep of the next start; only the running shell on each system shows both across a restart with the file left unread in between.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a test fixture site that declares one integration, then the browser quit. Write the file as said above and keep a copy.
  Steps:     1. Start the browser, open the fixture site and install its integration. 2. Quit the browser and read the file. 3. Put back a file of version 1 with an empty "origins" list and start the browser. 4. Open orivon://report.
  Expected:  Step 1: the install is refused and says it could not save the list of releases owed. Step 2: the file is exactly as typed. Step 4: the report lists one line for the releases owed that says a copy was kept beside the file, or none could be kept, with the file's name and no site.
  Failure:   The install goes ahead in step 1: a start that can read the file would release what it installed. The file rewritten in step 2: a save wrote over a file of a version this build does not know.
  Evidence:  The text of the file before step 1 and after step 2, a screenshot of the answer in step 1 and the lines of orivon://report in step 4, on each system
  Status:    open
````

````
PT-FX-98-5  Removing a website's separate storage, and a Delete, say they could not finish while code-partitions.json is of another version, and the Delete is paid at a start that can use the file, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With verifier/code-partitions.json written as {"version":3,"generations":{}}, removing the fixture site's separate storage in a profile reports that it could not finish and keeps the storage apart, and a Delete of the site writes the site in verifier/code-forgets-owed.json instead of reporting success.
  Why here:  The refusal sits between the removal in the route store and the IPFS node, in the running shell; the unit tests cannot show the profile's storage staying apart, or the owed file written, after the shell's own error path.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a fixture site that kept files of its code in a profile of its own (a profile with separate storage), then the browser quit. Replace verifier/code-partitions.json with {"version":3,"generations":{}} and keep a copy.
  Steps:     1. Start the browser and remove the fixture site's separate storage in that profile. 2. Press Delete for the fixture site in Settings > Web3sites and confirm. 3. Quit the browser and read verifier/code-partitions.json and verifier/code-forgets-owed.json. 4. Put back the copy with {"version":1,"generations":{}} and start the browser, then quit it and read code-forgets-owed.json again.
  Expected:  Step 1: the removal says it could not finish, and the site's storage is still apart in that profile. Step 2: the Delete says it could not finish a step of the site's code. Step 3: code-partitions.json is exactly as typed, and code-forgets-owed.json lists one entry. Step 4: code-forgets-owed.json lists no entry.
  Failure:   A removal that reports success in step 1: the code would read again what the person removed. No owed file in step 3: the forget a Delete could not make is forgotten. The owed entry still listed in step 4: the start did not pay it.
  Evidence:  The text of both files after step 3 and step 4, and a screenshot of the answer in steps 1 and 2, on each system
  Status:    open
````

````
PT-FX-98-6  A Delete, and a clear of the site settings, say they could not finish while load-choices.json is of another version, and are made at the first start that reads the file, on Windows and macOS
  Added:     2026-11-06, FX-98, branch wip/int-FX-98
  Check:     With verifier/load-choices.json written as version 2 and holding a source, a cross-check and a confirmation for the fixture site, the browser compares the sources for every site, a Delete of the fixture site says it could not finish the load choices and the confirmations, and a start that reads a file of version 1 with the same entry finds the entry gone.
  Why here:  The refusal is raised in the running shell between the Delete's steps and the store, and the debt is written beside the file and paid at a later start; the unit tests call the store directly and cannot show the Delete's own answer or the start that pays.
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile and a test fixture site, then the browser quit. Write verifier/load-choices.json as {"version":2,"sites":{"<the fixture origin>":{"from":"https","crossCheck":true,"confirmedGrants":["https store"]}}} and keep a copy.
  Steps:     1. Start the browser, open the fixture site and read its site information. 2. In Settings > Web3sites press Delete for the fixture site and confirm. 3. Quit the browser and read verifier/load-choices.json and verifier/load-choices-owed.json. 4. Put back the copy with "version":1, start the browser, open the fixture site, quit, and read both files again.
  Expected:  Step 1: the site loads in the person's order with its sources compared. Step 2: the Delete says it could not finish the load choices and the confirmations. Step 3: load-choices.json is exactly as typed and load-choices-owed.json lists the fixture origin. Step 4: load-choices.json holds no entry for the fixture origin, and load-choices-owed.json lists no entry.
  Failure:   The Delete ends with no word about the load choices in step 2: the store answered as if it were empty and the choice came back live at the next start. The file rewritten in step 3: a save wrote over a file of a version this build does not know. The entry still in the file in step 4: the debt was not paid.
  Evidence:  The text of both files before step 1, after step 3 and after step 4, and a screenshot of the Delete's answer in step 2, on each system
  Status:    open
````
### IX-13d The EthFS Web3site: upload files and folders, see the tree of your uploads, browse what is already on EthFS

````
PT-IX-13d-1  The EthFS site uploads a folder on Sepolia and shows its tree, on Windows and macOS
  Added:     2026-11-06, IX-13d, branch wip/int-IX-13d
  Check:     That the site, run from its recipe in a real window, plans a picked folder, stores it with the one sheet, and then shows the tree of the upload read back from the chain with every node on chain.
  Why here:  The end-to-end spec runs the real shell on a modelled chain with a file chooser driven by the test; only a real window on each system shows the system's own folder chooser giving the folder's relative paths, the plan and the sheet read as a person reads them, and a real Sepolia block time under the progress bar.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile and internet, Settings > Developer "Ethereum test networks in the wallet" on and the node set to a Sepolia execution server; the Account holding a throwaway phrase funded with a few Sepolia ether (never a real one); the site served from its recipe in the ports checkout (orivon-port run ethfs, then the name it maps) and opened in the browser; a folder of five small files, one inside a sub-folder.
  Steps:     1. Open the site and allow EthFS with the write group. 2. On Upload, press Choose a folder, pick the folder, and read the plan: the names, the addresses, the transactions and the gas. 3. Press Upload, read the sheet and press Sign all. 4. Watch the page's progress until it says Done. 5. Press See it in Your uploads and wait for the badges. 6. Press an address in the tree. 7. Open the site in another profile that has never uploaded, go to Open, and type the folder's name followed by /.ethfs-folder.json.
  Expected:  Step 2: the folder's name is the name on EthFS, the table lists five files and the manifests, and the addresses are eth:// addresses. Step 3: one sheet whose headline and transaction count equal the plan's; no second sheet. Step 4: the progress counts the transactions mined and ends Done. Step 5: every node says On chain. Step 6: the file opens with the address it was planned at, in a frame that runs nothing. Step 7: the tree of the folder lists the same names, each by its address.
  Failure:   A plan whose count differs from the sheet's: the page and the browser plan differently. A node that says The name holds another file for a name that was free: the lookup and the manifest disagree. An upload page that cannot read the folder's paths on one system: the chooser gives the page no relative path there.
  Evidence:  A screenshot of the plan, the sheet and the tree on each system, and the account's transaction hashes on a Sepolia explorer
  Status:    open
````

````
PT-IX-13d-2  Every example of Explore EthFS opens verified from a real mainnet node, or says why it cannot
  Added:     2026-11-06, IX-13d, branch wip/int-IX-13d
  Check:     That each of the listed mainnet files opens by its pointer through a real Ethereum node, with the bytes held against the pointer, and that the preview is the kind the file is.
  Why here:  The end-to-end spec opens the three examples whose bytes the vectors hold; the other fifteen are only on mainnet, and only a run against a real node shows that each is read, unwrapped and drawn as the list says.
  Setup:     A real build of this branch on one computer with internet and its Ethereum node set to a public mainnet server; the site served from its recipe.
  Steps:     1. Open Explore EthFS and press Open on each of the eighteen cards in turn. 2. For each, read the Kind and Size rows and the preview. 3. Press Show as stored on a gzipped script, then Undo the wrapping. 4. Press Download on a font and on the PDF. 5. Press Open eth:// address on one file.
  Expected:  Step 2: each opens with its address, the size on its card, the kind its title implies (a script as text, a font specimen, a picture, a page shown as its source text, and for the PDF a line that it is downloaded, not previewed). Step 3: the stored text is shown, then the unpacked file. Step 4: a file with the right extension is saved. Step 5: the browser answers the eth:// address in whichever way this build handles the scheme, and the site's own tab is not changed.
  Failure:   A card that says it cannot be read for a file on the list: the list holds a file the library cannot verify. A preview that runs a script, loads from the network or draws a page instead of its source: the frame holds more than the escaped text and the data: pictures the site builds for it.
  Evidence:  The list of cards with the result of each, and a screenshot of one picture, one font and one page
  Status:    open
````

````
PT-IX-13d-3  The copy of EthFS the site carries reads for the site alone in a browser that has no EthFS of its own, and refuses to store
  Added:     2026-11-06, IX-13d, branch wip/int-IX-13d
  Check:     That a fork without the built-in EthFS offers the site's own copy, that choosing it lets the site read a file with every byte checked, that the site is told plainly that storing needs the EthFS built into Orivon, and that nothing is signed.
  Why here:  The unit tests answer the copy against a model of the FileStore, and the end-to-end spec uses the built-in; the sealed host that runs the copy, its sheet and its end with the last tab of the site are only seen in a real window.
  Setup:     A real build of this branch with the built-in EthFS switched off in Settings > Integrations (or a build without it), the site published once to a name or served as a Web3site with its manifest, and a Sepolia or mainnet Ethereum node set.
  Steps:     1. Open the site and allow EthFS. 2. Read the sheet that says the browser has none, and choose Use the site's own EthFS. 3. Open an example by pointer. 4. On Upload, pick one small file and press Upload. 5. Close the site's last tab and look for a host under Settings > Integrations.
  Expected:  Step 2: the site's own copy is offered first and selected, with the Ethereum node as its only use. Step 3: the file opens, checked against its address. Step 4: the page says that storing did not start, because either no Ethereum node can be asked or the EthFS answering is this site's own copy, which only reads, and that storing needs the EthFS built into Orivon; no sheet of signatures opens and the account's nonce does not move. Step 5: the host is gone within seconds.
  Failure:   A sheet to sign transactions: the copy was given the signing it must not have. A file that opens with other bytes than the pointer names: the copy does not hold the check. A host that stays: the copy outlives the site.
  Evidence:  A screenshot of the sheet in step 2 and the page's message in step 4
  Status:    open
````
### IX-13b EthFS as a loading source: eth:// addresses, a content.ethfs record and an eth:// contenthash load verified from Ethereum

````
PT-IX-13b-1  A real EthFS page opens from its eth:// address through Helios, on Windows and macOS
  Added:     2026-11-05, IX-13b, branch wip/int-IX-13b
  Check:     That a page stored on Ethereum mainnet in EthFS opens from `eth://0x<pointer>` when Helios, the real light client, is the node that answers, with every chunk read and proven through it, and that the page shown is the one the file holds.
  Why here:  The end-to-end spec answers from a page that holds a small chain; only the real light client shows that `eth_getCode` of a data contract of up to 24,575 bytes is proven and returned whole, how long a first read takes on a real network, and that the bytes are the file's own.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile, internet reachable, Helios on and synced (Available networks shows it synced). An HTML file already stored in EthFS on mainnet (a name ending in .html on the EthFS website's file list) and its pointer: read it with `lookupPointer` from src/protocols/ethfs/lookup.ts in a scratch spec over any mainnet node, or take the File's address from the explorer.
  Steps:     1. Type `eth://0x<pointer>` in the address bar. 2. Read the loading screen while it loads. 3. When the page shows, open its site info. 4. Reload. 5. Type the pointer in capitals after `0x` (`eth://0x` plus the digits in upper case) and press Enter.
  Expected:  Step 1: the tab shows the page and the address bar reads `eth://0x<pointer>` in lower case. Step 2: the screen says "Loading from Ethereum" and that every byte is checked against the address. Step 3: "Loaded from" names EthFS Files on Ethereum as verified, and the Web3 mark is the one of a page whose files were checked. Step 4: the same page, faster or as fast. Step 5: the same page, at the lower-case address.
  Failure:   A page of garbled characters: the stored text is wrapped in a way the reader does not undo (the file is raw base64 or gzip the reader read as the page, or the reverse). An error page "Cannot verify this site": a chunk failed its check, which should never happen on mainnet and means the reader or the node is wrong. "Cannot check this site right now" with Helios synced: the read did not reach Helios. A mixed-case address that does not load: the address is not read in its one spelling.
  Evidence:  A screenshot of steps 1 to 3 on each system, and the seconds the first load took
  Status:    open
````

````
PT-IX-13b-2  A .eth name that carries an EthFS record loads in Orivon and in no other way, with the row in the order the person sets
  Added:     2026-11-05, IX-13b, branch wip/int-IX-13b
  Check:     That a `.eth` name whose `content.ethfs` text record (and, in a second run, whose contenthash set to the UTF-8 bytes of `eth://0x<pointer>`) names an EthFS file loads it in Orivon through the real resolver, that the ENS app and a gateway do not open it, and that the row of the order decides when it is tried.
  Why here:  The fixture resolver of the end-to-end spec writes the record; only a name on mainnet shows that the real Universal Resolver returns the text record and the contenthash bytes as the decoders read them, and that the ENS app's own refusal of an unknown contenthash is what a visitor with another browser sees.
  Setup:     A real build of this branch with Helios synced, a `.eth` name the tester owns, the pointer of an HTML file stored in EthFS, and the ENS app open in another browser. The name's resolver is ENS's public resolver.
  Steps:     1. Set `content.ethfs` to `eth://0x<pointer>` on the name in the ENS app and open the name in Orivon. 2. Open the name in the other browser through a gateway (`<name>.eth.limo`). 3. Clear the text record and set the contenthash to the UTF-8 bytes of `eth://0x<pointer>` with a tool that writes raw contenthash bytes, then open the name in Orivon again. 4. In Integrations under Loading set the EthFS row to Off and open the name. 5. Set it to Ask and open the name. 6. Press the offered button.
  Expected:  Step 1: the page opens at the name, with "Loaded from" naming EthFS Files on Ethereum and the record `content.ethfs`. Step 2: the gateway shows nothing for the name. Step 3: the page opens, with "Loaded from" naming the Site Owner Default record. Step 4: the page does not load and the error page says the name points to content this version cannot load and verify, or that the owner's record could not be loaded. Step 5: the page stops at a question page that says Ethereum nodes would be asked and would see which file is opened, with a button "Load from Ethereum once". Step 6: the page loads once, and the next load asks again.
  Failure:   A name that does not load in step 1: the text record is not read, or the key is spelled differently from `content.ethfs`. A page in step 2: a gateway reads the record, which this note assumes it does not. The page loads in step 4: the row is not honoured. An offer that says "peers" or names a network other than Ethereum: the words of the row were not used.
  Evidence:  A screenshot of the site info in steps 1 and 3, and of the question page in step 5
  Status:    open
````

````
PT-IX-13b-3  The EthFS row reads right, in both themes and on both systems, and says what is missing when no Ethereum node is on
  Added:     2026-11-05, IX-13b, branch wip/int-IX-13b
  Check:     That the new row of Load sites from reads as one of the others (badge, name, note, three modes, grip), that the table still fits, and that with Helios off and no installed node the row says it needs setup and an `eth://` address says plainly why nothing is shown.
  Why here:  The visual baselines hold the pixels of the table at one size; only a person tells whether the wording of the note and of the error page is understood by someone who has never heard of EthFS, and whether the row sits in the right place in a narrow window.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile; Settings > Web3 with Helios switched off; the light theme and the dark theme in turn.
  Steps:     1. Open orivon://integrations/loading and read the row between Swarm and the public gateways. 2. Narrow the window to 600 pixels and read it again. 3. Open orivon://integrations, Health, and read the card for the row. 4. Type `eth://0x` followed by 40 zeros and press Enter. 5. Switch Helios on, wait for it to sync, and repeat step 4. 6. Repeat step 1 in the other theme.
  Expected:  Step 1: a row with the EthFS badge, "Files on Ethereum", a note that says it is verified and that the Ethereum node you use sees which file you open, and On, Ask and Off with On chosen. Step 2: the note goes under the name and nothing scrolls sideways. Step 3: the card says Needs setup: no Ethereum node. Step 4: the tab says it cannot check this site right now and shows nothing from Ethereum. Step 5: the tab says "Nothing here". Step 6: the row reads the same.
  Failure:   A note cut or wrapped over the controls: the row is wider than its column. A Health card that says nothing is wrong with Helios off: the row does not use the Ethereum read it needs. A page of any content in step 4: a file was shown with no node to read it from.
  Evidence:  A screenshot of steps 1, 3 and 4 in each theme on each system
  Status:    open
````

````
PT-IX-13b-4  A file of many chunks loads inside the time a mount is given, and a tunnel keeps the read to its own light client
  Added:     2026-11-05, IX-13b, branch wip/int-IX-13b
  Check:     That an EthFS page of about 200,000 bytes (nine chunks of up to 24,575 bytes) loads through Helios in a time a person waits for, that the loading screen stays up until it is complete, and that with a tunnel on for the site no installed Ethereum node is asked.
  Why here:  The end-to-end spec reads a file of a few small chunks from a table; only a real light client shows how long proving nine data contracts takes, whether the mount's budget is enough, and whether the route of a tunnel keeps the read to the tunnel's own light client.
  Setup:     A real build of this branch with Helios synced and the Nym or SOCKS5 tunnel set up in Settings > Tunnels; an installed Ethereum node as the first provider, with its own request log; an EthFS HTML file of about 200,000 bytes on mainnet (a bundled single-file site), and its pointer.
  Steps:     1. Open `eth://0x<pointer>` with no tunnel and the installed node second, and time it. 2. Reload and time it. 3. Put the installed node first and open it again, and read the node's request log. 4. Turn the site's tunnel on from the tunnel button and open the address again, and read the node's log. 5. Turn the tunnel off.
  Expected:  Step 1: the page loads within the time the screen showed progress for, and not before it is whole. Step 2: no slower. Step 3: the node's log holds `getBlock` once and `getCode` for the file and for each of its nine chunks, all at one block. Step 4: the page loads through the tunnel's own light client, and the installed node's log has no new request. Step 5: the next load reads as in step 3.
  Failure:   A page cut short or a timeout page for a file that mainnet holds: the mount's budget is too short for the number of chunks. Requests in the installed node's log in step 4: the route of the tunnel does not keep an installed node out of the read. `getCode` at different blocks: the read is not pinned.
  Evidence:  The seconds of steps 1 and 2 and the node's request log of steps 3 and 4
  Status:    open
````
### FX-106 A payment offered is paid from what the paying address holds, and a later step is not stopped by a fee rise with nothing said

````
PT-FX-106-1  Ether at an address of the Account that a payment is not paid from is not counted, and the sheet says the network fee is not covered, on Windows and macOS
  Added:     2026-11-06, FX-106, branch wip/int-FX-106
  Check:     That the Ether and the tokens the sheet counts as held are those of the one address every payment is paid from, so a payment whose gas sits at another address of the Account is not offered, the sheet says what is true of it, and it is offered, and paid, once the gas is at the paying address
  Why here:  The unit tests give the planner and the executor each a fake node and pin that they count the same address. Only a real profile with a real second address shows that the wallet pays from the address the sheet counted, and that the popover's sum over the Account's addresses, which a person reads, does not change what the sheet offers
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds 30 USDC at its first address and 0.01 Ether at its second address only, on mainnet with small sums; or, to run it on Sepolia, the e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own, ORIVON_TEST_ETH_RPC set, bare, to the loopback origin `http://127.0.0.1:<port>` of a node that answers Sepolia (a local forwarder to a Sepolia JSON-RPC server: the setting takes only a loopback origin, and payments read the bare entry, never `sepolia=<origin>`) and developer.ethTestnets on in Settings (the built-in Ethereum node answers mainnet only, so without that node nothing held on Sepolia is read and the sheet offers nothing); a page of the tester's own that asks the browser to pay 25 USDC to an address of the tester's
  Steps:     1. Open the wallet's popover and read the Ether it shows, then ask for the payment and read the sheet. 2. Send 0.01 Ether from the second address to the first, wait for the popover to show it at the first, and ask for the payment again. 3. Confirm the payment and read the transaction on a block explorer
  Expected:  Step 1: the popover shows the 0.01 Ether, the sheet offers no way to pay with USDC, and its notice reads that what is held in USDC covers the amount but not the network fee, paid in ETH, then that of Ether and tokens only what the paying address, named in its short form (the first address of the Account, 0x followed by four characters, two dots and four), holds counts, not what sits at the other addresses, and that to pay with those they are sent to it from the wallet page. Step 2: the sheet offers the payment with a network fee in Ether. Step 3: the transfer is mined, the payee holds 25 USDC, and the gas was paid from the first address
  Failure:   A USDC way offered at step 1 and refused after Pay for want of Ether: the sheet counted Ether the payment cannot take. No way offered at step 2 although the first address holds the Ether: the Ether is read for another address than the one the payment uses. A notice at step 1 that does not name the paying address or does not say where to send the Ether: the person is told a falsehood, since the popover shows the Ether. On Sepolia, the notice reading that nothing can pay although the first address holds the Sepolia sums: the Sepolia node is not the bare entry of ORIVON_TEST_ETH_RPC, which is the one the wallet reads
  Evidence:  A screenshot of the popover and the sheet at step 1, and of the sheet at step 2, on each system, and the explorer's page of the transaction at step 3
  Status:    open

PT-FX-106-2  A later step whose network fee rose a little is paid, and one whose fee rose a lot waits and is carried on after a top-up, on Windows and macOS
  Added:     2026-11-06, FX-106, branch wip/int-FX-106
  Check:     That a payment of several steps reserves the network fee of every step after the first at a margin above the fee read when the sheet was drawn, so a rise within the margin does not stop it, and that a rise past the margin parks the payment with words that say what to do instead of ending it with the earlier steps' funds left at the paying address, and that Ask again then carries it on
  Why here:  The unit tests move the fee by hand between two steps of a fake world. Only a real route through a swap that takes minutes, over a node whose fee answer the tester sets, shows that the fee read at the later step is the one compared with the reserve, that the panel's words are readable, and that the payment resumes and pays the payee once
  Setup:     A test build of this branch on a Windows and a macOS computer, each with a fresh profile whose built-in Account holds a Bitcoin coin worth a few dollars and Ether worth exactly 39,375 gas at the fee cap the browser reads at step 1 (the 26,250 gas an Ether transfer is signed with, and the half more the plan keeps back for a step paid after another) and no more, a node of the tester's own first in the person's order whose answers to the going fee the tester can set, and a page of the tester's own that asks the browser to pay 0.001 Ether to an address of the tester's, so that the only way offered is Bitcoin into Ether through THORChain and then the Ether to the payee
  Steps:     1. Ask for the payment, read the sheet and note the network fees it shows. 2. Confirm it and, before the swap pays out, set the node's answers so that the fee cap the browser derives is 1.4 times what it was at step 1; wait for the last step. 3. Repeat steps 1 and 2 with the fee cap at 2.5 times; when the swap has paid out, read the payment's card in the panel, the cards of the services in Integrations, and orivon://report. 4. Send Ether to the paying address, press Ask again on the card and wait. 5. Repeat step 3, and while the card waits make the page ask for a payment again: read what the browser shows; then repeat step 3 once more, open another site in the same tab while the card waits, press Ask again and ask for a payment on that site. 6. Repeat step 3 and, before the swap pays out, make the node answer no fee at all, or a fee cap above 500 gwei; when the swap has paid out, read the card, then restore the node and press Ask again. 7. Repeat step 3, then restart the browser while the card waits. 8. Repeat step 3 with a page whose payment request lapses after two minutes, and leave the card waiting past that time
  Expected:  Step 2: the last step is signed and paid, and the payee holds the 0.001 Ether. Step 3: the card reads that a step is waiting because the paying address does not hold enough for its network fee, paid in Ether, and that adding some or waiting for the fee to fall and then using Ask again carries on; the payment is listed as stuck against no service, neither THORChain nor the direct transfer; the report says the steps before were sent and what they delivered is at the paying address, in words that carry no address and no amount. Step 4: the payment carries on from the step that waited and pays the payee once. Step 5: the card waiting does not hold the tab: the page's new request opens its own sheet; Ask again takes the tab again while the tab is on the site that paid, and over the other site Ask again opens the signature over the wallet page and the other site's request is shown at once, not held behind it. Step 6: the card says the fee could not be read, or that the network asks a fee above what Orivon pays, and not that Ether is short; Ask again after the node is restored carries on and pays the payee once. Step 7: after the restart the card is waiting again with the same words, and Ask again carries on. Step 8: the card ends by itself soon after the time the request lapses, as one the site stopped accepting, with no Ask again, and no service is listed as stuck, also after the browser is restarted; the Ether the swap delivered is at the paying address
  Failure:   The last step refused at step 2 with the Ether left at the paying address: the reserve is not above the fee by the margin. The card at step 3 reading that the payment failed or ended, or any service named as stuck: the stop ends the payment or is counted against a service. A second payment of the payee at step 4: the step was sent again. The page's request at step 5 closed with no sheet: the waiting card holds the tab. The other site's request at step 5 held back until the signature: Ask again took a tab that had left the site. A card at step 6 that asks for Ether when the fee could not be read, or that ended: the stop is not told apart from a short balance. A card at step 8 still offering Ask again after the request lapsed, or still waiting an hour later: nothing ends a wait by itself. A service named as stuck at step 8, or again after the restart: the lapse is counted against a service
  Evidence:  A screenshot of the sheet at step 1 and of the card at steps 3, 6 and 8 on each system, the report's lines, the node's log of the fee answers, and the explorer's page of the payee's address after steps 4 and 6
  Status:    open

PT-FX-106-3  The code of a payee paid on a test network is read on that network, on Windows and macOS
  Added:     2026-11-06, FX-106, branch wip/int-FX-106
  Check:     That the code at a payee's address is read on the network of the asset the payee is paid in, so a contract deployed only on Sepolia is reserved as a contract and the payment to it is offered only when the Account holds the contract's gas, as steps 2 and 3 of PT-FX-89-3 expect, and that the address of a Sepolia payee does not reach the servers that answer for mainnet
  Why here:  The unit tests pin the network the read is made on. Only a run with a contract that exists on Sepolia alone, and a capture of which servers the browser asked, shows that the sheet's reserve follows the contract and that a test network's payee is not told to the mainnet servers
  Setup:     A test build of this branch on a Windows and a macOS computer, each running the e2e build (node scripts/build-e2e.mjs) started by hand with ORIVON_TEST_WALLET_MNEMONIC set to a recovery phrase of the tester's own whose first Ethereum address holds a small sum of Ether on Sepolia, ORIVON_TEST_ETH_RPC set, bare, to the loopback origin `http://127.0.0.1:<port>` of a node that answers Sepolia (a local forwarder to a Sepolia JSON-RPC server: the setting takes only a loopback origin, and payments read the bare entry, never `sepolia=<origin>`) (the built-in Ethereum node answers mainnet only, so without it nothing held on Sepolia is read and no Sepolia payment can be offered or paid), and developer.ethTestnets on in Settings, and a network capture of the browser's requests; a contract of the tester's own deployed on Sepolia only (a Safe wallet does), and a page of the tester's own that asks the browser to pay 0.001 Ether on Sepolia to it
  Steps:     1. Fund the Account with exactly the amount and 26,250 gas at the fee cap, ask for the payment and read the sheet. 2. Fund it to 150,000 gas at that cap, ask again, confirm and read the transaction on Sepolia's block explorer. 3. Search the capture for the contract's address
  Expected:  Step 1: no way to pay, and the notice names the Ether held on Sepolia as covering the amount and not the network fee. Step 2: the sheet offers the payment, the transfer is mined and the contract holds the 0.001 Ether. Step 3: the address appears in requests to the servers that answer for Sepolia and in none to the servers that answer for mainnet
  Failure:   A way offered at step 1 and refused after Pay: the contract was read as an account. The address in a request to a mainnet server at step 3: the read was made on the wrong network
  Evidence:  A screenshot of the sheet at steps 1 and 2 on each system, the capture's lines with the contract's address, and the explorer's page of the transaction at step 2
  Status:    open
````

### LP-03 Built-in resolvers and sources say what they are doing

````
PT-LP-03-1  A real load of vitalik.eth on a fresh profile says which Ethereum node is asked and the block it proved, then names the IPFS source, in order, with the time ticking, on Windows and macOS
  Added:     2026-11-06, LP-03, branch wip/int-LP-03
  Check:     That the loading screen of a real .eth load shows the name step's line in the words of the node the person chose (Helios syncing, then the block it proved), then the content step of the IPFS source by its row name with its own line, then the page step with the blocks of the document counting up, in that order, with each step's time counting up every second, and that no line shows an address, a path, a query or a key.
  Why here:  The unit tests prove each provider's lines against fakes and a fake clock. Only a real run shows the light client's first sync on a fresh profile taking seconds, the real block number moving, the lines reading in order at the screen's size, and the node's own wait for a block it has to look up.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile, Helios on and Orivon's IPFS node on. Open a new tab and type vitalik.eth, then watch the loading screen from its first frame until the page shows (a screen recording is enough).
  Steps:     1. Read the current step while the name resolves. 2. Read it again once the light client has proved a block. 3. Read the current step once the name has resolved and the IPFS source is loading. 4. Read the current step while the page's own document is being fetched. 5. Reload the tab while it is still loading, then read the screen after the page shows.
  Expected:  Step 1: the step is ENS, its line reads Helios is syncing with the Ethereum network with the seconds so far, or Asking Helios for the latest Ethereum block, and its time counts up each second. Step 2: the line reads Reading the records at block N (proven by Helios), N within a few blocks of the chain's head on a block explorer. Step 3: the step is the IPFS row's name (IPFS Orivon's IPFS node), its line names Orivon's IPFS node and, when the root is checked first, its bytes and 1 block checked; the ENS step is listed as done before it. Step 4: the step is the page step, by the IPFS row's name, labelled Fetching / (or the path of the document), and its line is the source's own count, Orivon's IPFS node: N KB, M blocks checked, with M rising while the document's blocks arrive; it is not the bytes sent alone. Step 5: nothing of a previous load's lines remains on the new load, and after the page shows no line is left on the screen.
  Failure:   A line naming 127.0.0.1, a port, https://, a ? or a long key: a provider said an address. The ENS line still reading Asking Helios after the block was proved: the report did not reach the node. A count that stops rising while blocks are fetched, or a screen that updates more than four times a second: the pace is not kept. The page step reading only a size (N KB), with no source name and no block count, while the document is fetched from the node: the document's read was not handed the step's report.
  Evidence:  A screen recording of the load on each system, and the read of the three lines above
  Status:    open
````

````
PT-LP-03-2  The first load that goes through a tunnel nobody has used yet lists the wait for it first, and no load that stays off the tunnel does
  Added:     2026-11-06, LP-03, branch wip/int-LP-03
  Check:     That a page load in a tunnel's profile, whose request goes out before the tunnel has answered any, lists Connecting through the tunnel's name as its first step, running while the tunnel comes up, and ends it at the tunnel's first response; that a second load through the same tunnel lists none; that a load started after the tunnel has answered lists none, whatever node or light client serves it; and that the step does not outlive a load that failed. A load that sends no request through a cold tunnel while another load's does lists the step too: the latch ties no request to its load.
  Why here:  The unit tests use a latch that answers when told to. Only a real Nym or SOCKS5 tunnel shows how long the first connection takes (a minute or more for Nym), which request is the first it answers, and what the screen reads while the name and the tunnel are both being waited on.
  Setup:     A real build of this branch on a Windows and a macOS computer, each with a fresh profile and Nym switched on in Settings under Tunnels; then the same with a SOCKS5 proxy of your own that is not running; then once more with the whole browser on the tunnel, Orivon's IPFS node as the IPFS source and the Ethereum light client set to run outside the tunnel. Open a site in the tunnel's profile that loads from IPFS.
  Steps:     1. Open the site the first time after starting the browser and read the ruler and the current step from the first frame. 2. Wait for the page, then open another site in the same profile. 3. With the proxy not running, open a site in its profile and wait for the error page. 4. In the third setup, open an ipfs:// site the node serves.
  Expected:  Step 1: the ruler starts with Connection, the step is Nym with the line Opening the first connection; this can take a minute or more, and it reads connected at the tunnel's first response, while the Name step runs beside it (for an ipfs:// site read from gateways it appears when the document is first fetched, since nothing before that goes through the tunnel). Step 2: the second load lists no Connection step. Step 3: the load fails, the Connection step reads stopped, and nothing is left running. Step 4: no Connection step is listed, since nothing of the load goes through the tunnel.
  Failure:   A Connection step on the second load: the latch was not set by a response. A Connection step on the load of step 4: a request to this computer was counted as the tunnel's. A Connection step that stays running after the page shows: it is not ended at the first response. The tunnel named as the wrong one: the table was given another's name.
  Evidence:  A screenshot of the first frame, one after a minute, and the page after step 2, on each system
  Status:    open
````
### IXF-13d The EthFS Web3site: a preview that reaches no network, text read whole, honest progress, bounded memory, and names shown safely

````
PT-IXF-13d-1  A page kept on EthFS that sends its visitor elsewhere is shown as its source on a real network, on Windows and macOS
  Added:     2026-11-06, IXF-13d, branch wip/int-IXF-13d
  Check:     That an HTML file read from a real chain, which asks to be replaced by another address and to preconnect to it, is shown as its source text in the preview frame, and that a server you run sees no connection from the computer.
  Why here:  The end-to-end spec uses a probe on loopback inside a private network namespace and a modelled chain; only a real computer on a real network, with the system's own network stack, shows that nothing leaves it when the file is opened, which is what keeps a visitor's address from a page's author.
  Setup:     A real build of this branch on a Windows and a macOS computer with internet and a Sepolia execution server set as the node; the site served from its recipe in the ports checkout; a web server you control that logs every request and connection (a tiny one on a cloud machine is enough), at an address the computer can reach; a funded throwaway Sepolia account (never a real one).
  Steps:     1. On Upload, pick a single file named probe.html holding <!doctype html><meta http-equiv="refresh" content="0;url=http://<your server>/refresh"><link rel="preconnect" href="http://<your server>"><a href="http://<your server>/click">go</a>, and store it. 2. In Your uploads press the address of probe.html, or paste its eth:// address into Open. 3. Read the frame and the line under it. 4. Wait one minute. 5. Read your server's log.
  Expected:  Step 3: the frame shows the page's markup as plain text, the line under it says the page is shown as its source and runs when its eth:// address is opened, and nothing in the frame is a link. Step 5: no request and no connection from the computer's address.
  Failure:   A request or a connection in step 5: the frame went somewhere or preconnected. A frame that shows a blank page or the word go as a link: the page was drawn instead of shown as text.
  Evidence:  A screenshot of the frame and the line under it on each system, and your server's log from step 5
  Status:    open
````

````
PT-IXF-13d-2  Picking a very large folder is refused without reading it, on Windows and macOS
  Added:     2026-11-06, IXF-13d, branch wip/int-IXF-13d
  Check:     That choosing a folder of many thousands of files, or of gigabytes, ends in a plan that lists what is over the limits and does not freeze or crash the tab.
  Why here:  The unit tests check the sizes against the limits and the end-to-end spec picks a few small files; only the system's own folder chooser on a real project folder shows that the page answers at once and the tab's memory does not grow, which is the defect (every file was read into memory before any limit was looked at).
  Setup:     A real build of this branch on a Windows and a macOS computer; the site served from its recipe; a folder with at least five thousand small files and more than a gigabyte in all (a project folder with its node_modules, or a copied photo library).
  Steps:     1. Open Upload and watch the tab's memory in the system's task manager. 2. Press Choose a folder and pick that folder. 3. Read the plan box. 4. Choose a folder of three small files.
  Expected:  Step 3: within a second or two the box lists a few of the files that cannot be kept, a line counting the rest, a line saying together the files are more than one upload is sent with, and a line saying how many files are more than one folder holds; Upload stays off; the tab's memory does not grow by more than a few megabytes. Step 4: the plan of the three files, and the earlier problems are gone.
  Failure:   A tab that freezes or grows by the size of the folder: the files are read before they are checked. A plan box with thousands of lines: the list of problems is not bounded.
  Evidence:  A screenshot of the plan box in step 3 and the task manager's figures for the tab before and after, on each system
  Status:    open
````
