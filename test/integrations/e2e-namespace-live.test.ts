// A name resolver for a namespace of its own (here .fixturens) works the moment it is installed, switched and removed, with no restart: the install asks for
// none, a name under the namespace is an ordinary name to Chromium until a resolver is added, opens from what the resolver named while it is on, is answered
// "Nothing here" when the resolver is switched off, and is Chromium's again when the resolver is removed. No session ever sends it to a computer's resolver in between: the
// router decides it at each load.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-live.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { sheetOnceShown } from './resolver-install-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, startRig, ownedByPublisher } from '../web3/app-update-support.js'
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
  readonly outcomes: Array<{ outcome: string }>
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

/** Switches the resolver's row on or off as the person's own switch does; true when the registry took it. */
async function switchRow (app: ElectronApplication, state: 'on' | 'off'): Promise<boolean> {
  return await app.evaluate((_, [wanted, id, key]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOn: (id: string, key: string) => boolean, switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('the integrations test hook is not in this build')
    return wanted === 'on' ? hook.switchOn(id as string, key as string) : hook.switchOff(id as string, key as string)
  }, [state, ROW, FIXTURE_NAMESPACE])
}

it('[app:integration-namespace-live] a resolver for a namespace of its own is installed, switched off and on, and removed with no restart, and its names answer at once each time', async () => {
  await runPhase('namespace-live', async (check) => {
    const cid = await pageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({ names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    try {
      check('the rig serves the page at the identifier the resolver names', rig.gateway.roots['page'] === cid)
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE), env: {} })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const shownText = async (): Promise<string> => {
        const view = tabViews(app, chrome).filter((candidate: Page) => candidate.url().startsWith(`https://${NAME}`)).at(-1)
        return view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      }
      const opensAs = async (title: string, address: string): Promise<boolean> => {
        await clickAddressBarRetrying(chrome, address)
        const shown = await waitForTab(chrome, { title }, 60_000)
        if (!shown.ok) console.warn(`[namespace-live] expected ${title}: ${JSON.stringify(shown.info)}`)
        return shown.ok
      }

      // Before any resolver is installed the namespace is an ordinary one: Chromium looks the name up and finds nothing in this harness.
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const before = await sheetOnceShown(app, 60_000, (text) => text.includes("This site can't be reached"))
      check(`a name under the namespace is Chromium's, and not found (${before.slice(0, 120)})`, before.includes("This site can't be reached"))

      // The sheet over the tab would hold the install's question back: the tab goes to a page of Orivon's own first.
      await clickAddressBarRetrying(chrome, 'orivon://settings')

      // The install adds the row and asks nothing after its one question: a resolver's namespace is routed as soon as its row is on.
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      check(`the one question is the install's own, and says nothing of a restart (${JSON.stringify([asked.title, asked.message, asked.detail])})`, !/restart/i.test(`${asked.title} ${asked.message} ${asked.detail}`))
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app)).outcomes.length === 1, 90_000)).toBe(true)
      const added = (await hookState(app)).outcomes[0]!
      check(`the resolver is added (${JSON.stringify(added)})`, added.outcome === 'installed')
      await delay(ABSENCE_SETTLE_MS)
      check('and no question follows it', await questionGone(app))

      check('the name opens from what the resolver named, with no restart', await opensAs(PAGE_TITLE, `https://${NAME}/`))
      check(`the page is the one the resolver named (${(await shownText()).slice(0, 160)})`, (await shownText()).includes('opened from a resolver installed while the browser ran'))

      // Off, then On, again with no restart.
      check('the row is switched off', await switchRow(app, 'off'))
      check('a name under the namespace is answered "Nothing here" at once', await opensAs('Nothing here', `https://${NAME}/`))
      // Nothing is found for the name now, so the address bar writes it bare, with no scheme: the page and the key's heading write it the same way.
      const gone = tabViews(app, chrome).filter((candidate: Page) => candidate.url().startsWith(`https://${NAME}`)).at(-1)
      const onPage = gone === undefined ? '' : await evaluateRetrying(gone, () => document.querySelector('code')?.textContent ?? '')
      const inBar = await evaluateRetrying(chrome, () => (document.querySelector('#address') as HTMLInputElement | null)?.value ?? '')
      const key = await openSiteInfo(app, chrome)
      const inKey = (await key.locator('.site-origin').textContent()) ?? ''
      await closeSiteInfo(app, key)
      check(`the bar, the page and the key spell the name one way (${JSON.stringify({ inBar, onPage, inKey })})`, onPage === NAME && inKey === onPage && inBar.replace(/\/$/, '') === onPage)
      check('its page names the name, in words, with no resolver id', (await shownText()).includes(NAME) && !/name-resolver/.test(await shownText()))
      check('the row is switched on', await switchRow(app, 'on'))
      check('and the name opens again', await opensAs(PAGE_TITLE, `https://${NAME}/`))

      // A removal changes what answers at once too.
      await app.evaluate((_, id) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string)
      }, ROW)
      expect(await waitFor(async () => (await hookState(app)).removals.length === 1, 30_000)).toBe(true)
      check('the removal succeeds', (await hookState(app)).removals[0]?.ok === true)
      await delay(ABSENCE_SETTLE_MS)
      check('and asks nothing, so no restart is offered', await questionGone(app))
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const removed = await sheetOnceShown(app, 60_000, (text) => text.includes("This site can't be reached"))
      check(`once the resolver is removed the name is Chromium's again, and not found (${removed.slice(0, 120)})`, removed.includes("This site can't be reached"))

      check('no certificate error and no native dialog on the way', !/privacy error|net::ERR|connection is not private/i.test(await shownText()) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
