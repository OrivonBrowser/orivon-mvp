# `src/renderer/pages/wallet/`: the `orivon://wallet` page

**What lives here.** The page's renderer side: a sidebar of places and the view the address names. `main.ts` draws the
heading, the sidebar and the current view, `router.ts` turns an address (`/`, `/accounts`, `/accounts/<id>`, `/import`)
into a place and back, `state.ts` holds what main last sent and sends a request, and `types.ts` says what a view and a
sidebar line are. `registry.ts` lists them, one line each: `SIDEBAR` and `WALLET_VIEWS`. `views/` holds the accounts list
(`accounts.ts`, one `card.ts` for each account and the Saved passwords card), one account selected (`account-detail.ts`),
the two flows a card starts, create (`create.ts`) and import (`import.ts`), and the panel that shows a recovery phrase
(`reveal.ts`). `words.ts` is every sentence the page puts around what main sends, among them the reason a request was
refused. The main side is [`../../../main/wallet/`](../../../main/wallet/)'s `wallet-domain.ts`.

**Tied to Electron, entirely.** A sandboxed page; it reaches main only through the internal bridge.

**What it depends on.** [`../shared/`](../shared/) (the DOM helpers, focus keeping and the kit styles). The row types in
`types.ts` are a copy of the ones in main's `wallet-domain.ts`, because a page imports types, never values, from main; a
change to one is made in both.

**What it must never import.** `electron`, `node:*`, or a value from [`../../../main/`](../../../main/).

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**A feature adds a line, not a branch.** A later view adds its place to `router.ts`, a line to `SIDEBAR` and a line to
`WALLET_VIEWS`; nothing else changes.

**An address only shows.** Nothing in the query or the hash of an address is read, so a link can neither fill a form in
nor start a flow: a recovery phrase is shown after the person pressed twice on a question main asks, and a new phrase is
made by main.

**The page holds a phrase only while it is on screen.** The words a reveal returns live in `views/reveal.ts` and nowhere
else, and go when the person presses Hide, when the time main named runs out, when the view is left, and when the page is
unloaded.
