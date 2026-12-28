// A site opened by an `ipns://` key, or by a name that leads to one, holds the broad grant given in its first question for good: the reader that checked the key's signature and every block
// stands behind each page of it, so no load that follows raises a second question about its server: not the one that replaces the page, not a further one, not one after a restart, and not
// one after the grant was taken back and given again from the key's switch.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { rm } from 'node:fs/promises'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, launchElectron } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { profileOf } from './app-update-support.js'
import { pageAt, savedGrants, withDeclaredTree } from './first-visit-support.js'
import type { PageFacts } from './first-visit-support.js'
import { heldQuestion, onHoldingPage, tracing } from './reask-support.js'

const TITLE = 'Keyed app'
/** The name whose record is the key of the same files: a site of its own, with grants of its own. */
const NAME = 'keyed.eth'
/** How long a second question is waited for: longer than the 11 s after which a held page raises it on a slow network. */
const NO_QUESTION_MS = 15_000

const files = {
  'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${TITLE}<script src="app.js"></script></body>`,
  'app.js': 'document.body.dataset.app = "ran"',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'first.visit.keyed', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { id: {} } })
}

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + NO_QUESTION_MS * 8 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:first-visit-grant-on-an-unchecked-key-is-asked-once] a broad grant given in the first question of an ipns:// key, or of a name that leads to one, is not asked about again by the loads that follow, nor is one given again outside a question', async () => {
  await runPhase('first-visit-unchecked-key', async (record) => {
    const check = tracing(record)
    const gateway = await startNamedGateway({ site: await withDeclaredTree(files) }, { ipnsKeys: ['site'] })
    const key = gateway.keys['site'] as string
    const host = `${key}.ipns.orivon`
    const origin = `https://${host}`
    let app: ElectronApplication | undefined
    let profile: string | undefined

    const launch = async (reuse?: string): Promise<{ running: ElectronApplication, chrome: Page }> => {
      const running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuse === undefined ? {} : { reuseProfile: reuse }),
        // The app stays served as it loads and is not read from a pin, so each load is one the hold decides.
        env: { ...ipfsGatewayEnv(gateway), ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [NAME]: `ipns://${key}` }), ORIVON_TEST_DOH: `${gateway.url}/dns-query`, ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      app = running
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      await stubNativeDialogs(running)
      return { running, chrome }
    }
    const runsAsApp = async (running: ElectronApplication, at = origin): Promise<PageFacts | null> => {
      let facts = null as PageFacts | null
      await waitFor(async () => { facts = await pageAt(running, `${at}/`); return facts?.ran === 'ran' && facts.hasProcess }, 60_000)
      return facts
    }
    /** The first visit of the site typed as `address`: its question answered with Grant all, no second one, and the app on screen; then a further load that asks nothing. */
    const letIn = async ({ running, chrome }: { running: ElectronApplication, chrome: Page }, address: string, shownHost: string): Promise<void> => {
      const at = `https://${shownHost}`
      await clickAddressBarRetrying(chrome, address)
      check(`${address.slice(0, 12)}: the page is on screen, as the website it is, while the person is asked`, (await waitForTab(chrome, { title: TITLE }, 60_000)).ok)
      await waitQuestion(running, 60_000)
      await answerQuestion(running, 'Grant all')
      check('the broad grant is saved', await waitFor(() => savedGrants(profile as string, at).includes('id'), 20_000))
      check('no second question opens', await heldQuestion(running, shownHost, NO_QUESTION_MS) === undefined)
      const entered = await runsAsApp(running, at)
      check(`the page is drawn again as the app (${JSON.stringify(entered)})`, entered?.ran === 'ran' && entered.hasProcess)
      await clickAddressBarRetrying(chrome, address)
      check('a further load asks nothing', await heldQuestion(running, shownHost, NO_QUESTION_MS) === undefined && await questionGone(running))
      check('and shows the app', (await runsAsApp(running, at))?.hasProcess === true)
    }

    try {
      const first = await launch()
      profile = profileOf(first.running)
      await letIn(first, `ipns://${key}`, host)
      await letIn(first, NAME, NAME)
      expect(await noNativeDialogs(first.running)).toEqual([])
      app = undefined
      await closeElectronApp(first.running, APP_CLOSE_RACE_MS, { keepProfile: true })

      const second = await launch(profile)
      await clickAddressBarRetrying(second.chrome, `ipns://${key}`)
      check('the first load after a restart asks nothing', await heldQuestion(second.running, host, NO_QUESTION_MS) === undefined && await questionGone(second.running))
      check('and shows the app', (await runsAsApp(second.running))?.hasProcess === true)
      await clickAddressBarRetrying(second.chrome, NAME)
      check('nor does the first load of the name', await heldQuestion(second.running, NAME, NO_QUESTION_MS) === undefined && await questionGone(second.running))
      check('which shows the app too', (await runsAsApp(second.running, `https://${NAME}`))?.hasProcess === true)
      await clickAddressBarRetrying(second.chrome, `ipns://${key}`)
      check('and the key is back on screen', (await runsAsApp(second.running))?.hasProcess === true)

      // Taken back and given again from the key's switch, which is no question about the page: the confirmation ended with the grant.
      const popupOf = (): Page | undefined => second.running.windows().find((page) => page.url().includes('/site-info/') && !page.isClosed())
      await second.chrome.click('#site-permissions-btn')
      check('the key popup opens', await waitFor(() => popupOf() !== undefined, 10_000))
      const popup = popupOf() as Page
      const moveSwitch = async (from: 'true' | 'false'): Promise<void> => {
        await popup.click(`.row-list .row .switch[aria-checked="${from}"]`)
        await popup.click('.btn-primary:text-is("Confirm")')
      }
      await moveSwitch('true')
      check('the grant is taken back', await waitFor(() => !savedGrants(profile as string, origin).includes('id'), 20_000))
      await moveSwitch('false')
      check('and given again', await waitFor(() => savedGrants(profile as string, origin).includes('id'), 20_000))
      await clickAddressBarRetrying(second.chrome, `ipns://${key}`)
      check('the next load asks nothing about it', await heldQuestion(second.running, host, NO_QUESTION_MS) === undefined && !(await onHoldingPage(second.chrome)))
      check('and shows the app', (await runsAsApp(second.running))?.hasProcess === true)
      expect(await noNativeDialogs(second.running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
      if (profile !== undefined) await rm(profile, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
