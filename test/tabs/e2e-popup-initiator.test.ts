// An address a page opens with `noopener` is loaded as the page's own request, not as one the person typed: the other
// site sees a cross-site request without its `SameSite=Strict` cookie, the opener link stays cut.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findChrome, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'

interface Seen { site: string | undefined, cookie: string }
const seen: Seen[] = []
let server: Server
let here = ''
let there = ''

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? ''
    response.setHeader('content-type', 'text/html')
    if (path === '/sign-in') response.setHeader('set-cookie', 'session=1; SameSite=Strict; Path=/')
    if (path === '/act') seen.push({ site: request.headers['sec-fetch-site'] as string | undefined, cookie: request.headers.cookie ?? '' })
    if (path === '/from') response.end(`<!doctype html><title>From</title><button id="go" onclick="window.open('${there}/act', '_blank', 'noopener')">go</button>`)
    else response.end('<!doctype html><title>There</title><p>ok</p>')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = String((server.address() as AddressInfo).port)
  here = `http://localhost:${port}`
  there = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('sends a noopener open as the page\'s own cross-site request', async () => {
  const app = await launchElectron({ appPath: '.', args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] })
  try {
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    const chrome = findChrome(app)
    await clickAddressBarRetrying(chrome, `${there}/sign-in`)
    expect((await waitForTab(chrome, { address: `${there}/sign-in` })).ok).toBe(true)
    await clickAddressBarRetrying(chrome, `${here}/from`)
    expect((await waitForTab(chrome, { address: `${here}/from` })).ok).toBe(true)
    expect(await waitFor(() => findViewShowing(app, chrome, `${here}/from`) !== undefined && findViewShowing(app, chrome, `${here}/from`) !== null)).toBe(true)
    const from = findViewShowing(app, chrome, `${here}/from`) as Page
    await from.click('#go')
    expect(await waitFor(() => seen.length === 1)).toBe(true)
    expect(seen[0]).toEqual({ site: 'cross-site', cookie: '' })
  } finally {
    await closeElectron(app)
  }
}, 120_000)
