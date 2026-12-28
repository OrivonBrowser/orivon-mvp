// `orivon.fetch`, what a page leaving does to the reads it holds open, driven from a real page in the real shell with a website that writes its answers slowly
// and records how each one ended (test/capabilities/orivon-fetch-support.ts, `/paced`). The pages are loopback origins made apps by the developer-only
// registration, so the e2e build is required. A test waits on what the website saw (a connection end, a body run to its end), never on the clock, and then asks the
// page what it can still do.
//   - A page that holds six bodies it is still reading, and leaves by a reload or by a navigation of its tab to another address, ends them: the website sees every
//     connection go within a bound, none of them runs to its end, the places they held are free again (sixteen reads started at once from the new document all take
//     one, where before it only ten could), and a read from the new document arrives whole.
//   - A hash change and a history push are the same document: a body being read goes on and arrives whole, byte for byte, and the website sees it run to its end.
//   - Another tab of the same site reloading is another document: it ends the reads that tab holds and nothing the first tab reads.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-orivon-fetch-page-leaves.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { visit, visitWithoutPage } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { HOST_A, HOST_B, lettersSha256, MAP_FIXTURE_HOSTS, nameFixtures, overTheLimit, PACED_CHUNK, readAddress, startFetchServer } from './orivon-fetch-support.js'
import type { FetchServer } from './orivon-fetch-support.js'

const TEST_TIMEOUT_MS = 600_000
const SETUP_TIMEOUT_MS = 300_000
/** How long the website may take to see a body it was writing end once the page has left. */
const ENDS_WITHIN_MS = 10_000
/** How long a page waits for the rest of a body the website is writing at its pace before it reports it stalled. */
const STALLED_AFTER_MS = 15_000
const CONCURRENT_FETCHES = 16
const HELD_READS = 6
/** A body of a hundred seconds at the website's pace: still being written whenever a test leaves it. */
const LONG_CHUNKS = 1_000
/** A body the page reads to its end in two seconds once the website writes on. */
const SHORT_CHUNKS = 20
const AFTER_CHUNKS = 8

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

let pages: FetchServer
let rig: Rig
let app: ElectronApplication
let chrome: Page
let caller: AppServer

const at = (host: string, path: string): string => pages.url(host, path)
const pacedPath = (tag: string, chunks: number, hold = false): string => `/paced?tag=${tag}&chunks=${String(chunks)}${hold ? '&hold=1' : ''}`
/** `count` addresses of one body, spread over the two public names so that no name is asked for more connections than a browser opens to it at once. */
const heldAddresses = (tag: string, count: number): string[] => Array.from({ length: count }, (_, index) => at(index % 2 === 0 ? HOST_A : HOST_B, pacedPath(tag, LONG_CHUNKS)))
/** The calling page, in the tab in front: left as it is while it shows, opened again once an address opened in the tab has replaced it. */
const callerView = async (): Promise<Page> => (findViewShowing(app, chrome, `${caller.origin}/`) as Page | undefined) ?? await visit(app, chrome, `${caller.origin}/`)

beforeAll(async () => {
  pages = await startFetchServer()
  rig = await startRig({}, {})
  app = await launchPhase(rig, {
    names: {},
    env: { ORIVON_DEV_ORIGINS: '1' },
    args: [MAP_FIXTURE_HOSTS, `--ignore-certificate-errors-spki-list=${pages.spki}`]
  })
  await stubNativeDialogs(app)
  chrome = findChrome(app)
  await nameFixtures(app, pages.port)
  // The second tab's page opens a read of its own as it loads, from a script it loads itself, and holds it: so that tab makes calls of its own, and a document of it exists.
  const secondTabScript = `(async () => { const response = await window.orivon.fetch(${JSON.stringify(at(HOST_A, pacedPath('second-tab', LONG_CHUNKS)))}); const reader = response.body.getReader(); await reader.read(); window.__tabReader = reader })().catch(() => {})`
  const plain = (title: string, script = ''): { type: string, body: string } => ({ type: 'text/html; charset=utf-8', body: `<!doctype html><title>${title}</title><body>${title}</body>${script}` })
  caller = await startAppServer({ '/other': plain('other'), '/second': plain('second', '<script src="/second.js"></script>'), '/second.js': { type: 'text/javascript', body: secondTabScript } })
  await grantApp(app, caller.origin, appManifest('fetch-page-leaves', { fetch: {} }), [{ capability: 'fetch', patterns: [] }])
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  if (app !== undefined) await closeElectron(app)
  await caller?.close()
  await rig?.close()
  await pages?.close()
})

/** `runPhase`, where a call that throws is a failed check as well, so the checks made before it are printed with it. */
async function phase (label: string, run: (check: (name: string, pass: boolean, detail?: string) => void) => Promise<void>): Promise<void> {
  await runPhase(label, async (check) => {
    try {
      await run(check)
    } catch (error) {
      check(`the phase went on to its end (${error instanceof Error ? error.message : String(error)})`, false)
    }
  })
}

