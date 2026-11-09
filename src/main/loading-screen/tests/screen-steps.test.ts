import { describe, expect, it } from 'vitest'
import type { LoadStep, LoadSteps } from '../../../protocols/resolution/progress.js'
import { stepsForScreen } from '../screen-steps.js'

const DONE: LoadStep = { stage: 'content', by: 'IPFS', label: 'Loading the content', state: 'done', startedMs: 10, endedMs: 400 }
const PAGE: LoadStep = { stage: 'page', by: 'IPFS', label: 'Fetching /', state: 'done', startedMs: 400, endedMs: 650 }
const loading = (over: Partial<LoadSteps>): LoadSteps => ({ startedAt: 1000, steps: [DONE, PAGE], ...over })

describe('the steps the screen is told', () => {
  it('adds "Showing the page", running from when the last step ended, once the load ended well', () => {
    expect(stepsForScreen(loading({ ended: 'loaded' })).steps).toEqual([DONE, PAGE, { stage: 'page', by: 'Orivon', label: 'Showing the page', state: 'running', startedMs: 650 }])
  })

  it('adds nothing while the load goes, and nothing when it failed', () => {
    const going = loading({})
    expect(stepsForScreen(going)).toBe(going)
    const failed = loading({ ended: 'failed' })
    expect(stepsForScreen(failed)).toBe(failed)
  })

  it('starts "Showing the page" at the start of the load when there is no step to follow', () => {
    expect(stepsForScreen(loading({ ended: 'loaded', steps: [] })).steps).toEqual([expect.objectContaining({ label: 'Showing the page', startedMs: 0 })])
  })

  it('keeps everything else the host said', () => {
    const said = loading({ ended: 'loaded', folded: 3 })
    expect(stepsForScreen(said)).toMatchObject({ startedAt: 1000, folded: 3, ended: 'loaded' })
  })
})
