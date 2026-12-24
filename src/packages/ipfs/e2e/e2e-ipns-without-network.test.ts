// A site opened by its `ipns://` key opens again when nobody can be asked where the key points, by the signed record this device saw last, and only while that record itself holds: an app served as it
// loads and an ordinary website alike. A record that has ended, and a load no source answers, end on the browser's own page with the reason and Try again, never on a server that sent nothing.
// A stand-in is the IPFS node: between two launches on one profile it is replaced by one that holds the same blocks and no record, which is the node of a computer with no network.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipns-without-network.test.ts
import { rm } from 'node:fs/promises'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import type { PageFacts } from '../../../../test/web3/first-visit-support.js'
import { pageAt, withDeclaredTree } from '../../../../test/web3/first-visit-support.js'

const APP_FILES = {
  'index.html': '<!doctype html><meta charset="utf-8"><title>Kept app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Kept app<script src="app.js"></script></body>',
  'app.js': 'document.body.dataset.app = "ran"',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'without.network.app', name: 'Kept app', version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
}
const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
/** How long the record that ends holds: long enough for the first launch to open the site, and over before the second. */
const ENDING_MS = 25_000
/** What a person waits at most for a site whose files are all here. */
const DRAWN_WITHIN_MS = 10_000
/** The browser gives a mount this long in all, and the page that says it failed follows at once. */
const FAILED_WITHIN_MS = 60_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 3 + FAILED_WITHIN_MS + 180_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The words the tab at `origin` shows, or '' while there is none. */
const wordsAt = async (app: ElectronApplication, origin: string): Promise<string> => await app.evaluate(async ({ webContents }, wanted) => {
  const shown = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL().startsWith(`${wanted}/`))
  return shown === undefined ? '' : String(await shown.executeJavaScript('document.body?.innerText ?? ""').catch(() => ''))
}, origin)

it('[app:ipns-opens-without-network] opens a site by its key with nobody to ask, says when its record has ended, and shows the browser\'s page when no source answers', async () => {
  await runPhase('ipns-without-network', async (check) => {
    const files = { kept: await withDeclaredTree(APP_FILES), plain: page('Kept page'), ended: page('Ended page') }
    const online = await startNamedGateway(files, { ipnsKeys: ['kept', 'plain', 'ended'] })
    const noRecords = await startNamedGateway(files)
    const silent = await startNamedGateway(files, { hang: true })
    const originOf = (site: keyof typeof files): string => `https://${String(online.keys[site])}.ipns.orivon`
    const addressOf = (site: keyof typeof files): string => `ipns://${String(online.keys[site])}`
    let app: ElectronApplication | undefined
    let profile: string | undefined

    const launch = async (node: typeof online): Promise<{ running: ElectronApplication, chrome: Page }> => {
      const running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(profile === undefined ? {} : { reuseProfile: profile }),
        // The app stays served as it loads and is not read from a pin; no public gateway answers.
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(), ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      app = running
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      await stubNativeDialogs(running)
      return { running, chrome }
    }
    const close = async (running: ElectronApplication): Promise<void> => {
      app = undefined
      await closeElectronApp(running, APP_CLOSE_RACE_MS, { keepProfile: true })
    }
    const runsAsApp = async (running: ElectronApplication, withinMs: number): Promise<PageFacts | null> => {
      let facts = null as PageFacts | null
      await waitFor(async () => { facts = await pageAt(running, `${originOf('kept')}/`); return facts?.ran === 'ran' && facts.hasProcess }, withinMs)
      return facts
    }

    try {
      const first = await launch(online)
      profile = await first.running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await clickAddressBarRetrying(first.chrome, addressOf('kept'))
      await waitQuestion(first.running, 60_000)
      await answerQuestion(first.running, 'Grant all')
      const entered = await runsAsApp(first.running, 60_000)
      check(`the app was let in while there was a network (${JSON.stringify(entered)})`, entered?.ran === 'ran' && entered.hasProcess)
      await clickAddressBarRetrying(first.chrome, addressOf('plain'))
      check('and the website opened', (await waitForTab(first.chrome, { title: 'Kept page' }, 60_000)).ok)
      await online.republish('ended', 'ended', ENDING_MS)
      const endsAt = Date.now() + ENDING_MS
      await clickAddressBarRetrying(first.chrome, addressOf('ended'))
      check('and the one whose record is about to end', (await waitForTab(first.chrome, { title: 'Ended page' }, 20_000)).ok)
      await close(first.running)

      const second = await launch(noRecords)
      await clickAddressBarRetrying(second.chrome, addressOf('kept'))
      const again = await runsAsApp(second.running, DRAWN_WITHIN_MS)
      check(`the app is drawn again with nobody to ask (${JSON.stringify(again ?? await wordsAt(second.running, originOf('kept')))})`, again?.ran === 'ran' && again.hasProcess)
      check('the node was asked for a newer record first', noRecords.requests.includes(`/ipns/${String(online.keys['kept'])}?format=ipns-record`))
      await clickAddressBarRetrying(second.chrome, addressOf('plain'))
      const plain = await waitForTab(second.chrome, { title: 'Kept page' }, DRAWN_WITHIN_MS)
      check(`and so is the website (${JSON.stringify(plain.info)})`, plain.ok)

      await waitFor(() => Date.now() > endsAt, ENDING_MS)
      await clickAddressBarRetrying(second.chrome, addressOf('ended'))
      let words = ''
      await waitFor(async () => { words = await wordsAt(second.running, originOf('ended')); return words.includes('Try again') }, DRAWN_WITHIN_MS)
      check(`a record that has ended opens nothing, and the page says so (${JSON.stringify(words)})`, /record of this address ended on \d{4}-\d\d-\d\d/.test(words) && words.includes('Try again') && !words.includes('Ended page'))
      await close(second.running)

      const third = await launch(silent)
      await clickAddressBarRetrying(third.chrome, addressOf('kept'))
      let failed = ''
      await waitFor(async () => { failed = await wordsAt(third.running, originOf('kept')); return failed.includes('Try again') }, FAILED_WITHIN_MS)
      check(`an app no source answers for ends on the browser's page, with Try again (${JSON.stringify(failed)})`, failed.includes('Cannot check this site right now') && failed.includes('Try again'))
      expect(failed).toContain('Try again')
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const server of [online, noRecords, silent]) await server.close()
      if (profile !== undefined) await rm(profile, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
