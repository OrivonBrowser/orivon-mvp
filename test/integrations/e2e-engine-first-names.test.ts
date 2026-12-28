// A name the table puts on the engine path is Chromium's: with the engine above a name resolver, the resolver's names are looked up in the public
// DNS, which has no such name, so the tab ends in Chromium's own DNS error and never in a certificate sheet, because the run's certificate is
// only ever shown to a host the verifier serves. The same names open from the verifier before the move and after the move back, so the failure
// is the move's and not the rig's, the gateway is never asked for the content, and no earlier answer is kept: nothing needs a restart.
// The resolver is the fixture of test/apps/integrations/fixturens-resolver/, installed from its site, for a top-level domain the internet does not use.
// ("Nothing here" for a name no row answers belongs to a resolver above Orivon: e2e-name-resolver-live.)
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-engine-first-names.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { loadFailures, recordLoadFailures, visitReporting } from '../web3/system-proxy-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const RESOLVER_SITE = 'fixturens-engine-first.eth'
const RESOLVER = 'Fixture names'
const ENGINE = 'Orivon'
const HEADING = 'Names ending .fixturens'
const DNS_ERROR = 'ERR_NAME_NOT_RESOLVED'
const CONTROL_NAME = 'control.fixturens'
const ENGINE_NAME = 'engine.fixturens'
const PAGES = {
  control: { 'index.html': '<!doctype html><meta charset="utf-8"><title>control fixture</title><body>served by the verifier</body>' },
  engine: { 'index.html': '<!doctype html><meta charset="utf-8"><title>engine fixture</title><body>served by the verifier</body>' }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

async function installOutcomes (app: ElectronApplication): Promise<Hook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/** Installs the resolver offered at `site` the way a person adds it from a site: the install's one question, answered Add. */
async function install (app: ElectronApplication, site: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000).catch(async (error: unknown) => { throw new Error(`no install question for ${site}: ${JSON.stringify(await installOutcomes(app))} (${String(error)})`) })
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await installOutcomes(app)).length === 1, 90_000)).toBe(true)
}

/** The content identifier the fixture gateway gives a page: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function identifiers (): Promise<Record<keyof typeof PAGES, string>> {
  const probe = await startFixtureGateway(PAGES, {})
  try {
    return { control: probe.roots['control']!, engine: probe.roots['engine']! }
  } finally {
    await probe.close()
  }
}

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })

/** Opens `url` in a tab of its own, so the page of an earlier visit is not read for this one. */
async function visitFresh (app: ElectronApplication, chrome: Page, url: string, title: string): Promise<Awaited<ReturnType<typeof visitReporting>>> {
  await chrome.click('#new-tab')
  return await visitReporting(app, chrome, url, title, 60_000)
}

/** Opens `url` in a tab of its own and waits for Chromium's own "no such name" failure of its main frame: the engine path's ending. */
async function visitEngineName (app: ElectronApplication, chrome: Page, url: string): Promise<boolean> {
  await chrome.click('#new-tab')
  await clickAddressBarRetrying(chrome, url)
  return await waitFor(async () => (await loadFailures(app)).includes(`main ${DNS_ERROR} ${url}`), 60_000)
}

/** Nudges the resolver's row one place with the keys a person without a mouse uses, answering the sheet a move above Orivon may ask, and waits for the order. */
async function moveResolver (app: ElectronApplication, chrome: Page, direction: 'below' | 'above'): Promise<boolean> {
  const page = await openIntegrations(app, chrome, '/type/name-resolution')
  await group(page, HEADING).locator('.irow', { hasText: RESOLVER }).locator('.drag-grip').focus()
  await page.keyboard.press(direction === 'below' ? 'Alt+ArrowDown' : 'Alt+ArrowUp')
  const sheet = page.locator('.engine-sheet')
  if (direction === 'above' && await sheet.waitFor({ state: 'visible', timeout: 3_000 }).then(() => true, () => false)) await sheet.getByRole('button', { name: 'Move above the built-in engine' }).click()
  const wanted = direction === 'below' ? [ENGINE, RESOLVER] : [RESOLVER, ENGINE]
  return await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify(wanted), 30_000)
}

it('ends in a DNS error from the engine, never a certificate sheet, for a name the engine takes, and opens it from the verifier again once its resolver is above Orivon', async () => {
  await runPhase('engine-first-names', async (check) => {
    const cids = await identifiers()
    const answer = (cid: string): { ownerDefault: { type: string, value: string } } => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    const resolver = await withDeclaredTree(fixturensResolverFiles({ appId: 'fixturens.engine-first.example', title: RESOLVER, names: { [CONTROL_NAME]: answer(cids.control), [ENGINE_NAME]: answer(cids.engine) } }))
    const rig = await startRig({ resolver, ...PAGES }, {})
    try {
      check('the rig serves each page at the identifier its resolver names', rig.gateway.roots['control'] === cids.control && rig.gateway.roots['engine'] === cids.engine)
      // An install proves who publishes its site by the owner of the site's name, so the resolver's site has one.
      const app = await launchPhase(rig, { names: { [RESOLVER_SITE]: 'resolver' }, owners: ownedByPublisher(RESOLVER_SITE) })
      await recordLoadFailures(app)
      await stubNativeDialogs(app)
      await install(app, RESOLVER_SITE)
      const chrome = findChrome(app)

      const before = await visitReporting(app, chrome, `https://${CONTROL_NAME}/`, 'control fixture', 60_000)
      check(`with the resolver first the name opens from the verifier, under the run's certificate (${JSON.stringify(before)})`, before.result === 'page')

      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      check('the names of its top-level domain list the resolver first and Orivon after it', await waitFor(async () => JSON.stringify(await namesUnder(page, HEADING)) === JSON.stringify([RESOLVER, ENGINE])))
      check('the resolver moved below Orivon, which now answers those names first', await moveResolver(app, chrome, 'below'))

      check(`the name the engine takes ends in Chromium's own ${DNS_ERROR}, as a name no DNS has`, await visitEngineName(app, chrome, `https://${ENGINE_NAME}/`))
      check('no certificate sheet was shown for it', !await popoverShown(app, 'overlay=cert-error'))
      check(`the gateway was never asked for its content (${String(rig.gateway.requests.length)} requests)`, !rig.gateway.requests.some((request) => request.includes(rig.gateway.roots['engine']!)))

      check(`the name that opened before the move ends in ${DNS_ERROR} now that the engine answers those names first`, await visitEngineName(app, chrome, `https://${CONTROL_NAME}/`))

      check('the resolver moved back above Orivon', await moveResolver(app, chrome, 'above'))
      const again = await visitFresh(app, chrome, `https://${ENGINE_NAME}/`, 'engine fixture')
      check(`the name the engine took opens from the verifier once the resolver is above, with no restart (${JSON.stringify(again)})`, again.result === 'page')
      const last = await visitFresh(app, chrome, `https://${CONTROL_NAME}/`, 'control fixture')
      check(`the name that opened at first opens again, judged by the run's certificate (${JSON.stringify(last)})`, last.result === 'page')
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
