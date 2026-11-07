import { describe, expect, it, vi } from 'vitest'
import { LOAD_STAGES, LoadProgress, MAX_LOAD_STEPS, MAX_STEP_DETAIL, NO_PROGRESS, fractionOf, lineOf, openStep } from '../progress.js'
import type { StepHandle } from '../progress.js'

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
      progress.open({ stage: 'name', by: '  E\u202eN\u0000S\u200f ', label: 'Finding\n where\t\ta.eth   points\u2066' }).report('  one\r\ntwo \u0007 three  ')
      expect(progress.snapshot().steps[0]).toMatchObject({ by: 'ENS', label: 'Finding where a.eth points', detail: 'one two three' })
    })

    it('cuts to the limit of each field with an ellipsis, never splitting a character', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open({ stage: 'content', by: 'b'.repeat(60), label: 'l'.repeat(90) })
      step.report('d'.repeat(120))
      const [listed] = progress.snapshot().steps
      expect([listed?.by.length, listed?.label.length, listed?.detail?.length]).toEqual([48, 80, 100])
      expect(listed?.by.endsWith('\u2026')).toBe(true)
      step.report(`${'x'.repeat(98)}\u{1F600}\u{1F600}`)
      const cut = progress.snapshot().steps[0]?.detail as string
      expect(cut.endsWith('\u2026')).toBe(true)
      expect(cut).not.toMatch(/[\ud800-\udbff]\u2026$/)
    })

    it('strips a surrogate that has no partner, and keeps a pair', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open({ stage: 'content', by: 'a\ud800b', label: '\udc00x\u{1F600}y' })
      step.report('lone \udbff high, lone \udfff low')
      expect(progress.snapshot().steps[0]).toMatchObject({ by: 'ab', label: 'x\u{1F600}y', detail: 'lone high, lone low' })
    })

    it('reads only so much of a huge line, and a pair the cut would split leaves no half of it', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open(content)
      step.report(`${'x'.repeat(4095)}\u{1F600}tail`)
      const cut = progress.snapshot().steps[0]?.detail as string
      expect(cut).toBe(`${'x'.repeat(99)}\u2026`)
      step.report(`${' '.repeat(5000)}hidden`)
      expect(progress.snapshot().steps[0]?.detail).toBe(cut)
      step.report(`${'x'.repeat(4094)}\u{1F600}`)
      expect(progress.snapshot().steps[0]?.detail).not.toMatch(/[\ud800-\udfff]/)
    })

    it('ignores a line that is empty once cleaned, and what is not text', () => {
      const progress = new LoadProgress(clock().now)
      const step = progress.open(content)
      step.report('working', 0.5)
      step.report('   \u202e\n ', 0.9)
      step.report(42 as unknown as string)
      expect(progress.snapshot().steps[0]).toMatchObject({ detail: 'working', fraction: 0.5 })
      step.done('')
      expect(progress.snapshot().steps[0]).toMatchObject({ state: 'done', detail: 'working' })
    })

    it('names a step that gave no usable name, so every listed step can be shown', () => {
      const progress = new LoadProgress(clock().now)
      progress.open({ stage: 'content', by: '\u202e', label: ' ' })
      expect(progress.snapshot().steps[0]).toMatchObject({ by: 'Orivon', label: 'Working' })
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
    expect(progress.snapshot()).toMatchObject({ ended: 'failed', steps: [{ state: 'failed' }] })
    expect(progress.snapshot().steps).toHaveLength(1)
  })

  it('settles the steps still running when a load fails: failed and stopped, with the time they stopped at, and an asking step left as it is', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    progress.open(name).done('Found 1 record: IPFS')
    const running = progress.open({ ...content, label: 'going' })
    running.report('3 of 4 blocks', 0.75)
    progress.open({ ...content, label: 'asked' }).asking('waiting for your answer')
    time.tick(700)
    progress.end('failed')
    const [done, going, asked] = progress.snapshot().steps
    expect(done).toMatchObject({ state: 'done', detail: 'Found 1 record: IPFS' })
    expect(going).toMatchObject({ state: 'failed', detail: 'stopped', startedMs: 0, endedMs: 700 })
    expect(going).not.toHaveProperty('fraction')
    expect(asked).toMatchObject({ state: 'asking', detail: 'waiting for your answer' })
    expect(asked).not.toHaveProperty('endedMs')
  })

  it('settles the steps still running when a load succeeds as skipped, keeping the line they last said', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    progress.open(content).report('checking', 0.5)
    time.tick(30)
    progress.end('loaded')
    expect(progress.snapshot()).toMatchObject({ ended: 'loaded', steps: [{ state: 'skipped', detail: 'checking', endedMs: 30 }] })
    expect(progress.snapshot().steps[0]).not.toHaveProperty('fraction')
  })

  it('never ends a step before it started or starts one before the load, when the clock goes backwards', () => {
    const time = clock()
    const progress = new LoadProgress(time.now)
    time.tick(-300)
    const first = progress.open(name)
    time.tick(500)
    const second = progress.open(content)
    time.tick(-400)
    second.done()
    first.failed('late')
    const [a, b] = progress.snapshot().steps
    expect(a).toMatchObject({ startedMs: 0, endedMs: 0 })
    expect(b).toMatchObject({ startedMs: 200, endedMs: 200 })
    const third = progress.open({ ...content, label: 'third' })
    time.tick(-1000)
    progress.end('failed')
    third.done()
    expect(progress.snapshot().steps.every((step) => step.startedMs >= 0 && (step.endedMs ?? step.startedMs) >= step.startedMs)).toBe(true)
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

describe('openStep', () => {
  it('opens nothing for a load nobody watches', () => {
    expect(openStep(undefined, content)).toBeUndefined()
  })

  it('hands back the step of a LoadProgress, whose calls reach it', () => {
    const progress = new LoadProgress(clock().now)
    const step = openStep(progress, { ...content, limitMs: 50 })
    step?.report('a', 0.5)
    step?.done('b')
    expect(progress.snapshot().steps).toMatchObject([{ state: 'done', detail: 'b', limitMs: 50 }])
  })

  it('never lets a LoadProgress that throws reach its caller, whether it throws on open or on any call of a step', () => {
    class Opening extends LoadProgress {
      override open (): StepHandle { throw new Error('open bug') }
    }
    const broken = (): never => { throw new Error('step bug') }
    class Calling extends LoadProgress {
      override open (): StepHandle { return { report: broken, done: broken, failed: broken, skipped: broken, asking: broken, setLimit: broken } }
    }
    for (const progress of [new Opening(), new Calling()]) {
      const step = openStep(progress, content)
      expect(() => {
        step?.report('a', 0.5)
        step?.done('b')
        step?.failed('c')
        step?.skipped('d')
        step?.asking('e')
        step?.setLimit(5)
      }).not.toThrow()
    }
  })
})

describe('openStep, for a load nobody watches', () => {
  it('lists nothing and hands out no report, so no provider is ever asked for lines for it', () => {
    expect(openStep(NO_PROGRESS, content)).toBeUndefined()
    expect(openStep(NO_PROGRESS, { ...content, limitMs: 50 })?.report).toBeUndefined()
  })
})

describe('lineOf, the one cleaning rule every hop of a line applies', () => {
  it('is plain text cut to its limit with an ellipsis, control and direction characters removed, whitespace collapsed', () => {
    expect(lineOf('  3 of 5\tchunks \n', MAX_STEP_DETAIL)).toBe('3 of 5 chunks')
    expect(lineOf('a\u202eb\u0000c', MAX_STEP_DETAIL)).toBe('abc')
    const cut = lineOf('x'.repeat(2_000), MAX_STEP_DETAIL)
    expect(cut).toHaveLength(MAX_STEP_DETAIL)
    expect(cut?.endsWith('\u2026')).toBe(true)
  })

  it('never ends in half a surrogate pair when the cut falls inside one', () => {
    const cut = lineOf(`${'x'.repeat(98)}\u{1F600}\u{1F600}`, MAX_STEP_DETAIL)
    expect(cut).toBeDefined()
    expect(/[\ud800-\udbff]\u2026$/.test(cut ?? '')).toBe(false)
  })

  it('is nothing for what is not text or is empty once cleaned', () => {
    for (const value of [undefined, null, 7, {}, [], '', '   ', '\u202e\u0000']) expect(lineOf(value, MAX_STEP_DETAIL), String(value)).toBeUndefined()
  })

  it('keeps at most three combining marks after a base character, so a stacked line cannot climb over the lines above it', () => {
    const mark = '\u0301'
    expect(lineOf(`e${mark.repeat(40)}`, MAX_STEP_DETAIL)).toBe(`e${mark.repeat(3)}`)
    expect(lineOf(`a${mark.repeat(2)}b${mark.repeat(9)}c`, MAX_STEP_DETAIL)).toBe(`a${mark.repeat(2)}b${mark.repeat(3)}c`)
    expect(lineOf(mark.repeat(20), MAX_STEP_DETAIL)).toBe(mark.repeat(3))
    expect(lineOf(`\u{1F600}${mark.repeat(8)} ok`, MAX_STEP_DETAIL)).toBe(`\u{1F600}${mark.repeat(3)} ok`)
  })

  it('counts the cut after the marks are dropped', () => {
    const stacked = `${'e\u0301\u0301\u0301\u0301\u0301\u0301'.repeat(30)}`
    const cut = lineOf(stacked, MAX_STEP_DETAIL)
    expect(cut).toBeDefined()
    expect(cut?.length).toBeLessThanOrEqual(MAX_STEP_DETAIL)
    expect(cut).not.toMatch(/\p{M}{4}/u)
  })
})

describe('fractionOf', () => {
  it('is a fraction only when it is a finite number from 0 to 1', () => {
    expect([0, 0.5, 1].map(fractionOf)).toEqual([0, 0.5, 1])
    for (const value of [NaN, Infinity, -Infinity, -0.1, 1.1, '0.5', null, undefined]) expect(fractionOf(value), String(value)).toBeUndefined()
  })
})
