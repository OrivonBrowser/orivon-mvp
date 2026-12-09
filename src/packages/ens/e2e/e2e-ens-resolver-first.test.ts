// Orivon's own ENS resolver heads the names of `.eth` and an installed resolver of `.eth` stands below it: a name ENS holds is not answered by the installed resolver, nothing pins the ENS row (it has a grip like
// the others), and the installed resolver can be moved above it, by the keys and by the registry's own command, and back.
// A test build gives ENS no chain, so the fixture names stand in at its turn, as it would answer them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-resolver-first.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { namesUnder, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../../../../test/apps/integrations/fixturens-resolver/site.mjs'

const FIRST_SITE = 'fixturens-first.eth'
const SECOND_SITE = 'fixturens-second.eth'
const NAME = 'site.fixturens'
const ETH_HEADING = 'Names ending .eth'
const ENS = "Orivon's ENS resolver"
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

it('[app:integration-ens-resolver-first] Orivon\'s own ENS resolver heads .eth by default, a name ENS holds is not answered by an installed resolver of .eth, and nothing pins the ENS row: it has a grip like the others and moves like any row', async () => {
  await runPhase('ens-resolver-first', async (check) => {
    const cids = await identifiers()
    const answer = (cid: string): { ownerDefault: { type: string, value: string } } => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    // The installed resolver also holds an answer for a .eth name that the fixture ENS resolver holds too: whichever is asked first decides which page opens.
    const firstResolver = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.first.example', title: 'First names', namespaces: ['.fixturens', '.eth'], names: { [NAME]: answer(cids.first), [SECOND_SITE]: answer(cids.first) } }))
    const secondResolver = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.second.example', title: 'Second names', names: { [NAME]: answer(cids.second) } }))
    const rig = await startRig({ firstResolver, secondResolver, ...PAGES }, {})
    const names = { [FIRST_SITE]: 'firstResolver', [SECOND_SITE]: 'secondResolver' }
    try {
      check('the rig serves each page at the identifier its resolver names', rig.gateway.roots['first'] === cids.first && rig.gateway.roots['second'] === cids.second)

      // Orivon's ENS resolver is a package the build carries and a test build gives it no chain, so the fixture names stand in at its turn, as it would answer them.
      // An install proves who publishes its site by the owner of the site's name, and the package that reads it takes no record on the word of a fixture that names no owner, so each site's name has one.
      const app = await launchPhase(rig, { names, owners: ownedByPublisher(FIRST_SITE, SECOND_SITE), env: { ORIVON_TEST_NAMES_IN_PLACE_OF: 'https://ens.orivon.eth#ens' } })
      await stubNativeDialogs(app)
      await install(app, FIRST_SITE, 1)
      expect(await noNativeDialogs(app)).toEqual([])
      const chrome = findChrome(app)

      // Orivon's own ENS resolver is asked before the installed resolver of .eth, which holds an answer for this name too.
      await clickAddressBarRetrying(chrome, `https://${SECOND_SITE}/`)
      const ens = await bodyOf(app, chrome, 'Fixture names')
      check(`the name ENS holds opens from ENS, not from the installed resolver of .eth (${ens.text})`, ens.ok)

      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      const ensRow = group(page, ETH_HEADING).locator('.irow').first()
      check('Orivon\'s own ENS resolver heads the .eth names by default, with a grip like any row and no pin', await ensRow.locator('.row-name').textContent() === ENS &&
        await ensRow.locator('.drag-grip').count() === 1 && await page.locator('.pin-mark').count() === 0)
      check('the installed resolver of .eth and Orivon are listed below it', JSON.stringify(await namesUnder(page, ETH_HEADING)) === JSON.stringify([ENS, 'First names', ENGINE]))

      // Nothing pins ENS: the installed resolver goes above it, by the keys and by the registry's own command, and back.
      await group(page, ETH_HEADING).locator('.irow', { hasText: 'First names' }).locator('.drag-grip').focus()
      await page.keyboard.press('Alt+ArrowUp')
      check('the installed resolver nudged above ENS stays there', await waitFor(async () => JSON.stringify(await namesUnder(page, ETH_HEADING)) === JSON.stringify(['First names', ENS, ENGINE])))
      const request = async (command: unknown): Promise<unknown> => await page.evaluate(async (sent) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', sent), command)
      const movedBack = await request({ type: 'move', id: 'https://fixturens-first.eth#fixturens', key: '.eth', toIndex: 1 })
      check(`main moves it below ENS again (${JSON.stringify(movedBack)})`, JSON.stringify(movedBack) === JSON.stringify({ ok: true }) && await waitFor(async () => JSON.stringify(await namesUnder(page, ETH_HEADING)) === JSON.stringify([ENS, 'First names', ENGINE])))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
