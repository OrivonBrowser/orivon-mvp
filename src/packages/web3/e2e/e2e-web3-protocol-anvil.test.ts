// The walk of e2e-web3-protocol.test.ts against the Solidity of the two sites on a real Ethereum node: anvil in Docker at chain id 1, with the
// contracts put at their addresses by `anvil_setCode` (test/support/devnets/web3-sites.ts). Opt-in and skipped, with the reason printed, unless
// ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md).
//
//   node scripts/build/build-e2e.mjs && ORIVON_DEVNETS=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/web3/e2e/e2e-web3-protocol-anvil.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { skipReason, startAnvil } from '../../../../test/support/devnets/anvil.js'
import type { RunningAnvil } from '../../../../test/support/devnets/anvil.js'
import { installWeb3Sites } from '../../../../test/support/devnets/web3-sites.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { runWeb3Journey, SLOW_NODE_MS } from '../../../../test/integrations/web3-protocol-journey.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-web3-protocol-anvil is skipped: ${SKIP}`)

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 16 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + SLOW_NODE_MS * 40 + 600_000

let anvil: RunningAnvil | undefined
beforeAll(async () => {
  if (SKIP !== undefined) return
  anvil = await startAnvil({ chainId: 1 })
  await installWeb3Sites(anvil.url)
}, 600_000)
afterAll(async () => {
  await anvil?.close()
  if (SKIP === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

it.skipIf(SKIP !== undefined)('opens an address as the page its Solidity contract answers, in both modes and with a chunked body, and reads the row\'s health from the node list', async () => {
  await runWeb3Journey((anvil as RunningAnvil).url)
}, TEST_TIMEOUT_MS)
