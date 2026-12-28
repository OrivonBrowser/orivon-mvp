import { describe, expect, it } from 'vitest'
import type { LoadStep, LoadSteps } from '../../../../protocols/resolution/progress.js'
import { announcementOf, barOf, currentStepOf, detailOf, elapsedOf, elapsedText, isTicking, rulerOf, triedBefore } from '../steps-view.js'

const step = (over: Partial<LoadStep> & Pick<LoadStep, 'stage' | 'state'>): LoadStep => ({ by: 'ENS', label: 'Doing it', startedMs: 0, ...over })
const load = (steps: LoadStep[], over: Partial<LoadSteps> = {}): LoadSteps => ({ startedAt: 10_000, steps, ...over })
const marks = (steps: LoadSteps): string[] => rulerOf(steps).map((mark) => `${mark.heading} ${mark.state}`)

const NAME_DONE = step({ stage: 'name', state: 'done', endedMs: 800 })
const RUNNING = step({ stage: 'content', state: 'running', by: "Orivon's IPFS node", startedMs: 1000 })

describe('the ruler', () => {
  it('has Name, Content and Page for every load, and Connection first only when the load has a route step', () => {
    expect(marks(load([NAME_DONE, RUNNING]))).toEqual(['Name done', 'Content current', 'Page pending'])
    const routed = load([step({ stage: 'route', state: 'done', endedMs: 300 }), NAME_DONE, RUNNING])
    expect(marks(routed)).toEqual(['Connection done', 'Name done', 'Content current', 'Page pending'])
  })

  it('has the Page mark alone for a load that only fetched a page, as one served from a mount already made is', () => {
    const fetching = step({ stage: 'page', state: 'running', by: 'Orivon', label: 'Fetching the page', startedMs: 20 })
    expect(marks(load([fetching]))).toEqual(['Page current'])
    const showing = step({ stage: 'page', state: 'running', by: 'Orivon', label: 'Running the code of the page', startedMs: 300 })
    expect(marks(load([{ ...fetching, state: 'done', endedMs: 300 }, showing], { ended: 'loaded' }))).toEqual(['Page current'])
    const refused = step({ stage: 'page', state: 'failed', startedMs: 20, endedMs: 200 })
    expect(marks(load([refused], { ended: 'failed' }))).toEqual(['Page failed'])
    expect(marks(load([step({ stage: 'route', state: 'done', endedMs: 300 }), fetching]))).toEqual(['Connection done', 'Page current'])
  })

  it('reads Name as current while its first resolver goes and Content not yet', () => {
    expect(marks(load([step({ stage: 'name', state: 'running' })]))).toEqual(['Name current', 'Content pending', 'Page pending'])
  })

  it('reads a stage whose row failed and whose next is not opened yet as current, not failed', () => {
    const failed = step({ stage: 'content', state: 'failed', endedMs: 7000, startedMs: 1000 })
    expect(marks(load([NAME_DONE, failed]))).toEqual(['Name done', 'Content current', 'Page pending'])
  })

  it('reads the stage the load ended failed in as failed, the ones before as done and the ones after as not yet', () => {
    const failed = step({ stage: 'content', state: 'failed', endedMs: 7000, startedMs: 1000 })
    expect(marks(load([NAME_DONE, failed], { ended: 'failed' }))).toEqual(['Name done', 'Content failed', 'Page pending'])
    const noName = step({ stage: 'name', state: 'failed', endedMs: 300 })
    expect(marks(load([noName], { ended: 'failed' }))).toEqual(['Name failed', 'Content pending', 'Page pending'])
    const page = step({ stage: 'page', state: 'failed', startedMs: 5000, endedMs: 5200 })
    const verified = step({ stage: 'content', state: 'done', startedMs: 1000, endedMs: 4000 })
    expect(marks(load([NAME_DONE, verified, page], { ended: 'failed' }))).toEqual(['Name done', 'Content done', 'Page failed'])
  })

  it('reads a stage holding the Ask row as asking, also after the load ended failed on the offer', () => {
    const asking = step({ stage: 'content', state: 'asking', by: 'HTTPS', detail: 'waiting for your answer', startedMs: 1000 })
    const earlier = step({ stage: 'content', state: 'failed', startedMs: 100, endedMs: 900 })
    expect(marks(load([NAME_DONE, earlier, asking]))).toEqual(['Name done', 'Content asking', 'Page pending'])
    expect(marks(load([NAME_DONE, earlier, asking], { ended: 'failed' }))).toEqual(['Name done', 'Content asking', 'Page pending'])
  })

  it('reads every stage done, and Page current, when the load ended well and the page is being shown', () => {
    const content = step({ stage: 'content', state: 'done', startedMs: 1000, endedMs: 4000 })
    const fetched = step({ stage: 'page', state: 'done', startedMs: 4000, endedMs: 4200, label: 'Fetching /' })
    expect(marks(load([NAME_DONE, content, fetched], { ended: 'loaded' }))).toEqual(['Name done', 'Content done', 'Page done'])
    const showing = step({ stage: 'page', state: 'running', by: 'Orivon', label: 'Running the code of the page', startedMs: 4200 })
    expect(marks(load([NAME_DONE, content, fetched, showing], { ended: 'loaded' }))).toEqual(['Name done', 'Content done', 'Page current'])
  })

  it('reads a stage left with every row skipped by a load that ended well as done', () => {
    const skipped = step({ stage: 'content', state: 'skipped', startedMs: 100, endedMs: 400 })
    expect(marks(load([NAME_DONE, skipped], { ended: 'loaded' }))).toEqual(['Name done', 'Content done', 'Page pending'])
  })
})

