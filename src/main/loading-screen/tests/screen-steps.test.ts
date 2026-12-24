import { describe, expect, it } from 'vitest'
import { MAX_STEP_DETAIL } from '../../../protocols/resolution/progress.js'
import type { LoadStep, LoadSteps, PageFiles } from '../../../protocols/resolution/progress.js'
import type { PageFilesNow, PageNow } from '../page-activity.js'
import { isRunningCode, stepsForScreen } from '../screen-steps.js'
import type { ScreenFacts } from '../screen-steps.js'

const DONE: LoadStep = { stage: 'content', by: 'IPFS', label: 'Loading the content', state: 'done', startedMs: 10, endedMs: 400 }
const PAGE: LoadStep = { stage: 'page', by: 'IPFS node', label: 'Fetching the page', state: 'done', startedMs: 400, endedMs: 650 }
const RUNNING: LoadStep = { stage: 'content', by: 'IPFS', label: 'Loading the content', state: 'running', startedMs: 10 }
const load = (over: Partial<LoadSteps> = {}): LoadSteps => ({ startedAt: 1_000, steps: [DONE, PAGE], ended: 'loaded', ...over })
const facts = (over: Partial<ScreenFacts> = {}): ScreenFacts => ({ own: true, openedAt: 1_000, page: undefined, ...over })
const files = (over: Partial<PageFilesNow> = {}): PageFilesNow => ({ asked: 7, in: 5, failed: 0, bytes: 120_000, waitingFor: '/src/main.js', lastEndedAt: 3_000, ...over })
const allIn = (over: Partial<PageFilesNow> = {}): PageFilesNow => { const { waitingFor: _none, ...rest } = files({ in: 7, ...over }); return rest }
const here = (over: Partial<PageNow> = {}): PageNow => ({ document: 'in', documentAt: 1_700, ...over })
/** The step the screen is about: what it adds after the host's. */
const added = (said: LoadSteps | undefined, over: Partial<ScreenFacts>): LoadStep | undefined => stepsForScreen(said, facts(over)).steps.at(-1)

describe('before the verifier host has said how the load goes', () => {
  it('always has a step: the tab made ready, then the page asked for', () => {
    expect(stepsForScreen(undefined, facts({ own: false }))).toEqual({ startedAt: 1_000, ended: 'loaded', steps: [{ stage: 'name', by: 'Orivon', label: 'Opening the page', state: 'running', startedMs: 0, detail: 'Getting this tab ready to ask for the page' }] })
    expect(added(undefined, { own: false, page: { document: 'asked' } })?.detail).toBe('Asked for the page; waiting for the first answer')
  })

  it('takes a report with no step in it for none', () => {
    expect(added({ startedAt: 1_000, steps: [] }, { page: { document: 'asked' } })?.label).toBe('Opening the page')
  })

  it('says a node is starting while the address waits for it', () => {
    expect(added(undefined, { own: false, page: { document: 'asked' }, connecting: 'Orivon is connecting to Swarm to fetch this site.' })?.detail).toBe('Orivon is connecting to Swarm to fetch this site.')
  })

  it('says where an app is opened from, in the stage of the page, since no name is looked up for it', () => {
    expect(added(undefined, { own: false, page: { document: 'asked', app: 'saved' } })).toMatchObject({ stage: 'page', label: 'Opening the app', detail: 'Reading the copy saved on this computer' })
    expect(added(undefined, { own: false, page: { document: 'asked', app: 'checked' } })).toMatchObject({ stage: 'page', detail: 'Asking for its page; every file is checked' })
  })

  it('says it after the steps of the load before, which stay drawn as done, never as what goes on now', () => {
    const steps = stepsForScreen(load(), facts({ own: false, openedAt: 9_000, page: { document: 'asked' } }))
    expect(steps.steps.slice(0, 2)).toEqual([DONE, PAGE])
    expect(steps.steps.at(-1)).toMatchObject({ label: 'Opening the page', state: 'running', startedMs: 8_000 })
    expect(added(load({ ended: 'failed' }), { own: false, page: { document: 'asked' } })?.label).toBe('Opening the page')
  })
})

describe('while the host tells the load', () => {
  it('leaves a load that goes, and this navigation\'s own that failed, to the host', () => {
    const { ended: _ended, ...rest } = load({ steps: [RUNNING] })
    expect(stepsForScreen(rest, facts())).toBe(rest)
    expect(stepsForScreen(rest, facts({ own: false }))).toBe(rest)
    const failed = load({ ended: 'failed' })
    expect(stepsForScreen(failed, facts())).toBe(failed)
  })
})

