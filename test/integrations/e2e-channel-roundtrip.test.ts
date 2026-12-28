// What one request and its reply cost between the browser and the page of a hosted integration, measured where the channel is built:
// the sealed host's isolated world, a MessageChannelMain, the main world beneath a contextBridge. The page node of
// test/apps/integrations/node-pages/eth/ answers chainId, a thousand times one after another, straight to the host's channel and
// again through the router; none is dropped, none is answered wrongly, and the median and the 95th percentile are printed for the
// record. The bound is a sanity bound for a busy machine, not a budget.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-channel-roundtrip.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { ETH, launchNode, percentiles } from './channel-support.js'

const ROUND_TRIPS = 1000
const WARM_UP = 30
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
const SANITY_P95_MS = 100
const CHAIN_ID = 1

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ASK = { code: ETH, fn: 'chainId', args: [], timeoutMs: 10_000 } as const

it('a thousand requests and replies cross the channel with none dropped, and the cost of a hop is recorded', async () => {
  await runPhase('channel-roundtrip', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[channel-roundtrip] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchNode()
    try {
      const first = await run.routed({ code: ETH, fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`the first call waits for the page to provide its code and is answered (${JSON.stringify(first)})`, first.ok && first.value === CHAIN_ID)
      for (let index = 0; index < WARM_UP; index++) await run.viaChannel({ code: ETH, fn: 'chainId', args: [] })

      const direct = await run.roundTrips(ASK, ROUND_TRIPS, 'channel')
      const directCost = percentiles(direct.durations)
      console.log(`[channel-roundtrip] channel: n=${String(direct.durations.length)} median=${directCost.median.toFixed(2)}ms p95=${directCost.p95.toFixed(2)}ms`)
      check(`${String(ROUND_TRIPS)} requests to the host's channel are all answered (${direct.failures.length} failed: ${[...new Set(direct.failures)].join()})`, direct.durations.length === ROUND_TRIPS && direct.failures.length === 0)
      check(`the 95th percentile of a hop stays under ${String(SANITY_P95_MS)} ms`, directCost.p95 < SANITY_P95_MS, `median ${directCost.median.toFixed(2)} ms, p95 ${directCost.p95.toFixed(2)} ms`)

      const routed = await run.roundTrips(ASK, ROUND_TRIPS, 'router')
      const routedCost = percentiles(routed.durations)
      console.log(`[channel-roundtrip] router: n=${String(routed.durations.length)} median=${routedCost.median.toFixed(2)}ms p95=${routedCost.p95.toFixed(2)}ms`)
      check(`${String(ROUND_TRIPS)} calls through the router are all answered (${routed.failures.length} failed: ${[...new Set(routed.failures)].join()})`, routed.durations.length === ROUND_TRIPS && routed.failures.length === 0)
      check(`the 95th percentile through the router stays under ${String(SANITY_P95_MS)} ms`, routedCost.p95 < SANITY_P95_MS, `median ${routedCost.median.toFixed(2)} ms, p95 ${routedCost.p95.toFixed(2)} ms`)

      const after = await run.viaChannel(ASK)
      check('and the host still answers right after the run', after.ok && after.value === CHAIN_ID)
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)
