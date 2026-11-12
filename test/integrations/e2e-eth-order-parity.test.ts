// Orivon's own ENS resolver and an installed resolver of `.eth` are two rows of one group, asked in the person's order. A name the fixture ENS resolver
// and the installed resolver both hold opens from ENS while ENS is first, from the installed resolver once the person moves it above ENS (on the next load, with
// no restart), and from ENS again when it is moved back.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-order-parity.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const INSTALL_SITE = 'fixturens-parity.eth'
const HELD = 'fixturens-held.eth'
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

/** Installs the resolver offered at `site` the way a person adds it from a site: the install question, then the restart question, answered Later. */
async function install (app: ElectronApplication, site: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000).catch(async (error: unknown) => { throw new Error(`no install question for ${site}: ${JSON.stringify(await installOutcomes(app))} (${String(error)})`) })
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const restart = await waitQuestion(app, 90_000)
  await restart.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Later')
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

/** The text of the page the active tab shows once its title is `title`: of the newest tab view with that title, since each load opens a view of its own. */
async function bodyOf (app: ElectronApplication, chrome: Page, title: string): Promise<{ readonly ok: boolean, readonly text: string }> {
  const opened = await waitForTab(chrome, { title }, 60_000)
  let text = ''
  for (const view of tabViews(app, chrome).reverse()) {
    if (await view.title().catch(() => '') !== title) continue
    text = await evaluateRetrying(view, () => document.body.innerText)
    break
  }
  return { ok: opened.ok, text }
}

/** The ids of the `.eth` name resolvers in the order the profile keeps them, the built-in ENS row written as the profile holds it. */
const move = async (page: Page, id: string, toIndex: number): Promise<unknown> =>
  await page.evaluate(async ([row, index]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'move', id: row, key: '.eth', toIndex: index }), [id, toIndex] as const)

const installedOrder = (userData: string): string[] => readInstalledEntries(userData).filter((entry) => entry.type === 'name-resolution' && entry.key === '.eth').sort((a, b) => a.order - b.order).map((entry) => entry.id)

it('a name both the fixture ENS resolver and an installed resolver of .eth hold opens from whichever the person put first, with no restart', async () => {
  await runPhase('eth-order-parity', async (check) => {
    const cid = await installedPageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({ title: 'Parity names', namespaces: ['.fixturens', '.eth'], names: { [HELD]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } }))
    const rig = await startRig({ resolver, ...PAGES }, {})
    const names = { [INSTALL_SITE]: 'resolver', [HELD]: 'ens' }
    try {
      check('the rig serves the installed resolver\'s page at the identifier it names', rig.gateway.roots['installed'] === cid)

      // The run that installs the resolver: its second namespace is not routed yet, so the install asks for a restart and the profile keeps the row.
      let app = await launchPhase(rig, { names })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await install(app, INSTALL_SITE)
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names, reuse: profile })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)

      // The installed resolver stands below Orivon's own ENS resolver, where an install puts it: ENS answers.
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=default`)
      const first = await bodyOf(app, chrome, 'Answered by ENS')
      check(`ENS answers while it is first (${first.text})`, first.ok && first.text.includes('ENS answered'))

      // Moved above ENS, the installed resolver answers the next load of the same name, in the same run.
      const page = await openIntegrations(app, chrome, '/type/name-resolution')
      const above = await move(page, ROW_ID, 0)
      check(`main accepts a move above ENS (${JSON.stringify(above)})`, JSON.stringify(above) === JSON.stringify({ ok: true }))
      check(`the registry keeps the installed resolver first among the resolvers of .eth (${JSON.stringify(installedOrder(profile))})`, await waitFor(() => installedOrder(profile)[0] === ROW_ID))
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=installed`)
      const second = await bodyOf(app, chrome, 'Answered by the installed resolver')
      check(`the installed resolver answers once it is above ENS (${second.text})`, second.ok && second.text.includes('the installed resolver answered'))

      // And back, by the same command: ENS is first again and answers.
      const back = await move(await openIntegrations(app, chrome, '/type/name-resolution'), ROW_ID, 1)
      check(`main accepts the move back below ENS (${JSON.stringify(back)})`, JSON.stringify(back) === JSON.stringify({ ok: true }))
      await clickAddressBarRetrying(chrome, `https://${HELD}/?order=ens`)
      const third = await bodyOf(app, chrome, 'Answered by ENS')
      check(`ENS answers again once it is first (${third.text})`, third.ok && third.text.includes('ENS answered'))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
