// What an Electron app's main process can count on from the `electron` package in a bundled app page (catalogue:
// Electron main process): `app` and its lifecycle, the tab's `BrowserWindow` and hidden later ones, `webContents`,
// the application menu and its accelerators, `dialog`, `session.webRequest`, cookies, downloads and `nativeImage`.
// One launch and one installed app run every case in order, against a loopback server the app is granted. Downloads
// go to a folder of the run's own, and the system's file manager is replaced, so nothing reaches the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-main-process.test.ts
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { orivonShimPlugin, shimTsconfigRaw } from '@orivon/shim'
import esbuild from 'esbuild'
import type { Server } from 'node:http'
import { readFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { launchDownloads, removeDir, scratchDir, stubSystem } from '../library/downloads-fixture.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { Manifest } from '../../src/contracts/index.js'

const shimElectron = join(dirname(createRequire(import.meta.url).resolve('@orivon/shim/package.json')), 'src/shim-electron')
/** Whether the installed shim's windows have parents and children, and whether its `webContents` makes a PDF and a picture. */
const windowsHaveParents = existsSync(join(shimElectron, 'base-window.ts'))
const picturesThePage = existsSync(join(shimElectron, 'print-pdf.ts'))
const refused = (name: string): unknown => ({ name: 'ElectronShimError', message: `webContents.${name} is not supported in an Orivon tab: a page cannot make a PDF or a picture of itself, or a heap snapshot.` })

const ORIGIN = 'https://electron-main-e2e.orivon.test'
const TITLE = 'electron main fixture'
const FILE = Buffer.alloc(70_000, 7)

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const APP_PATH = '/orivon/app/.orivon/install/app'
const inRepo = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
const text = (content: string): Uint8Array => new TextEncoder().encode(content)

/**
 * The files a build of an Electron app serves: the boot and its config, the one runtime script every page shares, the
 * main process's bundle, the tab's page and a page listed hidden.
 */
async function builtApp (): Promise<Record<string, Uint8Array>> {
  const main = await esbuild.build({
    entryPoints: [inRepo('./electron-main-process-entry.ts')], bundle: true, platform: 'browser', format: 'iife', target: 'es2022',
    write: false, absWorkingDir: REPO_ROOT, logLevel: 'silent', tsconfigRaw: shimTsconfigRaw, plugins: [orivonShimPlugin({ modules: 'shared', role: 'main' })]
  })
  const config = {
    schema: 1,
    runtime: 'runtime.js',
    main: { url: 'main.js', format: 'iife' },
    preload: null,
    pages: [{ path: 'index.html', hidden: false, require: false }, { path: 'hidden.html', hidden: true, require: false }],
    processes: {},
    dev: false,
    files: null,
    identity: { electron: '44.9.3', chrome: '', identify: true },
    appPath: APP_PATH,
    mainDirname: APP_PATH
  }
  // From the source the package ships: an install of it from git holds no `dist/`.
  const boot = new TextDecoder().decode(await bundleForApp(inRepo('../../node_modules/@orivon/shim/src/shim-electron/boot.ts')))
  const page = (title: string): Uint8Array => text(`<!doctype html><html><head><script src="/boot.js"></script><title>${title}</title></head><body><h1>${title}</h1></body></html>`)
  return {
    '/index.html': page(TITLE),
    '/hidden.html': page('a hidden page'),
    '/boot.js': text(`${boot}\n__orivonElectronBoot(${JSON.stringify(config)})\n`),
    '/runtime.js': await bundleForApp(inRepo('../../node_modules/@orivon/shim/src/shim/bundler/shared-runtime.ts')),
    '/main.js': (main.outputFiles[0] as { contents: Uint8Array }).contents
  }
}

let app: ElectronApplication | undefined
let view: Page
let server: Server
let base = ''
let folder = ''

beforeAll(async () => {
  server = createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' }
    const path = req.url ?? '/'
    if (path === '/file' || path === '/handed') {
      res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'content-length': String(FILE.length), 'content-disposition': `attachment; filename="${path.slice(1)}.bin"` })
      res.end(FILE)
      return
    }
    res.writeHead(200, { ...cors, 'content-type': 'application/json', ...(path === '/set-cookie' ? { 'set-cookie': 'from-server=yes; Max-Age=3600' } : {}) })
    res.end(JSON.stringify(req.headers))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
  base = `http://${host}`
  folder = await scratchDir()

  app = (await launchDownloads({ folder })).app
  await stubSystem(app, folder)
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.electron-main-e2e',
    name: 'electron main e2e fixture',
    version: '1.4.2',
    entry: 'index.html',
    assets: ['hidden.html', 'boot.js', 'runtime.js', 'main.js'],
    capabilities: { fs: { quotaBytes: 4 * 1024 * 1024 }, net: { tcp: { connect: [host] } } }
  }
  const served = await serveApp(app, ORIGIN, manifest, 'fs', await builtApp(), [], [{ capability: 'tcp.connect', patterns: [host] }])
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'el')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  await removeDir(folder)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** Calls `window.el[name](...args)` in the page. */
const el = async (name: string, ...args: unknown[]): Promise<any> => // eslint-disable-line @typescript-eslint/no-explicit-any
  await view.evaluate(async ([call, values]) => await (window as unknown as { el: Record<string, (...a: unknown[]) => unknown> }).el[call as string]?.(...(values as unknown[])), [name, args] as const)

