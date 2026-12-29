# ADR-0195: Pages find a coin under names its Crypto declares as data

- **Status:** accepted
- **Date:** 2026-10-31
- **Type:** architecture / security
- **Decided by:** owner (the wallet announces itself as `Orivon` with `org.orivon`, and an Account is never reachable from a private window unless the person
  allowed it there); AI recommendation for the rest
- **Related:** [ADR-0045](ADR-0045-window-orivon-refuses-extension-code-a-filter-not-a-sandbox.md) (a script an extension runs on a page is not the page),
  [ADR-0067](ADR-0067-wallet-accounts-and-named-identities-connect-automatically-only-on-a-level-4-site.md) (connect by itself only at Level 4, and an action that moves value always prompts)

## Decision

A Crypto declares, in `page`, the names pages find its coin under (`window.ethereum`, `window.nostr`, `window.webln`, or a member of an object of providers):
each name's functions, constants, events, how a failure reaches the page, how it is announced, which requests ask the person, and what the browser itself
answers a page whose site holds nothing (`quiet`). For pages of an older kind it may also declare what a page reads at once (`values`, filled by requests that
ask nothing and kept level by events), whether the chain is reached (`connection`), the older ways to ask over `request` (`older`) and an
`<name>#initialized` window event. A value is null until first known, and nothing is read for a page that never touches the object. One generic installer draws them in an ordinary tab's top frame. **No code of a Crypto runs in a page.**
A call crosses to main (`door.request`, `door.wait`) and the Crypto's `page` function answers it one step at a time: answer, fail, ask the person, call a
code, revoke, ask for keys, pay, or report events. Each step runs as the page, under the page's own grants and click, so a door has no authority of its own.

A name is one the coin's file lists (`ethereum`, `nostr`, `webln`) or of the form `CoinProviders.Coin`; a name the window already has is not taken. The
install and Replace questions say each name.

The Ethereum, Bitcoin and Nostr doors of the wallet package: a connect asks for the code's address rows and the read-only network code in one question; a
signature or a send asks for its own row at first use and still draws the sheet; an address argument must be one the origin was given; `eth_sign`,
`eth_signTransaction`, `wallet_addEthereumChain` and `wallet_watchAsset` are refused, `eth_subscribe` carries `newHeads` and `logs` for a connected site, and `wallet_switchEthereumChain` answers only for mainnet.

## Context

Most dApps find a wallet through a global, and a wallet that offers none is not found. A global that carried its own authority would be a second permission
system next to the codes, and a name written in core would be a coin written in core.

## Alternatives considered

- **A privileged wallet API on `window.orivon`.** Rejected: dApps do not call it, and every ordinary tab would carry a wallet surface.
- **A script of the Crypto run in the page.** Rejected: a script in every page the person opens is a large new permission.
- **A door with its own grant store.** Rejected: a grant, a decline, a revoke and the Level 4 rule would each have two meanings.
- **Pretending to be MetaMask (`isMetaMask`).** Rejected: it hands pages a reason to treat the browser as something else.

## Reasoning

A Crypto that reads the method and its parameters and answers with small steps can do nothing a page could not do itself with `orivon.use`, and the steps
are the one place where who the caller is, what it was given and what it waits for are decided.

## Consequences

- A door comes and goes with its Crypto, in tabs opened afterwards. An installed Crypto may bring a name of its own.
- A site that holds nothing of the coin is answered by the browser from `quiet`, the same in a private window, and the Crypto is not asked.
- A site the person connected, or paid, can be told what the Crypto knows of the others; the install and Replace questions say so.
- A call of a chain read through a door costs two more trips inside the browser than a call answered in core.

## Reversibility

- **Cost to reverse:** moderate: dApps that connect through these names would need another way to find the wallet.
- **What would make us revisit:** a wallet standard whose request model the steps cannot express.
