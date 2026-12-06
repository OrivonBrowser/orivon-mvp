// An app with many files: its first page imports many small modules, and large files sit beside them. After Allow the
// page is served live while the same app is downloaded to be pinned, so both read from the same sources. The page's
// files go first, the download still gets a share, and nothing is downloaded twice. Read from the gateway's own record
// of the blocks it was asked for, never from a clock.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { pageValue, pinPath, withDeclaredTree } from './first-visit-support.js'

const MODULES = Array.from({ length: 80 }, (_, i) => `m/m${String(i).padStart(3, '0')}.js`)
const LARGE = Array.from({ length: 4 }, (_, i) => `large${String(i)}.bin`)
const LARGE_BYTES = 6 * 1024 * 1024
/** The size the fixture gateway's importer cuts a file into. */
const BLOCK_BYTES = 262_144
/** How long the gateway holds each block back, as a distant one does: the reads then wait on its slots, not on the disk. */
const BLOCK_DELAY_MS = 250

const files = (large: Record<string, string>): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>Many files app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Many files app<script type="module" src="main.js"></script></body>',
  // The large files are named first, so the download reads them first: the worst case for the modules behind them.
  'main.js': `// ${LARGE.join(' ')}\n${MODULES.map((path) => `import './${path}'`).join('\n')}\ndocument.body.dataset.app = 'ready'\n`,
  ...Object.fromEntries(MODULES.map((path) => [path, `export default ${JSON.stringify(randomBytes(700).toString('hex'))}\n`])),
  ...large,
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'first.visit.page.ahead', name: 'Many files app', version: '1.0.0', entry: 'index.html', assets: ['main.js', ...MODULES, ...LARGE], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

/** The CIDs of the blocks that hold a file's bytes, as the gateway's importer makes them. */
async function leavesOf (contents: string): Promise<string[]> {
  const bytes = new TextEncoder().encode(contents)
  const leaves: string[] = []
  for (let at = 0; at < bytes.length; at += BLOCK_BYTES) leaves.push(CID.createV1(raw.code, await sha256.digest(bytes.subarray(at, at + BLOCK_BYTES))).toString())
  return leaves
}

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:first-visit-page-reads-ahead-of-the-download] serves the page\'s many modules ahead of the download of the large files beside them, which still finishes and asks for nothing twice', async () => {
  await runPhase('first-visit-page-ahead', async (check) => {
    const large = Object.fromEntries(LARGE.map((path) => [path, randomBytes(LARGE_BYTES / 2).toString('hex')]))
    const largeBlocks = (await Promise.all(Object.values(large).map(leavesOf))).flat()
    const gateway = await startFixtureGateway({ many: await withDeclaredTree(files(large)) }, { blockDelayMs: BLOCK_DELAY_MS })
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_IPFS_GATEWAYS: gateway.url }
      })
      const running = app
      await stubNativeDialogs(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      const root = gateway.roots['many']!
      const origin = `https://${root}.ipfs.orivon`
      /** How often the gateway has been asked for each of the large files' blocks, in the order of `largeBlocks`. */
      const timesAsked = (): number[] => largeBlocks.map((cid) => gateway.requests.filter((request) => request.split('?')[0] === `/ipfs/${cid}`).length)

      await clickAddressBarRetrying(chrome, `ipfs://${root}`)
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Grant all')

      const ready = await waitFor(async () => await pageValue(running, `${origin}/`, 'typeof process !== "undefined" && document.body?.dataset.app === "ready"') === true, 90_000)
      const waiting = timesAsked().filter((times) => times === 0).length
      check('the app\'s page ran with every module', ready)
      check(`the page was ready while more than a third of the large files' blocks were still not asked for (${String(waiting)} of ${String(largeBlocks.length)})`, ready && waiting > largeBlocks.length / 3)

      check('the whole app is downloaded and pinned', await waitFor(() => existsSync(pinPath(userData, origin)), 120_000))
      const times = timesAsked()
      check(`each block of the large files was asked for once (${String(times.filter((n) => n !== 1).length)} were not)`, times.every((n) => n === 1))
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