const TIMEOUT = 90_000

/** The middle of the element whose own text is `label`, in the page or in a closed shadow root of it: the shim draws its boxes and menus in one. */
async function placeOf (label: string): Promise<{ x: number, y: number } | undefined> {
  const cdp = await view.context().newCDPSession(view)
  try {
    interface Node { nodeId: number, nodeType: number, nodeValue: string, backendNodeId: number, children?: Node[], shadowRoots?: Node[] }
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: Node }
    const stack: Node[] = [root]
    while (stack.length > 0) {
      const node = stack.pop() as Node
      if (node.children?.some((child) => child.nodeType === 3 && child.nodeValue.trim() === label) === true) {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendNodeId }).catch(() => ({ model: undefined }))
        const quad = model?.content
        if (quad !== undefined) return { x: ((quad[0] ?? 0) + (quad[4] ?? 0)) / 2, y: ((quad[1] ?? 0) + (quad[5] ?? 0)) / 2 }
      }
      stack.push(...node.children ?? [], ...node.shadowRoots ?? [])
    }
    return undefined
  } finally {
    await cdp.detach()
  }
}

async function press (label: string): Promise<void> {
  expect(await waitFor(async () => await placeOf(label) !== undefined), `'${label}' is drawn`).toBe(true)
  const at = await placeOf(label) as { x: number, y: number }
  await view.mouse.click(at.x, at.y)
}

it('[app:electron-app-answers-its-name-version-paths-and-lock] app is ready after whenReady, answers the manifest name and version, private folders and the single-instance lock', async () => {
  expect(await el('start')).toEqual({
    readyAtStart: false,
    ready: true,
    name: 'electron main e2e fixture',
    version: '1.4.2',
    packaged: true,
    lock: true,
    hasLock: true,
    paths: { userDataIsAbsolute: true, downloadsInUserData: true, tempInUserData: true },
    renamed: 'Renamed',
    window: {
      id: 1,
      visibleBeforeShow: false,
      visibleAfterShow: true,
      shows: ['show'],
      sizeIsThePages: true,
      sizeAfterSetSize: true,
      contentSize: true,
      title: 'Titled by main',
      documentTitle: 'Titled by main',
      resizable: true,
      minimized: false
    }
  })
}, TIMEOUT)

it('[app:electron-first-window-is-the-tab-and-later-ones-are-hidden] the first BrowserWindow is the tab, a later one is a hidden window of a listed page that closes as Electron\'s does', async () => {
  expect(await el('childWindows')).toEqual({
    childId: 2,
    ids: [1, 2],
    fromId: true,
    fromContents: true,
    visible: false,
    // A shim with window parents names them; one whose windows are inert here answers none.
    children: windowsHaveParents ? 1 : 0,
    parent: windowsHaveParents ? 'main' : null,
    stayed: true,
    log: ['close-refused', 'close', 'closed'],
    destroyed: true,
    left: [1]
  })
}, TIMEOUT)

