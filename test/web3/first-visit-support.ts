// What the first-visit specs share: an app published to the fixture gateway with the hash tree it declares,
// the facts about a page read from main, and the app-setup sheet read and pressed the way a person does.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { bundleTreeFromLeaves } from '../../src/broker/policy/bundle-hash.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { leafOf } from '../../src/loader/leaf-hash.js'
import { waitFor } from '../support/smoke-helpers.mjs'

type App = ElectronApplication

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

/** An app's files with `/.well-known/orivon-ddoc.json` added: the tree of the files as given, or of `declared` when the site declares files other than the ones it serves. */
export async function withDeclaredTree <T extends string | Uint8Array> (files: Record<string, T>, declared: Record<string, string | Uint8Array> = files): Promise<Record<string, T | string>> {
  const entries = await Promise.all(Object.entries(declared).map(async ([path, content]) => {
    const canonical = `/${path}`
    const bytes = typeof content === 'string' ? enc(content) : content
    return { path: canonical, byteLength: bytes.length, leaf: await leafOf(canonical, bytes.length, [bytes]) }
  }))
  const tree = await bundleTreeFromLeaves(entries)
  const leaves = Object.fromEntries(tree.assets.map((asset) => [asset.path, asset.leaf]))
  return { ...files, '.well-known/orivon-ddoc.json': JSON.stringify({ bundleHash: tree.root, leaves }) }
}

export interface PageFacts {
  readonly ran: string | null
  readonly hasProcess: boolean
}

/** What the newest page at `url` shows: whether its script ran, and whether it has the Node globals an app tab gets. Null when no page is there. */
export async function pageAt (app: App, url: string): Promise<PageFacts | null> {
  return await app.evaluate(async ({ webContents }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return null
    try {
      // A page that is being replaced never answers: a read that does not come back is no answer, and the caller asks again.
      const answered = await Promise.race([
        newest.executeJavaScript('({ ran: document.body?.dataset.app ?? null, hasProcess: typeof process !== "undefined" })') as Promise<{ ran: string | null, hasProcess: boolean }>,
        new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))
      ])
      return answered
    } catch {
      return null
    }
  }, url).catch(() => null)
}

/** Whether any page of the browser has committed a document at an address under `origin`. */
export async function anyDocumentAt (app: App, origin: string): Promise<boolean> {
  return await app.evaluate(({ webContents }, prefix) => webContents.getAllWebContents().some((contents) => {
    if (contents.isDestroyed()) return false
    const entry = contents.navigationHistory.getEntryAtIndex(contents.navigationHistory.getActiveIndex()) as { url: string } | null
    return entry?.url.startsWith(prefix) === true
  }), origin)
}

export function pinPath (userData: string, origin: string): string {
  return join(userData, 'apps', originHash(origin), 'pin.json')
}

/** Whether the newest page at `url` has parsed its document: past the dom-ready that takes a protocol's loading screen away. */
export async function documentParsed (app: App, url: string): Promise<boolean> {
  return await app.evaluate(async ({ webContents }, address) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return false
    try {
      return await Promise.race([
        newest.executeJavaScript('document.readyState !== "loading"') as Promise<boolean>,
        new Promise<boolean>((resolve) => setTimeout(() => { resolve(false) }, 2_500))
      ])
    } catch {
      return false
    }
  }, url).catch(() => false)
}

