# ADR-0183: Fiat amounts come from Chainlink feeds read through the person's Ethereum node

- **Status:** accepted
- **Date:** 2026-10-30
- **Type:** product / architecture
- **Decided by:** owner

## Decision

`ETH_PRICE_0_1` and `BTC_PRICE_0_1` are answered by a built-in network node, `Chainlink prices`, that reads Chainlink's USD feeds on Ethereum mainnet through the Ethereum node the person has.

- **One read of the coin's feed.** `price('USD')` is one `call` of `latestRoundData()` on the ETH / USD or the BTC / USD aggregator proxy, made as a nested call of `ETH_NET_0_1_READONLY` by the browser's internal principal (`internal:browser`), on behalf of whoever the chain began with. The two proxy addresses are pinned in `src/packages/nodes/integration/chainlink.ts`, each with where Chainlink lists it. The read asks for no offchain lookup.
- **What makes an answer a price.** The answer is five words of the exact size, with 80-bit round numbers; it is above zero and below ten billion dollars; its round was completed and answered in its own round; and its update is no older than two hours and not dated more than five minutes ahead of this computer's clock. A price is the answer with the feed's eight decimals as a decimal string, the time of the update in milliseconds, and one source. Anything else is `unavailable`.
- **Dollars only.** Any other currency of the module is `unavailable`, so a provider that has it can answer in this node's place. A test network has no price: the node reads the mainnet feeds, and the wallet shows no amount in dollars for Sepolia or Hoodi ether.
- **No module, no new egress.** The module is the one that defines the code, with its behaviour text settled for a provider whose one source is an on-chain feed (below). The node opens no connection: the read leaves through the Ethereum node's rows, by the route that node's reads take.
- **It serves a party only where the nested read would.** The nested read is made as the browser for the party the call serves, and the Ethereum node routes it by that party, so a website on a tunnel of its own is read through that tunnel, whatever the switch for running network nodes through a tunnel says. This node refuses what that read could not respect: an app the person routed through a tunnel, for the app the call serves as well as the integration that asks.
- **The level is the Ethereum node's.** The row reads the connection level of whichever provider answers the read group of `ETH_NET_0_1` first, so it is as well connected as that node, and "not rated" while none answers.
- **One row.** `Chainlink prices` is one row, listed with the Ether price (`ETH_PRICE_0_1`) and answering `BTC_PRICE_0_1` too. A person who installs a Bitcoin price node of their own turns this row off to put theirs first: *provisional*, until a built-in row can stand in the list of each code it answers.

## Context

The owner's answer for fiat amounts was Chainlink feeds read through Helios, so that a price is proven against a block header like every other read of the chain and no price server learns what a person asks about. Prices were the one group of official codes with no provider, and a wallet that shows a confirmation needs an amount in dollars beside an amount of ether or bitcoin. The module's behaviour text was written before any provider existed and required two sources to agree; a feed is one on-chain source that many operators report to.

## Alternatives considered

- **Exchange or aggregator APIs (CoinGecko, Kraken, Bisq price nodes).** Rejected for the first provider: each is a server that learns that the person asked and from where, answers without proof, and would need its own egress row. They remain open to a node the person installs.
- **Asking two or more sources and taking the median.** Rejected as the first provider: a feed already reports the median of many node operators, and a second source would be a public server again. The module keeps the rule for a provider that asks several.
- **A cache for a few seconds.** Rejected for now: a wallet's price read is one `call` through a light client that holds its own state, and a cache shared by sites would let a site tell, by speed, that another asked.
- **Reading the chain's own id first.** Rejected: `ETH_NET_0_1` is mainnet by definition, a test network is reached by the wallet and never through this code, and a proxy address with no contract on another chain answers nothing, which is refused.
- **Pricing in the Ethereum node's own provider.** Rejected: the browser's Ethereum provider is a protocol adapter; a price is a policy (which feed, how old, which currency) that a person may replace, so it is a node of its own with a row.

## Reasoning

The feed is already on the chain the person's node proves, so a price costs one verified read and no new party, and its level is truthfully the level of the read. Every rule that makes an answer a price is data about the feed, not a guess: a failed feed answers zero, a stalled one stops updating, a carried-over round says so in its numbers.

## Consequences

- A price is as slow as a verified read: after launch, with the light client still syncing, the first one can take most of its 15 seconds or end `unavailable` or `timeout` (the practice test measures it).
- The Ethereum node's servers see that someone read the two proxies; they already see every address and contract a site asks about, and the privacy inventory's row for the Ethereum reads says so.
- The two proxies are trusted as Chainlink lists them. If one is replaced, or an aggregator behind it is, a new browser release changes the constant.
- A Bitcoin price node a person installs sits in a list the built-in row is not in, so it answers after Chainlink prices until that row is turned off.
- The module's behaviour text for both codes changed, and so did their pins: a provider that asks several sources keeps the old rule, a one-source on-chain feed answers `sources` 1 with an update at most two hours old.

## Reversibility

- **Cost to reverse:** cheap. The node is one entry of one list and a durable file of constants and checks; the modules and the pages that call them are unchanged by replacing it.
- **What would make us revisit:** a feed Chainlink retires or moves, a price source the owner prefers to a feed read through the person's node, or a built-in row that can stand in the list of each code it answers.