it('[app:electron-web-contents-loads-runs-code-and-pictures-the-page] a window\'s webContents fires the load events, runs code in the page and answers its PDF and its picture', async () => {
  expect(await el('contents')).toEqual({
    listed: 'a hidden page',
    loadEvents: ['did-start-loading', 'did-start-navigation', 'did-frame-navigate', 'did-navigate', 'dom-ready', 'did-frame-finish-load', 'did-finish-load', 'did-stop-loading'],
    url: true,
    title: 'Loaded',
    loading: false,
    read: 'written by main',
    value: { sum: 5, list: [1, 2] },
    promised: 'later',
    thrown: { name: 'RangeError', message: 'in the page' },
    rejects: { name: 'TypeError', message: 'refused in the page' },
    inTab: TITLE,
    // A shim that cannot picture a page refuses both by name.
    pdf: picturesThePage ? { header: '%PDF-', pages: 1, ended: true } : refused('printToPDF'),
    picture: picturesThePage ? { empty: false, sized: true, png: 'PNG' } : refused('capturePage'),
    titles: ['Loaded', 'Changed'],
    destroyed: true
  })
}, TIMEOUT)

it('[app:electron-menu-accelerators-and-popup-run-their-click] the application menu draws a bar, its accelerators run a key the page did not take, and a popup menu runs the clicked item', async () => {
  const height = await view.evaluate(() => window.innerHeight)
  expect(await el('setMenu')).toEqual({ same: true, top: ['File'], ids: ['save', 'box', 'small', 'big', 'off', 'taken'], found: 'Big', missing: null })
  expect(await waitFor(async () => await placeOf('File') !== undefined), 'the menu bar is drawn').toBe(true)
  expect(await view.evaluate(() => window.innerHeight), 'the bar moves nothing in the page').toBe(height)
  for (const keys of ['Control+s', 'Control+Shift+K', 'Alt+Shift+2', 'Control+Shift+Y', 'Control+Shift+U']) await view.keyboard.press(keys)
  await el('popup')
  await press('Pick this entry')
  await waitFor(async () => (await el('popupState') as string[]).includes('closed'))
  // The disabled item's key and the one the page took ran nothing.
  expect(await el('menuState')).toEqual({
    clicks: [{ id: 'save', checked: false, byAccelerator: true }, { id: 'box', checked: true, byAccelerator: true }, { id: 'big', checked: true, byAccelerator: true }],
    box: true,
    small: false,
    big: true
  })
  const popup = await el('popupState') as string[]
  expect(popup[0]).toBe('will-show')
  expect([...popup].sort()).toEqual(['click', 'closed', 'will-close', 'will-show'])
}, TIMEOUT)

it('[app:electron-dialog-message-box-answers-the-button] dialog.showMessageBox answers the button and checkbox the person chose or the cancel button when aborted, and the synchronous box stops the page', async () => {
  await el('ask', 'pressed', false)
  await press('Remember it')
  await press('Maybe')
  await waitFor(async () => await el('answered', 'pressed') !== undefined)
  await el('ask', 'aborted', true)
  await waitFor(async () => await el('answered', 'aborted') !== undefined)
  expect({ pressed: await el('answered', 'pressed'), aborted: await el('answered', 'aborted') }).toEqual({
    pressed: { response: 2, checkboxChecked: true },
    aborted: { response: 1, checkboxChecked: false }
  })
  const seen: string[] = []
  view.on('dialog', (box) => { seen.push(box.type()); void box.accept() })
  expect([await el('syncBox', ['Fine']), await el('syncBox', ['Cancel', 'Go'])]).toEqual([0, 1])
  expect(seen).toEqual(['alert', 'confirm'])
  await el('errorBox')
  expect(await waitFor(async () => await placeOf('It broke') !== undefined), 'the error box is drawn').toBe(true)
  await view.keyboard.press('Escape')
  const other = await el('otherDialogs') as { openSync: { name: string, message: string }, trust: { name: string } }
  expect(other.openSync.name).toBe('ElectronShimError')
  expect(other.openSync.message).toContain('Use showOpenDialog')
  expect(other.trust.name).toBe('TypeError')
}, TIMEOUT)

