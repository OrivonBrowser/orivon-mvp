# `src/main/settings/`: what the person has chosen

**What lives here.** `schema.ts` is every setting in one table: its default and what a value has to
be to be accepted (an option from a list, a boolean, an integer in bounds, text of a limited length
that passes a check). A setting whose choices depend on something the table cannot know registers a check with `useChoiceCheck`, which `set` and `describeSettings` ask and the parse of the file does not: `network.route.kind` keeps a saved `integration` whatever the registry says when the file is read, and offers and accepts it only while a tunnel integration is active. `settings-store.ts` holds the person's choices for this profile in memory and
in `<userData>/settings.json`, tells listeners about each change, and validates everything it is
given. `settings-file.ts` is what the file's text holds once validated, and `readSettingBeforeReady`, which
reads one value ahead of everything for a setting Chromium takes at start (Global Privacy Control; the store
keeps the values it started with, `valuesAtStart`, so the page can say a restart is waiting). A file that is there and cannot be used (unreadable, or of a version this build does not read) is read as the whole browser being on the tunnel (`everywhereBeforeReady`, and the store holds `network.tunnel.everywhere` on, keeps a copy of the file beside it and says so through `fileUnreadable`), since what the person chose about the tunnel is not known; a missing file means the defaults. `settings-appliers.ts` is what a change does to the rest of the browser for the settings
whose effect is not read on demand (today the theme).

**What it depends on.** [`../browsing/search-engines.ts`](../browsing/search-engines.ts) (the
custom search template's check, and the check of the engine each search mode uses, which reads the engines open in the registry), [`../storage/`](../storage/) (the debounced write) and
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts)
(`writeFileAtomic`). `proxy-checks.ts` reads the `host:port` of the SOCKS5 proxy a routed app uses. `rpc-checks.ts` holds the checks of the Ethereum server settings and asks [`../../protocols/servers/server-address.ts`](../../protocols/servers/server-address.ts) what an address may be: pure code, the one the Settings page asks too. A text setting may hold a key (the Ethereum server addresses do): it is never reported (a report states switches and choices only), and `heldSettings` empties it for a private window held to a tunnel. The same list holds that window's nodes and light clients to the tunnel (`network.tunnel.nodes`). No `electron` import: the theme applier is handed the object it sets. `settings-file.ts` asks [`carried-settings.ts`](carried-settings.ts) which settings the rows of the build's packets took over (`RowCarry.setting`) and keeps those in the file, unlisted, until `../integrations/migrate-carried-settings.ts` has given the row its mode.

**What it must never import.** [`../shell/`](../shell/): the shell reads settings, never the reverse.

**Owner stream.** `shell`. Maintenance only.

## Design notes

**A process can be held to values.** `SettingsStore` takes an optional map of settings the process is held to (`heldSettings`, for a private
window opened with Nym): `get` answers them whatever the file says, `set`, `reset` and `resetAll` leave them alone (`set` and `reset` answer
`locked`), and the Settings page asks which they are (`held`) to show them as they are, fixed. `forceSettingsFile` writes such values into a
settings file through the version and checks the store reads with, keeping the other choices.

**A file's version carries a choice it could not hold.** `network.route.kind` (Nym, or the SOCKS5 address) did not exist when
version 1 settings files were written, and a choice left at its default is never written. So a version 1 file with an address
and no choice is a person who set up their own server: it reads as `socks5`, and the store writes version 2, where an
address with no choice is a person who chose Nym. A build that reads only version 1 ignores a version 2 file whole.

**A retired setting is read once into its successor.** `web3.ipfsSource` (the node, or public gateways), which earlier builds wrote, is kept in the file like the
settings a package's row took over, and the settings a listing lends its page once (`SettingCarry`; the door is `../integration-host/carry-offer.ts`) (`carriedSettingsOf`; a carry may name only a key no setting of this build is, and a key a page is lent is named by that one carry alone, so a listing's slip never turns a person's setting into a carried one): the carry of the IPFS package's rows (`../integrations/migrate-carried-settings.ts`) gives the node Off
and the gateways On when the file holds `gateways` and no order of its own, and the key leaves the file once the registry has kept the rows; `node` was the default, so it only leaves. It is not counted as refused.
The file version stays 2, as no choice of the old setting needs telling from a missing one.
`web3.loadOrder` is kept in the file (`retiredValue`) until the registry has kept the order, and then dropped (`dropRetired`).

**A retired setting can stay in the file until its successor has kept it.** `web3.scoreProvider` is a retired key: the
registry of integrations holds the providers. A provider on this computer is held only until the browser quits, so the file
keeps the address and the next start rebuilds the row (`../integrations/migrate-score-provider.ts`). `KEPT_RETIRED_KEYS` lists such
keys: `settingsFromFile` neither reads nor counts them, `retiredFromFile` returns them, `SettingsStore.writeNow` writes them
back as they were, and `dropRetired` removes one once its successor holds the choice. A key listed in `RETIRED_KEYS` is the other
kind: read once and never written back.

**The engine a search mode uses is text, checked against a list that changes.** `search.engine` and `search.web3Engine` hold the id of an
engine open in the registry (Orivon's own, or one a site added), so the table cannot hold their options and the page is told none. The check reads the
registry at each call, and passes the form of an installed engine's id before the registry is up, so a choice made in an earlier run survives the
start. A value that names no engine open reads as the first one open; it stays in the file.

**A new setting leaves the file version alone when its absence already means its default.** `network.nym.privacy` is read as Balanced from a file that has no entry, so no file needs rewriting and the version stays 2; only a choice that must be told from a missing one (the `network.route.kind` case above) needs a new version. A build that does not know a key drops it when it reads the file.

**Only a choice that differs from the default is written.** A default that improves later then
reaches everyone who never touched it, and "changed from default" is a fact of the file rather than a
comparison against a copy of the defaults the page would have to carry.
The Extensions button's `always` is a default of the same kind: a profile that never chose shows the button, one that chose `auto` or `never` keeps that.

**Every value is validated where it enters, and again where it is read from disk.** The Settings page
is trusted UI, but the store does not take its word: an unknown key or a value the schema refuses is
returned as a failure and changes nothing. A file edited by hand, or written by another version, has
its refused entries dropped with one warning and keeps the rest, because a browser that will not
start over its own settings file is worse than one that forgot a choice.

**The page is told the schema, not given a copy.** `describeSettings()` returns each setting's
kind, default and options with no function in it, so it crosses IPC as data. The page cannot offer
a value the store would refuse, and adding a setting is one entry in one table.
