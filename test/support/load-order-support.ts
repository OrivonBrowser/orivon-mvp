// The load order a running shell has kept, read from the profile's registry files: the built-in rows and the rows the installed
// integrations declare, in the person's order, as the text form `encodeLoadOrder` gives. A spec that moves or switches a row checks
// it against this. Also the rows a fresh profile lists (the built-in ones and those the pre-installed packages declare) and the drag
// of a row by its number, which holds the pointer where the list stands still.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ETHFS_ROW_ID } from '../../src/packages/ethfs/integration/declaration.js'
import { WEB3_ROW_ID } from '../../src/packages/web3/integration/declaration.js'
import { encodeLoadOrder, loadEntryId, loadTableOf, BUILTIN_ROW_IDS } from '../../src/protocols/resolution/load-order.js'
import type { LoadRow, TableSource } from '../../src/protocols/resolution/load-order.js'
import { dragRowBefore } from './list-drag-support.js'
import { REAL_IPFS_NODE } from './launch-env.mjs'

interface StoredChoice { readonly id?: unknown, readonly key?: unknown, readonly order?: unknown, readonly state?: unknown }

/** The ids of the rows the packages every profile starts with declare, as the ladder and the registry hold them: a declared row is named by its integration and its record type. */
export const ETHFS_ROW = `${ETHFS_ROW_ID}@ethfs`
export const WEB3_ROW = `${WEB3_ROW_ID}@web3`
/** The row the Swarm package declares, and the words its declaration gives it. */
export const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
export const SWARM_WORDS = { badge: 'Swarm', source: "Orivon's Swarm node", name: "Orivon's Swarm node", offer: "Load from Orivon's Swarm node once" } as const

/**
 * The rows a fresh profile lists, in order, with the mode each starts in: the built-in rows, and the rows the pre-installed packages declare, each in the part
 * of the order it names (tried first: the node, Swarm and EthFS rows; tried after those: the gateways and the Web3 row; then the web servers).
 */
export const FRESH_LOAD_ORDER: readonly LoadRow[] = [
  { id: 'owner', mode: 'on' },
  { id: IPFS_NODE, mode: 'on' },
  { id: SWARM_ROW, mode: 'on' },
  { id: ETHFS_ROW, mode: 'on' },
  { id: IPFS_GATEWAYS, mode: 'ask' },
  { id: WEB3_ROW, mode: 'on' },
  { id: 'https', mode: 'on' },
  { id: 'http', mode: 'off' }
]
export const FRESH_ROW_IDS: readonly string[] = FRESH_LOAD_ORDER.map((row) => row.id)
/** The launch environment under which a profile's ladder starts in the modes `FRESH_LOAD_ORDER` lists: the rows a test build turns off by default are left on. */
export const FRESH_LOAD_ENV: Readonly<Record<string, string>> = REAL_IPFS_NODE

/** The saved load order of the profile `userData`, or undefined when the registry has not been written yet. */
export function savedLoadOrderOf (userData: string): string | undefined {
  let entries: StoredChoice[]
  try {
    entries = (JSON.parse(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')) as { entries?: StoredChoice[] }).entries ?? []
  } catch {
    return undefined
  }
  const ours = new Set(BUILTIN_ROW_IDS.map(loadEntryId))
  const sources: TableSource[] = entries.flatMap((entry) => {
    if (typeof entry.id !== 'string' || !ours.has(entry.id) || typeof entry.order !== 'number') return []
    const state = entry.state === 'on' || entry.state === 'ask' ? entry.state : 'off'
    return [{ id: entry.id, key: String(entry.key ?? ''), type: 'data-gathering', builtIn: true, order: entry.order, state }]
  })
  if (sources.length === 0) return undefined
  const declared = readInstalledEntries(userData).filter((entry) => entry.type === 'data-gathering')
  return encodeLoadOrder(loadTableOf<TableSource>([...sources, ...declared]).map((each) => each.row))
}

/** The saved load order of the profile a running shell uses. */
export async function savedLoadOrder (app: ElectronApplication): Promise<string | undefined> {
  return savedLoadOrderOf(await app.evaluate(({ app: electron }) => electron.getPath('userData')))
}

/** The rows of the Loading ladder, and one of them by its id. */
export const LOAD_ROWS = '.load-order .lo-row'
export const loadRow = (page: Page, id: string): Locator => page.locator(`${LOAD_ROWS}[data-id="${id}"]`)

/** The mode a row of the ladder is in: its switch (On or Off) and its Ask first toggle read together. */
export async function loadRowMode (page: Page, id: string): Promise<'on' | 'ask' | 'off'> {
  return await loadRow(page, id).evaluate((row) => {
    if (row.querySelector('.lo-switch')?.getAttribute('aria-checked') !== 'true') return 'off'
    return row.querySelector('.lo-ask')?.getAttribute('aria-pressed') === 'true' ? 'ask' : 'on'
  })
}

/** Gives a row of the ladder `mode` with the controls a person has: the switch, then the Ask first toggle. The HTTP row's second press is the caller's. */
export async function setLoadRowMode (page: Page, id: string, mode: 'on' | 'ask' | 'off'): Promise<void> {
  const now = await loadRowMode(page, id)
  if (now === mode) return
  const row = loadRow(page, id)
  if (mode === 'off' || now === 'off') await row.locator('.lo-switch').click()
  if (mode === 'ask' || (mode === 'on' && now === 'ask')) await row.locator('.lo-ask').click()
}

/** Every row of the ladder as `id:mode`, in the order drawn. */
export async function loadRowModes (page: Page): Promise<string[]> {
  return await page.locator(LOAD_ROWS).evaluateAll((rows) => rows.map((row) => {
    const mode = row.querySelector('.lo-switch')?.getAttribute('aria-checked') !== 'true' ? 'off' : row.querySelector('.lo-ask')?.getAttribute('aria-pressed') === 'true' ? 'ask' : 'on'
    return `${(row as HTMLElement).dataset['id'] ?? ''}:${mode}`
  }))
}

/**
 * Presses on the grip of `id` and carries it to the gap above `onto`, the way a person does (`dragRowBefore`), with both rows shown in
 * the window first. Returns only when the drop line stands at the upper edge of `onto` and the list is at rest; the release is the caller's.
 */
export async function dragBefore (page: Page, id: string, onto: string): Promise<void> {
  if (!await showRows(page, [id, onto])) throw new Error(`${id} and ${onto} do not stand in the window together`)
  await dragRowBefore(page, { grip: loadRow(page, id).locator('.drag-grip'), onto: loadRow(page, onto), pane: '.load-order' })
}

/** Scrolls the page so the places `ids` stand together in the middle of the window, and says whether they all fit: a pointer reaches only what is on screen, and a step of the ladder is tall, so a drag from one to another needs this first. */
export async function showRows (page: Page, ids: readonly string[]): Promise<boolean> {
  return await page.evaluate((wanted) => {
    const boxes = wanted.map((id) => document.querySelector(`.load-order [data-id="${id}"]`)?.getBoundingClientRect())
    if (boxes.some((box) => box === undefined)) return false
    const top = Math.min(...boxes.map((box) => box?.top ?? 0))
    const bottom = Math.max(...boxes.map((box) => box?.bottom ?? 0))
    document.querySelector('.content')?.scrollBy(0, Math.round((top + bottom) / 2 - window.innerHeight / 2))
    const after = wanted.map((id) => document.querySelector(`.load-order [data-id="${id}"]`)?.getBoundingClientRect())
    return after.every((box) => box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight)
  }, [...ids])
}
