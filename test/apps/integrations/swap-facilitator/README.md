# `test/apps/integrations/swap-facilitator/`: a payment facilitator with the node beside it

**What lives here.** `files/` is the bundle of a site that offers three integrations installed in one step: the standard
`TESTSWAP_NET_0_1@testswap.eth` (`standards/testswap-net-0-1.json`), a network node that answers it (`node.html`, `node.js`), and a payment
facilitator, `Test Swap`, that uses it (`facilitator.html`, `facilitator.js`). The facilitator answers `FACILITATOR_0_1` for the browser's
payments: it prices a swap of Ether into USDC through the node (3,000 USDC to the Ether, a fee of 0.90 USDC), opens an order once the person has
paid, and asks the node where the order stands. It reaches its own service through the node and through nothing else.

`window.facilitatorState()` tells exactly what the browser sent it (every quote request, prepare call and status poll), so a spec can see that a
quote carries a pair and an amount and nothing else. `window.facilitatorBehaviour({ score, foreignContract, unlimited })` makes it dishonest.
`window.nodeState()` tells what the node was asked, and `window.nodeBehaviour({ paid })` names the transaction the node says paid, which `state` then
answers.

`site.mjs` returns the files as a map and the declarations (`swapIntegrations({ legs, uses })`) as a list.

**What it depends on.** Nothing at runtime beyond the pages' own files.

**What it must never import.** Anything under `src/`.
