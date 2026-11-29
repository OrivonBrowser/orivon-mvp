// The load order a running shell has kept, read from the profile's registry file: the data-gathering built-ins in the
// person's order, as the text form `encodeLoadOrder` gives. A spec that moves or switches a row checks it against this. Also the
// drag of a row by its number, which holds the pointer where the list stands still.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { encodeLoadOrder, loadEntryId, loadTableOf, BUILTIN_ROW_IDS } from '../../src/protocols/resolution/load-order.js'
import type { TableSource } from '../../src/protocols/resolution/load-order.js'
import { edgeDirection } from '../../src/renderer/pages/shared/drag-list.js'
import type { Box } from '../../src/renderer/pages/shared/drag-list.js'

interface StoredChoice { readonly id?: unknown, readonly key?: unknown, readonly order?: unknown, readonly state?: unknown }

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
  return sources.length === 0 ? undefined : encodeLoadOrder(loadTableOf(sources).map((each) => each.row))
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

/** How a drag of the ladder looks at one moment: the box the drag scrolls and how far it has gone, the part of it the window shows, the row aimed at and the drop line. */
interface DragLook {
  readonly scroll: number
  readonly furthest: number
  readonly seen: Box
  readonly rowTop: number
  readonly rowHeight: number
  readonly lineTop: number | null
}

/** The most aims a drag may take before it is said not to settle. */
const AIMS = 8
/** How far the drop line may stand from the upper edge of the row aimed at: a gap is a whole row away, so this only absorbs rounding. */
const LINE_SLACK = 3

/** Two looks a frame apart at the drag of the ladder, with the geometry of `onto` and of the box the drag scrolls (the one `scrollerOf` finds). */
async function lookAtDrag (page: Page, onto: string): Promise<readonly [DragLook, DragLook]> {
  return await page.evaluate((id) => {
    const list = document.querySelector('.load-order') as HTMLElement
    const row = list.querySelector(`[data-id="${id}"]`)
    if (row === null) throw new Error(`${id} is not in the list`)
    let scroller = (document.scrollingElement ?? document.documentElement) as HTMLElement
    for (let box: HTMLElement | null = row as HTMLElement; box !== null && box !== document.body && box !== document.documentElement; box = box.parentElement) {
      if (/^(auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) { scroller = box; break }
    }
    const whole = scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body
    const look = (): DragLook => {
      const frame = whole ? { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
      const at = row.getBoundingClientRect()
      const line = list.querySelector('.drop-line:not([hidden])')?.getBoundingClientRect()
      return {
        scroll: scroller.scrollTop,
        furthest: scroller.scrollHeight - scroller.clientHeight,
        seen: { left: Math.max(frame.left, 0), right: Math.min(frame.right, window.innerWidth), top: Math.max(frame.top, 0), bottom: Math.min(frame.bottom, window.innerHeight) },
        rowTop: at.top,
        rowHeight: at.height,
        lineTop: line?.top ?? null
      }
    }
    const before = look()
    // A window that draws no frame within half a second is read again then: a longer wait only makes the comparison stricter.
    return new Promise<[DragLook, DragLook]>((resolve) => {
      const idle = setTimeout(() => { resolve([before, look()]) }, 500)
      requestAnimationFrame(() => { clearTimeout(idle); resolve([before, look()]) })
    })
  }, onto)
}

/** Where a person rests the pointer to drop before `look`'s row: in its upper half, which is the gap above it, and as far from the window's edges as that half allows, so the list is not scrolled out from under the pointer. */
function restingY (look: DragLook): number {
  const low = look.rowTop + 2
  const high = look.rowTop + look.rowHeight / 2 - 4
  const middle = (look.seen.top + look.seen.bottom) / 2
  return Math.max(low, Math.min(high, middle))
}

/** Whether the drag has come to rest with the pointer at `x`, `y`: the drop line stands at the upper edge of the row, neither the scrolled box, the row nor the line moved over a frame, and the pointer is not in a band where the list goes on scrolling. */
function atRest (looks: readonly [DragLook, DragLook], x: number, y: number): boolean {
  const [before, after] = looks
  if (after.lineTop === null || Math.abs(after.lineTop - after.rowTop) > LINE_SLACK) return false
  if (before.scroll !== after.scroll || before.furthest !== after.furthest || Math.abs(before.rowTop - after.rowTop) > 0.5 || before.lineTop === null || Math.abs(before.lineTop - after.lineTop) > 0.5) return false
  const way = edgeDirection(x, y, after.seen)
  return !(way < 0 && after.scroll > 0) && !(way > 0 && after.scroll < after.furthest)
}

/**
 * Presses on the grip of `id` and carries it to the gap above `onto`, the way a person does: moves past the drag threshold, rests
 * the pointer in the upper half of `onto` away from the window's edges, looks where the drop line stands and whether the list
 * has stopped moving, and corrects the aim while it has not. Returns only when the line stands at the upper edge of `onto` and
 * the list is at rest; the release is the caller's. Throws what it last saw when the drag does not settle.
 */
export async function dragBefore (page: Page, id: string, onto: string): Promise<void> {
  if (!await showRows(page, [id, onto])) throw new Error(`${id} and ${onto} do not stand in the window together`)
  const grip = await page.locator(`${LOAD_ROWS}[data-id="${id}"] .drag-grip`).boundingBox()
  if (grip === null) throw new Error('the table is not drawn')
  const x = grip.x + grip.width / 2
  const from = grip.y + grip.height / 2
  await page.mouse.move(x, from)
  await page.mouse.down()
  await page.mouse.move(x, from - 12, { steps: 3 })
  let looks = await lookAtDrag(page, onto)
  let y = from - 12
  for (let aim = 1; aim <= AIMS; aim++) {
    y = restingY(looks[1])
    await page.mouse.move(x, y, { steps: aim === 1 ? 8 : 3 })
    looks = await lookAtDrag(page, onto)
    if (atRest(looks, x, y)) return
  }
  throw new Error(`the drag of ${id} did not come to rest above ${onto} in ${String(AIMS)} aims; the pointer is at ${String(Math.round(y))}, last seen ${JSON.stringify(looks)}`)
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
