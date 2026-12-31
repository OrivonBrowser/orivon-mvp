# `src/main/own-names/`: ways of writing addresses a person adds

**What lives here.** A person adds a way of writing an address (`~{name}`) and what it opens (`https://github.com/{name}`); text that fits is offered in the address
bar's suggestions, and Enter still searches. `own-name-rules.ts` judges a draft, matches typed text and fills the address (pure but for the address bar's own
reading); `own-name-store.ts` keeps them in `own-names.json` and makes the offers (`ownNameOffers`); `own-names-domain.ts` is what the Settings page may ask,
with the kinds the integrations bring (`NAME_FORMS`).

**Tied to Electron.** No; it runs under plain vitest.

**What it depends on.** [`../browsing/omnibox.ts`](../browsing/omnibox.ts) (`parseOmniboxInput`: what an address may open is what the address bar opens, so no
script, data or file address passes), [`../omnibox/name-offers.ts`](../omnibox/name-offers.ts) (types), [`../../protocols/name-forms.ts`](../../protocols/name-forms.ts),
[`../storage/debounced-writer.ts`](../storage/debounced-writer.ts), [`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts).

**What it must never import.** `../shell/`, the renderer, or `electron`.

**Owner stream.** `shell`.

A value put in the host may hold letters, digits, hyphens and dots, and the host of the result must be what was filled in; anywhere else it is percent-encoded.
The address is checked when it is saved and again when it is offered, since what an address can open changes with what is installed.