/**
 * Opens a read of each address, takes the first chunk of each and keeps the readers on `window.__held`, unread past it, for the page to read on or to leave.
 * Returns how many answered with a head and the size of each first chunk. Runs in the page.
 */
async function openHeld (addresses: string[]): Promise<{ heads: number, firstBytes: number[], codes: string[] }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string) => Promise<Response> } }).orivon
  const held: Array<{ reader: ReadableStreamDefaultReader<Uint8Array>, chunks: Uint8Array[] }> = []
  ;(window as unknown as { __held: typeof held }).__held = held
  const firstBytes: number[] = []
  const codes: string[] = []
  for (const address of addresses) {
    try {
      const response = await orivon.fetch(address)
      const reader = (response.body as ReadableStream<Uint8Array>).getReader()
      const first = await reader.read()
      held.push({ reader, chunks: first.done ? [] : [first.value] })
      firstBytes.push(first.done ? 0 : first.value.length)
    } catch (error) {
      codes.push((error as { code?: string })?.code ?? 'error')
    }
  }
  return { heads: held.length, firstBytes, codes }
}

/**
 * Reads every body `openHeld` kept to its end: its length and sha-256, or the code its stream ended with, or `stalled` when it neither ended nor failed within
 * `stalledMs` (a body the browser stopped without telling the page). The bound only turns a hang into an answer: what a test asserts is what the website saw. Runs in the page.
 */
async function finishHeld (stalledMs: number): Promise<Array<{ bytes: number, sha256?: string, code?: string }>> {
  const held = (window as unknown as { __held?: Array<{ reader: ReadableStreamDefaultReader<Uint8Array>, chunks: Uint8Array[] }> }).__held
  if (held === undefined) return []
  return await Promise.all(held.map(async ({ reader, chunks }) => {
    const length = (): number => chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const toEnd = async (): Promise<{ code?: string }> => {
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return {}
          chunks.push(value)
        }
      } catch (error) {
        return { code: (error as { code?: string })?.code ?? 'error' }
      }
    }
    const ended = await Promise.race([toEnd(), new Promise<{ code: string }>((resolve) => { setTimeout(() => { resolve({ code: 'stalled' }) }, stalledMs) })])
    if (ended.code !== undefined) return { bytes: length(), code: ended.code }
    const all = new Uint8Array(length())
    let at = 0
    for (const chunk of chunks) { all.set(chunk, at); at += chunk.length }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', all))
    return { bytes: all.length, sha256: Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') }
  }))
}

/** Changes the page's address without a new document, by its hash and by the history: the address it shows then. Runs in the page. */
function changeAddress (): { afterHash: string, afterPush: string } {
  window.location.hash = '#moved'
  const afterHash = window.location.href
  window.history.pushState(null, '', '#pushed')
  return { afterHash, afterPush: window.location.href }
}

/**
 * The page holds `HELD_READS` bodies it is still reading and `leave` takes it away from them (the new document it leaves in front is what `leave` returns). Then
 * the website saw each body end, the places are free, and a read from the new document arrives whole.
 */
async function leavingEndsTheReads (check: (name: string, pass: boolean, detail?: string) => void, tag: string, leave: () => Promise<Page>): Promise<void> {
  const view = await callerView()
  const record = pages.paced(tag)
  const held = await pageCall(caller, view, openHeld, heldAddresses(tag, HELD_READS))
  check(`the page holds ${String(HELD_READS)} bodies, each answered with its head and its first chunk (${JSON.stringify(held)})`, held.heads === HELD_READS && held.codes.length === 0 && held.firstBytes.every((bytes) => bytes > 0))
  const writing = await waitFor(() => record.served === HELD_READS && record.bytes > HELD_READS * PACED_CHUNK, ENDS_WITHIN_MS)
  check(`and the website goes on writing every one of them (${JSON.stringify(record)})`, writing)
  const taken = await pageCall(caller, view, overTheLimit, at(HOST_B, '/hang?slot='), CONCURRENT_FETCHES)
  check(`while it holds them, their places are taken: ${String(HELD_READS)} of ${String(CONCURRENT_FETCHES)} reads started at once are limit (${JSON.stringify(taken.settled)})`, taken.settled.filter((how) => how === 'limit').length === HELD_READS)

  const next = await leave()
  const seenToEnd = await waitFor(() => record.closed === HELD_READS, ENDS_WITHIN_MS)
  check(`the website saw every one of the ${String(HELD_READS)} bodies end within ${String(ENDS_WITHIN_MS)} ms of the page leaving (${JSON.stringify(record)})`, seenToEnd)
  check(`and none of them ran to its end (${JSON.stringify(record)})`, record.finished === 0)
  const free = await pageCall(caller, next, overTheLimit, at(HOST_B, '/hang?slot='), CONCURRENT_FETCHES)
  check(`the places are free again: every one of ${String(CONCURRENT_FETCHES)} reads started at once from the new document took one, and one more is limit (${JSON.stringify(free)})`, free.extra === 'limit' && free.settled.every((how) => how === 'closed'))
  const after = await pageCall(caller, next, readAddress, at(HOST_A, pacedPath(`${tag}-after`, AFTER_CHUNKS)), null, true)
  check(`and a read from the new document arrives whole (${JSON.stringify([after.ok, after.status, after.bytes, after.bodyError])})`, after.ok && after.status === 200 && after.bytes === AFTER_CHUNKS * PACED_CHUNK && after.sha256 === lettersSha256(0, AFTER_CHUNKS * PACED_CHUNK))
}