describe('once the page is here', () => {
  it('says it is being read while it has asked for nothing', () => {
    expect(added(load(), { page: here() })).toEqual({ stage: 'page', by: 'Orivon', label: 'Reading the page', state: 'running', startedMs: 700, detail: 'The page is here; reading which files it needs' })
    expect(added(load(), {})?.label).toBe('Reading the page')
  })

  it('counts the files that came out of those asked for, with the bytes, and names the one waited for longest, by the row that serves them', () => {
    expect(added(load(), { page: here({ files: files() }) })).toMatchObject({ by: 'IPFS node', label: 'Fetching the files of the page', detail: '5 of 7 files in (117 KB); fetching /src/main.js', startedMs: 700 })
    expect(added(load(), { page: here({ files: files({ asked: 1, in: 0, bytes: 0 }) }) })?.detail).toBe('0 of 1 file in (0 B); fetching /src/main.js')
    expect(added(undefined, { own: false, page: here({ app: 'checked', files: files() }) })).toMatchObject({ by: 'Orivon', detail: '5 of 7 files in (117 KB); fetching /src/main.js' })
  })

  it('takes the host\'s bytes when it has seen more of them, which it counts while a file is still being sent', () => {
    const said = load({ files: { asked: 6, served: 5, failed: 0, bytes: 5 * 1024 * 1024 } })
    expect(added(said, { page: here({ files: files() }) })?.detail).toBe('5 of 7 files in (5 MB); fetching /src/main.js')
    expect(added(said, { own: false, page: here({ files: files() }) })?.detail).toContain('117 KB')
  })

  it('takes the host\'s counts for a page the browser told nothing of, without the files its client cancelled', () => {
    const said = (over: Partial<PageFiles>): LoadSteps => load({ files: { asked: 9, served: 5, failed: 0, cancelled: 2, bytes: 120_000, waiting: '/b.js', ...over } })
    expect(added(said({}), {})?.detail).toBe('5 of 7 files in (117 KB); fetching /b.js')
    const { waiting: _waiting, ...unnamed } = said({}).files as PageFiles
    expect(added(load({ files: unnamed }), {})?.detail).toBe('5 of 7 files in (117 KB); fetching the rest')
    expect(added(said({ served: 7 }), {})?.detail).toBe('All 7 files are in (117 KB); running its code')
    expect(added(said({ served: 6, failed: 1 }), {})?.detail).toBe('Running without 1 file of 7 that did not come')
    expect(added(said({ asked: 2, served: 0 }), {})?.label).toBe('Reading the page')
    expect(added(said({}), { own: false, page: here() })?.label).toBe('Reading the page')
  })

  it('goes on telling the files after some did not come, and says so', () => {
    expect(added(load(), { page: here({ files: files({ in: 3, failed: 2, lastFailed: { file: '/a.css', why: 'answered 502' } }) }) })?.detail).toBe('3 of 7 files in (117 KB), 2 did not come; fetching /src/main.js')
  })

  it('never says the files are what goes on once they are all in: the code of the page runs, counted from the last of them', () => {
    expect(added(load(), { page: here({ files: allIn() }) })).toEqual({ stage: 'page', by: 'Orivon', label: 'Running the code of the page', state: 'running', startedMs: 2_000, detail: 'All 7 files are in (117 KB); running its code' })
    expect(added(load(), { page: here({ files: allIn({ asked: 1, in: 1 }) }) })?.detail).toBe('Its 1 file is in (117 KB); running its code')
  })

  it('names the file that did not come, and why, when the page goes on without it', () => {
    expect(added(load(), { page: here({ files: allIn({ in: 6, failed: 1, lastFailed: { file: '/src/x.js', why: 'answered 502' } }) }) })?.detail).toBe('Running without 1 file that did not come (answered 502): /src/x.js')
  })

  it('says what a call of the page waits on, and that a question waits for the person, before anything of the files', () => {
    expect(added(load(), { page: here({ files: allIn(), asking: 'the IPFS node' }) })?.detail).toBe('The page is asking the IPFS node')
    expect(added(load(), { page: here({ files: allIn(), asking: 'the IPFS node' }), question: true })).toMatchObject({ label: 'Waiting for your answer', detail: 'The page goes on once you answer the question above' })
    expect(added(load(), { page: here({ files: files() }), question: true })?.label).toBe('Fetching the files of the page')
  })

  it('cuts a long path, never the counts', () => {
    const detail = added(load(), { page: here({ files: files({ waitingFor: `/${'assets/'.repeat(30)}x.js` }) }) })?.detail
    expect(detail).toHaveLength(MAX_STEP_DETAIL)
    expect(detail?.startsWith('5 of 7 files in (117 KB); fetching /assets/')).toBe(true)
  })

  it('fits the words that matter in the 53 characters the column holds', () => {
    const lines = [
      added(undefined, { own: false }), added(undefined, { own: false, page: { document: 'asked' } }), added(undefined, { own: false, page: { document: 'asked', app: 'saved' } }), added(undefined, { own: false, page: { document: 'asked', app: 'checked' } }),
      added(load(), { page: here() }), added(load(), { page: here({ files: allIn({ asked: 1_234, in: 1_234 }) }) }), added(load(), { page: here(), question: true })
    ].map((step) => step?.detail ?? '')
    for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(53)
  })

  it('never starts a step before the last one ended, whatever the clocks say', () => {
    expect(added(load(), { openedAt: 0, page: here({ documentAt: 900 }) })?.startedMs).toBe(650)
  })
})

describe('whether the line can change with nothing told', () => {
  it('is so only while the page is read or its code runs', () => {
    expect(isRunningCode(stepsForScreen(load(), facts({ page: here({ files: allIn() }) })))).toBe(true)
    expect(isRunningCode(stepsForScreen(load(), facts({ page: here() })))).toBe(true)
    expect(isRunningCode(stepsForScreen(load(), facts({ page: here({ files: files() }) })))).toBe(false)
    expect(isRunningCode(stepsForScreen(undefined, facts({ own: false })))).toBe(false)
    expect(isRunningCode({ startedAt: 1, steps: [] })).toBe(false)
  })
})
