import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoadProgress, MAX_LOAD_STEPS, MAX_STEP_BY } from '../../../resolution/progress.js'
import type { LoadStage, LoadStep, LoadSteps } from '../../../resolution/progress.js'
import { BUILTIN_ROW_IDS, rowNameOf } from '../../../resolution/load-order.js'
import { integrationLabel } from '../../../scheme-claims.js'
import { PageLoadSteps } from '../page-load-steps.js'
import { MAX_LOAD_LINE, QUIET_PAGE_LOAD_MS, carriedNames, loadLineOf, noteLoadEnd } from '../load-line.js'

const START = 1_700_000_000_000
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

const step = (stage: LoadStage, by: string, startedMs: number, endedMs: number | undefined, extra: Partial<LoadStep> = {}): LoadStep =>
  ({ stage, by, label: `${stage} label`, state: 'done', startedMs, ...(endedMs !== undefined && { endedMs }), ...extra })
const load = (steps: LoadStep[], ended: LoadSteps['ended'] = 'loaded', folded?: number): LoadSteps =>
  ({ startedAt: START, steps, ...(folded !== undefined && { folded }), ...(ended !== undefined && { ended }) })

describe('loadLineOf', () => {
  it('says how the load ended, its whole time, and for each stage its steps in order with their start and end', () => {
    const steps = load([step('name', 'IPNS', 12, 6130), step('name', 'Name resolver', 6131, 7702), step('content', 'IPFS', 7703, 8390), step('page', 'IPFS', 8391, 8420)])
    expect(loadLineOf(steps, START + 8420)).toBe('[verifier] load loaded in 8420 ms: name IPNS 12-6130, Name resolver 6131-7702; content IPFS 7703-8390; page IPFS 8391-8420')
  })

  it('names the state of a step that did not end well, and writes `?` for an end a step does not have', () => {
    const steps = load([
      step('name', 'IPNS', 0, 400, { state: 'failed' }),
      step('name', 'Arweave', 401, 900, { state: 'skipped' }),
      step('content', 'IPFS', 901, undefined, { state: 'asking' }),
      step('page', 'Swarm', 902, undefined, { state: 'running' })
    ], 'failed')
    expect(loadLineOf(steps, START + 1_500)).toBe('[verifier] load failed in 1500 ms: name IPNS 0-400 failed, Arweave 401-900 skipped; content IPFS 901-? asking; page Swarm 902-? running')
  })

  it('counts the steps folded away', () => {
    expect(loadLineOf(load([step('content', 'IPFS', 10, 20)], 'failed', 1), START + 30)).toBe('[verifier] load failed in 30 ms: content IPFS 10-20; 1 step folded away')
    expect(loadLineOf(load([step('content', 'IPFS', 10, 20)], 'loaded', 7), START + 30)).toBe('[verifier] load loaded in 30 ms: content IPFS 10-20; 7 steps folded away')
  })

  it('says nothing for a load that is not over, nor for a remembered page served quickly and well', () => {
    expect(loadLineOf({ startedAt: START, steps: [step('name', 'IPNS', 0, undefined, { state: 'running' })] }, START + 10)).toBeUndefined()
    expect(loadLineOf(load([step('page', 'IPFS', 0, 9)]), START + 9)).toBeUndefined()
    expect(loadLineOf(load([]), START + QUIET_PAGE_LOAD_MS - 1)).toBeUndefined()
    expect(loadLineOf(load([step('page', 'IPFS', 0, QUIET_PAGE_LOAD_MS)]), START + QUIET_PAGE_LOAD_MS)).toBe('[verifier] load loaded in 2000 ms: page IPFS 0-2000')
    expect(loadLineOf(load([step('page', 'IPFS', 0, 9, { state: 'failed' })], 'failed'), START + 9)).toBe('[verifier] load failed in 9 ms: page IPFS 0-9 failed')
    expect(loadLineOf(load([], 'failed'), START + 6_203)).toBe('[verifier] load failed in 6203 ms')
  })

  it('names the rows of the packages the build carries, and not those the person added', () => {
    const installed = { a: { type: 'ipfs', name: 'Carried node', preinstalled: true }, b: { type: 'ipfs', name: 'Added node' } } as const
    const steps = load([step('content', rowNameOf('a', installed), 0, 1), step('content', rowNameOf('b', installed), 1, 2)])
    expect(loadLineOf(steps, START + 2, carriedNames(installed))).toBe(`[verifier] load loaded in 2 ms: content ${rowNameOf('a', installed)} 0-1, installed 1-2`)
  })

  it('writes the words of this build for who did a step, and `installed` for any other', () => {
    const own = ['Orivon', 'Name resolver', 'IPFS', 'IPNS', 'your proxy', 'the tunnel you installed', 'the tunnel', ...BUILTIN_ROW_IDS.map((id) => rowNameOf(id))]
    for (const by of own) expect(loadLineOf(load([step('name', by, 0, 1)]), START + 1), by).toContain(`name ${by} 0-1`)
    for (const by of ['My integration', 'IPFS Example mirror', 'Name resolver (installed resolver)', 'IPFS, then Swarm']) {
      expect(loadLineOf(load([step('name', by, 0, 1)]), START + 1), by).toBe('[verifier] load loaded in 1 ms: name installed 0-1')
    }
  })

  it('never says an installed integration\'s name, whatever it holds: an address, a site, a newline or 300 characters', () => {
    const progress = new LoadProgress(() => START)
    for (const by of ['https://rpc.example.org/key-12345', `Names\nfrom vitalik.eth`, 'N'.repeat(300), integrationLabel({ name: 'Gnosis names', site: 'secret-site.eth' }, MAX_STEP_BY)]) {
      progress.open({ stage: 'content', by, label: `Loading ${CID}` }).done('asked 203.0.113.9:4001')
    }
    progress.end('loaded')
    const line = loadLineOf(progress.snapshot(), START + 100) ?? ''
    expect(line).toBe('[verifier] load loaded in 100 ms: content installed 0-0, installed 0-0, installed 0-0, installed 0-0')
  })

  it('holds one line of at most the limit for the most steps of the longest word, and cuts a longer one', () => {
    const stages: LoadStage[] = ['route', 'name', 'content', 'page']
    const many = Array.from({ length: MAX_LOAD_STEPS }, (_, index) => step(stages[Math.floor(index / (MAX_LOAD_STEPS / stages.length))] as LoadStage, 'the tunnel you installed', 9_000_000 + index, 9_999_999, { state: 'skipped' }))
    const line = loadLineOf(load(many, 'failed', 1_000), START + 9_999_999) ?? ''
    expect(line.split('\n')).toHaveLength(1)
    expect(line.length).toBeLessThanOrEqual(MAX_LOAD_LINE)
    expect(line.endsWith('1000 steps folded away')).toBe(true)
    const cut = loadLineOf(load(Array.from({ length: 200 }, (_, index) => step('content', 'IPFS', index, index + 1))), START + 300) ?? ''
    expect(cut).toHaveLength(MAX_LOAD_LINE)
    expect(cut.endsWith('\u2026')).toBe(true)
  })
})

