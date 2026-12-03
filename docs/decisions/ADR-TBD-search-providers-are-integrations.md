# ADR-TBD: Search providers are integrations, and the engines open in the registry are the address bar's

- **Status:** accepted; *provisional* where marked
- **Date:** 2026-10-28
- **Type:** product / architecture
- **Decided by:** owner (search is an integration type, and today's engines register as built-ins); AI recommendation for the mapping between the registry's one default and Settings' one engine per mode, which is *provisional*
- **Builds on:** [ADR-TBD](ADR-TBD-integration-grant-and-per-profile-registry.md) (one registry per profile; search is an additive type that keeps one default)
- **Amended by:** [ADR-TBD](ADR-TBD-every-built-in-service-is-an-integration-and-core-holds-none.md) (a declaration may carry a keyword and a mode, and an address on a scheme other than `https`)

## Decision

An engine the address bar can search with is a row of the registry, type `search`, key `search`, in an additive group: every
row that is on is an engine.

- **Built-ins.** The eight Web2 engines Orivon ships and Explore, the Web3 engine, are registered as built-in rows. They
  can be switched off and reordered like any built-in, and never removed.
- **Installed.** A site that declares `{ type: 'search', url, suggest? }` adds an engine once the person accepts it. The
  address must pass `isValidSearchTemplate` (https, or http on this computer, with the query somewhere other than the host,
  and no credentials), which the install checks and every read checks again. An engine a site adds has no keyword: a word
  typed in the address bar before a space stays the person's to give, so a site cannot claim one. It is searched by being
  the default, or by being the default of its mode when the mode is chosen.
- **Settings keeps the person's choice.** `search.web3Engine` and `search.engine` are text, not a list of options held in
  the settings table. Each holds an engine's id: a built-in's own id, which every earlier value already is, or an installed
  engine's row id, `<origin>#<declarationId>`; `search.engine` also takes `custom`, for the person's own address. The
  registry hands the browser the engines that are open (`useEngineSource`), and the setting's check reads that list each
  time, so an engine that is off or gone cannot be chosen. A value that names none reads as the first engine open of its
  mode, the way an unknown value always has. Before the registry is up, a value with the form of an installed engine's id
  passes, so that a choice made in an earlier run is not dropped at the start.
- **One default flag, one engine per mode.** The registry keeps one default for a key, and Settings keeps one engine for
  each of two modes. The registry's default marks the engine the address bar searches with now, which is the engine of
  the mode in effect. The registry follows Settings: a change of the mode or of the engine moves the flag. A default made in
  the registry, from the Integrations page, is written to Settings as the engine of its mode and that mode, because a
  default that left the address bar searching elsewhere would be a button that does nothing. The flag moving because its
  row was removed or switched off is the group settling, not a choice, and writes nothing. *Provisional:* the first person
  to use both pages settles whether 'Make default' on the Integrations page should also switch the mode.
- **Settings lists them.** The list under 'Search a site from the address bar' shows an installed engine with 'from
  <origin>' where a keyword would be, can make it the default, and offers neither Edit nor Remove: it is removed on the
  Integrations page, which also removes what the person accepted for it.
- **Suggestions.** An installed engine's suggestion address is asked under the same rules as a built-in's: only while
  `search.suggestions` is on (off by default), only for the Web2 default, never in a private window, only for a plain
  search, through `suggest-net.ts` with no cookie and no referrer, and through the tunnel while the whole browser is on it.
  Making an installed engine the default is what sends the text typed to its site, so the Settings line under the switch
  names the engine.

## Context

Search was the one browser-wide choice with its own list: a constant of engines in code, a setting that was an enum of their
ids, and engines the person typed in by hand. The registry already holds every other browser-wide choice, and a site that
wants to be a search engine had no way to say so. The registry's model keeps one default for a key and a search key has two
modes, so the mapping above is needed wherever the two pages meet.

## Alternatives considered

- **A registry key for each mode, so each has its own default.** Rejected: the key of a type with one list is its own name,
  and giving a type two groups changes the model and every page that lists groups, for one type.
- **Drop the settings and keep the choice only in the registry.** Rejected: every profile's settings file holds
  `search.engine`, the Settings page, the context menu and `chrome.search.query` read it, and a migration would buy nothing.
- **Let a declaration carry a keyword.** Rejected: it would let a site take a word the person types.
- **Keep the settings an enum and add the installed ids to it at run time.** Rejected: an enum in the table is described to
  the page as data, and a list that changes at run time is not that; the page would show a stale list.

## Consequences

- An engine switched off on the Integrations page disappears from Settings, from the keyword list and from the choices. With
  every engine of a mode off, the mode searches with the first engine Orivon ships for it (DuckDuckGo, Explore), because a
  mode with no engine would send a typed search nowhere.
- A setting that names an uninstalled engine keeps naming it. The engine returns as the default if the same site offers it
  again under the same id; until then the first engine open is used.
- The default flag of the registry is a mirror of Settings, so the file of built-in choices holds a flag that the next start
  overwrites from Settings.
- The suggestion request can now go to a site the person added. It is as private as it was for the built-ins: opt-in, never
  in a private window, nothing but the typed text, and `docs/privacy/outbound-requests.md` names an installed engine's
  address among the destinations.

## Reversibility

- **Cost to reverse:** low. The built-in ids and `custom` are unchanged, so the settings table can return to an enum of them
  and an installed id would read as the default.
- **What would make us revisit:** a person making an installed engine the default without having seen that its site now
  receives what they type, or the mapping of the default flag turning out to surprise.