/** The capabilities saved as granted to `origin`, or an empty list when nothing is saved. */
export function savedGrants (userData: string, origin: string): string[] {
  const file = join(userData, 'grants', originHash(origin), 'grants.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { grants?: Record<string, unknown> }
  return Object.keys(parsed.grants ?? {})
}

const sheetPages = (app: App): Page[] => app.windows().filter((page) => page.url().includes('overlay=app-setup-sheet') && !page.isClosed())
const coverPages = (app: App): Page[] => app.windows().filter((page) => page.url().includes('overlay=loading-screen') && !page.isClosed())

export interface SheetText { title: string, text: string, files: string[], buttons: string[] }

/** Waits for the app-setup sheet and reads it. */
export async function waitSheet (app: App, timeoutMs = 60_000): Promise<{ page: Page, text: SheetText }> {
  let found: Page | undefined
  const ok = await waitFor(async () => {
    const candidate = sheetPages(app).at(-1)
    if (candidate === undefined) return false
    try {
      await candidate.waitForSelector('.app-setup .btn-row .btn', { timeout: 2_000 })
      found = candidate
      return true
    } catch {
      return false
    }
  }, timeoutMs)
  expect(ok).toBe(true)
  const page = found as Page
  const text = await page.evaluate(() => ({
    title: document.querySelector('.sheet-title')?.textContent ?? '',
    text: document.querySelector('.app-setup')?.textContent ?? '',
    files: Array.from(document.querySelectorAll('.app-setup-files li')).map((item) => item.textContent ?? ''),
    buttons: Array.from(document.querySelectorAll('.app-setup .btn-row .btn')).map((button) => button.textContent ?? '')
  }))
  return { page, text }
}

export async function pressSheet (page: Page, label: string): Promise<void> {
  try {
    await page.click(`.app-setup .btn-row .btn:text-is("${label}")`)
  } catch (error) {
    if (!/closed|destroyed/.test(String(error))) throw error
  }
}

/** Whether no app-setup sheet is on screen. */
export function sheetGone (app: App): boolean {
  return sheetPages(app).length === 0
}

/**
 * The cover's title while one is on screen, or null. The cover is a `warm` overlay, hidden in place and kept after it
 * closes, so a cover page that is still open is not a cover on screen: only a visible view of it is.
 */
export async function coverTitle (app: App): Promise<string | null> {
  return (await coverWords(app))?.title ?? null
}

/** The title and the detail line of the cover a tab shows now, or null when no cover is up. */
export async function coverWords (app: App): Promise<{ title: string, detail: string } | null> {
  const shown = await app.evaluate(({ BaseWindow }) => {
    const visible = (view: { children?: unknown[] }): boolean => ((view.children ?? []) as Array<{ webContents?: { getURL: () => string }, getVisible?: () => boolean, children?: unknown[] }>)
      .some((child) => (child.webContents?.getURL().includes('overlay=loading-screen') === true && child.getVisible?.() !== false) || visible(child))
    return BaseWindow.getAllWindows().some((win) => visible(win.contentView as unknown as { children?: unknown[] }))
  })
  if (!shown) return null
  const page = coverPages(app).at(-1)
  if (page === undefined) return null
  return await page.evaluate(() => {
    const title = document.querySelector('.loading-screen-title')?.textContent
    return title === undefined || title === null ? null : { title, detail: document.querySelector('.loading-screen-detail')?.textContent ?? '' }
  }).catch(() => null)
}

/** Starts noting, in the main process, every page that finishes parsing and every line a page logs, so a spec can say what never happened. */
export async function watchPages (app: App): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    const log: string[] = []
    ;(globalThis as { __pageLog?: string[] }).__pageLog = log
    electronApp.on('web-contents-created', (_event, contents) => {
      contents.on('dom-ready', () => { log.push(`dom-ready ${contents.getURL()}`) })
      contents.on('console-message', (...args: unknown[]) => {
        const first = args[0] as { message?: unknown } | undefined
        log.push(`console ${typeof first?.message === 'string' ? first.message : args.filter((arg) => typeof arg === 'string').join(' ')}`)
      })
    })
  })
}

/** What `watchPages` noted so far. */
export async function pageLog (app: App): Promise<string[]> {
  return await app.evaluate(() => [...((globalThis as { __pageLog?: string[] }).__pageLog ?? [])])
}

/** What the newest page at `url` says for `expression`, or null when none answers in time. */
export async function pageValue (app: App, url: string, expression: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, [address, code]) => {
    const newest = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (newest === undefined) return null
    return await Promise.race([newest.executeJavaScript(code as string).catch(() => null), new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))])
  }, [url, expression] as const).catch(() => null)
}

