// The shell's own pages under `npm run dev`: Settings, History, Profiles and a
// private window's first page load from the dev server. Starts a real Vite dev
// server for the renderer (electron.vite.config.ts's own `renderer` section,
// on a free port, never 5173, which a developer's own `npm run dev` may hold),
// launches Electron against it with `ELECTRON_RENDERER_URL` exactly as
// `electron-vite dev` does, and asserts every shell page renders real
// content rather than an empty `#app`. e2e-internal-pages.test.ts covers the
// same pages' behaviour in a built launch; route.ts's and serve.ts's own
// unit tests cover the routing refusals a dev launch exercises live.
import { createServer as createNetServer, type AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { chooseCode, openIntegrations } from '../support/integrations-page-support.js'
import { recordedOutcome, siteRows } from '../integrations/preinstalled-support.js'
import { PREINSTALLED_SITES } from '../../src/main/preinstalled/sites.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { BUILTIN_PACKAGES } from '../../src/main/integrations/builtins/packages.js'
import { privacyNotice } from '../../scripts/build/bundles/privacy-notice-plugin.js'
import { shimEsbuild, shimTypeScript } from '../../scripts/build/shim-package.js'
import { rendererAlias, rendererHmr, rendererHost, rendererRoot } from '../../electron.vite.config.js'
import { NOBODY_WORDS } from '../../src/renderer/pages/integrations/nodes-model.js'
import { INTERNAL_PAGES, hostOf } from '../../src/main/pages/internal-pages.js'
import type { InternalPageId } from '../../src/main/pages/internal-pages.js'

const TEST_TIMEOUT_MS = 60_000

/** The package page shows a package only at `/GUI/<name>`: a package of this build that has a page of its own, or the reason the build holds none. */
function packageWithPage (): string {
  const named = BUILTIN_PACKAGES.find((each) => each.gui === true)
  if (named === undefined) throw new Error('the build lists no package with a page of its own')
  return named.name
}

let devServer: ViteDevServer
let devUrl: string

/** A free port, chosen by the OS then released, so this suite never
 * collides with a developer's own `npm run dev` on 5173 or another suite's
 * fixture ports. Not `server.port: 0` on the Vite server itself: Vite's own
 * HMR-client injection falls back to its literal default port (5173) rather
 * than the one actually bound when the declared port is the falsy `0`, which
 * would tell the client the wrong place to connect regardless of `hmr.host`. */
async function freePort (): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.on('error', reject)
    probe.listen(0, rendererHost, () => {
      const port = (probe.address() as AddressInfo).port
      probe.close(() => { resolvePort(port) })
    })
  })
}

beforeAll(async () => {
  // The very settings electron.vite.config.ts's own `renderer` section gives
  // electron-vite, so the two can never drift apart: same root, same
  // module-shim aliases, same shim TypeScript compilation, same host, same HMR
  // host (rendererHost's own doc says why the host is pinned at all, and why
  // to this value) -- pinned to the same concrete port too, so the HMR client
  // is told the place this server actually listens on rather than Vite's own
  // default.
  const port = await freePort()
  devServer = await createServer({
    root: rendererRoot,
    server: { port, strictPort: true, host: rendererHost, hmr: { ...rendererHmr, port } },
    logLevel: 'silent',
    resolve: { alias: rendererAlias },
    plugins: [shimTypeScript(), privacyNotice()],
    esbuild: shimEsbuild
  })
  await devServer.listen()
  devUrl = `http://${rendererHost}:${String(port)}`
})

