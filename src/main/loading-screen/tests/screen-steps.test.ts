import { describe, expect, it } from 'vitest'
import { MAX_STEP_BY, MAX_STEP_DETAIL } from '../../../protocols/resolution/progress.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../../protocols/resolution/progress.js'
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

describe('"Showing the page" with the files the page asked for', () => {
  const showing = (files: PageFiles | undefined, over: Partial<LoadSteps> = {}): LoadStep | undefined =>
    stepsForScreen(loading({ ended: 'loaded', ...(files !== undefined && { files }), ...over })).steps.at(-1)
  const counts = (over: Partial<PageFiles> = {}): PageFiles => ({ asked: 7, served: 5, failed: 0, bytes: 120_000, waiting: '/assets/index-5f3a.js', ...over })

  it('says no line when no file was asked, as before', () => {
    const step = showing(undefined)
    expect(step).toEqual({ stage: 'page', by: 'Orivon', label: 'Showing the page', state: 'running', startedMs: 650 })
    expect(step).not.toHaveProperty('detail')
  })

  it('says how many files it waits for, out of those asked, and which, by the row that serves them', () => {
    expect(showing(counts())).toMatchObject({ label: 'Showing the page', state: 'running', by: 'IPFS', detail: 'Waiting for 2 of 7 files: /assets/index-5f3a.js' })
    expect(showing(counts({ asked: 4, served: 2, failed: 1, waiting: '/b.css' }))?.detail).toBe('Waiting for 1 of 4 files: /b.css')
  })

  it('writes "file" for one file asked', () => {
    expect(showing(counts({ asked: 1, served: 0, waiting: '/app.js' }))?.detail).toBe('Waiting for 1 of 1 file: /app.js')
  })

  it('leaves the path out when none is named, for the files past what is tracked', () => {
    const { waiting: _waiting, ...unnamed } = counts({ asked: 300, served: 10 })
    expect(showing(unnamed)?.detail).toBe('Waiting for 290 of 300 files')
  })

  it('says the files are fetched, with the bytes in the words the page step uses, and that the page is starting up, by Orivon', () => {
    const { waiting: _waiting, ...allServed } = counts({ asked: 7, served: 7 })
    expect(showing(allServed)).toMatchObject({ by: 'Orivon', detail: 'All 7 files fetched (117 KB); the page is starting up' })
    const { waiting: _one, ...one } = counts({ asked: 1, served: 1, bytes: 2048 })
    expect(showing(one)?.detail).toBe('All 1 file fetched (2 KB); the page is starting up')
  })

  it('says how many were fetched and how many failed when some did not come, by Orivon', () => {
    const { waiting: _waiting, ...rest } = counts({ asked: 7, served: 5, failed: 2 })
    expect(showing(rest)).toMatchObject({ by: 'Orivon', detail: '5 of 7 files fetched, 2 failed; the page is starting up' })
  })

  it('leaves the files the page\'s own client cancelled out of every number, so a reload never reads as a failure', () => {
    const { waiting: _waiting, ...rest } = counts({ asked: 12, served: 7, cancelled: 5, bytes: 120_000 })
    expect(showing(rest)).toMatchObject({ by: 'Orivon', detail: 'All 7 files fetched (117 KB); the page is starting up' })
    expect(showing(counts({ asked: 12, served: 5, cancelled: 5 }))?.detail).toBe('Waiting for 2 of 7 files: /assets/index-5f3a.js')
    const { waiting: _other, ...withFailure } = counts({ asked: 12, served: 6, failed: 1, cancelled: 5 })
    expect(showing(withFailure)?.detail).toBe('6 of 7 files fetched, 1 failed; the page is starting up')
    expect(showing(counts({ asked: 3, served: 0, cancelled: 2, waiting: '/c.js' }))?.detail).toBe('Waiting for 1 of 1 file: /c.js')
  })

  it('says no line when every file asked was cancelled, as when none was asked', () => {
    const { waiting: _waiting, ...allLeft } = counts({ asked: 4, served: 0, cancelled: 4 })
    const step = showing(allLeft)
    expect(step).not.toHaveProperty('detail')
    expect(step?.by).toBe('Orivon')
  })

  it('takes the row of the last page step, else Orivon', () => {
    const first: LoadStep = { ...PAGE, by: 'Gateway one', label: 'Fetching /one' }
    const last: LoadStep = { ...PAGE, by: 'Gateway two', label: 'Fetching /two' }
    expect(showing(counts(), { steps: [DONE, first, last] })?.by).toBe('Gateway two')
    expect(showing(counts(), { steps: [DONE] })?.by).toBe('Orivon')
    expect(showing(counts(), { steps: [] })?.by).toBe('Orivon')
    expect(showing(counts({ asked: 2, served: 2, waiting: undefined as never }), { steps: [DONE, last] })?.by).toBe('Orivon')
  })

  it('cuts a long path, never the count, and stays within the limits of a step', () => {
    const step = showing(counts({ asked: 7, served: 5, waiting: `/${'assets/'.repeat(11)}vendor-chunk-4f9a2c.js` }), { steps: [DONE, { ...PAGE, by: 'x'.repeat(MAX_STEP_BY) }] })
    expect(step?.detail?.startsWith('Waiting for 2 of 7 files: /assets/')).toBe(true)
    expect(step?.detail?.endsWith('\u2026')).toBe(true)
    expect(step?.detail).toHaveLength(MAX_STEP_DETAIL)
    expect(step?.by).toHaveLength(MAX_STEP_BY)
  })

  it('words nothing for a load that failed or goes, whatever files it counted', () => {
    const going = loading({ files: counts() })
    expect(stepsForScreen(going)).toBe(going)
    const failed = loading({ ended: 'failed', files: counts() })
    expect(stepsForScreen(failed)).toBe(failed)
  })

  it('keeps the files in the steps it hands on', () => {
    expect(stepsForScreen(loading({ ended: 'loaded', files: counts() })).files).toEqual(counts())
  })
})
