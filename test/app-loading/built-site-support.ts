// What e2e-built-site-folder.test.ts needs and no other spec does: a static server over a site folder the way a developer's own server answers it (with the
// manifest and its link added for a folder that has neither), a capture of every console message of every tab (a refused script is reported there, with
// the directive) and of where each tab's document was loaded from, a read of the page's title and marker from the main process (the page whose document was loaded from
// the address, wherever its own script moved the address since), the folder installed from its own bytes, and what the visitor page of a built site may leave in a
// document inside Orivon.
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { ElectronApplication, Route } from 'playwright'
import { asPage } from '../support/e2e-helpers.js'
import { findViewShowing } from '../support/smoke-helpers.mjs'
import { bundleTree } from '../../src/broker/policy/bundle-hash.js'
import { fromBundleTree, parsePinRecord } from '../../src/broker/policy/pin.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import { readFolderFiles } from '../../src/main/unpacked/folder-files.js'
import { listedFiles } from '../../src/main/shipped-bundle/listed-files.js'
import { nodeLoaderStorage } from '../../src/loader/cache/node-storage.js'
import type { CapabilityKind, Grant } from '../../src/contracts/index.js'

/** The `fs` call a granted page makes: one write and the read of it, as a script the page loaded itself (`window.orivon` answers no other). It answers `proof` when the grant works. */
export const FS_CALL = async (): Promise<string> => {
  const orivon = (globalThis as unknown as { orivon: { fs: { writeFile: (path: string, data: Uint8Array) => Promise<void>, readFile: (path: string) => Promise<Uint8Array> } } }).orivon
  await orivon.fs.writeFile('built-site-proof.txt', new TextEncoder().encode('proof'))
  return new TextDecoder().decode(await orivon.fs.readFile('built-site-proof.txt'))
}

/** The file of a site folder (or of the archive of one) that answers the page at `path`: `/about/` is `about/index.html`. */
export const fileOfPage = (path: string): string => `${path.slice(1)}${path.endsWith('/') ? 'index.html' : ''}`

/** The attribute of `<html>` the proof project's scripts write their letters into: the page's marker. */
export const MARKER_ATTRIBUTE = 'data-marker'
export const MANIFEST_PATH = '/.well-known/orivon.json'
/** Where a spec's own script is served from, for a call `window.orivon` answers only to a script the page loaded itself. */
export const CALL_SCRIPT_PATH = '/__as-page-script.js'
const HINT = `<link rel="orivon-manifest" href="${MANIFEST_PATH}">`

/**
 * What the build printed and what each page of the project reads when every one of its scripts ran. `control` says what the framework's own output does once the
 * person has answered: `dead` (the default) when its pages carry a script written into the page, which the policy refuses, `alive` when it carries none and so
 * runs the same after the answer as before it.
 */
export interface Expectation {
  readonly bundleHash: string
  readonly pages: ReadonlyArray<{ readonly path: string, readonly title: string, readonly marker: string }>
  readonly control?: 'dead' | 'alive'
}

/** The expectation in `path`, or why it is none. */
export function expectationAt (path: string): Expectation {
  const read = JSON.parse(readFileSync(path, 'utf8')) as Partial<Expectation>
  const pages = read.pages
  const sound = typeof read.bundleHash === 'string' && /^sha256:[0-9a-f]{64}$/.test(read.bundleHash) && Array.isArray(pages) && pages.length > 0
    && pages.every((page) => typeof page.path === 'string' && page.path.startsWith('/') && typeof page.title === 'string' && typeof page.marker === 'string' && page.marker !== '')
    && (read.control === undefined || read.control === 'dead' || read.control === 'alive')
  if (!sound) throw new Error(`${path} is no expectation: it must hold bundleHash (sha256:...) and pages, each with a path, a title and a marker, and may hold control ("dead" or "alive"), and holds ${JSON.stringify(read)}`)
  return read as Expectation
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8'
}

export interface SiteServer {
  readonly origin: string
  /** `own` for a server this file started, `given` for an address that was already serving: the first answers `CALL_SCRIPT_PATH` itself, the second is answered for by `callOnSite`. */
  readonly serves: 'own' | 'given'
  /** Sets the script `CALL_SCRIPT_PATH` answers with. */
  readonly setCallScript: (js: string) => void
  readonly close: () => Promise<void>
}

