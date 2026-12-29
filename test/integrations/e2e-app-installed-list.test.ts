// `orivon.integrations.installed`: a page that declares and is granted `integrations.list` reads which packages this browser holds, built-ins
// included, each reduced to its name, title, version, bundle hash, types, member count and source; a page that was not granted it is refused,
// also after the person answered Deny, and again once the grant is taken away. Driven from a real page over the real IPC pipe, with the question
// answered in the panel the way a person answers it. The package is the fixture site of test/apps/integrations/fixture-protocol/, added through the
// install seam with a second integration and a `package` block laid over its manifest.
//
// The page is a loopback origin made an app by the developer-only registration, so the e2e build is required:
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-app-installed-list.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { INTEGRATION_TYPES } from '../../src/contracts/index.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { visit } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { bundleDirectory, outcome, startInstall } from './install-seam-support.js'
import { ORIGIN_A, SITE_A } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const PACKAGE_NAME = 'com.example.fixture.shelf'
const ROW_WORDS = 'See which integrations you have installed'
const ENTRY_KEYS = ['package', 'name', 'version', 'sha256', 'types', 'members', 'source', 'builtIn']

interface Entry { readonly package: string, readonly name: string, readonly version?: string, readonly sha256?: string, readonly types: readonly string[], readonly members: number, readonly source?: string, readonly builtIn: boolean }
type Answer = { readonly ok: true, readonly list: readonly Entry[] } | { readonly ok: false, readonly code: string | undefined }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The fixture site that offers a protocol and a search engine, named `PACKAGE_NAME` and described by a `package` block. */
function offeringTwo (): Record<string, string> {
  const files = fixtureProtocolSiteFiles({ appId: PACKAGE_NAME, protocolId: 'shelf', protocolName: 'Shelf protocol', scheme: 'fixshelf' })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: unknown[] }
  const search = { type: 'search', id: 'finder', name: 'Shelf finder', url: 'https://finder.example/?q=%s' }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({ ...manifest, name: 'Shelf', package: { summary: 'Two things on one shelf', description: 'A protocol and a search engine.' }, integrations: [...manifest.integrations, search] })
  }
}

/** What `orivon.integrations.installed()` answers, or the code it was refused with. Closes over nothing: it runs in the page. */
async function installedOrCode (): Promise<Answer> {
  const orivon = (window as unknown as { orivon: { integrations: { installed: () => Promise<readonly Entry[]> } } }).orivon
  try {
    return { ok: true, list: await orivon.integrations.installed() }
  } catch (error) {
    return { ok: false, code: (error as { code?: string }).code }
  }
}

/** Asks the person for `integrations.list` from the page, and answers the question with `label`. */
async function requestAndAnswer (app: ElectronApplication, server: AppServer, view: Page, label: string): Promise<{ granted: boolean, asked: string }> {
  const asking = pageCall(server, view, async () => {
    const orivon = (window as unknown as { orivon: { app: { requestGrant: (r: { capability: string }) => Promise<boolean> } } }).orivon
    return await orivon.app.requestGrant({ capability: 'integrations.list' })
  })
  const question = await readQuestion(await waitQuestion(app))
  await answerQuestion(app, label)
  return { granted: await asking, asked: JSON.stringify(question) }
}

