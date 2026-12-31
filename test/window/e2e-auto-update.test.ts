// The automatic update against a local server: a signed release at the name is downloaded and made ready with no
// question, the name failing asks once whether GitHub may serve it and a yes goes on, and switched off in Settings it
// does nothing. The list is signed with a key pair made here (ORIVON_TEST_UPDATE_KEY), the two sources are stood in by
// ORIVON_TEST_UPDATE_NAME_URL and ORIVON_TEST_UPDATE_GITHUB_URL, and ORIVON_TEST_UPDATE_INSTALLER=record stands in an
// installer that replaces nothing and writes what it was asked to do to the profile.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { focusWebContents, underVirtualDisplay } from '../support/focus-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000
const VERSION = '99.0.0'
const TAG = `v${VERSION}`
// The name the recording installer asks for.
const PACKAGE = `orivon-${VERSION}-record`
const BYTES = Buffer.from('not a real package')

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const LIST = Buffer.from(JSON.stringify({
  format: 'orivon-update/1',
  version: VERSION,
  files: [{ name: PACKAGE, size: BYTES.length, sha256: createHash('sha256').update(BYTES).digest('hex') }]
}))
const SIGNATURE = sign(null, LIST, privateKey).toString('base64')

let server: Server
let origin = ''
let nameAnswers = true
let requests: string[] = []

const FILES: Record<string, Buffer | string> = { 'orivon-update.json': LIST, 'orivon-update.json.sig': SIGNATURE, [PACKAGE]: BYTES }