/** The manifest a folder with none is answered with: one small capability, so that a grant exists to be given. */
const MANIFEST_FOR_RAW_OUTPUT = JSON.stringify({
  orivonApiVersion: 0,
  id: 'dev.orivon.built-site.control',
  name: 'Built site control',
  version: '0.0.1',
  entry: 'index.html',
  consentGranularity: 'per-capability',
  capabilities: { fs: { quotaBytes: 1048576 } }
})

/**
 * Serves `dir` at the root of a loopback origin as a static server does: a path ending in `/` answers that folder's `index.html`, a path that is no file
 * answers 404, nothing is rewritten. `withManifest` is for output a framework wrote, which holds neither the manifest nor its link: the manifest is
 * answered when the folder holds none, and a page with no link to it gets one. A folder that holds both is answered as it is.
 */
export async function serveFolder (options: { dir: string, withManifest: boolean }): Promise<SiteServer> {
  const root = resolve(options.dir)
  let callScript = ''
  const answer = async (urlPath: string): Promise<{ status: number, type: string, body: Buffer | string }> => {
    if (urlPath === CALL_SCRIPT_PATH) return { status: 200, type: CONTENT_TYPES['.js'] as string, body: callScript }
    let relative = decodeURIComponent(urlPath.slice(1))
    if (relative === '' || relative.endsWith('/')) relative += 'index.html'
    const file = normalize(join(root, relative))
    if (file !== root && !file.startsWith(root + sep)) return { status: 400, type: 'text/plain', body: 'bad path' }
    try {
      if (!(await stat(file)).isFile()) throw new Error('not a file')
      const bytes = await readFile(file)
      const type = CONTENT_TYPES[extname(file)] ?? 'application/octet-stream'
      if (options.withManifest && extname(file) === '.html' && !/rel=["']?orivon-manifest/i.test(bytes.toString('utf8'))) {
        const text = bytes.toString('utf8')
        const head = /<head[^>]*>/i.exec(text)
        return { status: 200, type, body: head === null ? HINT + text : text.slice(0, head.index + head[0].length) + HINT + text.slice(head.index + head[0].length) }
      }
      return { status: 200, type, body: bytes }
    } catch {
      if (urlPath === MANIFEST_PATH && options.withManifest) return { status: 200, type: CONTENT_TYPES['.json'] as string, body: MANIFEST_FOR_RAW_OUTPUT }
      return { status: 404, type: 'text/plain', body: 'not found' }
    }
  }
  const server: Server = createServer((req, res) => {
    const urlPath = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    void answer(urlPath).then((reply) => {
      res.writeHead(reply.status, { 'content-type': reply.type, 'cache-control': 'no-store' }).end(reply.body)
    })
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    serves: 'own',
    setCallScript: (js) => { callScript = js },
    close: async () => await new Promise<void>((done) => { server.close(() => { done() }); server.closeAllConnections() })
  }
}

const LOOPBACK_HOSTS: readonly string[] = ['127.0.0.1', 'localhost', '[::1]']

/** An address on this computer that already serves the site folder: its origin, taken from the address, and nothing started. A host that is not this computer, a scheme that is not http and an address with no port are refused. */
export function siteAt (address: string): SiteServer {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error(`ORIVON_BUILT_SITE_URL is no address: ${JSON.stringify(address)}`)
  }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.includes(url.hostname) || url.port === '') {
    throw new Error(`ORIVON_BUILT_SITE_URL must be an http address on this computer with a port (http://127.0.0.1:<port>), and is ${JSON.stringify(address)}`)
  }
  const refuse = (): never => { throw new Error('an address that was already serving answers no script of this file: the call goes through callOnSite') }
  return { origin: url.origin, serves: 'given', setCallScript: refuse, close: async () => {} }
}

/**
 * Where the folder at `dir` and the address at `origin` differ: the manifest and the entry page of the folder, each asked of the address and compared byte for byte.
 * Nothing when the address serves the folder; one line per difference otherwise.
 */
