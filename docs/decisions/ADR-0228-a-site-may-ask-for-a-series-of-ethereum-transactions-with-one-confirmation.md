# ADR-0228: A site may ask for a series of Ethereum transactions with one confirmation, and the browser sends it

- **Status:** proposed
- **Date:** 2026-11-13
- **Type:** security
- **Decided by:** AI recommendation accepted by default (that `signTransactions` stays browser-only was settled before this record)

## Decision

`ETH_0_1` gains a group a site may be granted, `series` (section write, risk 8, answered by the core alone), with
`sendSeries`, `seriesStatus` and `seriesCancel`. `sendSeries` takes at most eight transactions (to, data, value, an
optional gas limit, the site's label, and up to four conditions, each an `eth_call` and the exact bytes it must
answer) on the chain the site names. The browser prepares every step, shows them on one sheet, each with its own
reading, screening and conditions, and on Confirm signs all of them or none. It then sends them itself, in order:
each step after the one before has a receipt with status 1, and only when its conditions hold, read through the
person's own Ethereum node at a block that includes the previous step. The first step that fails, reverts or whose
condition no longer holds ends the series; nothing after it is sent and the nonces it held are freed for the
address's next transaction. The site gets an id and each step's state, hash, block and cost, never a signed
transaction, and follows the series by `seriesStatus`. The series continues when its tab closes; the person can stop
it from the wallet, and the site with `seriesCancel`. A signed step is sent once and never again.

## Context

Some on-chain actions take several transactions in a fixed order (registering a name and wrapping it as an NFT can take six;
approve then swap takes two). A site asking one confirmation per step leaves people unsure what each is for, and one
who stops halfway can lose the name or the funds. The browser already signs a series after one confirmation for its
own EthFS node (`plan` group, `signTransactions`, ADR-0213 "EthFS files are read and stored through the person's
Ethereum node, and a series is signed after one confirmation"), which rejected letting a page call `signTransactions`
because a page could present transfers as a file upload under a summary sheet.

## Alternatives considered

- **Open `signTransactions` to sites.** Rejected: the site would hold signed bytes it could send after the person
  changed their mind, until the nonces were used; the checks between steps would be the site's, which nobody verifies.
- **No change: one confirmation per step.** Rejected: the halfway harm above, on every multi-step flow.
- **Sign each step just before it is sent, inside confirmed bounds (same to, data, value; a fee cap).** Rejected: it
  signs bytes the sheet never read, which breaks the wallet's rule that nothing is signed that the confirmation did not
  show and the signing log's meaning; it needs the key minutes later with no sheet, so a device that asks per
  signature would prompt mid-series and an Account's panel would never be drawn; it would make consent an envelope,
  not bytes, across the decoder, the screening and the Account contract. Its one gain, a gas limit estimated after the
  earlier steps, the site supplies instead.
- **A summary sheet, as EthFS's.** Rejected for a page's series: only a series the browser planned may be summarised.
  Each step is drawn with its own reading.
- **Progress as a stream (`CodeStream`).** Rejected: `maxStreamMs` is shorter than a series may run, a stream ends with
  its page while the series continues, and a step waiting for a block would need invented items to beat `streamIdleMs`.
  The id-and-status shape EthFS gives sites is used.
- **The sheet asked apart from the call, as EthFS does.** Rejected for now: preparing at most eight steps is a few
  reads, unlike an upload's plan, and asking inside the call keeps the site as the asker on its own tab with no new
  internal principal. Provisional (see Reversibility).
- **EIP-5792 `wallet_sendCalls` as the only interface.** Rejected as the primary shape: it has no conditions and is
  reached through `window.ethereum`, not `orivon.use`. `window.ethereum`'s `wallet_sendCalls` is served as well, mapped onto
  `sendSeries` with no condition and never atomic: `wallet_getCapabilities` says `atomic` is `unsupported`, and a batch that
  requires atomicity, names another chain, needs a capability or holds more than eight calls is refused with the EIP's codes.
- **Keep records and unsent bytes across a restart.** Rejected: signed transactions are never written to disk. A site
  re-reads the chain and asks for the rest, which its conditions make safe.
- **Re-send a step the network dropped.** Rejected by ADR-0167 "A signed transaction is broadcast once".

## Reasoning

Signing at the confirmation keeps the one property every wallet sheet rests on: the bytes signed are the bytes read.
The browser, not the site, holds the signed series and decides each send, so a change of mind (Stop, a revoked grant,
a changed network) reaches every unsent step, and the conditions are read on the person's node, not the site's.
The nonce ledger already holds a series' nonces unsent for EthFS, so payments and the site's own transactions neither
sign at a series' nonce nor behind its gap. Eight steps cover the flows asked for and keep every step readable.
Section `write` makes the group a way out that key holders cannot consume; `effect: account` confirms every call.

## Consequences

- A new group sites can be granted: a "Changed for apps" line and catalogue rows; the module's behaviour text grows.
- The send loop is shared with EthFS (`series-sender.ts`); a fix to one is a fix to both.
- The confirmation sheet gains a series body; an Account's panel is not drawn on it, as on a payment sheet.
- While a series has unsent steps, a payment from that address waits up to two minutes and is then told why, and the
  site's other transactions end `limit`.
- A site must give the gas of each step whose cost depends on earlier ones; an estimate that fails refuses the call.
- An Account that signs on a device signs every step inside what is left of the call's 60 seconds, or none.
- A quit or restart mid-series sends nothing more; the record is gone; sent steps still mine.
- Fees are fixed at Confirm: a base fee that outruns the cap leaves a step unmined and stops the series.
- A condition that held before a step can stop holding before it is mined; atomicity stays the contract's job.

## Reversibility

- **Cost to reverse:** expensive once released: removing a group sites were granted breaks every site that uses it.
  Before release, cheap: one module group and a provider path.
- **What would make us revisit:** practice tests where sheets of six to eight steps time out inside the 60 s call
  (move the sheet out of the call); a site that needs more than eight steps; the wallet gaining an account that can
  execute a batch atomically (EIP-7702 or a smart account); the owner wanting series to survive a restart.
