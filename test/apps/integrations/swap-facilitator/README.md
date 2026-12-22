# `test/apps/integrations/swap-facilitator/`: a payment facilitator with the node beside it

**What lives here.** `files/` is the bundle of a site that offers three integrations installed in one step: the standard
`TESTSWAP_NET_0_1@testswap.eth` (`standards/testswap-net-0-1.json`), a network node that answers it (`node.html`, `node.js`), and a payment
facilitator, `Test Swap`, that uses it (`facilitator.html`, `facilitator.js`). The facilitator answers `FACILITATOR_0_2` for the browser's
payments, with a leg of every shape (`EVERY_LEG` in `site.mjs`; a site built without it offers Ether into USDC alone). Ether into USDC it prices
through the node (3,000 USDC to the Ether, a fee of 0.90 USDC), opens an order once the person has paid, and asks the node where the order stands.
The other legs it prices from its own table; the addresses a Bitcoin deposit goes to and the later step of a lock are what the spec tells it with
`window.facilitatorBehaviour(change)`, so a spec can act as the service behind it.

`window.facilitatorState()` tells exactly what the browser sent it (every quote request, check, prepare call, status poll and later step asked), so a spec can see that a
quote carries a pair and an amount and nothing else. `window.nodeState()` tells what the node was asked, and `window.nodeBehaviour({ paid })` names the transaction the node says paid, which `state` then
answers for the deposit it is asked about (`nodeState().payouts` lists each pair). That payout is the one the contract beside the node wrote for the
deposit, so it carries the deposit's id in its input or in a log of the contract: the browser ends a leg on a payout only when it does, so a spec that
makes the chain show the payout makes it carry that id.

`site.mjs` returns the files as a map and the declarations (`swapIntegrations({ legs, uses })`) as a list.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
