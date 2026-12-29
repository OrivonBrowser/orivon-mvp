// A name opened before has its content asked for while the browser, started again on the same profile, still waits for the name's proof: the source hears of it long before the
// proof could answer, and the page opens once it has. A file another site's page asks for starts no such read, so it tells that page nothing of where the person has been.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'

const TITLE = 'early walk fixture'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>here</body>` }
const URL_ASKED = 'https://early.eth/'
/** How long the second launch's proof takes, and how much sooner than it the source must hear of the content. */
const PROOF_MS = 12_000
const ASKED_WITHIN_MS = PROOF_MS - 4_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 2 + PROOF_MS * 6 + 90_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function title (app: ElectronApplication): Promise<string | undefined> {
  return await app.evaluate(({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === url)
    return wc === undefined || wc.isLoading() ? undefined : wc.getTitle()
  }, URL_ASKED).catch(() => undefined)
}

it('a name opened before is asked for before its proof answers, after a restart', async () => {
  await runPhase('eth-early-walk', async (check) => {
    const gateway = await startNamedGateway({ site: SITE })
    const root = gateway.roots['site']!
    const launch = async (delayMs: number, reuseProfile?: string): Promise<ElectronApplication> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuseProfile === undefined ? {} : { reuseProfile }),
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'early.eth': { contenthash: `ipfs://${root}`, delayMs: String(delayMs) } }), ...ipfsGatewayEnv(gateway) }
      })
      await waitFor(() => app.windows().length >= 2)
      await waitForAddressBarStable(findChrome(app))
      return app
    }
    let app: ElectronApplication | undefined
    try {
      app = await launch(0)
      await clickAddressBarRetrying(findChrome(app), URL_ASKED)
      check('the name opens the first time', await waitFor(async () => await title(app!) === TITLE, 60_000), String(await title(app)))
      const profile = await app.evaluate(({ app: main }) => main.getPath('userData'))
      await closeElectron(app, { keepProfile: true })
      app = undefined
      const seen = gateway.requests.length
      app = await launch(PROOF_MS, profile)
      const asked = (): number => gateway.requests.slice(seen).length
      const started = Date.now()
      await clickAddressBarRetrying(findChrome(app), URL_ASKED)
      const early = await waitFor(() => asked() > 0, ASKED_WITHIN_MS)
      check('the content is asked for while the proof is still out', early, `${String(Date.now() - started)} ms, ${String(await title(app))}, ${gateway.requests.slice(seen).join(' ')}`)
      check('the page is not shown before its proof', await title(app) !== TITLE)
      check('and opens once the proof answers', await waitFor(async () => await title(app!) === TITLE, 60_000), String(await title(app)))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a file of a name opened before, asked for by another site, reads nothing ahead of its proof', async () => {
  await runPhase('eth-early-walk-other-site', async (check) => {
    const ASKER_URL = 'https://asker.eth/'
    const gateway = await startNamedGateway({ site: SITE, asker: { 'index.html': `<!doctype html><title>asker</title><img src="${URL_ASKED}index.html">` } })
    const root = gateway.roots['site']!
    const launch = async (delayMs: number, reuseProfile?: string): Promise<ElectronApplication> => {
      const app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        ...(reuseProfile === undefined ? {} : { reuseProfile }),
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'early.eth': { contenthash: `ipfs://${root}`, delayMs: String(delayMs) }, 'asker.eth': { contenthash: `ipfs://${gateway.roots['asker']!}` } }), ...ipfsGatewayEnv(gateway) }
      })
      await waitFor(() => app.windows().length >= 2)
      await waitForAddressBarStable(findChrome(app))
      return app
    }
    let app: ElectronApplication | undefined
    try {
      app = await launch(0)
      await clickAddressBarRetrying(findChrome(app), URL_ASKED)
      check('the name opens the first time', await waitFor(async () => await title(app!) === TITLE, 60_000), String(await title(app)))
      const profile = await app.evaluate(({ app: main }) => main.getPath('userData'))
      await closeElectron(app, { keepProfile: true })
      app = undefined
      app = await launch(PROOF_MS, profile)
      // Opened by the person first, so that the other site's request waits for nothing but its own mount's proof.
      await clickAddressBarRetrying(findChrome(app), URL_ASKED)
      check('the name opens again', await waitFor(async () => await title(app!) === TITLE, 90_000), String(await title(app)))
      const seen = gateway.requests.length
      const ofSite = (): string[] => gateway.requests.slice(seen).filter((path) => path.includes(root))
      await clickAddressBarRetrying(findChrome(app), ASKER_URL)
      check('the other site is up', await waitFor(() => gateway.requests.slice(seen).some((path) => path.includes(gateway.roots['asker']!)), 60_000))
      check('nothing of the visited name is asked for while its proof is out', !await waitFor(() => ofSite().length > 0, ASKED_WITHIN_MS), ofSite().join(' '))
      check('and it is once the proof answers', await waitFor(() => ofSite().length > 0, 60_000))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
