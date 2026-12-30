// A site is told the same browser whatever its name is: the User-Agent, the client hints, `navigator.userAgentData` and
// `window.chrome` of a page on Google's sign-in hosts are those of a page anywhere else. Google's sign-in compares them, and
// refuses a browser whose parts disagree ("This browser or app may not be secure"), so a host that is told something of its
// own is a host nobody can sign in on. A local server stands in for every name: nothing here reaches Google, which
// refuses any browser a test drives. How to ask it by hand is in src/main/shell/DESIGN.md (`user-agent.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/page/e2e-one-identity.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'

const PLAIN = 'plain.example'
const SIGN_IN = ['accounts.google.com', 'accounts.youtube.com']

let app: ElectronApplication
let chrome: Page
let server: Server
let dir: string
/** The identity headers of the last request for each `host/path`. */
const sent = new Map<string, Record<string, unknown>>()

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-one-identity-'))
  const { cert, key, spki } = selfSigned(dir, [PLAIN, ...SIGN_IN])
  server = createServer({ cert, key }, (request, response) => {
    const named = Object.entries(request.headers).filter(([name]) => name === 'user-agent' || name === 'accept-language' || name.startsWith('sec-ch-ua'))
    sent.set(`${request.headers.host ?? ''}${request.url ?? ''}`, Object.fromEntries(named))
    if (request.url === '/leave') { response.writeHead(302, { location: `https://${PLAIN}/landed` }).end(); return }
    html(response, `<!doctype html><title>who</title><script>
      window.atStart = { userAgent: navigator.userAgent, brands: (navigator.userAgentData || { brands: null }).brands, chrome: Object.keys(window.chrome || {}).sort() }
      window.asked = fetch('/part').then(() => true)</script>`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  const rules = [PLAIN, ...SIGN_IN].map((name) => `MAP ${name} 127.0.0.1:${String(port)}`)
  const launched = await launchShell({ args: [`--host-resolver-rules=${rules.join(', ')}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${spki}`] })
  app = launched.app
  chrome = launched.chrome
}, 180_000)

afterAll(async () => {
  await closeElectron(app)
  await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Told { page: unknown, document: unknown, part: unknown }

const atStart = async (view: Page): Promise<Record<string, unknown>> => await view.evaluate(async () => {
  const page = window as unknown as { asked: Promise<boolean>, atStart: Record<string, unknown> }
  await page.asked
  return page.atStart
})

/** What a page on `host` read before its own first script ended, and what its two requests carried. */
async function toldOn (host: string): Promise<Told> {
  const page = await atStart(await visit(app, chrome, `https://${host}/`))
  return { page, document: sent.get(`${host}/`), part: sent.get(`${host}/part`) }
}

it('[app:one-browser-identity-on-every-host] a page on Google\'s sign-in hosts is told the same browser as a page anywhere else', async () => {
  const plain = await toldOn(PLAIN)
  expect(plain.page).toMatchObject({ userAgent: expect.stringMatching(/ Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/) as unknown, chrome: ['app', 'csi', 'loadTimes'] })
  expect(plain.part).toMatchObject({ 'sec-ch-ua': expect.stringContaining('Chromium') as unknown })
  for (const host of SIGN_IN) expect(await toldOn(host), host).toEqual(plain)
}, QA_TEST_TIMEOUT_MS)

it('[app:one-browser-identity-on-every-host] a page a sign-in host sends the tab on to is told that browser from its first script', async () => {
  const plain = await toldOn(PLAIN)
  await visit(app, chrome, `https://${SIGN_IN[0] ?? ''}/`)
  await app.evaluate(({ webContents }, address) => {
    const tab = webContents.getAllWebContents().find((one) => one.getURL().startsWith('https://accounts.google.com/'))
    void tab?.executeJavaScript(`location.href = ${JSON.stringify(address)}`)
  }, `https://${SIGN_IN[0] ?? ''}/leave`)
  const landed = `https://${PLAIN}/landed`
  await expect.poll(() => app.windows().some((one) => one.url() === landed), { timeout: 20_000 }).toBe(true)
  const view = app.windows().find((one) => one.url() === landed) as Page
  expect(await atStart(view)).toEqual(plain.page)
  expect(sent.get(`${PLAIN}/landed`)).toEqual(plain.document)
}, QA_TEST_TIMEOUT_MS)
