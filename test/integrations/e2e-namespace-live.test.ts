// A name resolver for a namespace the browser mapped at launch (here .fixturens, which a test build is asked to map as the release's
// known list maps .orv) works the moment it is installed, switched and removed, with no restart: the install asks for none, a name
// under the namespace is answered "Nothing here" while no resolver is on, opens from what the resolver named while it is on, and
// is answered "Nothing here" again when the resolver is switched off or removed. The mapping stays the whole run, so the name
// never goes to DNS in between.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-live.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { FIXTURE_NAMESPACE, fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const ROW = `${ORIGIN}#fixturens`
const NAME = 'site.fixturens'
const PAGE_TITLE = 'live namespaces fixture'
const PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>opened from a resolver installed while the browser ran</body>` }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, restartFor?: readonly string[] }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

/** The content identifier the fixture gateway gives `PAGE`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: PAGE }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** The addresses Chromium's host resolver gives `name` in the default session: the mapping the launch rules made, or none. */
async function addressesOf (app: ElectronApplication, name: string): Promise<string[]> {
  return await app.evaluate(async ({ session }, host) => {
    try {
      return (await session.defaultSession.resolveHost(host as string)).endpoints.map((endpoint) => endpoint.address)
    } catch {
      return []
    }
  }, name)
}

/** Switches the resolver's row on or off as the person's own switch does; true when the registry took it. */
async function switchRow (app: ElectronApplication, state: 'on' | 'off'): Promise<boolean> {
  return await app.evaluate((_, [wanted, id, key]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOn: (id: string, key: string) => boolean, switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('the integrations test hook is not in this build')
    return wanted === 'on' ? hook.switchOn(id as string, key as string) : hook.switchOff(id as string, key as string)
  }, [state, ROW, FIXTURE_NAMESPACE])
}

it('[app:integration-namespace-live] a resolver for a namespace the browser mapped at launch is installed, switched off and on, and removed with no restart, and its names answer at once each time', async () => {
  await runPhase('namespace-live', async (check) => {
    const cid = await pageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({ names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    try {
      check('the rig serves the page at the identifier the resolver names', rig.gateway.roots['page'] === cid)
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, env: { ORIVON_TEST_KNOWN_NAMESPACES: FIXTURE_NAMESPACE } })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const shownText = async (): Promise<string> => {
        const [view] = tabViews(app, chrome)
        return view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      }
      const opensAs = async (title: string, address: string): Promise<boolean> => {
        await clickAddressBarRetrying(chrome, address)
        const shown = await waitForTab(chrome, { title }, 60_000)
        if (!shown.ok) console.warn(`[namespace-live] expected ${title}: ${JSON.stringify(shown.info)}`)
        return shown.ok
      }

      // Before any resolver is installed the namespace is already the verifier's: it answers, and nothing goes to DNS.
      check(`the launch mapped the namespace to this computer with no resolver installed (${JSON.stringify(await addressesOf(app, NAME))})`, (await addressesOf(app, NAME)).join() === '127.0.0.1')
      check('a name under it is answered "Nothing here" by the verifier', await opensAs('Nothing here', `https://${NAME}/`))
      check(`its page names the name and says no resolver is on for the namespace (${(await shownText()).slice(0, 200)})`, (await shownText()).includes(`No name resolver is on for ${FIXTURE_NAMESPACE} names, so ${NAME} cannot be looked up.`))

      // The install adds the row and asks for no restart: the namespace was mapped.
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app)).outcomes.length === 1, 90_000)).toBe(true)
      const added = (await hookState(app)).outcomes[0]!
      check(`the resolver is added (${JSON.stringify(added)})`, added.outcome === 'installed')
      check(`and no restart is named for its namespace (${JSON.stringify(added.restartFor)})`, (added.restartFor ?? []).length === 0)
      check('no question is left open', await questionGone(app))
      check('the mapping is the same', (await addressesOf(app, NAME)).join() === '127.0.0.1')

      check('the name opens from what the resolver named, with no restart', await opensAs(PAGE_TITLE, `https://${NAME}/`))
      check(`the page is the one the resolver named (${(await shownText()).slice(0, 160)})`, (await shownText()).includes('opened from a resolver installed while the browser ran'))

      // Off, then On, again with no restart.
      check('the row is switched off', await switchRow(app, 'off'))
      check('a name under the namespace is answered "Nothing here" at once', await opensAs('Nothing here', `https://${NAME}/`))
      // The name loaded, so the address bar writes it by where its content lives: the page and the key's heading write it the same way.
      const [gone] = tabViews(app, chrome)
      const onPage = gone === undefined ? '' : await evaluateRetrying(gone, () => document.querySelector('code')?.textContent ?? '')
      const inBar = await evaluateRetrying(chrome, () => (document.querySelector('#address') as HTMLInputElement | null)?.value ?? '')
      const key = await openSiteInfo(app, chrome)
      const inKey = (await key.locator('.site-origin').textContent()) ?? ''
      await closeSiteInfo(app, key)
      check(`the bar, the page and the key spell the name one way (${JSON.stringify({ inBar, onPage, inKey })})`, onPage === `ipfs://${NAME}` && inKey === onPage && inBar.replace(/\/$/, '') === onPage)
      check('its page says why in words, with no resolver id', /No name resolver is on/.test(await shownText()) && !/name-resolver/.test(await shownText()))
      check('the namespace is still the verifier\'s while the row is off', (await addressesOf(app, NAME)).join() === '127.0.0.1')
      check('the row is switched on', await switchRow(app, 'on'))
      check('and the name opens again', await opensAs(PAGE_TITLE, `https://${NAME}/`))

      // A removal changes what answers at once too.
      await app.evaluate((_, id) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string)
      }, ROW)
      expect(await waitFor(async () => (await hookState(app)).removals.length === 1, 30_000)).toBe(true)
      check('the removal succeeds', (await hookState(app)).removals[0]?.ok === true)
      check('a name under the namespace is answered "Nothing here" at once', await opensAs('Nothing here', `https://${NAME}/`))
      check('the namespace is still the verifier\'s after the removal, until the next start', (await addressesOf(app, NAME)).join() === '127.0.0.1')

      check('no certificate error and no native dialog on the way', !/privacy error|net::ERR|connection is not private/i.test(await shownText()) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
