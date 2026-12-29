import { describe, expect, it, vi } from 'vitest'
import { FILES_COUNTED_FOR_MS, LoadProgress, MAX_OPEN_FILES, MAX_STEP_LABEL, NO_PROGRESS, openFile } from '../progress.js'

/** A clock the test moves by hand, starting at 1000. */
function clock (): { now: () => number, tick: (ms: number) => void } {
  let at = 1000
  return { now: () => at, tick: (ms) => { at += ms } }
}

const name = { stage: 'name', by: 'ENS', label: 'Finding where a.eth points' } as const

describe('LoadProgress: the page\'s own files', () => {
  it('lists no files until one is asked, and then counts it as asked', () => {
    const progress = new LoadProgress(clock().now)
    expect(progress.snapshot().files).toBeUndefined()
    progress.file('/app.js')
    expect(progress.snapshot().files).toEqual({ asked: 1, served: 0, failed: 0, bytes: 0, waiting: '/app.js' })
  })

  it('counts a file served and a file that failed, and says when the last of them ended', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    const first = progress.file('/a.js')
    const second = progress.file('/b.css')
    time.tick(300)
    first.done()
    time.tick(200)
    second.failed()
    expect(progress.snapshot().files).toEqual({ asked: 2, served: 1, failed: 1, bytes: 0, lastEndedMs: 500 })
  })

  it('counts a file its client closed as cancelled: neither served nor failed, no longer waited for, and its bytes kept', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    const left = progress.file('/left.js')
    const stays = progress.file('/stays.js')
    left.received(400)
    time.tick(100)
    left.cancelled()
    expect(progress.snapshot().files).toEqual({ asked: 2, served: 0, failed: 0, cancelled: 1, bytes: 400, waiting: '/stays.js', lastEndedMs: 100 })
    stays.done()
    expect(progress.snapshot().files).toEqual({ asked: 2, served: 1, failed: 0, cancelled: 1, bytes: 400, lastEndedMs: 100 })
  })

  it('lists no count of cancelled files while none was cancelled', () => {
    const progress = new LoadProgress(clock().now)
    progress.file('/a.js').done()
    expect(progress.snapshot().files).not.toHaveProperty('cancelled')
  })

  it('counts the files of a load that ended loaded, and keeps its steps as they were', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    progress.open(name).done('Found 1 record')
    const before = progress.file('/before.js')
    progress.end('loaded')
    const steps = progress.snapshot().steps
    time.tick(1000)
    const after = progress.file('/after.js')
    before.done()
    after.done()
    expect(progress.snapshot().steps).toEqual(steps)
    expect(progress.snapshot()).toMatchObject({ ended: 'loaded', files: { asked: 2, served: 2, failed: 0 } })
  })

  it('counts nothing once the load ended failed, even for a file asked before it', () => {
    const progress = new LoadProgress(clock().now)
    const before = progress.file('/before.js')
    progress.end('failed')
    before.done()
    progress.file('/after.js').done()
    expect(progress.snapshot().files).toEqual({ asked: 1, served: 0, failed: 0, bytes: 0 })
  })

  it('counts files for FILES_COUNTED_FOR_MS after the end and not past it', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    progress.end('loaded')
    time.tick(FILES_COUNTED_FOR_MS - 1)
    const inside = progress.file('/inside.js')
    time.tick(1)
    inside.done()
    progress.file('/outside.js')
    expect(progress.snapshot().files).toEqual({ asked: 1, served: 0, failed: 0, bytes: 0 })
    expect(progress.countsFiles()).toBe(false)
  })

  it('stops naming a file that ends after the counting window, though it counts nothing more', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    progress.end('loaded')
    const open = progress.file('/open.js')
    const served = progress.file('/served.js')
    time.tick(FILES_COUNTED_FOR_MS)
    open.done()
    expect(progress.snapshot().files).toEqual({ asked: 2, served: 0, failed: 0, bytes: 0, waiting: '/served.js' })
    served.failed()
    expect(progress.snapshot().files).toEqual({ asked: 2, served: 0, failed: 0, bytes: 0 })
  })

  it('counts nothing on a load nobody watches', () => {
    const handle = NO_PROGRESS.file('/a.js')
    handle.received(10)
    handle.done()
    expect(NO_PROGRESS.snapshot().files).toBeUndefined()
    expect(NO_PROGRESS.countsFiles()).toBe(false)
  })

  it('waits for the latest file asked that is still being sent, and for none when every file has ended', () => {
    const progress = new LoadProgress(clock().now)
    const first = progress.file('/first.js')
    const second = progress.file('/second.js')
    const third = progress.file('/third.js')
    expect(progress.snapshot().files?.waiting).toBe('/third.js')
    third.done()
    expect(progress.snapshot().files?.waiting).toBe('/second.js')
    first.failed()
    second.done()
    expect(progress.snapshot().files).not.toHaveProperty('waiting')
  })

  it('cuts the path it waits for to the length of a label and cleans it as any line a person is shown', () => {
    const progress = new LoadProgress(clock().now)
    progress.file(`/${'x'.repeat(200)}`)
    expect(progress.snapshot().files?.waiting).toHaveLength(MAX_STEP_LABEL)
    const dirty = new LoadProgress(clock().now)
    dirty.file('/a‮b\nc.js')
    expect(dirty.snapshot().files?.waiting).toBe('/ab c.js')
  })

  it('adds the bytes a file has received to the total as they come, never twice', () => {
    const progress = new LoadProgress(clock().now)
    const first = progress.file('/a.js')
    const second = progress.file('/b.js')
    first.received(100)
    first.received(300)
    first.received(250)
    second.received(50)
    expect(progress.snapshot().files?.bytes).toBe(350)
    first.done()
    first.received(900)
    expect(progress.snapshot().files?.bytes).toBe(350)
  })

  it('takes no byte count that is not a count', () => {
    const progress = new LoadProgress(clock().now)
    const handle = progress.file('/a.js')
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -5, 1.5, 2 ** 60]) handle.received(bad)
    expect(progress.snapshot().files?.bytes).toBe(0)
  })

  it('counts a handle that ends twice, or once and then the other way, once', () => {
    const progress = new LoadProgress(clock().now)
    const twice = progress.file('/a.js')
    twice.done()
    twice.done()
    twice.failed()
    const other = progress.file('/b.js')
    other.failed()
    other.done()
    other.cancelled()
    expect(progress.snapshot().files).toMatchObject({ asked: 2, served: 1, failed: 1 })
    expect(progress.snapshot().files).not.toHaveProperty('cancelled')
  })

  it('tracks at most 256 files open at once: past it a file is still counted, but never named as waiting', () => {
    const progress = new LoadProgress(clock().now)
    const handles = Array.from({ length: MAX_OPEN_FILES }, (_, index) => progress.file(`/tracked-${String(index)}.js`))
    const over = progress.file('/over.js')
    over.received(40)
    expect(progress.snapshot().files).toMatchObject({ asked: MAX_OPEN_FILES + 1, bytes: 40, waiting: `/tracked-${String(MAX_OPEN_FILES - 1)}.js` })
    over.done()
    expect(progress.snapshot().files).toMatchObject({ served: 1, waiting: `/tracked-${String(MAX_OPEN_FILES - 1)}.js` })
    handles[0]?.done()
    const room = progress.file('/room.js')
    expect(progress.snapshot().files?.waiting).toBe('/room.js')
    room.done()
    expect(progress.snapshot().files?.served).toBe(3)
  })

  it('never lets served, failed and cancelled add up to more than asked', () => {
    const progress = new LoadProgress(clock().now)
    const handles = Array.from({ length: 400 }, (_, index) => progress.file(`/f${String(index)}.js`))
    for (const [index, handle] of handles.entries()) {
      if (index % 3 === 0) handle.done()
      else if (index % 3 === 1) handle.failed()
      else handle.cancelled()
      handle.done()
      handle.failed()
      handle.cancelled()
    }
    const files = progress.snapshot().files
    expect(files).toMatchObject({ asked: 400, served: 134, failed: 133, cancelled: 133 })
    expect((files?.served ?? 0) + (files?.failed ?? 0) + (files?.cancelled ?? 0)).toBeLessThanOrEqual(files?.asked ?? 0)
  })

  it('tells the listeners at each change of the counts and at none that changes nothing', () => {
    const progress = new LoadProgress(clock().now)
    const told = vi.fn()
    progress.onChange(told)
    const handle = progress.file('/a.js')
    expect(told).toHaveBeenCalledTimes(1)
    handle.received(10)
    expect(told).toHaveBeenCalledTimes(2)
    handle.received(10)
    handle.received(5)
    expect(told).toHaveBeenCalledTimes(2)
    handle.done()
    expect(told).toHaveBeenCalledTimes(3)
    handle.done()
    expect(told).toHaveBeenCalledTimes(3)
  })

  it('lets a listener that throws change nothing for the load', () => {
    const progress = new LoadProgress(clock().now)
    progress.onChange(() => { throw new Error('a watcher broke') })
    expect(() => { progress.file('/a.js').done() }).not.toThrow()
    expect(progress.snapshot().files).toMatchObject({ asked: 1, served: 1 })
  })
})