describe('noteLoadEnd', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(START) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('writes one line when the load ends, and none for the changes after it', () => {
    const written: string[] = []
    const progress = new LoadProgress()
    noteLoadEnd(progress, (line) => { written.push(line) })
    const name = progress.open({ stage: 'name', by: 'IPNS', label: 'Finding' })
    vi.setSystemTime(START + 300)
    name.done()
    expect(written).toEqual([])
    progress.end('loaded')
    progress.end('failed')
    progress.file('/index.js').done()
    expect(written).toEqual(['[verifier] load loaded in 300 ms: name IPNS 0-300'])
  })

  it('writes a load that had already ended at once, and once', () => {
    const written: string[] = []
    const progress = new LoadProgress()
    progress.open({ stage: 'name', by: 'IPNS', label: 'Finding' }).failed('no answer')
    vi.setSystemTime(START + 40)
    progress.end('failed')
    noteLoadEnd(progress, (line) => { written.push(line) })
    progress.end('failed')
    expect(written).toEqual(['[verifier] load failed in 40 ms: name IPNS 0-0 failed'])
  })

  it('never throws, whatever the writer does', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const write = vi.fn(() => { throw new Error('the log is closed') })
    const progress = new LoadProgress()
    noteLoadEnd(progress, write)
    progress.open({ stage: 'name', by: 'IPNS', label: 'Finding' }).done()
    expect(() => { progress.end('loaded') }).not.toThrow()
    expect(write).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith('[verifier] could not write the line of a load:', expect.any(Error))
  })
})

describe('PageLoadSteps', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('writes one line to the host\'s error stream for a load two tabs joined, and none for a mount nobody claims', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const steps = new PageLoadSteps(() => {}, undefined)
    const unclaimed = steps.recorded(true)
    unclaimed.open({ stage: 'name', by: 'IPNS', label: 'Finding' }).done()
    unclaimed.end('loaded')
    expect(error).not.toHaveBeenCalled()
    const shared = steps.recorded(true)
    steps.claim(shared, 'a.eth', 'persist:one')
    steps.claim(shared, 'a.eth', 'persist:one')
    shared.open({ stage: 'name', by: 'IPNS', label: 'Finding' }).done()
    shared.end('loaded')
    expect(error.mock.calls).toHaveLength(1)
    expect(String(error.mock.calls[0]?.[0])).toMatch(/^\[verifier\] load loaded in \d+ ms: name IPNS /)
  })
})
