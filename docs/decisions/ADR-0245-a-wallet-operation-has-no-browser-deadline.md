# ADR-0245: A wallet operation has no browser deadline

- **Status:** proposed (draft); accepted with the release of the Accounts that work with no connection to the browser
- **Date:** 2026-11-24
- **Type:** architecture (contracts)
- **Decided by:** owner
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (module format, the deadline of a function), [ADR-0203](ADR-0203-a-code-function-may-stream-its-result.md) (the deadline of a stream is the wait for an item)

## Decision

A function of a standard module whose `effect` is `account` and that does not stream may leave `deadlineMs` out. The
browser then sets **no deadline** for a call of it: no timer ends the call, no strike counts it, and the integration
that answers is never told it ran out of time. A deadline stays required for every function of any other effect and for
every function that streams, and a deadline that is present is bound as before, 1 to `USE_LIMITS.maxCallMs`.

What ends a call that has no deadline, and nothing else does:

- **The person**, by the Cancel of the sheet that shows the call (the Escape key does the same while the Account works), by
  revoking the grant, or by closing the tab or the browser.
- **The page that asked**, by leaving or by cancelling. A page leaves when its document is replaced (a reload too), its tab
  closes or its renderer is gone; a hash change or a step in the document's own history is not leaving. The browser sees it
  by one signal per document of the tab, and every call the document made is held to that signal, so the sheet, the
  Account's question and the place the call held end with the page and no timer is armed to find out. Whatever a page
  left open for the next call to join (a connect, a notice) belongs to its document: the document that replaced it never
  joins it.
- **The Account**, by answering, or by refusing with whatever code and words its own logic gives, `'timeout'` included.
  A refusal that says `'timeout'` is the Account's own account of itself, and the router passes it on as it is.
- **The host dying**, which ends every call in flight on it as `'unavailable'`.

The functions that drop the deadline are those that put a person at a device or a signature in the way:

| Code | Functions |
|---|---|
| `ACCOUNT_0_1` | `accountGetKey`, `accountOperate`, `accountCipher` |
| `ETH_0_1` | `signMessage`, `signTypedData`, `signTransaction`, `signTransactions`, `sendSeries` |
| `BTC_0_1` | `signTransaction`, `signMessage`, `signLeafSpend` |
| `NOSTR_0_1` | `signEvent`, `nip44Encrypt`, `nip44Decrypt` |
| `NAMES_0_2` | `setRecord` |

`ACCOUNT_0_1`'s `accountTypes` and `accountList` keep their ten seconds: they read what an integration declares and what
the person saved, and ask the person nothing, so a slow answer is a failing integration. `PASSWORD_0_1` is unchanged.

**How "no deadline" is carried.** A call's context holds `deadlineAt`, the time the call is over. A call with no deadline
holds `Number.POSITIVE_INFINITY` there, so every comparison and every `Math.min` that reads it keeps working and no field
becomes optional on the way to an integration. Because a timer cannot be armed from it (`setTimeout` with an infinite
delay fires at once), every timer fed from a deadline goes through one helper that arms nothing for it
(`armDeadline`, `src/standards/call-context.ts`). The channel to an integration's document carries it as `Infinity` in a
structured message; a component, whose time left is a whole number of milliseconds, is told the largest one JavaScript
holds exactly and is given no timer.

**Calls inside calls.** A call made inside another keeps the deadline of its own function: inside a call that has none, a
nested call of a function that has a deadline gets it, and one of a function that has none has none; inside a call that
has a deadline, a nested call of a function that has none gets what is left of its caller's, less the hop. So a signature
that waits for a device is not cut short by a read it makes on the way, and a read that hangs ends at its own time.

**Where the router keeps a place for it.** A call that has no deadline holds its place among the calls in flight on its
code while its asker waits. When its asker leaves, the place is kept for the longest a call may take and then freed, for a
provider that ignores the asker leaving. The place is not kept for ever.

