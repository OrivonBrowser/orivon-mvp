// An extension asks for standard codes in the `orivon` key of its manifest, and its own pages call `orivon.use` as the extension
// (`chrome-extension://<id>`). The person is told at install what it will use and answers once; the codes it asked for are
// then granted, a code it did not ask for resolves to null with no question, and nothing an extension runs on a website's page
// is handed more than that page's own code is: a content script in the page's main world is refused, one in the isolated world
// has no `window.orivon`, and a service worker has none either. Removing the extension removes what it held, and a private
// window starts with the same codes as a copy.
//
// Fixture: test/apps/extensions/codes-extension/ asks for ETH_NET_0_1_READONLY, which the network node of a site answers
// (test/apps/integrations/node-pages/eth/: a page that holds one static chain), installed from a site and placed first among the
// providers of the code; a private window gets it as a copy, as one allowed there.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extension-codes.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { answerAndRead, answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { FIXTURES_DIR } from '../support/extensions-fixtures.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { openSite, runCode, verifierListening } from '../integrations/code-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { seam } from '../integrations/channel-support.js'
import { rigLaunchEnv, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { extensionPrincipal, integrationPrincipal } from '../../src/broker/policy/principal.js'
import { openExtensionPage, openExtensionsPage, waitForExtensionsPage, waitRecovered } from './extensions-e2e-helpers.js'
import { loadedExtensionCount } from '../support/preinstalled-packets.js'

const FIXTURE = 'codes-extension'
const NAME = 'Orivon E2E Codes Extension'
const READONLY = 'ETH_NET_0_1_READONLY'
const READS = ['blockNumber', 'call', 'chainId', 'estimateGas', 'feeHistory', 'gasPrice', 'getBalance', 'getBlock', 'getCode', 'getLogs', 'getProof', 'getStorageAt', 'getTransaction', 'getTransactionCount', 'getTransactionReceipt', 'maxPriorityFeePerGas']
const TEST_TIMEOUT_MS = 240_000

/** What the fixture's own page reports of what `window.orivon` handed it. */
interface PageReport {
  readonly keys: readonly string[]
  readonly frozen: boolean
  readonly requested: readonly string[] | null
  readonly chainId: { readonly ok: boolean, readonly value?: unknown }
  readonly send: string
  readonly notRequestedNull: boolean
  readonly several: ReadonlyArray<readonly string[] | null>
  readonly invalid: { readonly ok: boolean, readonly code?: string }
  readonly replace: { readonly ok: boolean }
  readonly mutate: { readonly ok: boolean }
  readonly worker: { readonly orivon: string }
}

let rig: Rig
/** The address the node's site is read from: a node of Ethereum cannot be served from a `.eth` name, which is read through a node. */
let nodeOrigin = ''
const servers: AppServer[] = []

beforeAll(async () => {
  rig = await startRig({ node: await withDeclaredTree(ethNodePageSiteFiles({ uses: [] })) }, {})
  nodeOrigin = `https://${rig.gateway.roots['node'] as string}.ipfs.orivon`
}, 60_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const env = (): Record<string, string> => rigLaunchEnv(rig, {})
const nodeRow = (): string => `${nodeOrigin}#node`
const nodePrincipal = (): string => integrationPrincipal(nodeOrigin, 'node') ?? ''

async function launched (options: { args?: string[], reuseProfile?: string } = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER, ...(options.args ?? [])],
    sandbox: true,
    env: env(),
    ...(options.reuseProfile === undefined ? {} : { reuseProfile: options.reuseProfile })
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

/** Installs the network node of the rig's site and puts it first among the providers of its code, as a person who added a node does. */
async function installNode (app: ElectronApplication): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${nodeOrigin}/`, ['node'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const row = readInstalledEntries(profileDirOf(app) as string).find((entry) => entry.id === nodeRow())
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', nodeRow(), row?.key ?? '', 0)
  expect(placed, JSON.stringify(placed)).toMatchObject({ ok: true })
}

/** Turns 'Allow in private windows' on for the node in a profile that is not running, as the person does it in a normal window. */
function allowNodeInPrivate (profile: string): void {
  const file = join(profile, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  for (const entry of record.entries) if (entry.id === nodeRow()) entry.privateWindows = true
  writeFileSync(file, JSON.stringify(record))
}

/** Installs the fixture as the person's own "Add extension" would, returning what the question said and the extension's id. */
async function install (app: ElectronApplication): Promise<{ id: string, said: string }> {
  const installing = app.evaluate(async (_electron, dir: string) => {
    const hook = (globalThis as unknown as { __orivonDevExtensionsInstall?: { installFromFolder: (dir: string) => Promise<{ installed: boolean, entry?: { id: string } }> } }).__orivonDevExtensionsInstall
    if (hook === undefined) throw new Error('the install test hook is not installed: build with scripts/build/build-e2e.mjs')
    return await hook.installFromFolder(dir)
  }, join(FIXTURES_DIR, FIXTURE))
  const question = await answerAndRead(app, 'Add extension')
  const outcome = await installing
  expect(outcome.installed).toBe(true)
  if (outcome.entry === undefined) throw new Error('the install returned no entry')
  await waitRecovered(app)
  return { id: outcome.entry.id, said: [question.message, question.detail, ...question.choices].join('\n') }
}

const grantsFile = (userData: string, id: string): string => join(userData, 'grants', originHash(extensionPrincipal(id) as string), 'codes.json')

/** Runs the fixture page's checks in a window of the extension's own page. */
async function runOwnPage (app: ElectronApplication, id: string): Promise<PageReport> {
  const contents = await openExtensionPage(app, id, 'page.html')
  return await app.evaluate(async ({ webContents }, [contentsId]: [number]) =>
    await webContents.fromId(contentsId)?.executeJavaScript('window.__run()', true) as unknown, [contents] as [number]) as PageReport
}

it('[app:extension-orivon-key-requests-codes] [app:extension-pages-call-codes-as-their-own-principal] [app:extension-content-scripts-still-refused] an extension asks for a code in its orivon key, is granted it at install, calls it from its own page and from nowhere else, and loses it when removed', async () => {
  const { app, chrome } = await launched()
  try {
    await stubNativeDialogs(app)
    expect(await verifierListening(app)).toBe(true)
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await installNode(app)

    // The question says what the extension will use, in the words of the standard, and the install grants it.
    const { id, said } = await install(app)
    expect(said).toContain('Uses from your browser: ')
    expect(said).toContain('Ethereum network')
    const stored = readFileSync(grantsFile(userData, id), 'utf8')
    expect(stored).toContain(READONLY)
    expect(stored).toContain(`chrome-extension://${id}`)

    // Its details on the Extensions view link to its page in the registry, which lists the codes it holds.
    const details = await openExtensionsPage(app, `/details?id=${id}`)
    await details.locator('a', { hasText: 'Open its Integrations page' }).click()
    await details.waitForFunction(() => location.href.includes('/entry/'))
    await details.locator('h3', { hasText: 'Uses from your browser' }).waitFor()
    expect(await details.locator('body').textContent()).toContain('Ethereum network')

    // Its own page is handed the handle of the code it asked for and no way to send, and null for a code it did not ask for.
    const report = await runOwnPage(app, id)
    expect(report.keys).toEqual(['use', 'version'])
    expect(report.frozen).toBe(true)
    expect(report.requested).toEqual(READS)
    expect(report.chainId).toEqual({ ok: true, value: 1 })
    expect(report.send).toBe('undefined')
    expect(report.notRequestedNull).toBe(true)
    expect(report.several).toEqual([READS, null])
    expect(report.invalid).toMatchObject({ ok: false, code: 'invalid' })
    expect(report.replace.ok).toBe(false)
    expect(report.mutate.ok).toBe(false)
    expect(report.worker).toEqual({ orivon: 'undefined' })
    expect(await questionGone(app)).toBe(true)
    expect(await seam<string[]>(app, 'live'), 'the call of the extension reached the node that was installed').toContain(nodePrincipal())

    // On a website that holds the code, the extension's scripts get nothing the page's own code does not: the main-world content
    // script is refused, the isolated one has no `window.orivon`, and the page's own call is answered.
    const { site, view } = await openSite(app, chrome, 'codes-extension-site', [{ code: READONLY, groups: ['read'] }])
    servers.push(site)
    expect(await waitFor(async () => await view.evaluate(() => document.documentElement.dataset['codesMainWorld'] !== undefined && document.documentElement.dataset['codesIsolated'] !== undefined))).toBe(true)
    expect(await view.evaluate(() => ({ mainWorld: document.documentElement.dataset['codesMainWorld'], isolated: document.documentElement.dataset['codesIsolated'] }))).toEqual({ mainWorld: 'denied', isolated: 'undefined' })
    const own = await runCode(site, view, READONLY, [{ fn: 'chainId' }])
    expect(own.steps).toEqual([{ ok: true, value: 1 }])
    expect(await questionGone(app)).toBe(true)

    // A website that names the extension in its call is still asked as itself: nothing in a call says who makes it.
    const stranger = await openSite(app, chrome, 'codes-extension-stranger')
    servers.push(stranger.site)
    const forged = pageCall(stranger.site, stranger.view, async (extensionId: string) => {
      const orivon = (window as unknown as { orivon: { use: (code: string, options: unknown) => Promise<unknown> } }).orivon
      const principal = `chrome-extension://${extensionId}`
      try {
        await orivon.use('ETH_NET_0_1_READONLY', { origin: principal, principal, caller: principal, groups: ['read'] })
        return 'answered'
      } catch (error) {
        return (error as { code?: string }).code ?? String(error)
      }
    }, id)
    const asked = await readQuestion(await waitQuestion(app))
    expect(asked.origin).toContain(new URL(stranger.site.origin).host)
    expect(asked.origin).not.toContain(id)
    await answerQuestion(app, 'Not now')
    expect(await forged).toBe('denied')

    // Removed on the extensions page, as a person does: what it held goes with it.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('extensions.open') })
    const page = await waitForExtensionsPage(app)
    await page.waitForSelector('.ext-list')
    const remove = page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: NAME }) }).locator('button', { hasText: 'Remove' })
    await remove.click()
    await remove.click()
    expect(await waitFor(async () => (await page.locator('.ext-name', { hasText: NAME }).count()) === 0)).toBe(true)
    expect(await waitFor(() => !existsSync(grantsFile(userData, id)))).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('[app:extension-orivon-key-requests-codes] a private window starts with the codes of an extension allowed there, as a copy', async () => {
  const first = await launched()
  let profile = ''
  let id = ''
  try {
    await stubNativeDialogs(first.app)
    profile = profileDirOf(first.app) as string
    await installNode(first.app)
    id = (await install(first.app)).id
    expect(existsSync(grantsFile(profile, id))).toBe(true)

    // The switch on its details page: private windows run it.
    const details = await openExtensionsPage(first.app, `/details?id=${id}`, first.chrome)
    const toggle = details.locator('#section-private-windows input[type="checkbox"]')
    await toggle.waitFor()
    await toggle.click()
    await details.waitForSelector('#section-private-windows input:checked')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  // The node is let into private windows too, as the person does it in a normal one: the window's copy of the registry holds what is allowed there.
  allowNodeInPrivate(profile)

  const second = await launched({ args: ['--orivon-private'], reuseProfile: profile })
  try {
    expect(await verifierListening(second.app)).toBe(true)
    expect(await waitFor(async () => (await loadedExtensionCount(second.app)) === 1)).toBe(true)
    await waitRecovered(second.app)
    const report = await runOwnPage(second.app, id)
    expect(report.requested).toEqual(READS)
    expect(report.chainId).toEqual({ ok: true, value: 1 })
    expect(report.notRequestedNull).toBe(true)
    expect(await questionGone(second.app)).toBe(true)
    expect(await seam<string[]>(second.app, 'live'), 'the copy of the node answered in the private window').toContain(nodePrincipal())
  } finally {
    await closeElectron(second.app)
  }
}, TEST_TIMEOUT_MS)