it('[app:orivon-fetch-a-page-leaving-ends-its-reads] a reload of the page, and the tab going to another address, end every body the page was still reading: the website sees each go, none runs to its end, the places are free and a read from the new document arrives whole', async () => {
  await phase('orivon-fetch-page-leaves', async (check) => {
    await leavingEndsTheReads(check, 'reload', async () => {
      const view = await callerView()
      await chrome.click('#reload')
      // The old document held the readers; the new one holds none and has finished loading.
      await view.waitForFunction(() => (window as unknown as { __held?: unknown }).__held === undefined && document.readyState === 'complete', undefined, { timeout: 30_000 })
      return view
    })
    await leavingEndsTheReads(check, 'navigation', async () => await visit(app, chrome, `${caller.origin}/other`))
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)

it('[app:orivon-fetch-a-page-staying-keeps-its-reads] a hash change and a history push of the page, and a reload of another tab of the same site, end nothing the page was reading: the body goes on, arrives whole and the website sees it run to its end', async () => {
  await phase('orivon-fetch-page-stays', async (check) => {
    // ---- the page's own address changes, and its document stays ----
    const view = await callerView()
    const hashed = pages.paced('hash')
    const first = await pageCall(caller, view, openHeld, [at(HOST_A, pacedPath('hash', SHORT_CHUNKS, true))])
    check(`the page holds a body, answered with its head and its first chunk, and the website holds the rest (${JSON.stringify([first, hashed])})`, first.heads === 1 && first.firstBytes[0] === PACED_CHUNK && hashed.served === 1 && hashed.bytes === PACED_CHUNK)
    const moved = await pageCall(caller, view, changeAddress)
    check(`the page's address changed twice inside its document (${JSON.stringify(moved)})`, moved.afterHash.endsWith('#moved') && moved.afterPush.endsWith('#pushed'))
    pages.release('hash')
    const hashRead = await pageCall(caller, view, finishHeld, STALLED_AFTER_MS)
    check(`the page reads the body on to its end, every byte (${JSON.stringify(hashRead)})`, hashRead.length === 1 && hashRead[0]?.bytes === SHORT_CHUNKS * PACED_CHUNK && hashRead[0]?.sha256 === lettersSha256(0, SHORT_CHUNKS * PACED_CHUNK))
    const hashRun = await waitFor(() => hashed.finished === 1, ENDS_WITHIN_MS)
    check(`and the website saw it run to its end, with no connection ended before it (${JSON.stringify(hashed)})`, hashRun && hashed.closed === 0)

    // ---- another tab of the same site reloads ----
    const kept = await callerView()
    const other = pages.paced('other-tab')
    const second = await pageCall(caller, kept, openHeld, [at(HOST_A, pacedPath('other-tab', SHORT_CHUNKS, true))])
    check(`the page holds another body, with the website holding the rest (${JSON.stringify([second, other])})`, second.heads === 1 && second.firstBytes[0] === PACED_CHUNK && other.served === 1 && other.bytes === PACED_CHUNK)
    await chrome.click('#new-tab')
    await visitWithoutPage(app, chrome, `${caller.origin}/second`)
    const tab = pages.paced('second-tab')
    const tabHeld = await waitFor(() => tab.served === 1 && tab.bytes >= PACED_CHUNK, ENDS_WITHIN_MS)
    check(`the second tab of the site holds a body of its own (${JSON.stringify(tab)})`, tabHeld)
    await chrome.click('#reload')
    const tabEnded = await waitFor(() => tab.closed === 1 && tab.served === 2, ENDS_WITHIN_MS)
    check(`and its reload ends it: the website saw that body go and the reloaded page open another (${JSON.stringify(tab)})`, tabEnded)
    pages.release('other-tab')
    const otherRead = await pageCall(caller, kept, finishHeld, STALLED_AFTER_MS)
    check(`the first tab reads its body on to its end, every byte (${JSON.stringify(otherRead)})`, otherRead.length === 1 && otherRead[0]?.bytes === SHORT_CHUNKS * PACED_CHUNK && otherRead[0]?.sha256 === lettersSha256(0, SHORT_CHUNKS * PACED_CHUNK))
    const otherRun = await waitFor(() => other.finished === 1, ENDS_WITHIN_MS)
    check(`and the website saw it run to its end, with no connection ended before it (${JSON.stringify(other)})`, otherRun && other.closed === 0)
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)