it('[app:electron-web-request-hooks-see-and-change-requests] session.webRequest hooks see a request to a granted host from main and from the page, change its headers, redirect or cancel it, and stop when removed', async () => {
  const through = { status: 200, sent: 'added', added: 'yes' }
  expect(await el('requests', base)).toEqual({
    first: ['before GET /echo', 'send added', 'started 200', 'completed 200'],
    fromMain: through,
    fromPage: through,
    redirected: through,
    blocked: { name: 'TypeError', message: 'fetch failed' },
    pageBlocked: { name: 'TypeError', message: 'Failed to fetch' },
    errors: ['net::ERR_BLOCKED_BY_CLIENT', 'net::ERR_BLOCKED_BY_CLIENT'],
    after: { status: 200, added: null },
    hooksAfterRemoval: 0
  })
}, TIMEOUT)

it('[app:electron-session-cookies-are-sent-kept-and-isolated] session cookies are set, read, removed and sent on main\'s requests, a partition has its own, and one with an expiry is back after a reload', async () => {
  expect(await el('cookies', base)).toEqual({
    own: ['gone=soon', 'kept=for an hour'],
    partition: [],
    sent: ['gone=soon', 'kept=for an hour'],
    afterSet: ['from-server=yes', 'gone=soon', 'kept=for an hour'],
    changes: ['kept explicit false', 'gone explicit false', 'taken-out explicit false', 'taken-out explicit true', 'from-server explicit false']
  })
  await view.reload()
  await waitForPageGlobal(view, 'el')
  // The cookie with no expiry ended with the page.
  expect(await el('cookiesAfterRestart', base)).toEqual(['from-server', 'kept'])
}, TIMEOUT)

it('[app:electron-downloads-run-through-will-download] downloadURL fires will-download with a DownloadItem that saves where the app says, can be refused, or is handed to the browser', async () => {
  await el('ready')
  const item = { url: '/file', name: 'file.bin', total: FILE.length, mime: 'application/octet-stream' }
  expect(await el('downloads', base)).toEqual({
    log: [
      { ...item, fromContents: true, state: 'completed', received: FILE.length, saved: true },
      { ...item, fromContents: false },
      { ...item, url: '/handed', name: 'handed.bin', fromContents: true, state: 'completed', received: FILE.length, saved: false }
    ],
    length: FILE.length,
    first: 7,
    last: 7,
    refusedLeftNothing: true
  })
  const handed = async (): Promise<boolean> => await readFile(join(folder, 'handed.bin')).then((bytes) => bytes.equals(FILE), () => false)
  expect(await waitFor(handed), 'the file with no save path reaches the browser\'s download folder').toBe(true)
}, TIMEOUT)

it('[app:electron-native-image-reads-writes-and-resizes-png] nativeImage makes an image from pixels, a PNG, a data address or a file, and resizes, crops and encodes it', async () => {
  expect(await el('images')).toEqual({
    size: '4x2',
    aspect: 2,
    signature: '89504e470d0a1a0a',
    roundTrip: true,
    url: true,
    fromUrl: '4x2',
    fromPath: true,
    missingPath: true,
    resized: '2x1',
    cropped: [150, 105, 128, 255, 180, 75, 128, 255],
    jpeg: 'ffd8',
    empty: { isEmpty: true, size: '0x0', png: 0 },
    junk: true
  })
}, TIMEOUT)

it('[app:electron-quit-asks-before-quit-and-each-window] app.quit asks before-quit, which can stop it, then closes the window and fires will-quit and quit, and the tab shows that the app has quit', async () => {
  expect(await el('appLog')).toEqual(['ready', 'web-contents-created', 'browser-window-created:1'])
  const log = async (): Promise<string> => await view.evaluate(() => localStorage.getItem('quit-log') ?? '')
  await el('prepareQuit')
  await el('quit')
  expect(await waitFor(async () => await log() === 'before-quit refused'), await log()).toBe(true)
  await el('quit')
  expect(await waitFor(async () => (await log().catch(() => '')).endsWith('quit 0')), 'the app quits').toBe(true)
  expect(await log()).toBe('before-quit refused,before-quit,close,closed,will-quit,quit 0')
  expect(await waitFor(async () => await placeOf('Reopen').catch(() => undefined) !== undefined), 'the quit screen is drawn').toBe(true)
  expect(await view.evaluate(() => (window as unknown as { el?: unknown }).el === undefined), 'nothing of the app runs').toBe(true)
}, TIMEOUT)
