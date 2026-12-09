// Orivon's own ENS resolver and an installed resolver of `.eth` are two rows of one group, asked in the person's order, and the person's move of a row takes
// effect on the next load with no restart. A test build's fixture names answer at the turn of Orivon's own ENS resolver, so a name the fixture and the installed resolver
// both hold opens from the fixture while the installed resolver stands below ENS, and from the installed resolver once the person has moved it above; a name only the installed resolver holds opens from it
// once the person has moved it above ENS, which with no light client in a test build ends the chain at ENS's own failure while the installed resolver stands below it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-order-parity.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { namesUnder, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../../../../test/apps/integrations/fixturens-resolver/site.mjs'

const ETH_HEADING = 'Names ending .eth'
const ENS = "Orivon's ENS resolver"
const ENGINE = 'Orivon'
const INSTALL_SITE = 'fixturens-parity.eth'
const HELD = 'fixturens-held.eth'
const ONLY = 'fixturens-only.eth'
const ROW_ID = `https://${INSTALL_SITE}#fixturens`
const PAGES = {
  ens: { 'index.html': '<!doctype html><meta charset="utf-8"><title>Answered by ENS</title><body>ENS answered</body>' },
  installed: { 'index.html': '<!doctype html><meta charset="utf-8"><title>Answered by the installed resolver</title><body>the installed resolver answered</body>' }
}
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 420_000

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

/** Installs the resolver offered at `site` the way a person adds it from a site: the install question, and nothing after it. */
async function install (app: ElectronApplication, site: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000).catch(async (error: unknown) => { throw new Error(`no install question for ${site}: ${JSON.stringify(await installOutcomes(app))} (${String(error)})`) })
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await installOutcomes(app)).length === 1, 90_000)).toBe(true)
}

/** The content identifier the fixture gateway gives a page: the same for the same files, so a resolver's table can name it before the rig that serves both exists. */
async function installedPageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway(PAGES, {})
  try {
    return probe.roots['installed']!
  } finally {
    await probe.close()
  }
}

/** The text of the page at `address` once a tab view of that address has the title `title`: the newest such view, since each load opens a view of its own and an earlier load of another name may carry the same title. */
async function bodyOf (app: ElectronApplication, chrome: Page, address: string, title: string): Promise<{ readonly ok: boolean, readonly text: string }> {
  const wanted = new URL(address)
  let text = ''
  const opened = await waitFor(async () => {
    for (const view of tabViews(app, chrome).reverse()) {
      const at = new URL(view.url().startsWith('http') ? view.url() : 'about:blank')
      if (at.origin !== wanted.origin || at.search !== wanted.search || await view.title().catch(() => '') !== title) continue
      text = await evaluateRetrying(view, () => document.body.innerText)
      return true
    }
    return false
  }, 60_000)
  return { ok: opened, text }
}

/** Moves the row `id` to place `toIndex` among the rows of `.eth`, the way the Integrations page asks main to. */
const move = async (page: Page, id: string, toIndex: number): Promise<unknown> =>
  await page.evaluate(async ([row, index]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'move', id: row, key: '.eth', toIndex: index }), [id, toIndex] as const)

it('a name both the fixture ENS resolver and an installed resolver of .eth hold opens from whichever the person put first, with no restart', async () => {
  await runPhase('eth-order-parity', async (check) => {
    const cid = await installedPageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({ title: 'Parity names', namespaces: ['.fixturens', '.eth'], names: { [HELD]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } }, [ONLY]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
    const rig = await startRig({ resolver, ...PAGES }, {})
    const names = { [INSTALL_SITE]: 'resolver', [HELD]: 'ens' }
    try {
      check('the rig serves the installed resolver\'s page at the identifier it names', rig.gateway.roots['installed'] === cid)

      // The resolver is installed in the run that opens its names: both of its namespaces are routed as soon as its row is on.
      // Orivon's ENS resolver is a package the build carries and a test build gives it no chain, so the fixture names stand in at its turn, as it would answer them.
      // An install proves who publishes its site by the owner of the site's name, so the installed resolver's site has one.
      const app = await launchPhase(rig, { names, owners: ownedByPublisher(INSTALL_SITE), env: { ORIVON_TEST_NAMES_IN_PLACE_OF: 'https://ens.orivon.eth#ens' } })
      await stubNativeDialogs(app)
      await install(app, INSTALL_SITE)
      expect(await noNativeDialogs(app)).toEqual([])
      const chrome = findChrome(app)

      // The installed resolver stands below Orivon's own ENS resolver, where an install puts it: the fixture name is answered by the fixture.
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=default`)
      const first = await bodyOf(app, chrome, `https://${HELD}/?order=default`, 'Answered by ENS')
      check(`the fixture answers while the installed resolver is below ENS (${first.text})`, first.ok && first.text.includes('ENS answered'))

      // Moved above ENS, the installed resolver is asked first, on the next load of a name, in the same run: for a name only it holds, and for the name the fixture holds too.
      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      const above = await move(page, ROW_ID, 0)
      check(`main accepts a move above ENS (${JSON.stringify(above)})`, JSON.stringify(above) === JSON.stringify({ ok: true }))
      const listed = await waitFor(async () => JSON.stringify(await namesUnder(page, ETH_HEADING)) === JSON.stringify(['Parity names', ENS, ENGINE]))
      check(`the page lists the installed resolver above ENS, and Orivon last (${JSON.stringify(await namesUnder(page, ETH_HEADING))})`, listed)
      await clickAddressBarRetrying(chrome, `https://${ONLY}/?order=installed`)
      const second = await bodyOf(app, chrome, `https://${ONLY}/?order=installed`, 'Answered by the installed resolver')
      check(`the installed resolver answers a name the fixture does not hold once it is above ENS (${second.text})`, second.ok && second.text.includes('the installed resolver answered'))
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=installed`)
      const held = await bodyOf(app, chrome, `https://${HELD}/?order=installed`, 'Answered by the installed resolver')
      check(`and the installed resolver answers the name the fixture holds too, since the person put it first (${held.text})`, held.ok && held.text.includes('the installed resolver answered'))

      // And back, by the same command: ENS is first again and answers.
      const back = await move(await openIntegrations(app, chrome, '/type/name-resolution'), ROW_ID, 1)
      check(`main accepts the move back below ENS (${JSON.stringify(back)})`, JSON.stringify(back) === JSON.stringify({ ok: true }))
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=ens`)
      const third = await bodyOf(app, chrome, `https://${HELD}/?order=ens`, 'Answered by ENS')
      check(`the fixture answers the name it holds once the installed resolver is back below ENS (${third.text})`, third.ok && third.text.includes('ENS answered'))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
