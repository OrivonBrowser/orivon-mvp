# `src/renderer/pages/wallet/`: the `orivon://wallet` page

**What lives here.** The page's renderer side: a sidebar of places and the view the address names. `main.ts` draws the
heading, the sidebar and the current view, `router.ts` turns an address (`/`, `/accounts`, `/accounts/<id>`, `/import`,
`/send`, `/addresses`, `/connections`, `/activity`) into a place and back, `state.ts` holds what main last sent and sends a request, and `types.ts` says what a view and a
sidebar line are. `registry.ts` lists them, one line each: `SIDEBAR` and `WALLET_VIEWS`. `views/` holds the accounts list
(`accounts.ts`, one `card.ts` for each account and the Saved passwords card), one account selected (`account-detail.ts`),
the two flows a card starts, create (`create.ts`) and import (`import.ts`), and the panel that shows a recovery phrase
(`reveal.ts`). The addresses sites are given have three more: the Addresses view (`addresses.ts`, with the address groups in
`groups.ts`), the Connections view (`connections.ts`) and the Activity view (`activity.ts`, the address a confirmation with no
tab is asked over); `loaded.ts` keeps what a view fetched until main announces a change, and `copy-text.ts` puts an address on the
clipboard. The Send view is `send.ts` (the form, its lookups and the reading of how a send goes), `send-result.ts` (the card that shows what a lookup found) and `send-words.ts` (every sentence of the
view, pure). `words.ts` is every sentence the page puts around what main sends, among them the reason a request was
refused. The main side is [`../../../main/wallet/`](../../../main/wallet/)'s `wallet-domain.ts`.

**Tied to Electron, entirely.** A sandboxed page; it reaches main only through the internal bridge.

**What it depends on.** [`../shared/`](../shared/) (the DOM helpers, focus keeping and the kit styles). The row type in
`types.ts` is main's `AccountRow` from `wallet-domain.ts`, imported as a type only. `views/send-words.ts` imports three pure files
for string work: [`standards/decoders/hidden-characters.ts`](../../../standards/decoders/hidden-characters.ts) to spell a character that draws as blank,
[`payments/units.ts`](../../../payments/units.ts) to read an amount as the payment gate reads it, and
[`wallet/eth/tokens.ts`](../../../wallet/eth/tokens.ts) to name the token whose contract was typed as a recipient.

**What it must never import.** `electron`, `node:*`, or a value from [`../../../main/`](../../../main/).

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**A feature adds a line, not a branch.** A later view adds its place to `router.ts`, a line to `SIDEBAR` and a line to
`WALLET_VIEWS`; nothing else changes.

**A view of the sites' addresses keeps nothing of its own.** Addresses, connections and the log are main's reading each time, held
only until main says something under the page changed or the view is left; a switch on a connection sends its change and draws again
from what main answers. In a private window these views draw one notice and send nothing, because main refuses them there. An
icon is the `data:` URL main sends or a letter, never an address the page fetches.

**What the connections file keeps and does not use is drawn from main's words.** When the file that says which connections the person switched off holds
items this version cannot use, or is not a file it reads at all, the Connections view draws a card above the list: main's sentence about whom it makes unknown, up to
twenty items with the site each may stand for and why, and one button, "Set these items aside...". The button sends `connections.setAside`; main asks the question with a
double press, copies the file first and answers with the copy's name, and the page says where it is until the person leaves the view; the copies that stand beside the file are
listed above the card for as long as they stand. A change that could not be written is a card of its own with no button. A refusal is said in words and nothing is drawn as done.

**An address only shows.** Nothing in the query or the hash of an address is read, so a link can neither fill a form in
nor start a flow: a recovery phrase is shown after the person pressed twice on a question main asks, and a new phrase is
made by main. The same holds for `/send`: `/send?to=alice.eth` opens an empty form at `/send`.

**The Send view names a lookup, never an account.** The page asks main to look the recipient up (`send.lookup`), draws what main answers, and starts the send with the id of
that answer, the asset and the amount (`send.begin`); the account the payment pays, the rows of both sheets and the second reading of a name before signing are main's. The
card is drawn only while the text and the asset in the fields are the ones it was asked for, so editing either clears it and Continue goes off until the next answer. A refusal
is a sentence for each code main gives, and a typed address's sentences are the ones main's reading writes (a unit test holds the two equal). A private window draws one
notice and main refuses every `send.*` request there. The form is one set of nodes kept across redraws, so a redraw never moves the caret or loses what is typed; a view left
drops it, with its pending timers.

**The page holds a phrase only while it is on screen.** The words a reveal returns live in `views/reveal.ts` and nowhere
else, and go when the person presses Hide, when the time main named runs out, when the view is left, and when the page is
unloaded.
