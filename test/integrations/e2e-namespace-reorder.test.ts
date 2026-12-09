// Two name resolvers for one namespace, installed from two fixture .eth names in one run: the name opens from the first resolver, the person moves the second one above it on
// orivon://settings/integrations/type/name-resolution, and the next load of the same name opens from the second one, with no restart.
// Every group also lists Orivon, the built-in engine, below the resolvers the person installed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-reorder.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const FIRST_SITE = 'fixturens-first.eth'
const SECOND_SITE = 'fixturens-second.eth'
const NAME = 'site.fixturens'
const HEADING = 'Names ending .fixturens'
const ENGINE = 'Orivon'
const PAGES = {
  first: { 'index.html': '<!doctype html><meta charset="utf-8"><title>Answered by the first resolver</title><body>the first resolver answered</body>' },
  second: { 'index.html': '<!doctype html><meta charset="utf-8"><title>Answered by the second resolver</title><body>the second resolver answered</body>' }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 420_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, refusals?: ReadonlyArray<{ code: string, words: string }> }>
}

async function installOutcomes (app: ElectronApplication): Promise<Hook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/** Installs the resolver offered at `site` the way a person adds it from a site: the one install question, answered Add. */
async function install (app: ElectronApplication, site: string, count: number): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  // An install that is refused asks nothing, so its outcome is what the failure shows.
  const asking = await waitQuestion(app, 90_000).catch(async (error: unknown) => { throw new Error(`no install question for ${site}: ${JSON.stringify(await installOutcomes(app))} (${String(error)})`) })
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await installOutcomes(app)).length === count, 90_000)).toBe(true)
}

/** The content identifier the fixture gateway gives a page: the same for the same files, so a resolver's table can name it before the rig that serves both exists. */
async function identifiers (): Promise<Record<keyof typeof PAGES, string>> {
  const probe = await startFixtureGateway(PAGES, {})
  try {
    return { first: probe.roots['first']!, second: probe.roots['second']! }
  } finally {
    await probe.close()
  }
}

/**
 * The text of the page the active tab shows once its title is `title`: of the newest tab view with that title, since each load opens a view of its own.
 * The title is parsed before the body, so the read waits for the document to be parsed.
 */
async function bodyOf (app: ElectronApplication, chrome: Page, title: string): Promise<{ readonly ok: boolean, readonly text: string }> {
  const opened = await waitForTab(chrome, { title }, 60_000)
  let text = ''
  for (const view of tabViews(app, chrome).reverse()) {
    if (await view.title().catch(() => '') !== title) continue
    text = await evaluateRetrying(view, async () => {
      if (document.readyState === 'loading') await new Promise((resolve) => { document.addEventListener('DOMContentLoaded', resolve, { once: true }) })
      return document.body.innerText
    })
    break
  }
  return { ok: opened.ok, text }
}

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })

/** The installed resolvers of .fixturens in the order the profile keeps them. */
const orderOf = (userData: string): string[] => readInstalledEntries(userData).filter((entry) => entry.type === 'name-resolution' && entry.key === '.fixturens').sort((a, b) => a.order - b.order).map((entry) => entry.id)

it('[app:integration-name-resolver-order-live] reordering two resolvers of one namespace changes which one answers the next load of the same name, with no restart, and Orivon, the built-in engine, stays below the resolvers the person installed', async () => {
  await runPhase('namespace-reorder', async (check) => {
    const cids = await identifiers()
    const answer = (cid: string): { ownerDefault: { type: string, value: string } } => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    const firstResolver = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.first.example', title: 'First names', names: { [NAME]: answer(cids.first) } }))
    const secondResolver = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.second.example', title: 'Second names', names: { [NAME]: answer(cids.second) } }))
    const rig = await startRig({ firstResolver, secondResolver, ...PAGES }, {})
    const names = { [FIRST_SITE]: 'firstResolver', [SECOND_SITE]: 'secondResolver' }
    try {
      check('the rig serves each page at the identifier its resolver names', rig.gateway.roots['first'] === cids.first && rig.gateway.roots['second'] === cids.second)

      // Both installs in one run: the namespace is routed as soon as the first row is on, so no install asks for a restart.
      // An install proves who publishes its site by the owner of the site's name, and the package that reads it takes no record on the word of a fixture that names no owner, so each site's name has one.
      const app = await launchPhase(rig, { names, owners: ownedByPublisher(FIRST_SITE, SECOND_SITE) })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await install(app, FIRST_SITE, 1)
      await install(app, SECOND_SITE, 2)
      check(`both resolvers are kept, the first installed above the second (${JSON.stringify(orderOf(profile))})`, JSON.stringify(orderOf(profile)) === JSON.stringify([`https://${FIRST_SITE}#fixturens`, `https://${SECOND_SITE}#fixturens`]))
      expect(await noNativeDialogs(app)).toEqual([])
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const before = await bodyOf(app, chrome, 'Answered by the first resolver')
      check(`the first resolver answers the name while it is first (${before.text})`, before.ok && before.text.includes('the first resolver answered'))

      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      check('the page lists the two resolvers in the order they were installed', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify(['First names', 'Second names', ENGINE])))
      await group(page, HEADING).locator('.irow', { hasText: 'Second names' }).locator('.drag-grip').focus()
      await page.keyboard.press('Alt+ArrowUp')
      check('the page moves the second resolver above the first', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify(['Second names', 'First names', ENGINE])))
      check(`the registry keeps the new order (${JSON.stringify(orderOf(profile))})`, await waitFor(() => JSON.stringify(orderOf(profile)) === JSON.stringify([`https://${SECOND_SITE}#fixturens`, `https://${FIRST_SITE}#fixturens`])))

      // The next load of the same name, in the same run.
      await clickAddressBarRetrying(chrome, `https://${NAME}/?order=second`)
      const after = await bodyOf(app, chrome, 'Answered by the second resolver')
      check(`the second resolver answers the name once it is first, with no restart (${after.text})`, after.ok && after.text.includes('the second resolver answered'))

      // And back again, by the same keys.
      const back = await openIntegrations(app, chrome, '/type/name-resolution')
      await group(back, HEADING).locator('.irow', { hasText: 'First names' }).locator('.drag-grip').focus()
      await back.keyboard.press('Alt+ArrowUp')
      check('the page moves the first resolver above the second again', await waitFor(async () => JSON.stringify(await namesUnder(back, HEADING)) === JSON.stringify(['First names', 'Second names', ENGINE])))
      await clickAddressBarRetrying(chrome, `https://${NAME}/?order=first`)
      const again = await bodyOf(app, chrome, 'Answered by the first resolver')
      check(`the first resolver answers again (${again.text})`, again.ok && again.text.includes('the first resolver answered'))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