/**
 * Whether the session named by `partition` (undefined: the shared one websites run in) still holds `needle` in its local
 * storage on disk, after what is unwritten was written.
 */
export async function sessionHolds (app: App, userData: string, partition: string | undefined, needle: string): Promise<boolean> {
  await app.evaluate(async ({ session }, name) => { await (name === null ? session.defaultSession : session.fromPartition(name)).flushStorageData() }, partition ?? null)
  const root = partition === undefined ? userData : join(userData, 'Partitions', partition.replace(/^persist:/, ''))
  const directory = join(root, 'Local Storage', 'leveldb')
  if (!existsSync(directory)) return false
  // Only the data files: Windows keeps the store's LOCK file locked, and reading it fails with EBUSY.
  return readdirSync(directory).filter((file) => /\.(log|ldb)$/.test(file)).some((file) => readFileSync(join(directory, file)).includes(needle))
}

/** One page that shows an address of an origin: what it shows and whether its renderer is gone. */
export interface OriginPage {
  readonly id: number
  readonly crashed: boolean
  /** Null when the page is crashed or does not answer in time. */
  readonly facts: PageFacts | null
}

/** Every live page that shows an address under `origin`, oldest first, with what it shows. */
export async function pagesOfOrigin (app: App, origin: string): Promise<OriginPage[]> {
  return await app.evaluate(async ({ webContents }, prefix) => {
    const found = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix)).sort((a, b) => a.id - b.id)
    return await Promise.all(found.map(async (contents) => {
      const crashed = contents.isCrashed()
      if (crashed) return { id: contents.id, crashed, facts: null }
      // A page that is being replaced never answers: a read that does not come back is no answer, and the caller asks again.
      const facts = await Promise.race([
        (contents.executeJavaScript('({ ran: document.body?.dataset.app ?? null, hasProcess: typeof process !== "undefined" })') as Promise<{ ran: string | null, hasProcess: boolean }>).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => { resolve(null) }, 2_500))
      ])
      return { id: contents.id, crashed, facts }
    }))
  }, `${origin}/`).catch(() => [])
}

export interface EndedRenderer { readonly id: number, readonly url: string, readonly reason: string }

/**
 * Starts noting, in the main process, every renderer that goes away (with the page's id and address) and, every 25 ms, whether the
 * sad-tab card is open. `endsSoFar` and `cardSamples` read what was noted.
 */
export async function watchEnds (app: App): Promise<void> {
  await app.evaluate(({ app: electronApp, webContents }) => {
    const holder = globalThis as unknown as { __ends?: Array<{ id: number, url: string, reason: string }>, __cardSamples?: number }
    const ends: Array<{ id: number, url: string, reason: string }> = []
    holder.__ends = ends
    holder.__cardSamples = 0
    const note = (contents: Electron.WebContents): void => {
      contents.on('render-process-gone', (_event, details) => { ends.push({ id: contents.id, url: contents.getURL(), reason: details.reason }) })
    }
    for (const contents of webContents.getAllWebContents()) note(contents)
    electronApp.on('web-contents-created', (_event, contents) => { note(contents) })
    setInterval(() => {
      const shown = (globalThis as unknown as { __orivonDevPopoverShown?: Set<number> }).__orivonDevPopoverShown
      const card = webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes('overlay=sad-tab') && shown?.has(contents.id) === true)
      if (card) holder.__cardSamples = (holder.__cardSamples ?? 0) + 1
    }, 25).unref()
  })
}

/** The renderers `watchEnds` saw go away so far, oldest first. */
export async function endsSoFar (app: App): Promise<EndedRenderer[]> {
  return await app.evaluate(() => [...((globalThis as { __ends?: Array<{ id: number, url: string, reason: string }> }).__ends ?? [])])
}

/** How many 25 ms looks `watchEnds` has taken at which the sad-tab card was open. */
export async function cardSamples (app: App): Promise<number> {
  return await app.evaluate(() => (globalThis as { __cardSamples?: number }).__cardSamples ?? 0)
}
