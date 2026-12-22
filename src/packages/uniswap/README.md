# `src/packages/uniswap/`: the Uniswap package

**What it is.** The payment integration "Uniswap", as a packet: the files of the site `uniswap.orivon.eth`, which the build can make from this folder. It offers swaps of Ether, USDC and DAI into USDC, USDT and DAI through the pools of Uniswap V3 on the person's own chain, with nothing held for anyone. This build does not list it in [`../preinstalled.ts`](../preinstalled.ts), so no profile gets it. Why the swap is built as it is: [`DESIGN.md`](DESIGN.md). Its payment specs are in `e2e/`.

**What it does.** Its hidden page answers `FACILITATOR_0_2` for the browser's payments. It holds no key and sends nothing: it prices the routes through QuoterV2 with one batched read of the person's Ethereum node, asked with proof only, and writes the transactions the browser asks the person to sign. A token takes two allowances before the swap, each of exactly the cap; the page is never told the paying address, so it writes both every time.

| Path | What is here |
|---|---|
| `packet.ts` | The files of the site |
| `main/` | The listing of the packet, the one thing core imports |
| `integration/` | The declaration, the page and the swap itself |
| `tests/` | The packet, the functions, and the bytes a swap asks the person to sign (`signed-before.json`) |

**What a package may import.** Core's generic machinery, the contracts, the wallet's library files and its own files. **What it must never import.** Another package, or the payment code.