export async function differencesFromFolder (origin: string, dir: string, entry: string): Promise<string[]> {
  const found: string[] = []
  for (const [path, file] of [[MANIFEST_PATH, MANIFEST_PATH.slice(1)], ['/', entry]] as const) {
    const held = await readFile(join(dir, file))
    try {
      const answer = await fetch(`${origin}${path}`)
      const body = Buffer.from(await answer.arrayBuffer())
      if (answer.status !== 200) found.push(`${path} answers ${String(answer.status)}`)
      else if (!body.equals(held)) found.push(`${path} answers ${String(body.length)} bytes, and ${file} of the folder holds ${String(held.length)} that are not the same`)
    } catch (error) {
      found.push(`${path} is not answered: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return found
}

type PageView = Parameters<typeof asPage>[0]

/**
 * Runs `fn` as a script the page showing `server`'s origin loaded itself (`asPage`). A server this file started answers the script's address; an address that was
 * already serving does not know it, so the page's request for that one address is answered by this test, through the page's own request interception, and never on the network.
 */
export async function callOnSite<T> (view: PageView, server: SiteServer, fn: () => T | Promise<T>): Promise<T> {
  const scriptUrl = `${server.origin}${CALL_SCRIPT_PATH}`
  if (server.serves === 'own') return await asPage(view, server.setCallScript, scriptUrl, fn)
  let held = ''
  const pattern = new RegExp(`^${scriptUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\?.*)?$`)
  await view.route(pattern, async (route: Route) => { await route.fulfill({ status: 200, contentType: CONTENT_TYPES['.js'] as string, headers: { 'cache-control': 'no-store' }, body: held }) })
  try {
    return await asPage(view, (js) => { held = js }, scriptUrl, fn)
  } finally {
    await view.unroute(pattern)
  }
}

export interface ConsoleEntry {
  readonly phase: string
  readonly message: string
  readonly sourceId: string
  readonly line: number
  readonly page: string
}

/**
 * What the main process keeps from now on, for every web contents, tab or not: each console message tagged with the phase `setPhase` last named, and the address of
 * the document the tab shows. `did-navigate` is a main frame's commit of a document (a reload too) and is not sent for a change a page's own script makes to its address
 * (`history.replaceState`, a hash), so `documents` holds where the document was loaded from, however the address was moved since. Started before any address is opened:
 * a tab that moved its address before then is recorded at the address it has.
 */
export async function startConsoleCapture (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp, webContents }) => {
    const g = globalThis as unknown as { __builtSite?: CaptureState }
    const state: CaptureState = { phase: 'start', log: [], seen: new WeakSet<object>(), documents: new WeakMap<object, string>() }
    g.__builtSite = state
    const attach = (wc: Electron.WebContents): void => {
      if (state.seen.has(wc)) return
      state.seen.add(wc)
      state.documents.set(wc, wc.getURL())
      wc.on('did-navigate', (_event, url) => { state.documents.set(wc, url) })
      wc.on('console-message', (details) => {
        let page = ''
        try { page = wc.isDestroyed() ? '' : wc.getURL() } catch { page = '' }
        state.log.push({ phase: state.phase, message: String(details.message).slice(0, 700), sourceId: String(details.sourceId), line: Number(details.lineNumber), page })
      })
    }
    for (const wc of webContents.getAllWebContents()) attach(wc)
    electronApp.on('web-contents-created', (_event, wc) => { attach(wc) })
  })
}

/** What `startConsoleCapture` leaves in the main process. */
interface CaptureState {
  phase: string
  log: unknown[]
  seen: WeakSet<object>
  documents: WeakMap<object, string>
}

export async function setPhase (app: ElectronApplication, phase: string): Promise<void> {
  await app.evaluate((_electron, name) => { (globalThis as unknown as { __builtSite: CaptureState }).__builtSite.phase = name }, phase)
}

/** Every console message so far that belongs to a page at `origin`. */
export async function consoleOf (app: ElectronApplication, origin: string): Promise<ConsoleEntry[]> {
  const all = await app.evaluate(() => (globalThis as unknown as { __builtSite: CaptureState }).__builtSite.log) as ConsoleEntry[]
  return all.filter((entry) => entry.page.startsWith(origin) || entry.sourceId.startsWith(origin))
}

export interface Violation {
  /** The directive the browser names: `script-src-elem`, `script-src-attr`, `script-src`, `img-src`, ... */
  readonly directive: string
  readonly text: string
}

// Chromium words a violation two ways: `Refused to load the script 'x' because it violates the following Content Security Policy directive: "script-src ..."` and
// `Executing inline script violates the following Content Security Policy directive 'script-src ...'. Either ...`.
const VIOLATES = /violates? the following Content Security Policy directive:? ["']([a-z-]+)/

/** The messages that are a policy violation, with the directive each names. */
export function violationsIn (entries: readonly ConsoleEntry[]): Violation[] {
  return entries.flatMap((entry) => {
    const found = VIOLATES.exec(entry.message)
    return found === null ? [] : [{ directive: found[1] as string, text: entry.message.slice(0, 200) }]
  })
}

export interface PageState {
  readonly title: string
  readonly marker: string | null
  /** Whether the tab runs as a registered site: the routed `fetch` replaces the platform's own. */
  readonly routed: boolean
  readonly ready: string
}

const PAGE_PROBE = `(() => ({
  title: document.title,
  marker: document.documentElement.getAttribute('${MARKER_ATTRIBUTE}'),
  routed: !/\\[native code\\]/.test(String(globalThis.fetch)),
  ready: document.readyState
}))()`

/**
 * What `expression` answers in the page whose document was loaded from `url`, run from the main process so that it does not depend on Playwright having attached the tab;
 * undefined while no such page is done loading. A page whose own script moved its address afterwards (`history.replaceState`) is still that page; a document that
 * committed at another address (a redirect, a navigation, a typed address) is another one, and `url` then reads nothing. Needs `startConsoleCapture`, which records where
 * each tab's document was loaded from.
 */
export async function evaluateAt<T> (app: ElectronApplication, url: string, expression: string): Promise<T | undefined> {
  return await app.evaluate(async ({ webContents }, [target, code]) => {
    const documents = (globalThis as unknown as { __builtSite?: CaptureState }).__builtSite?.documents
    if (documents === undefined) throw new Error(`startConsoleCapture was not called: nothing records where a tab's document was loaded from`)
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed() || documents.get(wc) !== target || wc.isLoading()) continue
      try {
        return await wc.executeJavaScript(code as string) as unknown
      } catch {
        return undefined
      }
    }
    return undefined
  }, [url, expression] as const) as T | undefined
}

