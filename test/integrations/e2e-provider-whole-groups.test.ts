// A page node that declares the whole code ETH_NET_0_1 and gives the functions of its read group only, in the real shell with the
// node's host started: the page's `provide` is accepted, a read it gives is answered, and a call of the broadcast group it left out
// is answered `unavailable` before anything is sent to the page (so the router can ask the next provider, and a write that was
// never sent is not made a `timeout`). The page node is the fixture of test/apps/integrations/node-pages/eth/ built with `declaresWhole`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-provider-whole-groups.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { ETH, launchNode } from './channel-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 300_000
const CHAIN_ID = 1
/** Far under the time a call to a page that never answers takes to end. */
const WAITED_MS = 5_000
const RAW_TRANSACTION = new Uint8Array([0x02, 0xf8, 0xb0, 0x01])

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:integration-node-gives-whole-groups-of-a-code] answers the groups a page node gave and leaves the others unavailable at once, so the next provider is asked and a write is never made a timeout', async () => {
  await runPhase('provider-whole-groups', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[provider-whole-groups] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchNode({ site: { declaresWhole: true } })
    try {
      const read = await run.routed({ code: ETH, fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`a function of the group the page gave is answered (${JSON.stringify(read)})`, read.ok && read.value === CHAIN_ID)

      const sent = await run.routed({ code: ETH, fn: 'sendRawTransaction', args: [RAW_TRANSACTION], timeoutMs: 15_000 })
      check(`a function of the group the page left out is answered unavailable through the router, never a timeout (${JSON.stringify(sent)})`, !sent.ok && sent.code === 'unavailable')
      check(`it is answered without waiting for the page (${String(sent.ms)} ms)`, sent.ms < WAITED_MS)

      const below = await run.viaChannel({ code: ETH, fn: 'sendRawTransaction', args: [RAW_TRANSACTION], timeoutMs: 15_000 })
      check(`the host's own channel answers it unavailable too (${JSON.stringify(below)})`, !below.ok && below.code === 'unavailable')

      const again = await run.routed({ code: ETH, fn: 'getBalance', args: ['0x00000000000000000000000000000000000000a1'], timeoutMs: 15_000 })
      check(`the page still answers its read group after the refusals (${JSON.stringify(again)})`, again.ok)
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
