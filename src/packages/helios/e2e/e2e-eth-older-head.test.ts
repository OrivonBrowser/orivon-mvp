// The first beacon server says nothing and the second's newest finality update is old: what a `.eth` name points at is still read, proven
// by the light client at that block, and the package's card says how old it is. Past the limit it is refused, and the card says why. A
// recorded mainnet session answers (`eth-replay.ts`, beside the light client's tests), lent to the package's page with a clock set so that the block has the age wanted.
// The name's own site opens in the tab too.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { gatewayEnvOf, gatewayIdentity } from '../../../../test/support/ipfs-gateway-names.js'
import { evaluateRetrying, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { bytesOf, hexOf, openSite, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { CID } from 'multiformats/cid'
import { TEST_VALUE_NAME } from '../integration/test-seam.js'
import { RECORDING, attestedAt, loadRecording, recordedCall, recordedSite, saveRecording, startReplayServers } from '../integration/light-client/tests/eth-replay.js'
import type { ReplayServers } from '../integration/light-client/tests/eth-replay.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const RESOLVER = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'
const NAME = 'ricmoo.eth'
const LOAD_MS = 90_000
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

/** Starts the app with the block of the recording `ageMinutes` old, and hands it to `look`. */
async function run (phase: string, ageMinutes: number, look: (app: ElectronApplication, servers: ReplayServers) => Promise<void>): Promise<void> {
  await runPhase(phase, async () => {
    const recording = await loadRecording()
    // Recording asks the real servers for the present, so the clock stays where it is.
    const offset = RECORDING ? 0 : attestedAt(recording) + ageMinutes * 60_000 - Date.now()
    const servers = await startReplayServers(recording, offset, gatewayIdentity())
    let app: ElectronApplication | undefined
    try {
      const lent = JSON.stringify({ executionRpcs: [servers.rpc], lightBeacons: [servers.silent, servers.beacon], shippedCheckpointRoot: recording.root, shippedCheckpointAgeDays: 0, clockOffsetMs: Math.round(offset) })
      const running = await launchElectron({
        appPath: '.',
        args: [RESOLVER],
        env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ...gatewayEnvOf([servers.gatewayPort]), ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: lent }) }
      })
      app = running
      await waitFor(async () => await shellWindowCount(running) === 2)
      await waitForAddressBarStable(findChrome(running))
      await look(running, servers)
      if (RECORDING) await saveRecording(recording)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      servers.close()
    }
  })
}

const CARD = /reads names from a block (\d+) minutes old/

it('opens the name\'s site from that block', async () => {
  await run('eth-older-head-site', 5, async (app, servers) => {
    let text = ''
    let askedAt = 0
    const opened = await waitFor(async () => {
      if (Date.now() - askedAt > AGAIN_MS) {
        askedAt = Date.now()
        await clickAddressBarRetrying(findChrome(app), NAME)
      }
      const page = app.windows().find((w) => w.url().startsWith(`https://${NAME}`))
      text = page === undefined ? '' : await evaluateRetrying(page, () => `${document.title}\n${document.body.innerText}`).catch(() => '')
      return /ricmoo/i.test(text) && !/Cannot (verify|check)/.test(text)
    }, LOAD_MS)
    expect(opened, `${text.slice(0, 300)}; not held: ${servers.session.missing.join('; ')}`).toBe(true)
  })
}, 240_000)

it('proves what a name points at from a block five minutes old, and says so', async () => {
  await run('eth-older-head', 5, async (app, servers) => {
    const recording = await loadRecording()
    const { to, data } = recordedCall(recording)
    let site: AppServer | undefined
    try {
      const opened = await openSite(app, findChrome(app), 'older-head', [{ code: 'ETH_NET_0_1', groups: ['read'] }])
      site = opened.site
      let last: StepOutcome | undefined
      // A read asked for before the first sync may be refused; it is asked again.
      const read = await waitFor(async () => {
        // The page's side of the harness waits 30 s, less than a first sync may take.
        const run = await runCode(opened.site, opened.view, 'ETH_NET_0_1', [{ fn: 'call', args: [{ to, data: bytesOf(Buffer.from(data.slice(2), 'hex')) }] }], { groups: ['read'], words: true }).catch(() => undefined)
        last = run?.steps[0] ?? last
        return last?.ok === true
      }, LOAD_MS)
      expect(read, `${JSON.stringify(last)}; not held: ${servers.session.missing.join('; ')}`).toBe(true)
      // The content hash the name's resolver holds is the site the recording's gateway serves.
      expect(hexOf((last as { value: { data: unknown } }).value.data)).toContain(Buffer.from(CID.parse(recordedSite(recording)).bytes).toString('hex'))
      const minutes = Number(CARD.exec(await cardSays(app, CARD))?.[1])
      // Recorded at the present, the block is as old as finality left it.
      expect(minutes).toBeGreaterThanOrEqual(RECORDING ? 1 : 5)
      expect(minutes).toBeLessThanOrEqual(RECORDING ? 15 : 7)
    } finally {
      await site?.close()
    }
  })
}, 240_000)

it.skipIf(RECORDING)('refuses a block twenty minutes old, and says why', async () => {
  await run('eth-older-head-refused', 20, async (app) => {
    await clickAddressBarRetrying(findChrome(app), NAME)
    const card = await cardSays(app, /newest block is \d+ minutes old, more than 15/)
    expect(card).toMatch(/could not start: the servers' newest block is 2[01] minutes old, more than 15/)
    // Nothing of the name is shown from a block past the limit.
    const page = app.windows().find((w) => w.url().startsWith(`https://${NAME}`))
    const text = page === undefined ? '' : await evaluateRetrying(page, () => `${document.title}\n${document.body.innerText}`).catch(() => '')
    expect(text).toMatch(/Cannot (verify|check)|^\s*$/)
  })
}, 240_000)