/** The address the tab shows now, of the tab whose document was loaded from `url`; undefined when no tab's document was loaded from there. */
export async function tabAddressOf (app: ElectronApplication, url: string): Promise<string | undefined> {
  return await app.evaluate(({ webContents }, target) => {
    const documents = (globalThis as unknown as { __builtSite?: CaptureState }).__builtSite?.documents
    if (documents === undefined) throw new Error(`startConsoleCapture was not called: nothing records where a tab's document was loaded from`)
    return webContents.getAllWebContents().find((wc) => !wc.isDestroyed() && documents.get(wc) === target)?.getURL()
  }, url)
}

export const readPage = async (app: ElectronApplication, url: string): Promise<PageState | undefined> => await evaluateAt<PageState>(app, url, PAGE_PROBE)

/**
 * Where the tab whose document was loaded from `from` is, for the end of a check's message: nothing when its address is still `from`, the address it was moved to when its
 * own script replaced it, and that no tab's document was loaded from `from` when none was. `answered` says whether a read of that page answered.
 */
export async function whereRead (app: ElectronApplication, from: string, answered: boolean): Promise<string> {
  const now = await tabAddressOf(app, from)
  if (now === undefined) return `; no tab's document was loaded from ${from}`
  const moved = now === from ? '' : ` and the tab is now at ${now}`
  if (!answered) return `; the document loaded from ${from}${moved} could not be read (still loading, or it refused the read)`
  return moved === '' ? '' : `; the document was loaded from ${from}${moved}`
}

/** The Playwright page of the tab whose document was loaded from `url`, found at the address the tab shows now; an error that says which of the two is missing when there is none. */
export async function viewOfPage (app: ElectronApplication, chrome: PageView, url: string): Promise<PageView> {
  const now = await tabAddressOf(app, url)
  if (now === undefined) throw new Error(`no tab's document was loaded from ${url}`)
  const view = findViewShowing(app, chrome, now) as PageView | undefined
  if (view === undefined) throw new Error(`the tab whose document was loaded from ${url} shows ${now}, and no page of the browser shows that address`)
  return view
}

const pause = async (ms: number): Promise<void> => { await new Promise((done) => setTimeout(done, ms)) }

/** A read that failed because the page went away or reloaded is no state; one that can never work, because nothing records where a tab's document was loaded from, ends the spec. */
export function unlessNotStarted (error: unknown): undefined {
  if (error instanceof Error && error.message.includes('startConsoleCapture was not called')) throw error
  return undefined
}

/** Polls the page whose document was loaded from `url` until `done` accepts its state, or `timeoutMs` pass; the last state read either way. */
export async function waitForPage (app: ElectronApplication, url: string, done: (state: PageState) => boolean, timeoutMs = 20_000): Promise<PageState | undefined> {
  const deadline = Date.now() + timeoutMs
  let last: PageState | undefined
  for (;;) {
    last = await readPage(app, url).catch(unlessNotStarted) ?? last
    if (last !== undefined && done(last)) return last
    if (Date.now() > deadline) return last
    await pause(300)
  }
}

