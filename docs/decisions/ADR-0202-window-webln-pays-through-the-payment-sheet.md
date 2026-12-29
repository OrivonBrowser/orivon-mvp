# ADR-0202: `window.webln` pays through the payment sheet, and does nothing else

- **Status:** accepted
- **Date:** 2026-11-03
- **Type:** architecture / security
- **Decided by:** owner (`window.webln` offers `sendPayment` only; every other method is not supported); AI recommendation for the rest
- **Related:** [ADR-0195-pages-find-a-coin-under-names-its-crypto-declares-as-data](ADR-0195-pages-find-a-coin-under-names-its-crypto-declares-as-data.md)
  (a door has no authority of its own)

## Decision

`window.webln` is a door the Bitcoin Crypto declares. Its one working method, `sendPayment`,
becomes a payment for the invoice: the Crypto reads it and answers with the step `pay`, the browser holds the order to the amount the invoice asks and names the Crypto as the reader
(`src/main/payments/door-pay.ts`), and enters the gate a page's
`orivon.pay` passes (the person's click spent on the tab, the site's `PAY_0_1` right to ask, one payment on screen per tab, the notice of
a private window), so the payment sheet and whichever facilitator carries the Lightning leg do the rest. `enable()` resolves with no question; `getInfo`, `keysend`,
`makeInvoice`, `signMessage`, `verifyMessage` and `lnurl` reject `not supported`.

- **The right to ask is `PAY_0_1`'s.** There is no Lightning code this session, and a shim that skipped the grant would break the rule
  that taking a site's payments back stops every way it can ask. `enable()` asks nothing; the question is drawn at the first
  `sendPayment`. A site whose payments are switched off is refused with no sheet.
- **The browser checks the invoice before the person sees anything.** It must be a main-network BOLT 11 invoice (a regtest one only
  where a test build points the node at loopback), whose signature verifies, with a payment hash and an amount that is a whole number of
  satoshis, not expired, and good for longer than a lockup takes to confirm: an invoice that lapses first would be paid after
  it died, and the person's coins would wait for the swap timeout, hours away, because refunds are script-path only. The same line
  is held again at Pay, by the facilitator's `check`. The invoice's expiry is also the payment's deadline, so the sheet offers no route that would
  end after it and the runner signs no leg past it, whichever facilitator carries the Lightning leg. A string longer than any invoice is
  refused before it reaches a decoder. The words of a refusal say what is wrong and carry nothing the invoice said.
- **The sheet shows the browser's reading, never the page's.** The amount is the invoice's, in satoshis and named Lightning
  ("pay 2,100 sats (Lightning)"), and the invoice's expiry shows as the "Pay by" row; the invoice's description is the page's word and
  reaches neither the header nor the facts.
- **The answer is a preimage the browser checked.** The page is resolved `{ preimage }` only when the SHA-256 of the preimage the
  payment ended with is the invoice's payment hash.
- **Two sets of words, whatever the cause.** A payment the person did not confirm (Cancel, Escape, no route, a private window)
  rejects with one message; one the person confirmed that does not complete rejects with another. Neither says which route or
  asset failed, so a page cannot learn what the person holds by asking.
- **A long payment is followed, not waited for in one call.** The call that starts the payment answers with its id; the page's
  side then long-polls its status, as `orivon.pay`'s handle does, because a swap can outlast any one call's budget.

## Context

Sites that take Lightning payments look for `window.webln`, and a browser without it is a browser they do not offer a button to. The
owner chose the smallest useful part of the standard: paying an invoice. Everything else in WebLN reads or creates something of the
person's (a node's identity, an invoice, a signature), and no node of the person's is behind this browser.

## Alternatives considered

- **A `LN_0_1` code.** Rejected for now: nothing in this browser can answer it until a Lightning node is integrated, and a code with
  no provider is a name apps could write against and never run. It waits for that integration.
- **Skipping the grant for the sake of the standard (a payment on any click).** Rejected: the payments switch of a site would not
  stop `window.webln`, and every site would be able to open the payment sheet.
- **Answering the page with the sheet's reason.** Rejected: whether a route exists depends on what the person holds, and a page that
  could tell would read balances one click at a time.
- **A single long call.** Rejected: a swap waits for a block, and a call that ends before the payment does leaves a page showing a
  failure for a payment that goes through.

## Consequences

- A site that calls `getInfo` after `enable()` and treats the rejection as no wallet will not show its Lightning button; the
  practice tests record which sites do.
- A payment from a page through a submarine swap needs Bitcoin on chain; a person with only Ether or tokens sees the sheet say nothing they hold can
  pay it.
- Lightning is asked under `PAY_0_1`, so the question a person answers for `orivon.pay` and for `window.webln` is the same one.

## Reversibility

- **Cost to reverse:** low: the shim is one handler behind one control method and one installer; sites that found the wallet through
  it would need another way.
- **What would make us revisit:** a Lightning node integrated into the browser, which would give WebLN's other methods something to
  answer with and the payment a code of its own.