describe('the current step', () => {
  it('is the last one running or asking', () => {
    const first = step({ stage: 'content', state: 'running', by: 'A', startedMs: 1000 })
    const second = step({ stage: 'content', state: 'running', by: 'B', startedMs: 1100 })
    expect(currentStepOf(load([NAME_DONE, first, second]))?.by).toBe('B')
    const asking = step({ stage: 'content', state: 'asking', by: 'Ask', startedMs: 2000 })
    expect(currentStepOf(load([NAME_DONE, step({ stage: 'content', state: 'failed', endedMs: 2000 }), asking]))?.by).toBe('Ask')
  })

  it('is the last one listed when none is running, until the next opens', () => {
    const failed = step({ stage: 'content', state: 'failed', by: 'Node', startedMs: 1000, endedMs: 2000 })
    expect(currentStepOf(load([NAME_DONE, failed]))?.by).toBe('Node')
    expect(currentStepOf(load([]))).toBeUndefined()
  })

  it('says its detail, else its label', () => {
    expect(detailOf(RUNNING)).toBe('Doing it')
    expect(detailOf({ ...RUNNING, detail: '3 of 9 blocks' })).toBe('3 of 9 blocks')
  })
})

describe('the time of a step', () => {
  it('counts from the load start plus the step start while it goes', () => {
    expect(elapsedOf(load([RUNNING]), RUNNING, 10_000 + 4500)).toBe(3500)
    expect(elapsedOf(load([RUNNING]), RUNNING, 5)).toBe(0)
  })

  it('is fixed once the step ended, and for a step waiting on the person once the load is over', () => {
    const ended = step({ stage: 'content', state: 'failed', startedMs: 1000, endedMs: 7200 })
    expect(elapsedOf(load([ended]), ended, 999_999)).toBe(6200)
    const asking = step({ stage: 'content', state: 'asking', startedMs: 1000 })
    expect(elapsedOf(load([NAME_DONE, asking], { ended: 'failed' }), asking, 999_999)).toBe(0)
    expect(elapsedOf(load([NAME_DONE, asking]), asking, 10_000 + 6000)).toBe(5000)
  })

  it('ticks for a running step, and for an asking one only while the load goes', () => {
    const asking = step({ stage: 'content', state: 'asking' })
    expect(isTicking(load([RUNNING]), RUNNING)).toBe(true)
    expect(isTicking(load([asking]), asking)).toBe(true)
    expect(isTicking(load([asking], { ended: 'failed' }), asking)).toBe(false)
    expect(isTicking(load([NAME_DONE]), NAME_DONE)).toBe(false)
    expect(isTicking(load([]), undefined)).toBe(false)
  })

  it('reads as seconds, then minutes and seconds', () => {
    expect([0, 999, 1000, 4999, 59_999, 60_000, 65_400, 3_600_000].map(elapsedText)).toEqual(['0 s', '0 s', '1 s', '4 s', '59 s', '1 min 0 s', '1 min 5 s', '60 min 0 s'])
    expect(elapsedText(Number.NaN)).toBe('0 s')
    expect(elapsedText(-5)).toBe('0 s')
  })
})

