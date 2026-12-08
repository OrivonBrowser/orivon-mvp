// What the Web3 Score provider specs share: loopback pages whose DDOC tree gives them an identifier, a bucket-file
// builder, and a reader for the shield and the Web3 Score page it opens.
import { createHash } from 'node:crypto'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { findChrome, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { readShield } from '../support/e2e-helpers.js'
import { ENS_DECLARATION_ID } from '../../src/packages/ens/integration/declaration.js'
import { ENS_PACKET } from '../../src/packages/ens/main/index.js'
import { IPFS_DECLARATION_ID } from '../../src/packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'
import { IPFS_NODE_DECLARATION_ID } from '../../src/packages/ipfs/node/declaration.js'
import { packetIntegrationId } from '../support/preinstalled-packets.js'
import { BUILTIN_ROW_IDS, loadEntryId } from '../../src/protocols/resolution/load-order.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'

export const bucketOf = (id: string): string => createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 2)

export async function listen (handler: RequestListener): Promise<{ server: Server, port: number }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port }
}

export async function startSite (title: string, bundleHash: string): Promise<{ server: Server, port: number }> {
  const tree = JSON.stringify({ bundleHash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  return await listen((req, res) => {
    if (req.url === '/.well-known/orivon-ddoc.json') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(tree)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`)
  })
}

/** A bucket file holding one evaluation of `id`; `names` are the names the provider judged it at, absent when it lists none, and `extra` any further field of the evaluation (`warnings`, `security`). */
export const bucketFile = (id: string, level: number, names?: readonly string[], extra: Readonly<Record<string, unknown>> = {}): string => JSON.stringify({
  standard: 'orivon-web3-score/1', subject: 'website', bucket: bucketOf(id), entries: [{ id, name: 'App', evaluated: '2026-10-03', trustlessity: { level }, ...(names === undefined ? {} : { names }), ...extra }]
})

/** An operation bucket file holding one evaluation of the CAIP-10 account `id`, as a provider serves it for a confirmation's contract (`privacy` only at level 4 or 5). */
export const operationBucketFile = (id: string, level: number, privacy = false): string => JSON.stringify({
  standard: 'orivon-web3-score/1', subject: 'operation', bucket: bucketOf(id), entries: [{ id, name: 'Contract', evaluated: '2026-10-03', trustlessity: { level, privacy } }]
})

/**
 * The identifier a provider files each integration Orivon ships under that a page loaded by name rests on: every built-in row of the load order, the name resolver that answers
 * `.eth`, and the IPFS package's reader and node, whose rows read a page's files (a row of a package is an integration's, filed under its packet's bundle).
 */
export async function shippedSourceIds (): Promise<Array<{ readonly id: string, readonly name: string }>> {
  const rows = BUILTIN_ROW_IDS.map((row) => ({ id: integrationIdOf({ kind: 'builtin', rowId: loadEntryId(row) }) ?? '', name: `Source ${row}` }))
  return [
    ...rows,
    { id: await ensResolverId(), name: 'Name resolver ens' },
    { id: await packetIntegrationId(IPFS_PACKET, IPFS_DECLARATION_ID), name: 'IPFS reader' },
    { id: await packetIntegrationId(IPFS_PACKET, IPFS_NODE_DECLARATION_ID), name: 'IPFS node' }
  ]
}

/** The identifier a provider files the name resolver that answers `.eth` under: the row of the ENS package, an integration the browser adds at a profile's first start. */
export const ensResolverId = async (): Promise<string> => await packetIntegrationId(ENS_PACKET, ENS_DECLARATION_ID)

/**
 * The `integration` bucket files of a provider that rates every integration Orivon ships that a name's page rests on (the owner's record, the web servers,
 * the IPFS reader and node, and the name resolver of `.eth`) at `level`: a page shows no more than the level its source and the name resolver
 * that chose its record are rated at, shipped or installed, so a spec that expects a judged level at a name loaded through them has its provider rate them
 * too. Keyed by the path a provider serves each at.
 */
export async function shippedSourceFiles (level: number): Promise<Map<string, string>> {
  const buckets = new Map<string, unknown[]>()
  for (const { id, name } of await shippedSourceIds()) {
    buckets.set(bucketOf(id), [...buckets.get(bucketOf(id)) ?? [], { id, name, evaluated: '2026-11-12', trustlessity: { level } }])
  }
  return new Map([...buckets].map(([bucket, entries]) => [`/score/integration/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'integration', bucket, entries })]))
}

