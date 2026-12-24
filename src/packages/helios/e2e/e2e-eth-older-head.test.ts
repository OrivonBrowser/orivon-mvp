// The first beacon server says nothing and the second's newest finality update is old: a `.eth` name still opens, proven
// by the light client at that block, and Settings says how old it is. Past the limit it is refused, and says why. A
// recorded mainnet session answers (`eth-replay.ts`, beside the light client's tests), with the clock set so that the block has the age wanted.
import { afterAll, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { RECORDING, attestedAt, loadRecording, saveRecording, startReplayServers } from '../../src/protocols/verifier-host/light-client/tests/eth-replay.js'
import type { ReplayServers } from '../../src/protocols/verifier-host/light-client/tests/eth-replay.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const RESOLVER = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'
const NAME = 'ricmoo.eth'
const LOAD_MS = 120_000
/** A page asked for before the first sync says so; it is asked again this often. */
const AGAIN_MS = 15_000

async function settingsRow (app: ElectronApplication, expected: RegExp): Promise<string> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
  let settings: Page | undefined
  await waitFor(() => { settings = app.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
  let text = ''
  await waitFor(async () => { text = (await settings?.locator('body').innerText().catch(() => '')) ?? ''; return expected.test(text) }, 45_000)
  return expected.exec(text)?.[0] ?? text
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
      app = await launchElectron({
        appPath: '.',
        args: [RESOLVER],
        env: {
          ORIVON_ETH_LIGHT_CLIENT: 'on',
          ORIVON_TEST_ETH_FIXTURES: '{}',
          ORIVON_TEST_IPFS_GATEWAYS: servers.gateway,
          ORIVON_TEST_ETH_RPCS: servers.rpc,
          ORIVON_TEST_LIGHT_BEACONS: `${servers.silent},${servers.beacon}`,
          ORIVON_TEST_CLOCK_OFFSET_MS: String(Math.round(offset))
        },
        seedProfile: async (dir: string) => {
          await mkdir(join(dir, 'verifier'), { recursive: true })
          await writeFile(join(dir, 'verifier', 'checkpoint.json'), JSON.stringify({ root: recording.root, timestamp: Math.floor(Date.now() / 1000) - 3600 }))
        }
      })
      await waitFor(() => app?.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      await chrome.click('#address')
      await chrome.fill('#address', NAME)
      await chrome.press('#address', 'Enter')
      await look(app, servers)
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
        const chrome = findChrome(app)
        await chrome.click('#address')
        await chrome.fill('#address', `https://${NAME}/`)
        await chrome.press('#address', 'Enter')
      }
      return opened
    }, LOAD_MS)
    expect(text, `not asked and not held: ${servers.session.missing.join('; ')}`).toMatch(/ricmoo/i)
    expect(text).not.toMatch(/Cannot (verify|check)/)
    const row = await settingsRow(app, /names are read from a block \d+ minutes? old/)
    expect(row).toMatch(RECORDING ? /./ : /block [56] minutes old/)
  })
}, 240_000)

it.skipIf(RECORDING)('refuses a block twenty minutes old, and says why', async () => {
  await run('eth-older-head-refused', 20, async (app) => {
    const row = await settingsRow(app, /newest block the others give is \d+ minutes old, more than the 15[^.]*/)
    expect(row).toMatch(/is 2[01] minutes old/)
  })
}, 240_000)