describe('openFile', () => {
  it('opens nothing for a load nobody records, and a file on one somebody does', () => {
    expect(openFile(undefined, '/a.js')).toBeUndefined()
    expect(openFile(NO_PROGRESS, '/a.js')).toBeUndefined()
    const progress = new LoadProgress(clock().now)
    openFile(progress, '/a.js')?.done()
    expect(progress.snapshot().files).toMatchObject({ asked: 1, served: 1 })
    openFile(progress, '/b.js')?.cancelled()
    expect(progress.snapshot().files).toMatchObject({ asked: 2, cancelled: 1 })
  })

  it('never lets a load that throws change what the server answers', () => {
    class Broken extends LoadProgress {
      override file (): never { throw new Error('a double broke') }
    }
    expect(() => openFile(new Broken(), '/a.js')?.done()).not.toThrow()
    class BrokenHandle extends LoadProgress {
      override file (): ReturnType<LoadProgress['file']> { return { received: () => { throw new Error('x') }, done: () => { throw new Error('x') }, failed: () => { throw new Error('x') }, cancelled: () => { throw new Error('x') } } }
    }
    const handle = openFile(new BrokenHandle(), '/a.js')
    expect(() => { handle?.received(1); handle?.done(); handle?.failed(); handle?.cancelled() }).not.toThrow()
  })
})
