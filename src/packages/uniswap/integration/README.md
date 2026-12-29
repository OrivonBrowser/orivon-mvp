# `src/packages/uniswap/integration/`: the hidden page

`declaration.ts` is what the manifest declares; `pages.ts` and `swap-host.ts` are the page; `swap-row.ts` implements `FACILITATOR_0_2`; `swap.ts` holds the pairs, routes, prices, payee rule and transactions; `calls.ts` and `contracts.ts` are the bytes and the pinned addresses.

It may import the contracts and the wallet's library files. It must never import `electron`, the payment code or another package.
