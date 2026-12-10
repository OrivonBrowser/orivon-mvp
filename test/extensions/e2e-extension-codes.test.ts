// An extension asks for standard codes in the `orivon` key of its manifest, and its own pages call `orivon.use` as the extension
// (`chrome-extension://<id>`). The person is told at install what it will use and answers once; the codes it asked for are
// then granted, a code it did not ask for resolves to null with no question, and nothing an extension runs on a website's page
// is handed more than that page's own code is: a content script in the page's main world is refused, one in the isolated world
// has no `window.orivon`, and a service worker has none either. Removing the extension removes what it held, and a private
// window starts with the same codes as a copy.
//
// Fixture: test/apps/extensions/codes-extension/ asks for ETH_NET_0_1_READONLY, which the network node a developer loads from a folder
// answers (test/apps/integrations/node-pages/eth/: a page that holds one static chain), loaded through the Unpacked view and placed first
// among the providers of the code. A private window runs the node as a copy when its own 'Allow in private windows' switch is on, as for
// an installed one, and answers nothing from it when that switch is off.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extension-codes.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { answerAndRead, answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { FIXTURES_DIR } from '../support/extensions-fixtures.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { openSite, runCode, verifierListening } from '../integrations/code-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { seam } from '../integrations/channel-support.js'
import { ETH_NODE_ID, allowEthNodeInPrivateWindows, ethNodeRow, installEthNodeFromFolder } from '../integrations/eth-node-support.js'
import { siteFolder } from '../support/unpacked-support.js'
import type { SiteFolder } from '../support/unpacked-support.js'
import { rigLaunchEnv, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { hostPartition } from '../../src/main/integration-host/host-partition.js'
import { bundleFolder } from '../../src/main/integrations/bundle-folder.js'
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

/** The node's files as loaded, and the same node answering chain 2: what a window reads from it says whether it runs the files pinned at the load or the folder's present ones. */
const NODE_FILES = ethNodePageSiteFiles({ uses: [] })
const MOVED_NODE_FILES = { ...NODE_FILES, 'node.js': (NODE_FILES['node.js'] as string).replace('const CHAIN_ID = 1', 'const CHAIN_ID = 2') }

let rig: Rig
/** The folder the node is loaded from: no site, name or content store serves it, and the browser reads it once and serves it at an address of its own under `.invalid`. */
let folder: SiteFolder | undefined
const servers: AppServer[] = []

beforeAll(async () => {
  rig = await startRig({}, {})
  folder = siteFolder('codes-node', NODE_FILES)
}, 60_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rig?.close()
  folder?.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const env = (): Record<string, string> => rigLaunchEnv(rig, {})
const nodeFolder = (): SiteFolder => folder as SiteFolder
const nodeRow = (): string => ethNodeRow(nodeFolder().origin)
const nodePrincipal = (): string => integrationPrincipal(nodeFolder().origin, ETH_NODE_ID) ?? ''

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

/** Sets the node's answer to 'Allow in private windows' to Off in a profile that is not running, as the person's switch leaves it. */
function refuseNodeInPrivate (profile: string): void {
  const file = join(profile, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  const ours = record.entries.filter((entry) => entry.id === nodeRow())
  expect(ours.map((entry) => entry.id), 'the node is among the installed rows, once').toEqual([nodeRow()])
  expect(ours.map((entry) => entry.privateWindows), 'the node was allowed in private windows').toEqual([true])
  for (const entry of ours) entry.privateWindows = false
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
    await installEthNodeFromFolder(app, chrome, nodeFolder())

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

/** What the extension's own page is handed for the read code: the names of the handle, or null when nothing answers it. */
async function readonlyHandle (app: ElectronApplication, id: string): Promise<readonly string[] | null> {
  const contents = await openExtensionPage(app, id, 'page.html')
  return await app.evaluate(async ({ webContents }, [contentsId]: [number]) =>
    await webContents.fromId(contentsId)?.executeJavaScript(
      "window.orivon.use('ETH_NET_0_1_READONLY').then(function (handle) { return handle === null ? null : Object.keys(handle).filter(function (name) { return name !== 'code' }).sort() })", true) as unknown, [contents] as [number]) as readonly string[] | null
}

/**
 * What a private window must leave as it found it: every file the profile keeps of its integrations (their rows, the folders loaded, what each was allowed, the pinned files and what they hold), of the codes
 * granted, of the settings and of the storage of the node's page, each as a digest of what it holds, so a file written, rewritten or left behind shows by its name.
 */
function profileRecords (profile: string): Record<string, string> {
  const found: Record<string, string> = {}
  const visit = (relative: string): void => {
    const path = join(profile, relative)
    if (!existsSync(path)) { found[relative] = 'absent'; return }
    if (statSync(path).isDirectory()) {
      found[relative] = 'folder'
      for (const name of readdirSync(path).sort()) visit(join(relative, name))
    } else {
      found[relative] = createHash('sha256').update(readFileSync(path)).digest('hex')
    }
  }
  const storage = (hostPartition(nodeFolder().origin, ETH_NODE_ID) ?? '').replace(/^persist:/, '')
  for (const relative of ['integrations', 'grants', 'settings.json', join('Partitions', storage)]) visit(relative)
  return found
}

/** What a private window answers of the folders: it holds none, and reloads none. */
async function holdsNoFolder (app: ElectronApplication, chrome: Page): Promise<void> {
  const page = await openIntegrations(app, chrome)
  const ask = async (command: object): Promise<unknown> => await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
  expect(await ask({ type: 'unpacked.list' }), 'the private window lists no folder').toMatchObject({ folders: [] })
  expect(await ask({ type: 'unpacked.reload', origin: nodeFolder().origin }), 'the private window reloads no folder').toMatchObject({ kind: 'unavailable' })
  expect(await page.locator('body').textContent(), 'no page of the private window names the folder').not.toContain(nodeFolder().path)
}

it('[app:extension-orivon-key-requests-codes] [app:unpacked-integration-follows-its-private-windows-switch] a private window starts with the codes of an extension allowed there, as a copy, and runs the node loaded from a folder only while its own switch allows it', async () => {
  const first = await launched()
  let profile = ''
  let id = ''
  try {
    await stubNativeDialogs(first.app)
    profile = profileDirOf(first.app) as string
    await installEthNodeFromFolder(first.app, first.chrome, nodeFolder())
    id = (await install(first.app)).id
    expect(existsSync(grantsFile(profile, id))).toBe(true)

    // The switch on its details page: private windows run it.
    const details = await openExtensionsPage(first.app, `/details?id=${id}`, first.chrome)
    const toggle = details.locator('#section-private-windows input[type="checkbox"]')
    await toggle.waitFor()
    await toggle.click()
    await details.waitForSelector('#section-private-windows input:checked')

    // The node is let into private windows too, as the person does it in a normal one, on the page of its row: the window's copy of the registry holds what is allowed there.
    await allowEthNodeInPrivateWindows(first.app, first.chrome, nodeFolder().origin)

    // The folder changes after it was loaded, and is not reloaded: a private window runs the files pinned at the load, never the folder's present ones.
    expect(MOVED_NODE_FILES['node.js'], 'the moved node answers another chain').not.toBe(NODE_FILES['node.js'])
    nodeFolder().put(MOVED_NODE_FILES)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const written = profileRecords(profile)

  // Allowed: the folder's node answers in the private window, from the copy of its pinned files.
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
    const privateData = await second.app.evaluate(({ app: electron }) => electron.getPath('userData'))
    expect(privateData, 'the private window keeps its files in a folder of its own').not.toBe(profile)
    expect(existsSync(bundleFolder(privateData, nodeFolder().origin)), 'the private window holds the copy of the pinned files').toBe(true)
    await holdsNoFolder(second.app, second.chrome)
  } finally {
    await closeElectron(second.app, { keepProfile: true })
  }
  expect(profileRecords(profile), 'the private window wrote nothing to the profile').toEqual(written)

  // The same row with the switch Off: the private window is given no copy of it, and nothing answers the extension's page there.
  refuseNodeInPrivate(profile)
  const refused = profileRecords(profile)
  const third = await launched({ args: ['--orivon-private'], reuseProfile: profile })
  try {
    expect(await verifierListening(third.app)).toBe(true)
    expect(await waitFor(async () => (await loadedExtensionCount(third.app)) === 1)).toBe(true)
    await waitRecovered(third.app)
    expect(await readonlyHandle(third.app, id), 'nothing answers the read code in a private window the node is not allowed in').toBeNull()
    expect(await questionGone(third.app)).toBe(true)
    expect(await seam<string[]>(third.app, 'live'), 'the node was not started in the private window').not.toContain(nodePrincipal())

    // Nothing answers because the node is not there, and not for another reason: the extension still holds its code in the window, and the registry the window was given holds no row of the node
    // (its host is refused as unknown, and says that the registry holds no row for its address) and none of the node's files.
    const privateData = await third.app.evaluate(({ app: electron }) => electron.getPath('userData'))
    expect(privateData, 'the private window keeps its files in a folder of its own').not.toBe(profile)
    expect(existsSync(grantsFile(privateData, id)), 'the extension holds its code in the private window').toBe(true)
    expect(await seam(third.app, 'start', nodePrincipal())).toEqual({ ok: false, reason: 'unknown' })
    const told = mainOutput(third.app).split('\n').filter((line) => line.includes('its host was not started (unknown)'))
    expect(told.some((line) => line.includes('no installed row of the registry holds this address')), `the pool's refusal said ${JSON.stringify(told)}`).toBe(true)
    expect(existsSync(bundleFolder(privateData, nodeFolder().origin)), 'the private window holds no file of the node').toBe(false)
    expect(profileRecords(profile), 'the private window wrote nothing to the profile').toEqual(refused)
  } finally {
    await closeElectron(third.app)
  }
}, TEST_TIMEOUT_MS * 2)
