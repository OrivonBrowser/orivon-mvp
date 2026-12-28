// What the specs of the wallet popover share: the popover's window, how it is opened, and the chain fixtures an Account's balances are read from:
// a JSON-RPC fixture for the Ethereum chain, which a light client could never prove, and an Esplora fixture on loopback for the Bitcoin chain.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { startEsploraNames } from './esplora-fixture.js'
import type { EsploraFixture, EsploraNames } from './esplora-fixture.js'
import { startEthRpcFixture } from './eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from './eth-rpc-fixture.js'
import { waitFor } from './smoke-helpers.mjs'

export const popoverOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed())

export async function openPopover (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.locator('#identity').click()
  expect(await waitFor(() => popoverOf(app) !== undefined)).toBe(true)
  return popoverOf(app) as Page
}

/** `esplora` is the fixture that answers for the Bitcoin node's servers, which `names` maps a launch to. */
export interface Fixtures { readonly rpc: RunningEthRpcFixture, readonly esplora: EsploraFixture, readonly names: EsploraNames }

export async function withFixtures<T> (run: (fixtures: Fixtures) => Promise<T>): Promise<T> {
  const rpc = await startEthRpcFixture()
  const names = await startEsploraNames()
  try {
    return await run({ rpc, esplora: names.first, names })
  } finally {
    await names.close()
    await rpc.close()
  }
}

export const chainEnv = ({ rpc, names }: Fixtures): Record<string, string> => ({
  ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ORIVON_TEST_ETH_RPC: rpc.url,
  ...names.env
})

export const balanceOf = (popover: Page, chain: string) => popover.locator(`.row[data-chain="${chain}"] .balance`)