/** The state of the page loaded from `url` when it is a registered site, loaded, and has not changed for `quietMs`: what a page that will never run a script looks like once nothing more is coming. */
export async function settledPage (app: ElectronApplication, url: string, quietMs = 2_000, timeoutMs = 30_000): Promise<PageState | undefined> {
  const deadline = Date.now() + timeoutMs
  let held: PageState | undefined
  let since = Date.now()
  for (;;) {
    const now = await readPage(app, url).catch(unlessNotStarted)
    if (now !== undefined && now.routed && now.ready === 'complete') {
      if (held === undefined || held.marker !== now.marker || held.title !== now.title) { held = now; since = Date.now() }
      if (Date.now() - since >= quietMs) return held
    } else { held = undefined }
    if (Date.now() > deadline) return held
    await pause(300)
  }
}

/** The folder `dir` held as an installed site: its files pinned from their own bytes, the origin registered for serving, and each capability its manifest asks for granted. */
export async function installFolder (app: ElectronApplication, origin: string, dir: string): Promise<InstalledFiles> {
  const read = await readFolderFiles(dir)
  if ('refused' in read) return { pinned: false, registered: false, granted: false, refused: read.refused }
  return await installFiles(app, origin, read.files)
}

export interface InstalledFiles { readonly pinned: boolean, readonly registered: boolean, readonly granted: boolean, readonly refused?: string }

/**
 * Files (by canonical path) held as an installed site, as `installFolder` holds a folder: pinned from their own bytes, the origin registered for serving, and each capability
 * the manifest asks for granted. `pinnedAt` is the time the record says the bundle was kept, which Settings words as "Kept offline since"; none (0) leaves it unsaid.
 */
export async function installFiles (app: ElectronApplication, origin: string, files: ReadonlyMap<string, Uint8Array>, pinnedAt = 0): Promise<InstalledFiles> {
  const listed = await listedFiles(origin, files)
  if (!listed.ok) return { pinned: false, registered: false, granted: false, refused: listed.reason }
  const userDataDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  const storage = nodeLoaderStorage(userDataDir)
  const entries = [...listed.listed].map(([path, content]) => ({ path, content }))
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  const tree = await bundleTree(entries)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, listed.manifest.version, pinnedAt))
  let granted = true
  for (const capability of Object.keys(listed.manifest.capabilities) as CapabilityKind[]) {
    granted &&= await app.evaluate(async (_electron, request: DevGrantRequest) => {
      const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
      if (typeof hook !== 'function') return false
      await hook(request)
      return true
    }, { origin, manifest: listed.manifest, capability, patterns: [] } satisfies DevGrantRequest)
  }
  const registered = await app.evaluate(async (_electron, target: string) => {
    const hook = (globalThis as unknown as { __orivonDevRegisterServing?: (origin: string) => Promise<void> }).__orivonDevRegisterServing
    if (typeof hook !== 'function') return false
    await hook(target)
    return true
  }, origin)
  return { pinned: true, registered, granted }
}

/** The bundle hash the profile holds for the site pinned at `origin`: the record the loader reads, never a hash worked out here. */
export async function recordedBundleHash (app: ElectronApplication, origin: string): Promise<string | undefined> {
  const userDataDir = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return parsePinRecord(await nodeLoaderStorage(userDataDir).readPin(origin))?.bundleHash
}

/** The folder the visitor page of a built site is placed in, and the files it holds. */
export const GATE_FOLDER = 'orivon-gate'
export const GATE_FILES = ['core.js', 'gate.js', 'gate.css', 'orivon-mark.png', 'noscript.html'] as const

export const holdsGate = (dir: string): boolean => existsSync(join(dir, GATE_FOLDER))

/** The addresses of the page's `<script src>` tags that name a file of the gate, in the order they stand, resolved against the page's own path. */
export function gateTagsOf (html: string, pagePath: string): string[] {
  const found: string[] = []
  for (const tag of html.matchAll(/<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const src = tag[1] ?? tag[2] ?? tag[3] ?? ''
    const path = new URL(src, `https://site.invalid${pagePath}`).pathname
    if (path.startsWith(`/${GATE_FOLDER}/`)) found.push(path)
  }
  return found
}

/**
 * What the visitor page leaves in a document when it shows (`packages/site/gate/gate.js` of the SDK): the `<orivon-gate>` element it appends to the document
 * element, and the `<plaintext>` element that keeps the site from starting while a page is held. Inside Orivon neither exists.
 */
export const GATE_TRACES = `(() => ({
  host: document.querySelectorAll('orivon-gate').length,
  held: document.querySelectorAll('plaintext').length
}))()`
