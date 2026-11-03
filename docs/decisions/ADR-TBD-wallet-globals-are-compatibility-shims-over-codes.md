# ADR-TBD: Wallet globals are compatibility shims over the wallet codes

- **Status:** accepted
- **Date:** 2026-10-31
- **Type:** architecture / security
- **Decided by:** owner (the wallet announces itself as `Orivon` with `org.orivon`, and an Account is never reachable from a private
  window unless the person allowed it there); AI recommendation for the rest
- **Related:** [ADR-0045](ADR-0045-window-orivon-refuses-extension-code-a-filter-not-a-sandbox.md) (a script an extension runs on a page is not the page),
  [ADR-0067](ADR-0067-wallet-accounts-and-named-identities-connect-automatically-only-on-a-level-4-site.md) (connect by itself only at Level 4, and an action that moves value
  always prompts)

## Decision

`window.ethereum` and the EIP-6963 announce are a **compatibility shim**: a serialised installer in the main world of an ordinary
tab's top frame that turns an EIP-1193 request into the calls the page's own origin could already make through `orivon.use`. It holds
no account, key, grant or chain of its own. Each request crosses to main over one control method, `compat.ethereum`, whose handler
acts as the origin the transport read from the sending frame, using the same question, the same ledger and the same deadlines as
`orivon.use`. A shim for another wallet global is another handler behind another `compat.*` method, published in one slot.

- **Connect** is `ETH_0_1` `addresses` plus `ETH_NET_0_1_READONLY` in one ordinary code question; the read group of a read-only network code is a row a Level 4 site's silent connect may carry beside the
  wallet rows, so a Level 4 `eth_requestAccounts` connects with no question. `eth_accounts` answers the
  addresses the origin already holds, or none, and never starts a connect.
- **A signature or a send** asks, at its first use, for the one row it needs (`ETH_0_1` `sign`; for a send also `ETH_NET_0_1`
  `broadcast`, in the same question), under exactly the code string the broker checks. The confirm sheet still draws for every
  signature. A page's address argument is accepted only if it is an address the origin was given, compared without case.
- **No wallet means a notice, not silence.** When no Account answers in the window, connect shows a notice that says why (private
  window; no OS keyring; no account) and the request is answered 4001 only when the person closes it. A repeated request from the
  tab joins the open notice or connect, so a page cannot tell a window with no wallet from a person who is slow to decline.
- **The provider** is writable and configurable, extensible, without `isMetaMask`, and `request`, `on` and `removeListener` cannot
  be replaced. It announces `{ uuid, name: 'Orivon', icon, rdns: 'org.orivon' }` on every `eip6963:requestProvider`. A frame below
  the top frame and an extension's own page get nothing.
- **Refused:** `eth_sign`, `eth_signTransaction`, `wallet_addEthereumChain`, `wallet_watchAsset` and `eth_subscribe` answer 4200.
  `wallet_switchEthereumChain` answers `null` for mainnet and 4902 for any other chain.

### The Bitcoin provider (sats-connect, WBIP-004)

The same rule covers the Bitcoin wallet global: `window.btc_providers` lists `{ id: 'OrivonProviders.BitcoinProvider', name: 'Orivon',
icon }` and `window.OrivonProviders.BitcoinProvider.request(method, params)` is a serialised installer in the same places as the
Ethereum one, with its own control method `compat.bitcoin` (params up to 360 KB, for a base64 PSBT) and a handler behind
`ctx.compat.bitcoin`. It answers JSON-RPC data, never a rejection, because that is how the library reads a wallet.

- **Addresses.** A site holds one index of `BTC_0_1`. The `payment` address is that index on the list the site chose (native SegWit
  unless the person picked another) and the `ordinals` address is the same index on the Taproot list beside it, so nothing new is
  stored and a separate address for the site moves both. Connect is `BTC_0_1` `addresses` plus `BTC_NET_0_1_READONLY` in one
  question that names both addresses. A purpose for another chain is left out of the answer.
- **A PSBT is the page's, so the signer is not handed it as it is.** The signer signs every input that lists one of the person's keys.
  The shim signs exactly the inputs the page named, of addresses the origin was given, and takes the key origins off every other
  input before the signer sees the PSBT (and puts them back in the answer). A sheet and a signature therefore cover the same inputs.
- **Reads and signatures never start a connect.** `getBalance`, `signMessage`, `signPsbt` and `sendTransfer` answer -32002 for an
  origin that holds no connection; only `getAddresses`, `getAccounts` and `wallet_connect` ask.
- **Refused:** Runes, Ordinals, Stacks, Spark, Starknet, `signMultipleTransactions` and every other method answer -32601.

## Context

Most dApps find a wallet through `window.ethereum` or EIP-6963, and a wallet that offers neither is not found. A shim that carried its
own authority would be a second permission system next to the codes, with its own ledger to keep in step and its own way to
leak an address.

## Alternatives considered

- **A privileged wallet API on `window.orivon`.** Rejected: dApps do not call it, and it would make every ordinary tab carry a
  wallet surface whether or not the page wants one.
- **A shim with its own grant store.** Rejected: a grant, a decline, a revoke and a Level 4 rule would each have two meanings, and
  the person's site settings could show one while the other allowed.
- **Pretending to be MetaMask (`isMetaMask`).** Rejected: it hands pages a reason to treat the browser as something else, and
  EIP-6963 makes it unnecessary for any library that follows it.
- **Asking for sign and broadcast at connect.** Rejected: a silent Level 4 connect may name only wallet-code rows and read-only network reads, and the rows
  that move value are asked at the call that needs them, which grants the least.

## Reasoning

The shim is the one place a page's wallet call turns into a code call, so every rule about who the caller is, what it was given and
what it waits for sits at that seam: the page-caller check is read once at install and kept in the closure; the origin comes from the
sending frame, never from the payload; the budget for a request exceeds the question, the sign deadline and the broadcast together,
and the work checks the page still waits before it sends, so a retry cannot become a second transaction.

## Consequences

- A dApp sees one account, mainnet, and the methods above until the read and event methods land. Test networks cannot be selected
  from a page, because the codes name no network; a switch to one is 4902.
- A page can read that a window is private or has no keyring only by the notice a person sees, never from a request's timing or
  count.
- Every later wallet global is a handler and a mapping, not a new kind of authority.

## Reversibility

- **Cost to reverse:** moderate: dApps that connect through the shim would need another way to find the wallet.
- **What would make us revisit:** a wallet standard whose request model the codes cannot express (a method that must read a key or
  an account outside a call the origin could make).
