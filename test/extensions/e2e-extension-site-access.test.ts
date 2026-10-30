// An extension's site-access list end to end. The content-marker fixture runs on every page; limited to one site it
// runs there and nowhere else, the loaded manifest is the cut-down copy, the choice survives a relaunch, and
// "All sites" brings the wide access back. Two names stand for two sites, both served by one fixture server.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/extensions/e2e-extension-site-access.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { delay, evaluateRetrying, waitFor } from '../support/smoke-helpers.mjs'
import { html, launchShell, startServer, visit, type FixtureServer } from '../support/qa-helpers.js'
import { seedFixture, waitRecovered } from './extensions-e2e-helpers.js'

const TEST_TIMEOUT_MS = 240_000
const SITE_A = 'site-a.test'
const SITE_B = 'site-b.test'
const SETTLE_MS = 1_500

let server: FixtureServer | undefined

afterAll(async () => {
  await server?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const resolver = (origin: string): string => {
  const target = origin.replace('http://', '')
  return `--host-resolver-rules=MAP ${SITE_A} ${target}, MAP ${SITE_B} ${target}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
}

interface Launched { app: ElectronApplication, chrome: Page, id: string }

async function launch (origin: string, reuseProfile?: string): Promise<Launched> {
  let id = ''
  const shell = await launchShell({
    sandbox: true,
    args: [resolver(origin)],
    ...(reuseProfile === undefined ? { seedProfile: async (dir: string) => { id = seedFixture(dir, 'content-marker') } } : { reuseProfile })
  })
  expect(await waitFor(async () => (await shell.app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().length)) === 1)).toBe(true)
  await waitRecovered(shell.app)
  if (reuseProfile !== undefined) id = await shell.app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions()[0]?.id ?? '')
  return { ...shell, id }
}

/** The patterns the loaded copy's content scripts match: what the library actually runs. */
async function loadedMatches (app: ElectronApplication, id: string): Promise<string[][]> {
  return await app.evaluate(({ session }, extensionId) => {
    const scripts = (session.defaultSession.extensions.getExtension(extensionId)?.manifest as { content_scripts?: Array<{ matches: string[] }> } | undefined)?.content_scripts ?? []
    return scripts.map((script) => script.matches)
  }, id)
}

/** Opens the extensions page in the tab in front and asks its domain, the way the page does. */
async function ask (app: ElectronApplication, chrome: Page, command: object): Promise<unknown> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('extensions', '/') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://extensions')))).toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://extensions')) as Page
  await page.waitForLoadState('load')
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('extensions', body), command)
}

let visits = 0

/** Whether the fixture's content script ran on a fresh visit of `url`: it has run by the time the page is idle, so a short settle covers an absence.
 * Each visit asks for a page of its own: a tab left showing the same address would answer for the visit with the marker it already holds. */
async function marked (app: ElectronApplication, chrome: Page, url: string): Promise<boolean> {
  visits += 1
  const view = await visit(app, chrome, `${url}visit-${visits}`)
  const ran = await waitFor(async () => await evaluateRetrying(view, () => document.documentElement.dataset['orivonExtensionMarker']) === 'ran', SETTLE_MS)
  if (!ran) await delay(SETTLE_MS)
  return ran
}

function siteAccessOf (userData: string): { mode: string, sites: string[] } | undefined {
  try {
    const file = JSON.parse(readFileSync(join(userData, 'extensions', 'prefs.json'), 'utf8')) as { extensions: Record<string, { siteAccess?: { mode: string, sites: string[] } }> }
    return Object.values(file.extensions)[0]?.siteAccess
  } catch {
    return undefined
  }
}

it('runs the content script only on the listed site, keeps that across a relaunch, and runs it everywhere again for all sites', async () => {
  server = await startServer((_req, res) => { html(res, '<title>site-access-fixture</title><body>fixture</body>') })
  const urlA = `http://${SITE_A}/`
  const urlB = `http://${SITE_B}/`
  let { app, chrome, id } = await launch(server.origin)
  let profile = ''
  try {
    profile = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    expect(await loadedMatches(app, id)).toEqual([['<all_urls>']])
    expect(await marked(app, chrome, urlA), 'all sites: runs on site A').toBe(true)
    expect(await marked(app, chrome, urlB), 'all sites: runs on site B').toBe(true)

    // A name for a site that is no site, and a mode that is not offered, change nothing.
    expect(await ask(app, chrome, { type: 'setSiteAccess', id, mode: 'sites', sites: ['*'] })).toMatchObject({ ok: false })
    expect(await ask(app, chrome, { type: 'setSiteAccess', id, mode: 'click', sites: [] })).toBeUndefined()
    expect(siteAccessOf(profile)).toBeUndefined()

    expect(await ask(app, chrome, { type: 'setSiteAccess', id, mode: 'sites', sites: [SITE_A] })).toEqual({ ok: true })
    expect(await waitFor(async () => JSON.stringify(await loadedMatches(app, id)) === JSON.stringify([[`*://${SITE_A}/*`]]), 20_000), 'the extension reloaded with the cut-down matches').toBe(true)
    // The store writes after a short delay.
    expect(await waitFor(() => siteAccessOf(profile)?.mode === 'sites', 10_000), 'the choice is saved in the profile').toBe(true)
    expect(siteAccessOf(profile)).toEqual({ mode: 'sites', sites: [`*://${SITE_A}/*`] })
    expect(await marked(app, chrome, urlA), 'limited: runs on the listed site').toBe(true)
    expect(await marked(app, chrome, urlB), 'limited: does not run off the list').toBe(false)
  } finally {
    await closeElectron(app, { keepProfile: true })
  }

  // The limit is the profile's: it is applied before the extension loads again.
  ;({ app, chrome, id } = await launch(server.origin, profile))
  try {
    expect(await loadedMatches(app, id)).toEqual([[`*://${SITE_A}/*`]])
    expect(await marked(app, chrome, urlA), 'after a relaunch: runs on the listed site').toBe(true)
    expect(await marked(app, chrome, urlB), 'after a relaunch: does not run off the list').toBe(false)

    expect(await ask(app, chrome, { type: 'setSiteAccess', id, mode: 'all', sites: [SITE_A] })).toEqual({ ok: true })
    expect(await waitFor(async () => JSON.stringify(await loadedMatches(app, id)) === JSON.stringify([['<all_urls>']]), 20_000), 'all sites: the wide matches are back').toBe(true)
    expect(await marked(app, chrome, urlB), 'all sites again: runs on site B').toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