describe('the bar', () => {
  const running = (over: Partial<LoadStep>): LoadStep => step({ stage: 'content', state: 'running', ...over })

  it('shows the fraction the source reported', () => {
    const bar = running({ fraction: 0.4, limitMs: 18_000 })
    expect(barOf(load([bar]), bar, 9000)).toEqual({ mode: 'fraction', percent: 40 })
  })

  it('fills toward the limit with the time taken when no fraction is known, and stays full past it', () => {
    const bar = running({ limitMs: 18_000 })
    expect(barOf(load([bar]), bar, 3000)).toEqual({ mode: 'limit', percent: 16.7 })
    expect(barOf(load([bar]), bar, 30_000)).toEqual({ mode: 'limit', percent: 100 })
  })

  it('slides when it has neither a fraction nor a limit, or the step has no limit to fill toward', () => {
    const bar = running({})
    expect(barOf(load([bar]), bar, 3000)).toEqual({ mode: 'indeterminate', percent: 0 })
    const zero = running({ limitMs: 0 })
    expect(barOf(load([zero]), zero, 3000).mode).toBe('indeterminate')
  })

  it('slides between two steps and for a step waiting on the person, and is gone for a step that failed', () => {
    expect(barOf(load([NAME_DONE]), NAME_DONE, 0).mode).toBe('indeterminate')
    const asking = step({ stage: 'content', state: 'asking', limitMs: 9000 })
    expect(barOf(load([asking]), asking, 100).mode).toBe('indeterminate')
    const failed = step({ stage: 'content', state: 'failed', endedMs: 100 })
    expect(barOf(load([failed], { ended: 'failed' }), failed, 0).mode).toBe('none')
    expect(barOf(load([failed]), failed, 0).mode).toBe('none')
    expect(barOf(load([]), undefined, 0).mode).toBe('none')
  })

  it('is gone once a load ended failed, whatever step it stopped at', () => {
    expect(barOf(load([NAME_DONE], { ended: 'failed' }), NAME_DONE, 0).mode).toBe('none')
  })

  it('clamps a fraction outside 0 to 1', () => {
    const bar = running({ fraction: 7 })
    expect(barOf(load([bar]), bar, 0).percent).toBe(100)
  })
})

