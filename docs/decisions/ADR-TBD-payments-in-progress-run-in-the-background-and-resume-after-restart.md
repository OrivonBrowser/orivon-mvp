# ADR-TBD: Payments in progress run in the background and resume after a restart

- **Status:** accepted
- **Date:** 2026-10-31
- **Type:** architecture / security
- **Decided by:** AI recommendation, from the owner's payment design (a route of several legs runs while the browser
  runs, a refund is always the person's own signature, nothing is kept in a private session)
- **Builds on:** the payments principal and the executors' held state (direct transfer, ADR-TBD "a signed
  transaction is broadcast once"); the anchored confirmation sheet

## Decision

A payment the person confirmed is carried out by one runner in the main process, leg by leg, and its state is on
disk before anything it describes happens.

- **One file, written whole and atomically.** `<userData>/payments/in-progress.json` holds at most 16 payments (4
  of them still going), each with its legs, the destination and refund address of each leg, what the facilitator
  prepared, and the executor's held state. A write is a temporary file in the same folder, synced, renamed over the
  old one, and the folder synced. The runner does not go on to a step whose state it could not write.
- **A closed set of states and moves.** A leg is `quoted`, `awaiting-signature`, `broadcast`, `confirming`, `done`,
  `failed`, `refund-pending` or `refunded`; a move not in the table below is an error, so a state that must not be
  reachable is not.

  | From | Event | To |
  |---|---|---|
  | quoted | ask / broke | awaiting-signature / failed |
  | awaiting-signature | signed / rejected / broke / cancelled | broadcast / failed / failed / awaiting-signature |
  | broadcast | seen / finished / broke / refund-due | confirming / done / failed / refund-pending |
  | confirming | finished / broke / refund-due | done / failed / refund-pending |
  | refund-pending | refunded / rejected / cancelled | refunded / refund-pending / refund-pending |
  | done, failed, refunded | none | none |

- **There is no state between asking and sending.** The signed bytes and the transaction id are in the file in the
  same write that moves the leg to `broadcast`, before the first send. A leg that holds bytes is only ever sent
  again, never signed again; a leg without them is asked again. After a crash at any point the next launch either
  sends the same bytes or asks for a signature that was never given.
- **A later leg takes its input from what the earlier leg delivered.** It is prepared only when its turn comes (a
  facilitator learns the destination then), is quoted again when its quote ran out, is judged against the rules the
  person has at that moment (a rule set aside for this payment stays set aside), and stops, asking nothing, when the
  earlier leg delivered less than it takes in.
- **A signature is asked where the person is.** On the paying tab while that tab is on the paying site. With the tab
  gone, the router's internal door takes a `background` mark (valid only when no tab caused the call, set only by
  main's runner) and the wallet asks over `orivon://wallet/activity` through the anchored sheet, whose asker line
  reads "A payment in progress (the site)". The first signature is never asked this way: a payment whose paying tab
  closed before its first signature ends with nothing sent, and one left unsigned across a restart is dropped.
- **The person's answer is the person's.** A no to a forward signature fails the payment; a sheet that closed with no
  answer leaves it waiting, asked once and again only on Ask again. A refund that comes due is a signature of the
  person's own: a no leaves the leg `refund-pending`, the runner never starts the leg again, and the refund is asked
  again at the next launch or from the panel.
- **What stopped is told in Orivon's words.** Every stop has a fixed reason with a sentence of Orivon's own; no text
  from a facilitator or a network is kept or shown. The panel says where the funds are ("What the earlier steps
  delivered is in your own wallet.", "A transaction was sent...", "Nothing was sent."). A payment stuck on a
  facilitator's leg is a card on that facilitator's row of the Health view; a record the file holds that this version
  cannot read stays in the file as text, is shown with a Dismiss, and is attributed to the direct transfer's row.
- **A private session keeps nothing and runs nothing.** There is no file, no runner and no executor there.
- **The test build can run it with fakes.** A dev-only hook (`__orivonDevPayments`, gated on the compiled-in flag of
  the developer grant and listed in the guard) starts a payment over a fake facilitator whose signatures are real and
  whose chain answers are counted, so an end-to-end spec drives the runner, the sheets and the restart.

## Context

The direct transfer's executor (one leg, one signature, on the tab that asked) was enough while a payment was one
step. A route of several legs takes minutes to hours: a swap confirms, a Lightning payment settles, a lock waits for
its timelock. The person closes the tab, quits the browser, or answers a signature no. Without a durable record
the funds sit in an intermediate asset with nothing in the browser that knows; without the signed bytes on disk a
crash between signing and sending either loses the leg or, worse, signs it a second time.

## Alternatives considered

- **Keep the plan in memory and ask again after a restart.** Rejected: a leg already sent would be signed again, and
  the intermediate funds would be stranded the moment the browser quit.
- **A state `signed` between asking and sending.** Rejected: a process that dies in it cannot tell "signed, not
  sent" from "sent"; holding the bytes is the state, and the only safe move from it is to send them again.
- **Ask a later signature on the first tab that is open, or in a notification.** Rejected: a sheet on a page the
  person is reading for another reason reads as that page's request; a notification can be missed and carries no
  sheet. The activity page is the one place a payment's own sheet is expected.
- **Treat a closed sheet as a no.** Rejected: closing a sheet for lack of a window would fail a payment whose
  earlier legs had already moved funds. Only the person's own no ends it.
- **Retry a refund without asking.** Rejected: a refund spends from the person's wallet and is theirs to sign.

## Reasoning

Writing the state before the step it describes, with a table that has no move the code cannot take, makes each
crash point resumable: the worst outcome is a signature asked a second time for a leg nothing was sent for. Asking on
the activity page keeps every signature a sheet the person sees and answers, and keeps a background payment from
being able to sign anything.

## Consequences

- The file holds signed transaction bytes until the payment is paid or dismissed: it is the person's own data in the
  user data folder (mode 0600) and is listed with the other files the browser keeps.
- A payment that moved funds and then stopped stays on the panel until the person dismisses it; one that moved
  nothing leaves no record.
- The router's internal door gains the `background` option. Providers that ask the person read it to choose the
  wallet's own page; a provider that ignores it asks nowhere and answers `closed`.
- A later step (the rules store, the payment sheet, Boltz and THORChain executors) provides the rules and the fee
  pricing the runner reads, starts a payment with `runner.begin(confirmedPayment(...))`, and fills `delivered`, the
  refund address and the phases `refund-pending` and `refunded` in its executors' state.