/** The pin the integrations' own store holds for the offering site: what the installed list reads its version, hash and source from. */
function bundlePinOf (app: ElectronApplication, origin: string): { content?: { identity: string, type: string, via: string, record?: string }, version: string } | undefined {
  const file = join(bundleDirectory(profileOf(app), origin), 'pin.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as { content?: { identity: string, type: string, via: string, record?: string }, version: string } : undefined
}

const typeOrder = (type: string): number => (INTEGRATION_TYPES as readonly string[]).indexOf(type)

it('[app:installed-list-needs-the-grant] [app:installed-list-names-what-is-installed] a page granted integrations.list reads the packages this browser holds, the built-ins and an added site alike, and a page without the grant is refused', async () => {
  await runPhase('app-installed-list', async (check) => {
    const rig = await startRig({ a: await withDeclaredTree(offeringTwo()) }, {})
    const asking = await startAppServer()
    const allowed = await startAppServer()
    const kept = await startAppServer()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A), env: { ORIVON_DEV_ORIGINS: '1' } })
      const running = app
      const chrome = findChrome(running)
      await stubNativeDialogs(running)

      await startInstall(running, ORIGIN_A)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const added = await outcome(running, 1)
      check(`the fixture site is added with both of its integrations (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2)

      // Declared, but never granted.
      const manifest = appManifest('installed-list', { secrets: {}, integrations: { list: true } })
      await grantApp(running, asking.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const askingView = await visit(running, chrome, `${asking.origin}/`)
      const before = await pageCall(asking, askingView, installedOrCode)
      check(`[app:installed-list-needs-the-grant] a page that declared integrations.list but was not granted it is refused: denied (${JSON.stringify(before)})`, !before.ok && before.code === 'denied')
      const deny = await requestAndAnswer(running, asking, askingView, 'Deny')
      check(`[app:installed-list-needs-the-grant] the question says what is shared, in the row's words (${deny.asked})`, deny.asked.includes(ROW_WORDS))
      check('Deny resolves false', !deny.granted)
      const after = await pageCall(asking, askingView, installedOrCode)
      check(`[app:installed-list-needs-the-grant] and the list stays refused after a Deny (${JSON.stringify(after)})`, !after.ok && after.code === 'denied')

      // Granted by answering the question the way a person does.
      await grantApp(running, allowed.origin, manifest, [{ capability: 'secrets', patterns: [] }])
      const allowedView = await visit(running, chrome, `${allowed.origin}/`)
      const allow = await requestAndAnswer(running, allowed, allowedView, 'Allow')
      check('Allow resolves true', allow.granted)
      const answer = await pageCall(allowed, allowedView, installedOrCode)
      const list = answer.ok ? answer.list : []
      check(`[app:installed-list-names-what-is-installed] a granted page reads the list (${answer.ok ? `${String(list.length)} packages` : String(answer.code)})`, answer.ok && list.length > 0)

      const shelf = list.find((entry) => entry.package === PACKAGE_NAME)
      const pin = bundlePinOf(running, ORIGIN_A)
      const expectedSource = pin?.content === undefined ? ORIGIN_A : `${pin.content.type === 'bzz' ? 'bzz' : 'ipfs'}://${pin.content.identity.replace(/^cid:/, '')}`
      check(`[app:installed-list-names-what-is-installed] the added site is one package, named by its manifest and counted by its members (${JSON.stringify(shelf)})`,
        shelf !== undefined && shelf.name === 'Shelf' && !shelf.builtIn && shelf.members === 2 && shelf.version === '1.0.0')
      check(`[app:installed-list-names-what-is-installed] its types are the distinct ones its members implement, in the order of the types (${JSON.stringify(shelf?.types)})`,
        shelf?.types.length === 2 && shelf.types.join() === ['protocol', 'search'].sort((x, y) => typeOrder(x) - typeOrder(y)).join())
      check(`[app:installed-list-names-what-is-installed] its hash is the root of the bundle the browser holds, and its source is where it was installed from (${String(shelf?.sha256)}, ${String(shelf?.source)})`,
        added.bundleHash !== undefined && shelf?.sha256 === added.bundleHash.replace(/^sha256:/, '') && /^[0-9a-f]{64}$/.test(shelf.sha256) && shelf.source === expectedSource)

      const builtIns = list.filter((entry) => entry.builtIn)
      check(`[app:installed-list-names-what-is-installed] the packages the browser ships are listed too, each with no version, hash or source of its own (${JSON.stringify(builtIns.map((entry) => entry.package))})`,
        builtIns.length > 0 && builtIns.every((entry) => entry.package.startsWith('orivon.') && entry.version === undefined && entry.sha256 === undefined && entry.source === undefined && entry.members >= 1 && entry.types.length >= 1))
      check('[app:installed-list-names-what-is-installed] and nothing else is in an entry: no grant, setting, per-site data or order', list.every((entry) => Object.keys(entry).every((key) => ENTRY_KEYS.includes(key))))
      const names = list.map((entry) => entry.package)
      check('[app:installed-list-names-what-is-installed] the list is sorted by package name', names.join() === [...names].sort().join())

      // Taking a grant away closes the list again, with the page still open.
      const grantId = await running.evaluate(async (_electron, request) => {
        const hook = (globalThis as unknown as { __orivonDevGrant: (r: unknown) => Promise<{ id: string }> }).__orivonDevGrant
        return (await hook(request)).id
      }, { origin: kept.origin, manifest, capability: 'integrations.list', patterns: [] })
      const keptView = await visit(running, chrome, `${kept.origin}/`)
      const open = await pageCall(kept, keptView, installedOrCode)
      check(`[app:installed-list-needs-the-grant] a page given the grant by the browser's own hook reads the list too (${open.ok ? `${String(open.list.length)} packages` : String(open.code)})`, open.ok)
      await running.evaluate(async (_electron, request) => {
        await (globalThis as unknown as { __orivonDevRevoke: (origin: string, grantId: string) => Promise<void> }).__orivonDevRevoke(request.origin, request.grant)
      }, { origin: kept.origin, grant: grantId })
      const closed = await pageCall(kept, keptView, installedOrCode)
      check(`[app:installed-list-needs-the-grant] once the grant is taken away the list is refused again (${JSON.stringify(closed)})`, !closed.ok && closed.code === 'denied')
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      await asking.close()
      await allowed.close()
      await kept.close()
    }
  })
}, TEST_TIMEOUT_MS)
