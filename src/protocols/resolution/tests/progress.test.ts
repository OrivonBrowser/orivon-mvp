import { describe, expect, it, vi } from 'vitest'
import { LOAD_STAGES, LoadProgress, MAX_LOAD_STEPS, NO_PROGRESS } from '../progress.js'

/** A clock the test moves by hand, starting at 1000. */
function clock (): { now: () => number, tick: (ms: number) => void } {
  let at = 1000
  return { now: () => at, tick: (ms) => { at += ms } }
}

const name = { stage: 'name', by: 'ENS', label: 'Finding where a.eth points' } as const
const content = { stage: 'content', by: 'IPFS', label: 'Loading the content' } as const

describe('LoadProgress', () => {
  it('lists a step with the times of the injected clock, from the start of the load', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    time.tick(40)
    const step = progress.open({ ...name, limitMs: 5000 })
    expect(progress.snapshot()).toEqual({ startedAt: 1000, steps: [{ ...name, state: 'running', startedMs: 40, limitMs: 5000 }] })
    time.tick(260)
    step.done('Found 1 record: IPFS')
    expect(progress.snapshot().steps).toEqual([{ ...name, state: 'done', detail: 'Found 1 record: IPFS', startedMs: 40, endedMs: 300, limitMs: 5000 }])
  })

  it('lists the steps in stage order, then in the order they were opened', () => {
    const progress = new LoadProgress(clock().now)
    progress.open({ stage: 'page', by: 'IPFS', label: 'Fetching /' })
    progress.open({ ...content, label: 'first' })
    progress.open({ ...name, label: 'only' })
    progress.open({ ...content, label: 'second' })
    progress.open({ stage: 'route', by: 'Tunnel', label: 'Connecting' })
    expect(progress.snapshot().steps.map((step) => `${step.stage}:${step.label}`)).toEqual(['route:Connecting', 'name:only', 'content:first', 'content:second', 'page:Fetching /'])
    expect([...LOAD_STAGES]).toEqual(['route', 'name', 'content', 'page'])
  })

  it('moves a step through its states, and only the last line it reported is kept', () => {
    const progress = new LoadProgress(clock().now)
    const step = progress.open(content)
    step.report('asking node 1', 0.25)
    step.report('asking node 2')
    expect(progress.snapshot().steps[0]).toMatchObject({ state: 'running', detail: 'asking node 2' })
    expect(progress.snapshot().steps[0]).not.toHaveProperty('fraction')
    step.report('3 of 4 blocks', 0.75)
    expect(progress.snapshot().steps[0]).toMatchObject({ detail: '3 of 4 blocks', fraction: 0.75 })
    step.asking('waiting for your answer')
    expect(progress.snapshot().steps[0]).toMatchObject({ state: 'asking', detail: 'waiting for your answer' })
    expect(progress.snapshot().steps[0]).not.toHaveProperty('endedMs')
    step.skipped()
    expect(progress.snapshot().steps[0]).toMatchObject({ state: 'skipped', detail: 'waiting for your answer' })
    expect(progress.snapshot().steps[0]).toHaveProperty('endedMs')
  })

  it('takes a limit from setLimit, and ignores one that is not a duration', () => {
    const progress = new LoadProgress(clock().now)
    const step = progress.open(content)
    step.setLimit(4200)
    expect(progress.snapshot().steps[0]?.limitMs).toBe(4200)
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) step.setLimit(bad)
    expect(progress.snapshot().steps[0]?.limitMs).toBe(4200)
  })

  describe('the text of a step', () => {
    it('strips control and bidi characters, collapses whitespace and trims', () => {
      const progress = new LoadProgress(clock().now)
      progress.open({ stage: 'name', by: '  E‮N\u0000S‏ ', label: 'Finding\n where\t\ta.eth   points⁦' }).report('  one\r\ntwo \u0007 three  ')
      expect(progress.snapshot().steps[0]).toMatchObject({ by: 'ENS', label: 'Finding where a.eth points', detail: 'one two three' })
    })

    it('cuts to the limit of each field with an ellipsis, never splitting a character', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open({ stage: 'content', by: 'b'.repeat(60), label: 'l'.repeat(90) })
      step.report('d'.repeat(120))
      const [listed] = progress.snapshot().steps
      expect([listed?.by.length, listed?.label.length, listed?.detail?.length]).toEqual([48, 80, 100])
      expect(listed?.by.endsWith('…')).toBe(true)
      step.report(`${'x'.repeat(98)}\u{1F600}\u{1F600}`)
      const cut = progress.snapshot().steps[0]?.detail as string
      expect(cut.endsWith('…')).toBe(true)
      expect(cut).not.toMatch(/[\ud800-\udbff]…$/)
    })

    it('ignores a line that is empty once cleaned, and what is not text', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open(content)
      step.report('working', 0.5)
      step.report('   ‮\n ', 0.9)
      step.report(42 as unknown as string)
      expect(progress.snapshot().steps[0]).toMatchObject({ detail: 'working', fraction: 0.5 })
      step.done('')
      expect(progress.snapshot().steps[0]).toMatchObject({ state: 'done', detail: 'working' })
    })

    it('names a step that gave no usable name, so every listed step can be shown', () => {
      const progress = new LoadProgress(clock().now)
      progress.open({ stage: 'content', by: '‮', label: ' ' })
      expect(progress.snapshot().steps[0]?.by.length).toBeGreaterThan(0)
      expect(progress.snapshot().steps[0]?.label.length).toBeGreaterThan(0)
    })

    it('drops a fraction outside 0 to 1, or not a finite number, and keeps the ends', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open(content)
      for (const [value, kept] of [[0, 0], [1, 1], [0.5, 0.5], [-0.1, undefined], [1.1, undefined], [Number.NaN, undefined], [Number.POSITIVE_INFINITY, undefined]] as const) {
        step.report('line', 0.3)
        step.report('line', value)
        expect(progress.snapshot().steps[0]?.fraction).toBe(kept)
      }
    })
  })

  it('ignores a handle once its step has ended, so a late report from a slow provider rewrites nothing', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    const step = progress.open({ ...content, limitMs: 100 })
    step.report('halfway', 0.5)
    time.tick(10)
    step.failed('did not answer within 0.1 s')
    const ended = progress.snapshot()
    time.tick(10)
    step.report('late', 0.9)
    step.done('verified')
    step.failed('other')
    step.skipped('other')
    step.asking('other')
    step.setLimit(5)
    expect(progress.snapshot()).toEqual(ended)
    expect(ended.steps[0]).toMatchObject({ state: 'failed', detail: 'did not answer within 0.1 s', endedMs: 10, limitMs: 100 })
  })

  it('folds the oldest ended content steps past the maximum, keeping the stage order and counting what it folded', () => {
    const progress = new LoadProgress(clock().now)
    progress.open(name).done()
    for (let i = 0; i < 30; i++) progress.open({ ...content, label: `try ${String(i)}` }).failed('no')
    progress.open({ stage: 'page', by: 'IPFS', label: 'Fetching /' })
    const { steps, folded } = progress.snapshot()
    expect(steps).toHaveLength(MAX_LOAD_STEPS)
    expect(folded).toBe(8)
    expect(steps.map((step) => step.stage)).toEqual(['name', ...Array<string>(MAX_LOAD_STEPS - 2).fill('content'), 'page'])
    expect(steps[1]?.label).toBe('try 8')
    expect(steps.at(-2)?.label).toBe('try 29')
  })

  it('never folds a step that is still running', () => {
    const progress = new LoadProgress(clock().now)
    const first = progress.open({ ...content, label: 'first' })
    for (let i = 0; i < MAX_LOAD_STEPS; i++) progress.open({ ...content, label: `try ${String(i)}` }).done()
    const { steps, folded } = progress.snapshot()
    expect(steps).toHaveLength(MAX_LOAD_STEPS)
    expect(folded).toBe(1)
    expect(steps[0]).toMatchObject({ label: 'first', state: 'running' })
    first.done()
    expect(progress.snapshot().steps[0]).toMatchObject({ label: 'first', state: 'done' })
  })

  it('hands out snapshots that later changes do not touch', () => {
    const progress = new LoadProgress(clock().now)
    const step = progress.open(content)
    const before = progress.snapshot()
    step.report('changed')
    step.done()
    expect(before.steps[0]).toMatchObject({ state: 'running' })
    expect(before.steps[0]).not.toHaveProperty('detail')
  })

  it('records how the load ended once, and takes no change after it', () => {
    const progress = new LoadProgress(clock().now)
    const running = progress.open(content)
    expect(progress.snapshot()).not.toHaveProperty('ended')
    progress.end('failed')
    progress.end('loaded')
    running.done('verified')
    progress.open(name).done()
    expect(progress.snapshot()).toMatchObject({ ended: 'failed', steps: [{ state: 'running' }] })
    expect(progress.snapshot().steps).toHaveLength(1)
  })

  describe('onChange', () => {
    it('tells each listener after every change, and stops after the function it returned is called', () => {
      const progress = new LoadProgress(clock().now)
      const heard = vi.fn()
      const stop = progress.onChange(heard)
      const step = progress.open(content)
      step.report('a')
      step.done('b')
      expect(heard).toHaveBeenCalledTimes(3)
      stop()
      progress.end('loaded')
      expect(heard).toHaveBeenCalledTimes(3)
    })

    it('says nothing for a change that changed nothing', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open(content)
      step.done('x')
      const heard = vi.fn()
      progress.onChange(heard)
      step.report('late')
      step.done('again')
      progress.end('loaded')
      progress.end('loaded')
      expect(heard).toHaveBeenCalledTimes(1)
    })

    it('lets a listener that throws neither break the load nor silence the others', () => {
      const progress = new LoadProgress(clock().now)
      const heard = vi.fn()
      progress.onChange(() => { throw new Error('listener bug') })
      progress.onChange(heard)
      const step = progress.open(content)
      expect(() => { step.report('a'); step.done(); progress.end('loaded') }).not.toThrow()
      expect(heard).toHaveBeenCalledTimes(4)
      expect(progress.snapshot()).toMatchObject({ ended: 'loaded', steps: [{ state: 'done', detail: 'a' }] })
    })
  })
})

describe('NO_PROGRESS', () => {
  it('takes every call and keeps nothing', () => {
    const heard = vi.fn()
    const stop = NO_PROGRESS.onChange(heard)
    const step = NO_PROGRESS.open({ ...content, limitMs: 10 })
    step.report('a', 0.5)
    step.setLimit(5)
    step.asking('b')
    step.failed('c')
    step.done('d')
    step.skipped('e')
    NO_PROGRESS.end('failed')
    stop()
    expect(NO_PROGRESS.snapshot().steps).toEqual([])
    expect(NO_PROGRESS.snapshot()).not.toHaveProperty('ended')
    expect(heard).not.toHaveBeenCalled()
  })
})