/** The bucket of each integration Orivon ships that a page read through it rests on (`shippedSourceIds`): the only `integration` buckets a launch that installs nothing of its own is asked for. */
export async function shippedSourceBuckets (): Promise<ReadonlySet<string>> {
  return new Set((await shippedSourceIds()).map(({ id }) => bucketOf(id)))
}

/**
 * Whether a request the provider received names a file of the provider and no page: its description, the bucket of a website, the bucket of a source Orivon ships (the browser asks how the providers
 * rate the reader a file came through before it counts that reader's word), or one of the `other` files the spec serves. Never a request that carries an identifier.
 */
export function namesNoPage (url: string, sourceBuckets: ReadonlySet<string>, other: readonly string[] = []): boolean {
  const source = /^\/score\/integration\/([0-9a-f]{2})\.json$/.exec(url)?.[1]
  return /^\/score\/(provider\.json|website\/[0-9a-f]{2}\.json)$/.test(url) || other.includes(url) || (source !== undefined && sourceBuckets.has(source))
}

export function findPopup (app: ElectronApplication): Page | undefined {
  return app.windows().find((w) => w.url().includes('/site-info/'))
}

export async function readScore (app: ElectronApplication, level: string): Promise<{ level: string | null, mark: string, label: string, heading: string, headings: string[], text: string }> {
  const chrome = findChrome(app)
  // The first answer can be the observed level while the provider is still being asked.
  await waitFor(async () => await chrome.evaluate((want: string) => document.querySelector('#web3-score-btn .web3-shield')?.getAttribute('data-level') === want, level), 8_000)
  const { level: painted, mark } = await readShield(chrome)
  const label = await chrome.evaluate(() => document.querySelector('#web3-score-btn')?.getAttribute('aria-label') ?? '')
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => findPopup(app) !== undefined, 5_000)) throw new Error('the site popover did not open')
  const popup = findPopup(app)!
  if (!await waitFor(async () => (await popup.$$('.level-list')).length > 0, 5_000)) throw new Error('the Web3 Score page shows no level')
  // Headings are read as written: their CSS uppercases what innerText returns.
  const page = await popup.evaluate(() => ({
    heading: document.querySelector('.level-list')?.previousElementSibling?.textContent ?? '',
    headings: Array.from(document.querySelectorAll('.section-heading'), (el) => el.textContent ?? ''),
    text: document.body.innerText
  }))
  await chrome.click('#web3-score-btn')
  await waitFor(() => findPopup(app) === undefined, 5_000)
  // Past popover-view.ts's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return { level: painted, mark, label, ...page }
}


const cardPage = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('overlay=web3-score') && !w.isClosed())

/** What the card the address bar's Web mark opens marks as this site, read after a real click on the mark; the mark is clicked again to close it. */
export async function readMarkCard (app: ElectronApplication): Promise<{ marked: string[], tags: string[], noteMarked: boolean, label: string, closed: boolean }> {
  const chrome = findChrome(app)
  const label = await chrome.evaluate(() => document.querySelector('#web3-mark')?.getAttribute('aria-label') ?? '')
  await chrome.click('#web3-mark')
  if (!await waitFor(async () => await popoverShown(app, 'overlay=web3-score'), 5_000)) throw new Error('the Web3 Score card did not open from the mark')
  const card = cardPage(app)!
  await card.waitForSelector('.ws-level')
  if (!await waitFor(async () => (await card.$$('.ws-level.ws-here')).length > 0, 5_000)) throw new Error('the card marks no level as this site')
  const read = await card.evaluate(() => ({
    marked: Array.from(document.querySelectorAll('.ws-level.ws-here .ws-level-name'), (el) => el.textContent ?? ''),
    tags: Array.from(document.querySelectorAll('.ws-here-tag'), (el) => el.textContent ?? ''),
    noteMarked: document.querySelector('.ws-note')?.classList.contains('ws-here') === true
  }))
  await chrome.click('#web3-mark')
  const closed = await waitFor(async () => !(await popoverShown(app, 'overlay=web3-score')), 5_000)
  // Past the host's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return { ...read, label, closed }
}

