// The question an extension install asks says how far the extension reaches in the colour the one risk table gives it: all sites
// is a red row and the button that adds the extension needs two presses, a list of sites is an amber row and one press. Under
// them are the standards the extension uses from the browser and the Web3 Score of the copy ("not judged" when no site carries
// it). A declined question installs nothing and leaves no row in the registry of integrations; an accepted one adds the row, and
// removing the extension takes it away. The row comes back at the next start, and a Web Store install asks the same question.
//
// Fixtures: test/apps/extensions/all-sites/ (all sites, one standard code) and site-list/ (three named sites, no code).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extension-install-colours.test.ts
import { afterAll, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import type { QuestionText } from '../support/question-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { FIXTURES_DIR } from '../support/extensions-fixtures.js'
import { buildManifestCrx, makeRsaKeyPair } from './store-crx-support.js'
import { waitForExtensionsPage } from './extensions-e2e-helpers.js'
import { packetExtensionIds } from '../support/preinstalled-packets.js'

const ALL_SITES = { fixture: 'all-sites', name: 'Orivon E2E All Sites' }
const SITE_LIST = { fixture: 'site-list', name: 'Orivon E2E Site List' }
const TEST_TIMEOUT_MS = 180_000
const ADD = 'Add extension'
const AGREE = '.q .btn-row .btn[data-button="0"]'
const CANCEL = '.q .btn-row .btn[data-button="1"]'

interface Outcome { readonly installed: boolean, readonly entry?: { readonly id: string } }
interface Row { readonly id: string, readonly type: string, readonly name: string, readonly state: string, readonly builtIn: boolean, readonly uses?: ReadonlyArray<{ readonly code: string }> }

let store: Server | undefined

afterAll(async () => {
  if (store !== undefined) await new Promise<void>((resolve) => { store?.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function launched (options: { env?: Record<string, string>, reuseProfile?: string } = {}): Promise<ElectronApplication> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], sandbox: true, env: options.env ?? {}, ...(options.reuseProfile === undefined ? {} : { reuseProfile: options.reuseProfile }) })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  await stubNativeDialogs(app)
  return app
}

/** Starts the install of a fixture folder as "Load extension" does, returning the pending outcome. */
function installFolder (app: ElectronApplication, fixture: string): Promise<Outcome> {
  return app.evaluate(async (_electron, dir: string) => {
    const hook = (globalThis as unknown as { __orivonDevExtensionsInstall?: { installFromFolder: (dir: string) => Promise<Outcome> } }).__orivonDevExtensionsInstall
    if (hook === undefined) throw new Error('the install test hook is not installed: build with scripts/build/build-e2e.mjs')
    return await hook.installFromFolder(dir)
  }, join(FIXTURES_DIR, fixture))
}

/** The panel once its guard is over, and what it says. */
async function asked (app: ElectronApplication): Promise<{ panel: Page, said: QuestionText }> {
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  return { panel, said: await readQuestion(panel) }
}

/** One press of the button at `selector`, the way a person makes it: the pointer arrives on the button after the guard. */
async function pressOnce (panel: Page, selector: string): Promise<void> {
  await panel.locator('.q .q-message').first().hover()
  const button = panel.locator(selector)
  await button.hover()
  await button.click()
}

/** The extension rows the spec's installs added: the extension a packet carries is a row of a new profile, and is not one of them. */
const rowsOf = async (app: ElectronApplication): Promise<readonly Row[]> =>
  await app.evaluate((_electron, packets) => (globalThis as unknown as { __orivonDevIntegrations: { entries: () => readonly Row[] } }).__orivonDevIntegrations.entries().filter((row) => row.type === 'extension' && !row.builtIn && !packets.includes(row.id)), packetExtensionIds(app).map((id) => `chrome-extension://${id}`)) as readonly Row[]

const loadedNames = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => extension.name))

