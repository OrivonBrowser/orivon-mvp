# ADR-0179: `orivon.pay` asks the browser for a payment, and the browser owns the chooser

- **Status:** proposed
- **Date:** 2026-10-29
- **Type:** architecture
- **Decided by:** the owner for the shape (the site says how it can be paid, the browser and the person choose how) and for the sheet that a page whose files nothing checked is shown (2026-11-05); AI recommendation accepted by default for the single answer to an unpaid payment and for where the call can be made from; the conductor's reading of the risk-colour rule for the two presses on that sheet, *provisional*

## Decision

`orivon.pay(request)` is a member of the capability API, declared in `src/contracts/pay.ts`. A site gives an amount
(a decimal string and a unit) and up to 8 ways it can be paid (a standard code, an address, optionally an asset, a
network and a Lightning payment request), plus an optional reference and deadline. It gets a `PaymentHandle` as soon as
the request is accepted for asking: an `id`, a `status()`, and a `done` that settles with a receipt (`txid` or
`preimage`). The browser shows the person the routes that would pay it, the person picks one, and the browser composes
and signs the legs. The site names no wallet, no facilitator and no route.

A payment that ends unpaid after its sheet was shown ends one way, and only when the person closes the sheet: `done`
rejects `'denied'`, and `status()` reads `'asking'` until then and `'denied'` after. This covers Cancel, Escape, nothing
that could pay, and a private window. `'unavailable'` is kept for a caller that cannot be shown a sheet at all (not a
normal tab's page), and `'limit'` for a second payment from a tab whose first still has its sheet open.

A page whose own address is plain `http:` to a name that is not this computer is answered `'unavailable'` as well, with no
question and no sheet: anyone on the network can write its script and its address. An `https:` name whose files came over
plain HTTP with nothing checking them (a `.eth` name loaded through its `content.http` record) is not turned away. The
person is asked as for any page, and the sheet opens with the red Unprotected mark the address bar shows for that
page, a line saying its files came from a server nothing could check, and the risk of a rule set aside: Pay takes two
presses. The person decides. `window.webln` and a `bitcoin:` link the person follows on such a page follow the same path: a
link needs no right to ask, so its sheet opens at once, marked the same way and drawn at the same risk, so Pay takes two presses
where a route can pay. The mark is read from the page's trust as the
call arrives and again once the person has answered, either read marking the sheet, and the payment belongs to the document
that made the call: a commit of another document in the tab (a reload, not a hash change) between the call and the sheet's
answer ends it with no sheet, or closes the sheet that is open.

In this build `orivon.pay` works from a page and from a Worker that page started. A call from an app's child process
answers `'unavailable'` at once.

## Context

Payments were sketched as four jobs with four owners (facilitators offer legs, the browser composes routes, Web3 Score
providers judge them, the shell and the Account confirm and sign), the split the W3C Payment Request work reached: the
merchant lists accepted methods and the browser owns the chooser. The site-facing half has to be written down in the
contracts first, because every later part (the route planner, the sheet, payments that outlive the tab) is built to
answer it, and a change there costs every site that already calls it.

## Alternatives considered

- **Pay as a standard code reached through `orivon.use`.** Rejected: a handle of a code carries functions the page may
  call at any time, which would let a page start a payment with no click. Payment needs a transient activation, one
  sheet per tab and a handle that outlives the call, and the code handle shape has none of these.
- **Resolve the call when the person has answered.** Rejected: the sheet can outlive the call, so a page that timed out
  would say the payment failed and ask again while the first sheet could still be confirmed: two payments.
- **Tell the page why an unpaid payment failed** (nothing could pay, private window, declined). Rejected: whether a
  route exists depends on what the person holds, and the grant to ask is given once per site, so every later call would
  be a probe worth one click and one bit, and a page could read a balance by bisecting the amount. The sheet tells the
  person why; the page is told only that it was not paid, the same word `'denied'` has for every other refusal
  (`errors.ts`).
- **A card entry in `accepts`.** Rejected: a card is a way the person may pay (a source leg a facilitator could offer), never a way
  the site receives, so it has no place in `accepts`; every entry names a standard code.
- **Answer `'unavailable'` to a page whose files nothing checked, as to a plain-`http:` page.** Rejected: the page's
  address is the person's own to read, the mark is already on the toolbar, and a refusal leaves a site that is served
  only from its plain-HTTP record unable to take a payment at all. The sheet says what could be wrong and the person
  weighs it against what they are paying for.
- **Work from every context that has `orivon`, a child process included.** Rejected for now: a child process of an app
  reaches the browser from the app's hidden host, which belongs to no tab, so it has no page to show a sheet in and no
  click to borrow. Looking up the page that started it, or using any page's click, would let a payment start with no
  gesture of the person.

## Reasoning

Everything the site can learn is something the site chose to state or something the person chose to do, and nothing
about what the person holds. The handle is returned before the person answers so that the page, not the browser, is the
one that is unsure, and so that a confirmed route can keep running after the page is gone: `close()` only releases the
page's view. Narrowing the call to page-local contexts keeps the rule that a sheet always belongs to a tab the person is
looking at, and widening it later (to a child process, once an app needs it) only adds callers, so no site written
against this contract breaks.

## Consequences

- Every site that pays is written against `PaymentRequest`, `PaymentHandle` and `PaymentReceipt`; a change to them is a
  change for apps.
- A site cannot learn that the person has nothing to pay with. It sees a payment that stayed `'asking'` for as long as
  the person looked at the sheet and then ended `'denied'`.
- A payment that fails after the person confirmed it ends `'failed'` and `done` rejects `'unreachable'`. That code is
  provisional until a site needs to tell a late payment from a failed one. The rejection carries one message and no
  `platformCode` or other field, as `'denied'` does, so an engine's detail never names the route. `closed` never
  rejects. The `'failed'` outcome is a carve-out from "every unpaid pay answers `'denied'`": it applies only after the
  person confirmed a route, which the page already knows.
- A ported app whose payment code runs in a child process cannot pay until the limit above is lifted.
- A script that anyone on the path wrote can name a payee of its own on the sheet of an Unprotected page. The sheet's
  mark, its line and the second press, and the payee in full under Details, are what the person has to catch it with.
- The two presses are *provisional*: they follow from reading the mark's red as a red sheet, which takes the
  confirmation red rows take, and no owner decision sets them. A site whose people pay from its plain-HTTP record and
  find the second press a loss, or a report of a payment sent to a payee an Unprotected page swapped in, would settle
  whether the sheet should ask for more or less.

## Reversibility

- **Cost to reverse:** expensive once a site calls it: the names and the single answer to an unpaid payment are what a
  site is written against.
- **What would make us revisit:** the first ported app whose payment logic must run in a child process (widen the
  callers); the two presses on an Unprotected page's sheet, as above; a site that must tell a failed payment from a late one (refine the code of a failed payment).