afterAll(async () => {
  await devServer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type ShellBridge = { orivonShell: { openInternal: (page: string, path?: string) => void } }

/** In dev mode the chrome view's own URL is the dev server's root, not a
 * built `.../renderer/index.html` path (smoke-helpers.mjs's `findChrome`
 * assumes the latter). */
function findDevChrome (app: ElectronApplication): Page {
  const chrome = app.windows().find((w) => new RegExp(`^${devUrl}/?$`).test(w.url()))
  if (chrome === undefined) throw new Error(`chrome view not found among ${JSON.stringify(app.windows().map((w) => w.url()))}`)
  return chrome
}

/** Watches every window this app ever opens, from the instant Playwright
 * knows about it (`app.on('window', ...)`) rather than from whenever a test
 * later gets a `Page` for it -- a console message from the dev server's HMR
 * client fires during that page's very first load, before any URL-matching
 * `waitFor` here would otherwise have a handle to listen through. */
/** Only an `orivon://` page's own violations: the dashboard (`/newtab/`)
 * carries a deliberate `connect-src 'none'` of its own (no network of its
 * own, by design) that also refuses the dev server's HMR client Vite
 * injects into every page regardless -- a pre-existing, intentional limit
 * on an ordinary tab, unrelated to what this suite is asserting about the
 * shell's own pages. */
function watchForCspViolations (app: ElectronApplication, violations: string[]): void {
  app.on('window', (page) => {
    page.on('console', (msg) => {
      if (page.url().startsWith('orivon://') && /Content Security Policy/i.test(msg.text())) violations.push(`${page.url()}: ${msg.text()}`)
    })
  })
}

async function launched (extraArgs: readonly string[] = [], env: Record<string, string> = {}): Promise<{ app: ElectronApplication, chrome: Page, cspViolations: string[] }> {
  const cspViolations: string[] = []
  const app = await launchElectron({
    args: [HERMETIC_RESOLVER, ...extraArgs],
    env: { ELECTRON_RENDERER_URL: devUrl, ORIVON_DEV_ORIGINS: '1', ...env },
    // From the app's first window on: the launch no longer returns before the chrome has drawn.
    onLaunch: (launchedApp) => { watchForCspViolations(launchedApp, cspViolations) }
  })
  expect(await waitFor(() => { try { findDevChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findDevChrome(app), cspViolations }
}

async function openInternal (chrome: Page, page: string, path?: string): Promise<void> {
  await chrome.evaluate(([p, sub]) => { (window as unknown as ShellBridge).orivonShell.openInternal(p, sub) }, [page, path] as const)
}

/** Real content, not an empty `#app` left by a failed script or stylesheet
 * load: a handful of rendered characters, well
 * short of a real page's but well past "nothing ran". */
const MIN_RENDERED_CHARS = 100

async function rendersRealContent (page: Page): Promise<boolean> {
  return await waitFor(async () => {
    const html = await page.evaluate(() => document.getElementById('app')?.innerHTML.trim() ?? '').catch(() => '')
    return html.length > MIN_RENDERED_CHARS
  })
}

it('opens each of settings, history and profiles with real content, in dev mode, with no CSP violation from the dev server\'s HMR socket', async () => {
  const { app, chrome, cspViolations } = await launched()
  try {
    const pages = INTERNAL_PAGES.filter((id): id is Exclude<InternalPageId, 'private'> => id !== 'private')
    // Where a page is opened when its root shows nothing of its own.
    const openAt: Partial<Record<InternalPageId, string>> = { 'package-gui': `/GUI/${packageWithPage()}` }
    for (const page of pages) {
      await openInternal(chrome, page, openAt[page])
      // A page served under another place's name (the package page, under `integrations`) carries that host.
      const address = `orivon://${hostOf(page)}`
      expect(await waitFor(() => app.windows().some((w) => w.url().startsWith(address))), `${page} did not open`).toBe(true)
      const opened = app.windows().find((w) => w.url().startsWith(address)) as Page
      expect(await rendersRealContent(opened), `${page} rendered no real content`).toBe(true)
    }
    // The HMR client's own connect attempt is async right after load; give
    // it a moment to either succeed or log the violation this asserts against.
    await new Promise((r) => setTimeout(r, 500))
    expect(cspViolations).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('a dev run adds the sites the build lists at its first start, with no question, as any other run does', async () => {
  const { app } = await launched([], { ORIVON_TEST_PREINSTALLED_SITES: 'list' })
  try {
    const userData = profileDirOf(app) as string
    expect(PREINSTALLED_SITES.length, 'the build lists no site').toBeGreaterThan(0)
    for (const site of PREINSTALLED_SITES) {
      const origin = originOf(site)
      expect(await waitFor(() => recordedOutcome(userData, origin) === 'installed', 120_000), `${site.folder}: ${String(recordedOutcome(userData, origin))}`).toBe(true)
      const ids = siteRows(userData, origin).map((row) => row.id)
      for (const id of site.ids) expect(ids, `${site.folder}: a row for ${id}`).toContain(`${origin}#${id}`)
    }
  } finally {
    await closeElectron(app)
  }
}, 180_000)

it('renders a deep link into settings (orivon://settings/privacy), not a blank page', async () => {
  const { app, chrome } = await launched()
  try {
    await openInternal(chrome, 'settings', '/privacy')
    expect(await waitFor(() => app.windows().some((w) => w.url() === 'orivon://settings/privacy'))).toBe(true)
    const settings = app.windows().find((w) => w.url() === 'orivon://settings/privacy') as Page
    expect(await rendersRealContent(settings)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('a private window\'s first page renders real content, in dev mode', async () => {
  const cspViolations: string[] = []
  const app = await launchElectron({
    args: [HERMETIC_RESOLVER, '--orivon-private'],
    env: { ELECTRON_RENDERER_URL: devUrl, ORIVON_DEV_ORIGINS: '1' },
    onLaunch: (launchedApp) => { watchForCspViolations(launchedApp, cspViolations) }
  })
  try {
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://private')))).toBe(true)
    const priv = app.windows().find((w) => w.url().startsWith('orivon://private')) as Page
    expect(await rendersRealContent(priv)).toBe(true)
    await new Promise((r) => setTimeout(r, 500))
    expect(cspViolations).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('draws the real mark beside every built-in search engine and network node under the dev server, the letter tile for none', async () => {
  const { app, chrome } = await launched()
  try {
    for (const place of ['/type/search', '/type/network-node']) {
      const page = await openIntegrations(app, chrome, place)
      // The Nodes page draws one code's providers at a time beside the list of codes, each line of which wears the mark of the code's provider.
      // A code nobody provides is no node: its line wears the letter tile of its name, by design.
      const codes = await page.locator('.code-key').allTextContents()
      const tiles = async (): Promise<Array<{ readonly name: string, readonly drawn: boolean }>> =>
        await page.locator('.irow, .code-line').evaluateAll((rows, nobody) => rows.filter((row) => row.querySelector('.code-answer')?.textContent !== nobody).map((row) => {
          const tile = row.querySelector('.row-tile, .code-tile')
          return { name: row.querySelector('.row-name, .code-title')?.textContent?.trim() ?? '', drawn: tile instanceof HTMLImageElement && tile.complete && tile.naturalWidth > 0 }
        }), NOBODY_WORDS)
      const seen: Array<{ readonly name: string, readonly drawn: boolean }> = []
      for (const code of codes.length === 0 ? [undefined] : codes) {
        if (code !== undefined) await chooseCode(page, code)
        expect(await waitFor(async () => (await tiles()).every((tile) => tile.drawn), 15_000), `${place} ${code ?? ''}: ${JSON.stringify(await tiles())}`).toBe(true)
        seen.push(...await tiles())
      }
      expect(seen.length, place).toBeGreaterThan(2)
    }
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