**What every question to an Account carries.** The signal of a call is what ends it, so every question the browser puts to
an Account for a sign flow or for a page's call carries the signal of that flow or call: the key read when the call opens,
the look at the key after Confirm, the reads an answer is checked against, a site's key read through the account door and the signature the door asks, in the chain of the call it
serves (the call's own context, never one the door made up, which the router refuses), a
vault Account's answer to the password code, a payment's fresh address. The person's Cancel, the page leaving and the tab
closing end all of them at once. A question the browser asks for nobody (an address listed for a page of the wallet, a
background check, the payments' own reads) carries no signal, and the router bounds it structurally: a call to a function
with no deadline that carries no signal is given the longest a call may take, whoever forgot the signal, so it can never
hold a place, a sheet or a nonce for ever.

**Waits inside a function that have their own bounds.** A function with no deadline is free of the browser's clock, not of
every wait: the reads it makes of the chain, and the wait for a transaction to be seen after it was sent, are bound by
their own limits (the change of a name's record stops waiting for the receipt a minute after it sent the transaction and
answers `sent`, with the hash). A component that is asked for such a call has its Worker stopped when the asker leaves.

**The page's side.** No budget of the page ends such a call, and the page cannot use that to lengthen a deadline.

- **The questions wait for the person.** The ordinary code question, a payment's question and a wallet shim's question
  (`window.ethereum`, `window.bitcoin`, `window.nostr`, `window.webln`) end when the person answers or the page leaves, and
  no clock of the browser cuts them: a slow answer is never turned into a refusal. A notice a shim shows in place of a
  question ends the same way.
- **A call with no deadline carries no budget of the page's.** The request has an infinite `timeoutMs`
  (`NO_BUDGET`), which only the methods that wait for a person or a wallet may carry; every other method still refuses it,
  so a file read, a dial, a stream, a long poll or a capability grant keeps its bound. The browser lists, with the handle
  of each code, the functions whose module gives no deadline, and the page sends no budget for those alone. Whatever the
  page sends, the broker applies the function's own deadline from the module, so a page that sends none for a function
  that has one still meets that deadline.
- **The sheet has a Cancel while the Account works, and Escape is that Cancel.** The person's Cancel refuses the call as a Reject does (4001 for
  `window.ethereum`), the signing log records a rejection, the integration that serves the Account is told the call is
  cancelled, and an answer that comes after it is never passed on, never judged and never counted against the Account. A
  sheet shows it only when its caller asks for it: a payment's sheet and the others keep the buttons they have.
- **The holds follow the sheet.** The address of a site's transaction is held for as long as its sheet is open, and its
  end (the signature, a refusal, the Cancel, the page leaving) lets it go; the grace of a signed transaction the node does
  not know still counts from the signature. A site's transaction waits for the address ahead of it for 20 seconds when its
  call has no deadline, as it waits half of what is left of a call that has one, so the wait is never what keeps a call
  open. A deadline a site sets for itself (a payment's `deadline`, a quote's expiry) is the site's and stays.

## Context

An Account may be a device the browser cannot hear: it works offline, the person takes it from a drawer, unlocks it, reads
what it shows and decides. That takes minutes, not the sixty seconds of the longest call. The owner's ruling: the only
limit of such an Account is that it is offline; the wallet takes the time it needs unless a site or an integration
decides otherwise by its own logic, never by the browser's; and the browser does not verify what a wallet answers, which
is the work of the wallet system and its integrations.

Before, every function declared a deadline of 10 to 60 seconds, a call that passed it was a missed deadline (a strike
against the integration), and an integration that took the person's time was put to sleep as failing.

## Alternatives considered

- **A longer deadline for these functions** (ten minutes, an hour). The browser would still be choosing how long a person
  may think, and the integration would still be struck for a person who took a coffee. Rejected: the fault is the clock,
  not its length.
- **A deadline the integration extends while it is alive** (a heartbeat). It makes the integration prove it is alive by
  code the core runs, which is the verification the owner placed outside the core. Rejected.
- **An optional `deadlineAt` (`undefined`) in the call's context.** Every reader would carry a branch, and a reader that
  forgot it would compute `NaN`. An infinite deadline fails safe in `Math.min` and in comparisons; its one trap, a timer
  armed from it, is met in one helper. Chosen the other way.
- **`null` for no deadline in the message to an integration.** `JSON.stringify(Infinity)` is `null`, and a protocol that
  read `null` back as "now" would end every call at once. Messages to an integration's document are structured clones,
  which keep `Infinity`, and the parser refuses a deadline that is `-Infinity`, `null` or not a number.
- **One long budget on the page's side** (an hour, a day) for the questions and the calls. The browser would still decide how
  long a person may think, only later, and a person who takes a coffee would meet a refusal they cannot tell from a Reject.
  Rejected, as a longer deadline is.
- **No budget for every `use.call`.** The broker applies a function's own deadline whatever the page sent, so this is safe,
  but a function that has a deadline would then lose the page-side `timeout` that covers a broker that never answers. The
  page sends none only for the functions the code lists as having no deadline.
- **No deadline for every function with the effect `account`.** The two list reads ask nothing of the person and answer
  from what the browser holds; a hang there is a failure. They keep ten seconds.

## Reasoning

The browser had two jobs welded together: bounding the work of an integration so a stuck one cannot hold a page for ever,
and bounding the wait for a person. The first is right for a read of a node and wrong for a signature. A function whose
effect is `account` is where the person is in the loop, so that is the one effect that may lack a deadline, and the
validator refuses the omission anywhere else, so an integration cannot take the exemption for a network read.

The ending of a call is never left to nothing: the page, the person, the host and the Account each have a way to end it,
and the router's place is freed after the longest call even when a provider ignores them.

## Consequences

- `FunctionSpec.deadlineMs` is optional in the module format; the validator accepts its absence only on a non-streaming
  `account` function and names the function otherwise.
- The official modules `ACCOUNT_0_1`, `ETH_0_1`, `BTC_0_1`, `NOSTR_0_1` and `NAMES_0_2` change (their pinned hashes with
  them) and an integration written for them must not read a deadline as a number it can feed to a timer.
- A call that is stuck on a provider that never answers is ended by the person or the page, not by the browser. The
  person sees the call in the sheet and can cancel it; the browser's own health record of an integration no longer
  moves for a slow signature.
- The conformance run holds a function with no deadline to `USE_LIMITS.maxCallMs`, since a vector has no person at a
  device.
- The grant, the risk of the group and every other check of a call are unchanged: only the clock is gone.

## Reversibility

- **Cost to reverse:** moderate. Restoring a deadline to a function is a module change and a version of its code; an
  integration that treats `Infinity` as a number it may feed to a timer would then be corrected by the same change.
- **What would make us revisit:** an integration that keeps a call open for hours for no person, so that the in-flight
  places of a code are held by calls nobody is waiting for. The place is freed one longest call after the asker leaves, so
  the cost of a single such call is one place until the page goes; a code with many sites holding such calls would need a
  bound on how many a site may hold.
