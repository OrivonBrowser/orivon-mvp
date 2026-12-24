// The first beacon server says nothing and the second's newest finality update is old: a `.eth` name still opens, proven
// by the light client at that block, and the package's card says how old it is. Past the limit it is refused, and the card says why. A
// recorded mainnet session answers (`eth-replay.ts`, beside the light client's tests), lent to the package's page with a clock set so that the block has the age wanted.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { TEST_VALUE_NAME } from '../integration/test-seam.js'
import { RECORDING, attestedAt, loadRecording, saveRecording, startReplayServers } from '../integration/light-client/tests/eth-replay.js'
import type { ReplayServers } from '../integration/light-client/tests/eth-replay.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const RESOLVER = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'
const NAME = 'ricmoo.eth'
const LOAD_MS = 120_000
/** A page asked for before the first sync says so; it is asked again this often. */
const AGAIN_MS = 15_000

/** What the package's card in the Available networks popup says, once it matches; the popup is opened again when something closed it. */
async function cardSays (app: ElectronApplication, expected: RegExp): Promise<string> {
  let text = ''
  await waitFor(async () => {
    const popup = app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())
    if (popup === undefined) {
      await findChrome(app).click('#networks-btn').catch(() => {})
      return false
    }
    text = await popup.evaluate(() => document.querySelector('.integration-card[data-id^="https://helios.orivon.eth#"] .card-state')?.textContent ?? '').catch(() => '')
    return expected.test(text)
  }, 60_000)
  return text
}

/** Opens `NAME` with the block of the recording `ageMinutes` old, and hands the running app to `look`. */
async function run (phase: string, ageMinutes: number, look: (app: ElectronApplication, servers: ReplayServers) => Promise<void>): Promise<void> {
  await runPhase(phase, async () => {
    const recording = await loadRecording()
    // Recording asks the real servers for the present, so the clock stays where it is.
    const offset = RECORDING ? 0 : attestedAt(recording) + ageMinutes * 60_000 - Date.now()
    const servers = await startReplayServers(recording, offset)
    let app: ElectronApplication | undefined
    try {
      const lent = JSON.stringify({ executionRpcs: [servers.rpc], lightBeacons: [servers.silent, servers.beacon], shippedCheckpointRoot: recording.root, shippedCheckpointAgeDays: 0, clockOffsetMs: Math.round(offset) })
      const running = await launchElectron({
        appPath: '.',
        args: [RESOLVER],
        env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_IPFS_GATEWAYS: servers.gateway, ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: lent }) }
      })
      app = running
      await waitFor(async () => await shellWindowCount(running) === 2)
      await waitForAddressBarStable(findChrome(running))
      await clickAddressBarRetrying(findChrome(running), NAME)
      await look(running, servers)
      if (RECORDING) await saveRecording(recording)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      servers.close()
    }
  })
}

it('opens a name from a block five minutes old, and says so', async () => {
  await run('eth-older-head', 5, async (app, servers) => {
    let text = ''
    let askedAt = Date.now()
    await waitFor(async () => {
      const page = app.windows().find((w) => w.url().startsWith(`https://${NAME}`))
      text = page === undefined ? '' : await evaluateRetrying(page, () => `${document.title}\n${document.body.innerText}`).catch(() => '')
      const opened = /ricmoo/i.test(text) && !/Cannot (verify|check)/.test(text)
      if (!opened && Date.now() - askedAt > AGAIN_MS) {
        askedAt = Date.now()
        await clickAddressBarRetrying(findChrome(app), NAME)
      }
      return opened
    }, LOAD_MS)
    expect(text, `not asked and not held: ${servers.session.missing.join('; ')}`).toMatch(/ricmoo/i)
    expect(text).not.toMatch(/Cannot (verify|check)/)
    const card = await cardSays(app, /reads names from a block \d+ minutes? old/)
    expect(card).toMatch(RECORDING ? /./ : /reads names from a block [567] minutes old/)
  })
}, 240_000)

it.skipIf(RECORDING)('refuses a block twenty minutes old, and says why', async () => {
  await run('eth-older-head-refused', 20, async (app) => {
    const card = await cardSays(app, /newest block is \d+ minutes old, more than 15/)
    expect(card).toMatch(/could not start: the servers' newest block is 2[01] minutes old, more than 15/)
    // Nothing of the name is shown from a block past the limit.
    const page = app.windows().find((w) => w.url().startsWith(`https://${NAME}`))
    const text = page === undefined ? '' : await evaluateRetrying(page, () => `${document.title}\n${document.body.innerText}`).catch(() => '')
    expect(text).toMatch(/Cannot (verify|check)|^\s*$/)
  })
}, 240_000)
