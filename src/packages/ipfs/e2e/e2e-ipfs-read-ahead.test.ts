// A site of 40 small files read from a node that takes 150 ms for each block: the reader reads what the document and its files name before the page asks, and the node is asked for each block once, whoever asks for the file
// first. The load time is printed, never asserted: it is the machine's.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { everyDeclaredNameEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 6 + APP_CLOSE_RACE_MS + 120_000
const BLOCK_DELAY_MS = 150

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** A one pixel picture, each file's own bytes: a decoder ignores what follows the picture's end. */
const picture = (name: string): Uint8Array => Buffer.concat([PIXEL, Buffer.from(name)])

const upTo = (count: number): number[] => Array.from({ length: count }, (_, at) => at)

const FILES: Record<string, string | Uint8Array> = {
  'index.html': `<!doctype html><meta charset="utf-8"><title>forty files</title>
${upTo(4).map((at) => `<link rel="stylesheet" href="css/s${String(at)}.css">`).join('')}
${upTo(10).map((at) => `<script type="module" src="js/m${String(at)}.js"></script>`).join('')}
<body>${upTo(15).map((at) => `<img src="img/p${String(at)}.png">`).join('')}
<script>addEventListener('load', () => { document.body.dataset.whole = String((window.ran ?? 0) === 10 && [...document.images].every((picture) => picture.naturalWidth === 1) && getComputedStyle(document.body).borderTopWidth === '3px') })</script></body>`,
  ...Object.fromEntries(upTo(4).map((at) => [`css/s${String(at)}.css`, `body { background-image: url(../img/bg${String(at)}.png); border-top: ${String(at)}px solid }`])),
  ...Object.fromEntries(upTo(4).map((at) => [`img/bg${String(at)}.png`, picture(`bg${String(at)}`)])),
  ...Object.fromEntries(upTo(10).map((at) => [`js/m${String(at)}.js`, `import { n } from './d${String(at)}.js'\nwindow.ran = (window.ran ?? 0) + n\n`])),
  ...Object.fromEntries(upTo(10).map((at) => [`js/d${String(at)}.js`, `export const n = 1 // ${String(at)}\n`])),
  ...Object.fromEntries(upTo(15).map((at) => [`img/p${String(at)}.png`, picture(`p${String(at)}`)]))
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[ipfs-read-ahead] loads a site of many files whole, asking the node for each block once', async () => {
  await runPhase('ipfs-read-ahead', async (check) => {
    const node = await startNamedGateway({ site: FILES }, { blockDelayMs: BLOCK_DELAY_MS })
    const service = await startNamedGateway({})
    const site = node.roots['site']!
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: {
          ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
          ...everyDeclaredNameEnv(service),
          ORIVON_TEST_DOH: `${service.url}/dns-query`,
          ORIVON_TEST_IPFS_NODE: node.url
        }
      })
      const running = app
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      await clickAddressBarRetrying(chrome, `ipfs://${site}/`)
      const shown = await waitForTab(chrome, { address: `ipfs://${site}/`, title: 'forty files' }, 60_000)
      check(`the site loads (${JSON.stringify(shown.info)})`, shown.ok)
      const view = findViewShowing(running, chrome, `https://${site}.ipfs.orivon/`)
      if (view === undefined) throw new Error('no view shows the served origin')
      let state: { whole: string | null, ms: number } = { whole: null, ms: 0 }
      await waitFor(async () => {
        state = await evaluateRetrying(view, () => ({ whole: document.body.dataset['whole'] ?? null, ms: Math.round((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).loadEventEnd) }))
        return state.whole !== null && state.ms > 0
      }, 60_000)
      console.log(`[ipfs-read-ahead] ${String(Object.keys(FILES).length)} files at ${String(BLOCK_DELAY_MS)} ms a block: the load event ended ${String(state.ms)} ms after the navigation began`)
      check(`the page is whole (${String(state.whole)})`, state.whole === 'true')

      const blocks = node.requests.filter((request) => request.startsWith('/ipfs/'))
      const distinct = new Set(blocks)
      check(`every file was asked of the node (${String(distinct.size)} blocks)`, distinct.size >= Object.keys(FILES).length)
      check(`and each block once (${String(blocks.length - distinct.size)} asked again)`, blocks.length === distinct.size)
      expect(state.whole).toBe('true')
      expect(blocks.length).toBe(distinct.size)
      expect(service.requests).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      await service.close()
    }
  })
}, TEST_TIMEOUT_MS)
