# ADR-0188: A bitcoin: link opens the built-in payment sheet

- **Status:** accepted; extends [ADR-0161](ADR-0161-link-scheme-handlers-are-integrations.md) (the app a link opens in is a row of the registry), *provisional* where marked
- **Date:** 2026-10-31
- **Type:** architecture / product
- **Decided by:** the plan for the built-in wallet (a `bitcoin:` link is paid from the Account in the browser unless the person chose an app); AI recommendation for the details below, *provisional* where marked
- **Builds on:** [ADR-0286](ADR-0286-the-account-the-build-installs-signs-in-a-sealed-page-that-reaches-no-network.md) (the Account signs, the shell asks), [ADR-0181](ADR-0181-the-shell-draws-a-confirmations-frame-and-facts-and-an-integration-may-draw-its-body.md) (the confirmation sheet)

## Decision

The `bitcoin:` scheme has two built-in rows in the registry of integrations, in this order: **Orivon payment sheet (built
in)**, then **Ask each time**. The key is exclusive, so on a new profile the payment sheet is the active row and Ask each
time is idle. A link of the scheme then goes to the sheet and raises no question, even when an installed app lists
`bitcoin` in its manifest's `protocols`: declaring is still only a request. `nostr:` and every other scheme keep Ask each
time as their one built-in row.

**A chosen app wins.** The built-in takes a link only while no app is chosen for the scheme. An app the person picked
(with Always ticked, from the Integrations page, or by the app's own request) is the active row, the payment sheet is idle
and one click back, and the link goes to the app as before. In a private session, where the choices live in memory, the
same holds. A profile whose registry already records Ask each time as the active row of `bitcoin` keeps it: the payment sheet
lands below it, idle, because the arrival of a built-in row never changes the row in use. The registry records every
built-in row it holds at its first save, so a profile that has changed anything keeps its choice; a profile that never
saved has none to keep and gets the sheet. The person who wants the sheet makes it the default on the Integrations page,
or takes the choice back there, which activates the first built-in.

**Where the link is taken.** `src/main/scheme-routing/builtin-handlers.ts` is a table from a built-in row's id to a handler
that opens a link. The link gate asks the table before it asks which app should open the link, in the same step in which it
read the registry, so the row that was active is the row that takes the link, and the checks that come first stay in front
of it: the strict grammar, the length limit, the person's gesture in the page since the last question, one prompt per tab.
Nothing is queued: a link is taken or it is not.

**What the handler does.** It reads the link once with the `bitcoin:` grammar of `src/protocols/links/`, asks the person's
Bitcoin node for the current fees and the coins of the Account's own addresses, builds the payment with the Bitcoin Crypto
and asks the person with the confirmation sheet, on the tab that held the link. The sheet names the page that holds the link
as the asker; it never says where the money goes in its header, because the address comes from the link and a page can write
any. The address and the amount are rows of the facts the sheet reads from the bytes of the payment. The link's label and
message are one more row, "The link says", drawn in the box of the request's own words and never as a fact the bytes state.
Only after Confirm is the transaction sent to the node, and the person is told it was sent, or that the network did not
confirm it, in a notice with one button.

**Calls run as the wallet.** The reads and the broadcast are made as the wallet's own internal caller on behalf of the site
that holds the link, counted against that site's reads like any other, and routed as the tab's own reads are. The address
the payment is paid from is the one the Account gives that site: a site with no choice gets the main group's first
address. An internal principal cannot hold a choice, so the site's own origin is the principal of the address.

**Only confirmed coins are spent**, from the receive address and the change address of the site's index, because a coin
still in the pool can be taken back by its payer.

**What it will not pay.** A link with only a `lightning=` or `lno=` instruction says "This link asks for a Lightning payment.
Orivon cannot pay over Lightning yet." A link with an address and a Lightning instruction is paid on the chain. A link for
another network than the wallet's, a link with no amount, and a wallet that holds too little each say so and send nothing.
A private window says "Payments are not available in a private window." and reads nothing: the payment sheet does not
run there.

**No asker outside Orivon.** Orivon registers only `http` and `https` with the operating system (T23), so no `bitcoin:` link
arrives except as a link in a page; the handler has no entry that has no page. A later entry that has none is its own
decision, because the asker of the sheet would then be nobody the browser can name.

## Context

A person with the built-in wallet who clicks a `bitcoin:` link had to pick an application, or the system's, before the
browser's own Account could be used for a payment it already can sign. The link grammar, the Account, the node and the sheet
all exist; the missing piece was a way for a registry row to take a link instead of an app.

## Alternatives considered

- **The payment sheet as a pseudo-app that the link is queued for.** It would need a page to receive the link, a grant, and
  an entry in the list of candidates; a handler table needs none of them. Rejected.
- **Ask each time stays the default and the question lists the payment sheet.** Every payment link would cost a question
  before the sheet, which is a second prompt for one decision. Rejected.
- **Replace Ask each time for `bitcoin` on existing profiles.** Changes the row in use on a profile that recorded it.
  Rejected; the row order only decides profiles that have no row of the scheme recorded.
- **Send the transaction from the page's own call (`BTC_0_1.signTransaction`).** A link has no page code to call it. The
  handler uses the Crypto's own build, prepare and finish, so the facts and the screening are the ones the code's calls get.

## Reasoning

The registry already says which row is in use for a scheme, so the rule "a chosen app wins and nothing else changes" is the
rule the registry keeps for every scheme. The sheet already draws the asker apart from the request's words, so a link's
label and message cannot pose as part of the payment. The one new rule is that a built-in with a handler is a way to open
a link, which the table says in one place.

## Consequences

A profile made after this change opens `bitcoin:` links in the payment sheet at the first click, with the Account's first
address as the source. The Integrations page lists the scheme with two rows. An app that listed `bitcoin` and counted on
the question as the way to be offered must now be chosen, once, in Settings or on the Integrations page. Links of the
`magnet:` and `nostr:` schemes are unchanged. The payment is only as private as the node the person uses: the reads and the
broadcast go through the same node and route as the site's own reads, never through the site.

## Reversibility

- **Cost to reverse:** cheap: a row in one file and one hook in the link gate. A person who had moved to the sheet then
  finds Ask each time active again.
- **What would make us revisit:** a second scheme the browser pays itself (a Lightning invoice or a Nostr zap), which
  would want the table to hold more than one handler per row; or a link that arrives from outside any page.