beforeAll(async () => {
  server = createServer((request, response) => {
    const url = request.url ?? '/'
    requests.push(url)
    if (url === '/github/releases') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify([{
        tag_name: TAG,
        draft: false,
        prerelease: false,
        published_at: '2020-01-01T00:00:00Z',
        assets: Object.keys(FILES).map((name) => ({ name }))
      }]))
      return
    }
    const match = /^\/(name|github\/releases\/download\/v99\.0\.0)\/([^/?]+)$/.exec(url)
    const file = match === null ? undefined : FILES[match[2] as string]
    if (match !== null && file !== undefined) {
      if (match[1] === 'name' && !nameAnswers) { response.statusCode = 500; response.end(); return }
      response.end(file)
      return
    }
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>Update fixture</title><h1>Update fixture</h1>')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

beforeEach(() => { nameAnswers = true; requests = [] })

afterAll(async () => {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Record_ { ready: { version: string } | null, restarts: number, discards: number }
interface Launched { app: ElectronApplication, chrome: Page, userData: string, installed: () => Record_ | undefined }

/** A window in use on a fixture page, with a newer release for the notice to see as well. */
async function launched (): Promise<Launched> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: {
      ORIVON_TEST_UPDATE_RELEASE: TAG,
      ORIVON_TEST_UPDATE_INSTALLER: 'record',
      ORIVON_TEST_UPDATE_NAME_URL: `${origin}/name`,
      ORIVON_TEST_UPDATE_GITHUB_URL: `${origin}/github`,
      ORIVON_TEST_UPDATE_KEY: PUBLIC_PEM
    }
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  await stubNativeDialogs(app)
  const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
  const file = join(userData, 'update-installer.json')
  await clickAddressBarRetrying(chrome, `${origin}/`)
  expect((await waitForTab(chrome, { address: `${origin}/` })).ok).toBe(true)
  await focusWebContents(app, `${origin}/`)
  return { app, chrome, userData, installed: () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record_ : undefined }
}

/** Runs one scheduled look, which a test launch does not run by itself; the question it may ask stays open. */
const look = async (app: ElectronApplication): Promise<void> => {
  await app.evaluate(() => { void (globalThis as unknown as { __orivonDevUpdateCheckNow?: () => Promise<void> }).__orivonDevUpdateCheckNow?.() })
}

async function openSettingsAbout (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/about') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('.layout')
  return page
}

const run = it.skipIf(!underVirtualDisplay())

run('downloads a newer signed release from the name and shows it ready, asking nothing', async () => {
  const { app, chrome, installed } = await launched()
  try {
    await look(app)
    expect(await waitFor(() => installed()?.ready?.version === VERSION)).toBe(true)
    expect(requests).toContain(`/name/${PACKAGE}`)
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app)).toBe(true)

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { newTab: () => void } }).orivonShell.newTab() })
    expect(await waitFor(() => app.windows().some((w) => w.url().includes('/newtab/')))).toBe(true)
    const dashboard = app.windows().find((w) => w.url().includes('/newtab/')) as Page
    await dashboard.waitForSelector('#update-pill:not([hidden])')
    expect((await dashboard.locator('#update-pill').textContent())?.trim()).toBe('Restart to update')
    expect(await dashboard.locator('#update-pill').getAttribute('title')).toBe(`Orivon ${VERSION} is ready. It is installed when you close the browser, or now if you restart.`)

    const settings = await openSettingsAbout(app, chrome)
    await settings.waitForSelector('#row-updates-state')
    expect(await settings.locator('#row-updates-state').textContent()).toContain(`Orivon ${VERSION} is ready. It is installed when you close the browser.`)
    expect(installed()?.restarts).toBe(0)
    await settings.click('#row-updates-restart button')
    expect(await waitFor(() => installed()?.restarts === 1)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

run('asks about GitHub when the name does not answer, and a yes downloads from there and is remembered', async () => {
  nameAnswers = false
  const { app, userData, installed } = await launched()
  try {
    await look(app)
    const said = await readQuestion(await waitQuestion(app))
    expect(said.title).toBe(`Orivon ${VERSION} is out, but could not be fetched`)
    expect(said.buttons).toEqual(['Not now', 'Update from GitHub'])
    expect(installed()?.ready ?? null).toBeNull()

    await answerQuestion(app, 'Update from GitHub')
    expect(await waitFor(() => installed()?.ready?.version === VERSION)).toBe(true)
    expect(requests).toContain(`/github/releases/download/${TAG}/${PACKAGE}`)
    expect(await waitFor(() => readFileSync(join(userData, 'settings.json'), 'utf8').includes('"updates.github"'))).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

run('keeps the Update Orivon button after Not now, and a press asks about GitHub again', async () => {
  nameAnswers = false
  const { app, chrome, installed } = await launched()
  try {
    await look(app)
    await waitQuestion(app)
    await answerQuestion(app, 'Not now')
    expect(await waitFor(async () => await questionGone(app))).toBe(true)

    await chrome.evaluate(() => { (window as unknown as { orivonShell: { newTab: () => void } }).orivonShell.newTab() })
    expect(await waitFor(() => app.windows().some((w) => w.url().includes('/newtab/')))).toBe(true)
    const dashboard = app.windows().find((w) => w.url().includes('/newtab/')) as Page
    await dashboard.waitForSelector('#update-pill:not([hidden])')
    expect((await dashboard.locator('#update-pill').textContent())?.trim()).toBe('Update Orivon')
    expect(await dashboard.locator('#update-pill').getAttribute('title')).toBe(`Orivon ${VERSION} is out, but could not be fetched from latest.orivonstack.eth.`)
    expect(await questionGone(app)).toBe(true)

    await focusWebContents(app, dashboard.url())
    await dashboard.click('#update-pill')
    const said = await readQuestion(await waitQuestion(app))
    expect(said.title).toBe(`Orivon ${VERSION} is out, but could not be fetched`)
    await answerQuestion(app, 'Update from GitHub')
    expect(await waitFor(() => installed()?.ready?.version === VERSION)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

run('does nothing once switched off in Settings, and the question offers the download pages as before', async () => {
  const { app, chrome, installed } = await launched()
  try {
    const settings = await openSettingsAbout(app, chrome)
    const automatic = settings.locator('#row-updates-install input[type=checkbox]')
    await automatic.waitFor()
    await automatic.click()
    expect(await waitFor(async () => !(await automatic.isChecked()))).toBe(true)
    requests = []
    await focusWebContents(app, settings.url())
    await look(app)
    const said = await readQuestion(await waitQuestion(app))
    expect(said.title).toBe(`Orivon ${VERSION} is available`)
    await answerQuestion(app, 'Not now')
    await delay(ABSENCE_SETTLE_MS)
    expect(requests.filter((url) => url.startsWith('/name/') || url.startsWith('/github/'))).toEqual([])
    expect(installed()).toBeUndefined()
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
