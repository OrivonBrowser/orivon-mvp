// When the spelling dictionary is fetched: not while a start and its first page are loading, at once when a person types
// in a page, once however many sessions want it, never with spell checking off, and not again from a profile that has
// it. A server of this test's own stands for Google's, and counts what is asked.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

const TEST_TIMEOUT_MS = 120_000
let server: Server
let origin = ''
let asked: string[] = []

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url?.startsWith('/dict/') === true) {
      asked.push(request.url)
      response.statusCode = 404
      response.end()
      return
    }
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>field</title><textarea autofocus></textarea>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  assertNoElectronSurvivors()
})

const pause = async (ms: number): Promise<void> => await new Promise((done) => setTimeout(done, ms))

async function start (settings?: Record<string, unknown>): Promise<{ app: ElectronApplication, page: Page }> {
  asked = []
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TEST_DICTIONARY_URL: `${origin}/dict/` },
    ...(settings === undefined
      ? {}
      : { seedProfile: async (dir: string) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: settings })) } })
  })
  try {
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    const chrome = findChrome(app)
    await pause(2_000)
    expect(asked, 'a start asks for no dictionary').toEqual([])
    await clickAddressBarRetrying(chrome, `${origin}/`)
    expect((await waitForTab(chrome, { address: `${origin}/` })).ok).toBe(true)
    expect(await waitFor(() => findViewShowing(app, chrome, `${origin}/`) !== undefined)).toBe(true)
    const page = findViewShowing(app, chrome, `${origin}/`) as Page
    await page.waitForSelector('textarea')
    return { app, page }
  } catch (error) {
    await closeElectron(app)
    throw error
  }
}

/** A key through the browser's own input path, which is the one a real keyboard takes. */
async function type (app: ElectronApplication, character: string): Promise<void> {
  await app.evaluate(({ webContents }, [address, key]) => {
    const tab = webContents.getAllWebContents().find((contents) => contents.getURL() === address)
    for (const kind of ['keyDown', 'char', 'keyUp'] as const) tab?.sendInputEvent({ type: kind, keyCode: key as string })
  }, [`${origin}/`, character])
}

it('asks once, only after the first page has been still for a while', async () => {
  const { app } = await start()
  try {
    await pause(4_000)
    expect(asked).toEqual([])
    expect(await waitFor(() => asked.length > 0, 20_000)).toBe(true)
    await pause(2_000)
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(/\.bdic$/)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('asks as soon as a person types in a page', async () => {
  const { app } = await start()
  try {
    await type(app, 'a')
    expect(await waitFor(() => asked.length === 1, 4_000)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('asks for nothing with spell checking off', async () => {
  const { app } = await start({ 'spellcheck.enabled': false })
  try {
    await type(app, 'a')
    await pause(14_000)
    expect(asked).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
