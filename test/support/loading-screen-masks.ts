// The pixels of the loading screen that follow the real time, as rectangles in the window, for a visual state that shows the screen
// while a load is held. The step line counts its seconds, and its words shift sideways when the count gains a digit; the segment of
// the bar under it slides. A mask over these two leaves the rest of the column, which does not move, to the pixel comparison.
import { setTimeout as delay } from 'node:timers/promises'
import type { ElectronApplication, Page } from 'playwright'
import { waitOverlay } from './auth-support.js'
import { windowGeometry } from './qa-evidence.mjs'
import type { Rect } from './qa-visual.js'

/** How far a mask reaches past the element it covers, for the antialiasing around it. */
const PAD = 3
/** How often the cover's boxes are read, and how many reads in a row must agree before they are taken as laid out. */
const SETTLE_MS = 100
const SETTLE_READS = 2
const SETTLE_LIMIT_MS = 8_000

interface Boxes { column: Rect, step: Rect, bar: Rect }

/** The column, the step line and the bar, in the cover page's own coordinates. */
async function readBoxes (cover: Page): Promise<Boxes> {
  return await cover.evaluate(() => {
    const box = (selector: string): Rect => {
      const { x, y, width, height } = (document.querySelector(selector) as Element).getBoundingClientRect()
      return { x, y, width, height }
    }
    return { column: box('.loading-screen'), step: box('.loading-screen-step'), bar: box('.loading-screen-bar') }
  })
}

/**
 * Masks for the step line and the bar of the loading screen on show, once its column has said how the load goes and has stopped
 * moving (a window just resized lays it out again). The step line is masked across the whole column, since it is centred and so
 * starts further left as the count gains a digit.
 */
export async function loadingColumnMasks (app: ElectronApplication): Promise<Rect[]> {
  const cover = await waitOverlay(app, 'loading-screen')
  await cover.waitForSelector('.loading-screen[data-mode="steps"] .loading-screen-step:not([hidden])')
  const giveUp = Date.now() + SETTLE_LIMIT_MS
  let agreed = 0
  let last = ''
  let boxes = await readBoxes(cover)
  while (agreed < SETTLE_READS && Date.now() < giveUp) {
    await delay(SETTLE_MS)
    boxes = await readBoxes(cover)
    const now = JSON.stringify([boxes.column, boxes.step.y, boxes.step.height, boxes.bar])
    agreed = now === last ? agreed + 1 : 0
    last = now
  }
  const view = (await windowGeometry(app))[0]?.views.find((candidate) => candidate.url.includes('overlay=loading-screen') && candidate.visible)
  if (view === undefined) throw new Error('the loading screen is not in the window')
  const padded = (box: Rect): Rect => ({
    x: Math.floor(view.bounds.x + box.x) - PAD,
    y: Math.floor(view.bounds.y + box.y) - PAD,
    width: Math.ceil(box.width) + 2 * PAD,
    height: Math.ceil(box.height) + 2 * PAD
  })
  const stepAcrossColumn: Rect = { ...padded(boxes.step), x: Math.floor(view.bounds.x + boxes.column.x), width: Math.ceil(boxes.column.width) }
  return [stepAcrossColumn, padded(boxes.bar)]
}