/** A provider's `marks.json` that restyles the Web3 mark (its own tone, an icon and a note) and offers one more, `audited`, for an evaluation to name. */
export const MARKS_FILE = JSON.stringify({
  standard: 'orivon-web3-score/1',
  subject: 'marks',
  updated: '2026-11-05',
  marks: [
    { id: 'web3', label: 'Web3', tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, restyles: 'web3', icon: { path: 'M 12 2 L 22 22 L 2 22 Z' }, note: 'Checked against its source.' },
    { id: 'audited', label: 'Audited', tone: '#0369a1', ink: { light: '#0c4a6e', dark: '#bae6fd' }, note: 'A third party read the code.' }
  ]
})

/** What a mark on screen was drawn as: the custom properties the provider's look set, its words and whether it is shown. */
export interface DrawnMark {
  readonly look: string | null
  readonly tone: string
  readonly inkLight: string
  readonly inkDark: string
  readonly text: string
  readonly title: string
  readonly name: string
  readonly shown: boolean
  readonly iconDrawn: boolean
}

/** Reads a mark the way a person meets it: what it says, what it is named, and whether anything of the provider's was applied. Run in the page that holds `selector`. */
const READ_MARKS = `(selector) => Array.from(document.querySelectorAll(selector), (el) => ({
  look: el.getAttribute('data-look'),
  tone: el.style.getPropertyValue('--tone'),
  inkLight: el.style.getPropertyValue('--ink-light'),
  inkDark: el.style.getPropertyValue('--ink-dark'),
  text: el.textContent ?? '',
  title: el.getAttribute('title') ?? '',
  name: el.getAttribute('aria-label') ?? '',
  shown: !el.hidden && getComputedStyle(el).display !== 'none',
  iconDrawn: el.querySelector('svg.web3-mark-icon path') !== null && getComputedStyle(el, '::before').display === 'none'
}))`

async function marksIn (page: Page, selector: string): Promise<DrawnMark[]> {
  return await page.evaluate(`(${READ_MARKS})(${JSON.stringify(selector)})`) as DrawnMark[]
}

/** The graded mark and the added chip of the address bar. With `expectLook`, waits for the provider's look to be painted: it arrives with the verdict, or just after when the provider's marks were still being asked for. */
export async function readBarMarks (app: ElectronApplication, expectLook = false): Promise<{ graded: DrawnMark, added: DrawnMark }> {
  const chrome = findChrome(app)
  if (expectLook) await waitFor(async () => (await marksIn(chrome, '#web3-mark'))[0]?.look !== null, 8_000)
  const [graded] = await marksIn(chrome, '#web3-mark')
  const [added] = await marksIn(chrome, '#web3-mark-added')
  if (graded === undefined || added === undefined) throw new Error('the address bar has no Web mark')
  return { graded, added }
}

/** The graded mark and the added chip of the row the Web3 Score card marks as this site, read after a real click on the address bar's mark; it is clicked again to close the card. */
export async function readCardMarks (app: ElectronApplication): Promise<{ graded: DrawnMark | undefined, added: DrawnMark | undefined, row: string, closed: boolean }> {
  const chrome = findChrome(app)
  await chrome.click('#web3-mark')
  if (!await waitFor(async () => await popoverShown(app, 'overlay=web3-score'), 5_000)) throw new Error('the Web3 Score card did not open from the mark')
  const card = cardPage(app)!
  await card.waitForSelector('.ws-level.ws-here')
  const [graded] = await marksIn(card, '.ws-level.ws-here .web3-mark:not(.ws-added)')
  const [added] = await marksIn(card, '.ws-level.ws-here .ws-added')
  const row = await card.evaluate(() => document.querySelector('.ws-level.ws-here .ws-level-name')?.textContent ?? '')
  await chrome.click('#web3-mark')
  const closed = await waitFor(async () => !(await popoverShown(app, 'overlay=web3-score')), 5_000)
  await chrome.waitForTimeout(400)
  return { graded, added, row, closed }
}

/** The marks the site info popover draws for the page (the Web3 Score page the shield opens), read after a real click on the shield. */
export async function readInfoMarks (app: ElectronApplication): Promise<DrawnMark[]> {
  const chrome = findChrome(app)
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => findPopup(app) !== undefined, 5_000)) throw new Error('the site popover did not open')
  const popup = findPopup(app)!
  await waitFor(async () => (await popup.$$('.level-list')).length > 0, 5_000)
  const marks = await marksIn(popup, '.provider-marks .web3-mark')
  await chrome.click('#web3-score-btn')
  await waitFor(() => findPopup(app) === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return marks
}
