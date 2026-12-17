import { describe, expect, it } from 'vitest'
import { MAX_REPORT_PX, SETTLE_MS, createHeightWatch } from '../panel-height.js'

/** A watch over a page whose height is `page.px`, with a clock the test runs by hand. */
function watch (px = 90) {
  const page = { px }
  const sent: number[] = []
  const timers = new Map<number, { at: number, run: () => void }>()
  let now = 0
  let next = 0
  const heightWatch = createHeightWatch({
    measure: () => page.px,
    send: (value) => { sent.push(value) },
    schedule: (run, ms) => { next += 1; timers.set(next, { at: now + ms, run }); return next },
    clear: (handle) => { timers.delete(handle as number) }
  })
  const advance = (ms: number): void => {
    now += ms
    for (const [handle, timer] of [...timers]) if (timer.at <= now) { timers.delete(handle); timer.run() }
  }
  return { heightWatch, page, sent, advance }
}

describe('the height of an Account\'s panel page, reported for a page that never asks', () => {
  it('is the height of the page once its size has held for a moment, and not before', () => {
    const { heightWatch, sent, advance } = watch(90)
    heightWatch.changed()
    advance(SETTLE_MS - 1)
    expect(sent).toEqual([])
    advance(1)
    expect(sent).toEqual([90])
  })

  it('waits out a page that is still drawing, so its first empty moment is never reported', () => {
    const { heightWatch, page, sent, advance } = watch(16)
    heightWatch.changed()
    advance(SETTLE_MS - 10)
    page.px = 90
    heightWatch.changed()
    advance(SETTLE_MS - 1)
    expect(sent).toEqual([])
    advance(1)
    expect(sent).toEqual([90])
  })

  it('reports a whole number of pixels, rounded up, never the same one twice in a row, and the new one when the page changes', () => {
    const { heightWatch, page, sent, advance } = watch(89.2)
    heightWatch.changed()
    advance(SETTLE_MS)
    heightWatch.changed()
    advance(SETTLE_MS)
    page.px = 140
    heightWatch.changed()
    advance(SETTLE_MS)
    expect(sent).toEqual([90, 140])
  })

  it('never reports more than the browser accepts, nor a size that is not a number', () => {
    const { heightWatch, page, sent, advance } = watch(50_000)
    heightWatch.changed()
    advance(SETTLE_MS)
    page.px = Number.NaN
    heightWatch.changed()
    advance(SETTLE_MS)
    page.px = -3
    heightWatch.changed()
    advance(SETTLE_MS)
    expect(sent).toEqual([MAX_REPORT_PX])
  })

  it('stops for good when the page asks for a height itself, including a report that was waiting', () => {
    const { heightWatch, sent, advance } = watch(90)
    heightWatch.changed()
    heightWatch.asked()
    advance(SETTLE_MS * 3)
    heightWatch.changed()
    advance(SETTLE_MS * 3)
    expect(sent).toEqual([])
  })
})
