// A name resolver that is updated to serve another namespace is moved by the update's own question and by nothing after it: no sheet
// about a restart, and a name under the namespace it added opens at the next load, in the run that took the update. The resolver is
// added in one run and the site's name moves before the next, as the standing look finds it. A version whose declaration is the one
// accepted and whose files are others (here the table of names the resolver's page carries) is moved by the standing look with no
// question at all, through the same checks a reload runs, and the name it added to its table opens.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-resolver-update.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const ALICE = `0x${'a1'.repeat(20)}`
const FIRST = 'site.fixturens'
const ADDED = 'site.fixtureb'
const SECOND = 'second.fixturens'
const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
const FIRST_TITLE = 'resolver update first page'
const ADDED_TITLE = 'resolver update added page'
const PAGES = { first: page(FIRST_TITLE), added: page(ADDED_TITLE) }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
  readonly updated: Array<{ outcome: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update', argument: string): Promise<void> {
  await app.evaluate((_, [method, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string)
  }, [name, argument] as const)
}

/** The content identifier the fixture gateway gives each page: the same for the same files, so the resolver's table can name them before the rig that serves both exists. */
async function pageIdentifiers (): Promise<Record<keyof typeof PAGES, string>> {
  const probe = await startFixtureGateway(PAGES, {})
  try {
    return { first: probe.roots['first']!, added: probe.roots['added']! }
  } finally {
    await probe.close()
  }
}

it('[app:integration-namespace-live] a resolver updated to serve another namespace is moved by the update\'s question alone, and a name under the namespace it added opens in the same run, with no restart', async () => {
  await runPhase('name-resolver-update', async (check) => {
    const ids = await pageIdentifiers()
    const records = (cid: string) => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    const v1 = await withDeclaredTree(fixturensResolverFiles({ names: { [FIRST]: records(ids.first) } }))
    const v2 = await withDeclaredTree(fixturensResolverFiles({ version: '2.0.0', namespaces: ['.fixturens', '.fixtureb'], names: { [FIRST]: records(ids.first), [ADDED]: records(ids.added) } }))
    const rig = await startRig({ v1, v2, ...PAGES }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      check('the resolver is added at version 1', (await hookState(app)).outcomes[0]?.outcome === 'installed')
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await call(app, 'update', ORIGIN)
      const asking = await waitQuestion(app, 120_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      check(`one question is asked, the update's, with its two buttons (${JSON.stringify([asked.title, asked.buttons])})`, asked.title.startsWith('Update ') && JSON.stringify(asked.buttons) === JSON.stringify(['Keep the old version', 'Update']))
      check('and it says nothing of a restart', !/restart/i.test(`${asked.title} ${asked.message} ${asked.detail}`))
      await answerQuestion(app, 'Update')
      expect(await waitFor(async () => (await hookState(app!)).updated.length === 1, 120_000)).toBe(true)
      check('the update moved the resolver', (await hookState(app)).updated[0]?.outcome === 'updated')
      await delay(ABSENCE_SETTLE_MS)
      check('and no question follows the update', await questionGone(app))

      await clickAddressBarRetrying(chrome, `https://${ADDED}/`)
      const added = await waitForTab(chrome, { title: ADDED_TITLE }, 60_000)
      check(`a name under the namespace the update added opens at once, in the run that took the update (${JSON.stringify(added.info)})`, added.ok)
      await clickAddressBarRetrying(chrome, `https://${FIRST}/`)
      const first = await waitForTab(chrome, { title: FIRST_TITLE }, 60_000)
      check(`and a name under the namespace it already had still opens (${JSON.stringify(first.info)})`, first.ok)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-update-files-move-unasked] a version of a resolver that declares what was accepted and runs other files is moved by the standing look with no question, and a name its new files list opens', async () => {
  await runPhase('name-resolver-update-files', async (check) => {
    const ids = await pageIdentifiers()
    const records = (cid: string) => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } })
    const v1 = await withDeclaredTree(fixturensResolverFiles({ names: { [FIRST]: records(ids.first) } }))
    // The table of names is the resolver page's own file, so version 2 declares the resolver as it was accepted and only its files differ.
    const v2 = await withDeclaredTree(fixturensResolverFiles({ version: '2.0.0', names: { [FIRST]: records(ids.first), [SECOND]: records(ids.added) } }))
    const rig = await startRig({ v1, v2, ...PAGES }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      check('the resolver is added at version 1', (await hookState(app)).outcomes[0]?.outcome === 'installed')
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await call(app, 'update', ORIGIN)
      expect(await waitFor(async () => (await hookState(app!)).updated.length === 1, 120_000)).toBe(true)
      check(`the look moved the resolver to its new files (${JSON.stringify((await hookState(app)).updated[0])})`, (await hookState(app)).updated[0]?.outcome === 'updated')
      await delay(ABSENCE_SETTLE_MS)
      check('and asked nothing', await questionGone(app))

      await clickAddressBarRetrying(chrome, `https://${SECOND}/`)
      const second = await waitForTab(chrome, { title: ADDED_TITLE }, 60_000)
      check(`a name only the new files list opens (${JSON.stringify(second.info)})`, second.ok)
      await clickAddressBarRetrying(chrome, `https://${FIRST}/`)
      const first = await waitForTab(chrome, { title: FIRST_TITLE }, 60_000)
      check(`and a name the old files listed still opens (${JSON.stringify(first.info)})`, first.ok)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
