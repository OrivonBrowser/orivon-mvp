// web3:// addresses open as pages in the real shell, served by the protocol the browser comes with, which reads an Ethereum node on loopback
// that holds two contracts: one that answers raw calldata (manual mode, ERC-6860) and one that answers `request` (resource requests, ERC-5219,
// with the chunks of ERC-7617). A name is not read here: ENS is not on the node. What the walk checks is in `web3-protocol-journey.ts`:
//   - an address typed in the bar, with or without `:1`, or followed from a link, opens the page the contract answers;
//   - the paths of both modes, a path the contract refuses, a status no protocol may give, and a body in three chunks served whole;
//   - an address with no contract and one on another chain are pages that say so;
//   - while the node is slow the loading screen says which integration is working and what it is doing;
//   - the row is listed under Protocols as the one in use, says there is no Ethereum node when nothing answers, works once a node does,
//     and with the row switched off a page it served says that no integration serves web3:// addresses, until it is switched on again.
// The same walk on the contracts' Solidity in a real node is e2e-web3-protocol-anvil.test.ts, which is opt-in.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/web3/e2e/e2e-web3-protocol.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { startWeb3Chain } from '../../../../test/support/web3-chain-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { runWeb3Journey, SLOW_NODE_MS } from '../../../../test/integrations/web3-protocol-journey.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 16 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + SLOW_NODE_MS * 40 + 600_000

let chain: RunningEthRpcFixture
beforeAll(async () => { chain = await startWeb3Chain() })
afterAll(async () => {
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:web3-address-opens-from-the-chain] an address opens as the page its contract answers, in both modes and with a chunked body, a loading screen says what is read, and the row works, says when no node answers, and goes off and on', async () => {
  await runWeb3Journey(chain.url)
}, TEST_TIMEOUT_MS)