it('all sites is a red row and the button needs two presses; declining installs nothing, and the row comes and goes with the extension', async () => {
  const app = await launched()
  try {
    // Declined: nothing is installed and no row is kept.
    const declined = installFolder(app, ALL_SITES.fixture)
    const first = await asked(app)
    expect(first.said.title).toBe(`Load “${ALL_SITES.name}”?`)
    expect(first.said.warning).toBe(true)
    expect(first.said.buttons).toEqual(['Cancel', ADD])
    expect(first.said.choices[0]).toBe('Read and change all your data on all websites')
    expect(first.said.risks[0]).toBe('High')
    expect(first.said.choices[1]).toMatch(/^Uses from your browser: /)
    expect(first.said.facts).toEqual(['Web3 Score: not judged'])
    expect(await waitFor(async () => (await readQuestion(first.panel)).doubleNote.startsWith(`Press ${ADD} twice`))).toBe(true)
    await pressOnce(first.panel, CANCEL)
    expect((await declined).installed).toBe(false)
    expect(await questionGone(app)).toBe(true)
    expect(await rowsOf(app)).toEqual([])
    expect(await loadedNames(app)).not.toContain(ALL_SITES.name)

    // Accepted: the first press only waits for the second, and nothing is installed until it is made.
    const installing = installFolder(app, ALL_SITES.fixture)
    const { panel } = await asked(app)
    const agree = panel.locator(AGREE)
    await pressOnce(panel, AGREE)
    expect(await waitFor(async () => (await agree.textContent()) === 'Press again')).toBe(true)
    expect(await questionGone(app)).toBe(false)
    expect(await loadedNames(app)).not.toContain(ALL_SITES.name)
    await agree.click()
    const outcome = await installing
    expect(outcome.installed).toBe(true)
    const id = outcome.entry?.id ?? ''
    expect(await waitFor(async () => (await rowsOf(app)).length === 1)).toBe(true)
    expect(await rowsOf(app)).toMatchObject([{ id: `chrome-extension://${id}`, type: 'extension', name: ALL_SITES.name, state: 'on', uses: [{ code: 'ETH_NET_0_1_READONLY' }] }])

    // Switched on the integrations page, as a person does: the extension itself is unloaded, and loaded again.
    const integrations = await openIntegrations(app, findChrome(app))
    const ask = async (command: object): Promise<unknown> =>
      await integrations.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
    const ref = { id: `chrome-extension://${id}`, key: 'extension' }
    expect(await ask({ type: 'setState', ...ref, state: 'off' })).toEqual({ ok: true })
    expect(await waitFor(async () => !(await loadedNames(app)).includes(ALL_SITES.name))).toBe(true)
    expect(await rowsOf(app)).toMatchObject([{ state: 'off' }])
    expect(await ask({ type: 'setState', ...ref, state: 'on' })).toEqual({ ok: true })
    expect(await waitFor(async () => (await loadedNames(app)).includes(ALL_SITES.name))).toBe(true)
    expect(await rowsOf(app)).toMatchObject([{ state: 'on' }])

    // Removed on the extensions page, as a person does: its row goes with it.
    await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('extensions.open') })
    const page = await waitForExtensionsPage(app)
    await page.waitForSelector('.ext-list')
    const remove = page.locator('.ext-card', { has: page.locator('.ext-name', { hasText: ALL_SITES.name }) }).locator('button', { hasText: 'Remove' })
    await remove.click()
    await remove.click()
    expect(await waitFor(async () => (await rowsOf(app)).length === 0)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('a list of sites is an amber row and one press adds it; its row is back after the next start', async () => {
  const first = await launched()
  let profile = ''
  let id = ''
  try {
    profile = profileDirOf(first) as string
    const installing = installFolder(first, SITE_LIST.fixture)
    const { panel, said } = await asked(first)
    expect(said.title).toBe(`Load “${SITE_LIST.name}”?`)
    expect(said.warning).toBe(false)
    expect(said.choices).toEqual(['Read and change your data on 3 sites: a.example, b.example, c.example'])
    expect(said.risks[0]).toBe('Medium')
    expect(said.facts).toEqual(['Web3 Score: not judged'])
    expect(said.doubleNote).toBe('')
    await pressOnce(panel, AGREE)
    const outcome = await installing
    expect(outcome.installed).toBe(true)
    id = outcome.entry?.id ?? ''
    expect(await questionGone(first)).toBe(true)
    expect(await waitFor(async () => (await rowsOf(first)).length === 1)).toBe(true)
  } finally {
    await closeElectron(first, { keepProfile: true })
  }

  const second = await launched({ reuseProfile: profile })
  try {
    expect(await waitFor(async () => (await rowsOf(second)).length === 1)).toBe(true)
    expect(await rowsOf(second)).toMatchObject([{ id: `chrome-extension://${id}`, type: 'extension', name: SITE_LIST.name, state: 'on', uses: [] }])
  } finally {
    await closeElectron(second)
  }
}, TEST_TIMEOUT_MS)

it('an install from the Chrome Web Store asks the same question, with its own title', async () => {
  const dev = makeRsaKeyPair()
  const publisher = makeRsaKeyPair()
  const manifest = { manifest_version: 3, name: 'Orivon E2E Store Colours', version: '1.0.0', host_permissions: ['<all_urls>'] }
  const crx = buildManifestCrx(manifest, dev, publisher)
  const http = createServer((req, res) => {
    if (req.url !== `/${crx.id}.crx`) { res.writeHead(404); res.end(); return }
    res.writeHead(200, { 'content-type': 'application/x-chrome-extension' })
    res.end(crx.bytes)
  })
  await new Promise<void>((resolve) => { http.listen(0, '127.0.0.1', resolve) })
  store = http
  const address = http.address()
  if (address === null || typeof address === 'string') throw new Error('the fixture server did not report a port')
  const app = await launched({ env: { ORIVON_TEST_STORE_BASE_URL: `http://127.0.0.1:${String(address.port)}`, ORIVON_TEST_STORE_PUBLISHER_KEY_HASH: createHash('sha256').update(publisher.publicKey).digest().toString('hex') } })
  try {
    expect(await waitFor(async () => await app.evaluate(() => typeof (globalThis as unknown as { __orivonDevExtensionsStore?: unknown }).__orivonDevExtensionsStore === 'object'))).toBe(true)
    const installing = app.evaluate(async (_electron, extensionId: string) => {
      const hook = (globalThis as unknown as { __orivonDevExtensionsStore: { installFromStore: (id: string) => Promise<Outcome> } }).__orivonDevExtensionsStore
      return await hook.installFromStore(extensionId)
    }, crx.id)
    const { panel, said } = await asked(app)
    expect(said.title).toBe('Add “Orivon E2E Store Colours” to Orivon?')
    expect(said.warning).toBe(true)
    expect(said.choices[0]).toBe('Read and change all your data on all websites')
    expect(said.risks[0]).toBe('High')
    expect(said.facts).toEqual(['Web3 Score: not judged'])
    await pressOnce(panel, AGREE)
    expect(await waitFor(async () => (await panel.locator(AGREE).textContent()) === 'Press again')).toBe(true)
    await panel.locator(AGREE).click()
    expect((await installing).installed).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
