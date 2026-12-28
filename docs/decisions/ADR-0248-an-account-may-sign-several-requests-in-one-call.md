# ADR-0248: An Account may sign several requests in one call

- **Status:** proposed (draft); accepted with the release of the Accounts that work with no connection to the browser
- **Date:** 2026-11-25
- **Type:** architecture (contracts)
- **Decided by:** owner: several signatures asked of an Account at once (`sign-many`); the bound of 8, the all-or-none rule and the way the wallet falls back are this build's calls, *provisional* until a device that signs a series has been used
- **Builds on:** [ADR-0245](ADR-0245-a-wallet-operation-has-no-browser-deadline.md) (an `account` function has no deadline), [ADR-0191](ADR-0191-a-third-party-account-signs-over-the-integration-channel-and-reaches-at-most-its-one-transport.md) (the proxy of an installed Account and the wallet's check of its answers)

## Decision

`ACCOUNT_0_1` gains one function, `accountOperateMany(accountId, requests)`, in the group `operate` with the effect `account` and no deadline. `requests` holds at most **8** requests (`MAX_BATCH_REQUESTS`), each shaped as the request of `accountOperate`, `ownIndexes` included. The answer is `{ ok: true, signatures }` with **exactly one signature for each request, in the order asked**, or `{ ok: false, reason }` and no signature: a batch is **all or none**. The module is changed in place and re-pinned; no published version holds it.

A descriptor lists the capability word **`sign-many`** when its Account signs several requests in one call. An Account asked for a request that no descriptor serves with `sign` and `sign-many` answers `unsupported`. Every Account still provides the function, because the host refuses a code whose implementation lacks a function of its module: one that does not sign several at once answers `unsupported` to every call.

The proxy of an installed Account (`integration-account.ts`) holds every request to the rules `accountOperate` has, one by one and before the Account is asked: the descriptor that serves its scheme and path lists `sign` and `sign-many`, the payload fits `maxPayloadSize`, the scheme's key can be read. The key at each distinct path is read once and held to the first key the Account gave. The reply must be exactly one byte string for each request, each within the size the standard allows for a signature; anything else is struck against the Account and answered `bad-signature`.

The wallet asks an Account for a series (a site's `sendSeries`, an EthFS node's `signTransactions`) in calls of at most 8 requests whose payloads, with what each request carries beside its payload, stay within the bytes one call of a standard may carry (1 MiB). An Account that does not offer the function is asked one request at a time, and so is one whose first call answers `unsupported`; after one call has been answered, `unsupported` ends the series. Every signature is judged by the check a lone request gets, and **no place of the address is marked signed until every member has passed**, so one signature that fails after the Account made the rest sends none of them.

The capability word is a fact about the Account and is **never a reason to list, order or prefer an Account**: the person's choice of Account and the wallet's own Account order do not read it.

## Context

A site's series of Ethereum transactions, or an EthFS node's batch, needs one signature for each step. An Account on a device that the person confirms each time (an Account that reaches no network, with its own panel) would show its confirmation for each step, one after another, with the wallet's sheet already open and the whole series already confirmed. An Account that can show the series together, and sign it on one decision, needs a call that carries it. The browser never sent more than one request to an Account, so no Account could.

## Alternatives considered

- **Leave batching to the Account's panel: the browser keeps one request per call.** Rejected: the Account then confirms each step on its own device with no sight of the others, and a series the person confirmed once on the sheet asks again for each step. The Account cannot know the steps belong together, and the browser cannot tell it without a call that carries them.
- **An unlimited list.** Rejected: a call with no bound has no bound on what it may carry, and a device cannot show an unbounded series. 8 is the length of a series a site may send (`MAX_SERIES_STEPS`), small enough for a device to show together and for the payloads and signatures to stay within a call (a payload and a signature may each be 256 KiB), and the wallet cuts a longer series into calls (an EthFS batch holds up to 256 members).
- **A partial answer: the signatures made before one failed.** Rejected: a series of transactions that depend on each other by nonce is useless in part and harmful when a later one is sent without the earlier, and the person confirmed all of it or none. All or none is also what the wallet can check: a short list is a count the browser can refuse, a list with holes is not a series.
- **Listing the Accounts that sign several, or preferring them.** Rejected: which Account signs is the person's choice and the wallet's Account order, and a word the Account sets for itself must not move it up a list. The word only decides whether the browser asks the one question or many.
- **A browser timer for the call.** Rejected for the reason an Account's operation has none: the person may take as long as a device takes, and Cancel on the sheet is the end of it.
- **A new standard version.** Rejected: nothing is published under `ACCOUNT_0_1` that an Account in the field implements, so the module is changed in place, as the Accounts that reach no network were.

## Reasoning

The call is the existing `accountOperate`, asked for several requests: every rule the proxy has for one request holds for each, nothing is read by the proxy that the wallet's check does not read again, and the answer is judged signature by signature before the sheet closes. All or none keeps the series what the person confirmed: a series that is half signed is never sent. Falling back to one request at a time keeps every Account that exists working, and the cost of an Account that lacks the word is at most one refused call.

## Consequences

- `ACCOUNT_0_1` changes in place and its pin moves: a `### Changed for apps` line at release (the function, `MAX_BATCH_REQUESTS`, the word `sign-many`), the SDK's copy of the module re-synced, and a catalogue row for each behaviour.
- Every Account host must provide `accountOperateMany`, answering `unsupported` when it does not sign several: a fixture or an Account written before this change is refused by the host until it does.
- `AccountProvider.accountOperateMany` is optional: the built-in Account, which signs in this process, leaves it out and is asked one request at a time.
- A longer series costs several calls, and a device that confirms a call confirms up to 8 steps together.

## Reversibility

- **Cost to reverse:** moderate. An Account that implements the function would have to be changed again to drop it; the wallet's fallback to one request at a time is already the path of every Account without the word.
- **What would make us revisit:** a device that cannot show 8 requests together, or a series longer than 8 that a person wants confirmed as one, which would raise the number of requests, or a call that carries more than 1 MiB.