describe('the line of what was tried before', () => {
  const failedRow = (by: string, over: Partial<LoadStep> = {}): LoadStep => step({ stage: 'content', state: 'failed', by, detail: 'did not answer', startedMs: 1000, endedMs: 13_000, ...over })
  const next = step({ stage: 'content', state: 'running', by: 'IPFS Public gateways', startedMs: 13_000 })

  it('names the one source that failed before and how it ended', () => {
    const steps = load([NAME_DONE, failedRow("Orivon's IPFS node"), next])
    expect(triedBefore(steps, next)).toEqual({
      text: "1 source tried before: Orivon's IPFS node (did not answer, 12 s)",
      title: "1 source tried before: Orivon's IPFS node (did not answer, 12 s)"
    })
  })

  it('counts several and names the latest, with every one in the title', () => {
    const steps = load([NAME_DONE, failedRow('Node'), failedRow('Swarm node', { startedMs: 13_000, endedMs: 14_500, detail: 'is not running' }), step({ stage: 'content', state: 'running', by: 'Gateways', startedMs: 14_500 })])
    const tried = triedBefore(steps, currentStepOf(steps))
    expect(tried?.text).toBe('2 sources tried before, latest: Swarm node (is not running, 1 s)')
    expect(tried?.title).toBe('Node (did not answer, 12 s)\nSwarm node (is not running, 1 s)')
  })

  it('counts the steps folded away from the list', () => {
    const steps = load([NAME_DONE, failedRow('Node'), next], { folded: 3 })
    const tried = triedBefore(steps, next)
    expect(tried?.text).toBe('4 sources tried before, latest: Node (did not answer, 12 s)')
    expect(tried?.title).toBe('3 earlier, not listed\nNode (did not answer, 12 s)')
    expect(triedBefore(load([NAME_DONE, next], { folded: 2 }), next)?.text).toBe('2 sources tried before')
  })

  it('reads only the stage of the current step, counts no folded step for another stage, and says nothing when none failed', () => {
    const nameFailed = step({ stage: 'name', state: 'failed', by: 'ENS', detail: 'no answer', startedMs: 0, endedMs: 2000 })
    const steps = load([nameFailed, step({ stage: 'name', state: 'running', by: 'Other', startedMs: 2000 })], { folded: 5 })
    expect(triedBefore(steps, currentStepOf(steps))?.text).toBe('1 name service tried before: ENS (no answer, 2 s)')
    expect(triedBefore(load([NAME_DONE, next]), next)).toBeUndefined()
    expect(triedBefore(load([]), undefined)).toBeUndefined()
  })

  it('tells a page being fetched the sources the content stage tried before, and its own failed attempts when it has them', () => {
    const fetching = step({ stage: 'page', state: 'running', by: 'Gateways', label: 'Fetching /', startedMs: 20_000 })
    const steps = load([NAME_DONE, failedRow("Orivon's IPFS node"), step({ stage: 'content', state: 'done', by: 'Gateways', startedMs: 13_000, endedMs: 13_001 }), fetching])
    expect(triedBefore(steps, fetching)?.text).toBe("1 source tried before: Orivon's IPFS node (did not answer, 12 s)")
    expect(triedBefore(load([NAME_DONE, step({ stage: 'content', state: 'done', endedMs: 5 }), fetching]), fetching)).toBeUndefined()
    const refused = step({ stage: 'page', state: 'failed', by: 'Gateways', label: 'Fetching /', detail: 'refused', startedMs: 20_000, endedMs: 21_000 })
    const again = step({ stage: 'page', state: 'running', by: 'Gateways', label: 'Fetching /', startedMs: 21_000 })
    expect(triedBefore(load([NAME_DONE, failedRow('Node'), refused, again]), again)?.text).toBe('1 attempt tried before: Gateways (refused, 1 s)')
  })

  it('leaves the current step out when it is the one that failed', () => {
    const only = failedRow('Node')
    expect(triedBefore(load([only], { ended: 'failed' }), only)).toBeUndefined()
  })

  it('adds the time a step took only when its own line does not already give one', () => {
    const limited = (detail: string): LoadStep => failedRow("Orivon's IPFS node", { detail, startedMs: 1000, endedMs: 23_000 })
    expect(triedBefore(load([NAME_DONE, limited('did not answer within 22.6 s'), next]), next)?.text).toBe("1 source tried before: Orivon's IPFS node (did not answer within 22.6 s)")
    expect(triedBefore(load([NAME_DONE, limited('gave up after 1 min 2 s'), next]), next)?.text).toBe("1 source tried before: Orivon's IPFS node (gave up after 1 min 2 s)")
    expect(triedBefore(load([NAME_DONE, limited('no answer in 5 seconds'), next]), next)?.text).toBe("1 source tried before: Orivon's IPFS node (no answer in 5 seconds)")
    expect(triedBefore(load([NAME_DONE, limited('refused 3 sources'), next]), next)?.text).toBe("1 source tried before: Orivon's IPFS node (refused 3 sources, 22 s)")
    expect(triedBefore(load([NAME_DONE, limited('3 of 9 blocks, 120 KB'), next]), next)?.text).toBe("1 source tried before: Orivon's IPFS node (3 of 9 blocks, 120 KB, 22 s)")
  })

  it('words a failed step with no line by its time alone', () => {
    const bare = step({ stage: 'content', state: 'failed', by: 'Node', startedMs: 0, endedMs: 1000 })
    expect(triedBefore(load([bare, next]), next)?.text).toBe('1 source tried before: Node (1 s)')
  })
})

describe('what a screen reader is told', () => {
  it('names the stage, who does it and what it does, and never a time or a line it said', () => {
    expect(announcementOf({ ...RUNNING, label: 'Loading the content', detail: '3 of 9 blocks' })).toBe("Content: Orivon's IPFS node, Loading the content.")
  })

  it('says when the person is asked and when a step did not work', () => {
    expect(announcementOf(step({ stage: 'content', state: 'asking', by: 'HTTPS', label: 'Loading the content' }))).toBe('Content: HTTPS, Loading the content. Waiting for your answer.')
    expect(announcementOf(step({ stage: 'name', state: 'failed', by: 'ENS', label: 'Finding where a.eth points' }))).toBe('Name: ENS, Finding where a.eth points. Did not work.')
  })
})
