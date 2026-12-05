import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deserialize, serialize } from 'node:v8'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { isFromHost } from '../host-messages.js'
import { copyOfLoadSteps } from '../load-steps-check.js'
import { LoadProgress, MAX_LOAD_STEPS, MAX_STEP_BY, MAX_STEP_DETAIL, MAX_STEP_LABEL } from '../../../protocols/resolution/progress.js'
import type { LoadStage, LoadStep } from '../../../protocols/resolution/progress.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const NAME: LoadStep = { stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points', state: 'done', detail: 'Found 2 records: IPFS, Swarm', startedMs: 0, endedMs: 812 }
const CONTENT: LoadStep = { stage: 'content', by: "IPFS Orivon's IPFS node", label: 'Loading the content', state: 'running', detail: '3 blocks checked, 120 KB', fraction: 0.4, startedMs: 812, limitMs: 6200 }

/** A message as the host posts it, `steps` over the design's two-step example. */
const message = (steps: object = {}, rest: object = {}): Record<string, unknown> =>
  ({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'direct', steps: { startedAt: 1_700_000_000_000, steps: [NAME, CONTENT], ...steps }, ...rest })

const withStep = (step: Partial<Record<keyof LoadStep, unknown>>, index = 1): Record<string, unknown> =>
  message({ steps: [NAME, { ...CONTENT, ...step }].slice(0, index + 1) })

describe('isFromHost load-progress', () => {
  it('accepts the design example', () => {
    expect(isFromHost(message())).toBe(true)
  })

  it('accepts a load that ended, steps in every state, and a count of folded steps', () => {
    const asking = { stage: 'content', by: 'Web server', label: 'Loading the content', state: 'asking', detail: 'waiting for your answer', startedMs: 900 }
    const failed = { stage: 'content', by: 'IPFS gateways', label: 'Loading the content', state: 'failed', detail: 'did not answer within 6.2 s', startedMs: 812, endedMs: 7012 }
    const skipped = { stage: 'page', by: 'Orivon', label: 'Fetching /', state: 'skipped', startedMs: 7100, endedMs: 7100 }
    expect(isFromHost(message({ steps: [NAME, failed, asking, skipped], folded: 3, ended: 'failed' }))).toBe(true)
    expect(isFromHost(message({ steps: [], ended: 'loaded' }))).toBe(true)
  })

  // The address of content an installed protocol serves is a host the verifier serves once that protocol's scheme is claimed, as the shell claims it when the protocol is installed.
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  it('accepts a host that is an address and a partition that is an origin', () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'ipfs', followsNames: true, by: { row: 'p0123456789ab', name: 'Reader' } }])
    expect(isFromHost(message({}, { host: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', partition: 'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon' }))).toBe(true)
  })

  it('refuses a list of more than 24 steps and accepts one of exactly 24', () => {
    const step = (index: number): LoadStep => ({ ...CONTENT, state: 'done', endedMs: 900 + index, startedMs: 800 + index })
    expect(isFromHost(message({ steps: Array.from({ length: MAX_LOAD_STEPS }, (_, index) => step(index)) }))).toBe(true)
    expect(isFromHost(message({ steps: Array.from({ length: MAX_LOAD_STEPS + 1 }, (_, index) => step(index)) }))).toBe(false)
  })

  it('refuses a detail of 101 characters and accepts one of 100', () => {
    expect(isFromHost(withStep({ detail: 'x'.repeat(MAX_STEP_DETAIL) }))).toBe(true)
    expect(isFromHost(withStep({ detail: 'x'.repeat(MAX_STEP_DETAIL + 1) }))).toBe(false)
  })

  it('refuses a by and a label over their limits, and empty ones', () => {
    expect(isFromHost(withStep({ by: 'x'.repeat(MAX_STEP_BY) }))).toBe(true)
    expect(isFromHost(withStep({ by: 'x'.repeat(MAX_STEP_BY + 1) }))).toBe(false)
    expect(isFromHost(withStep({ label: 'x'.repeat(MAX_STEP_LABEL) }))).toBe(true)
    expect(isFromHost(withStep({ label: 'x'.repeat(MAX_STEP_LABEL + 1) }))).toBe(false)
    expect(isFromHost(withStep({ by: '' }))).toBe(false)
    expect(isFromHost(withStep({ label: '' }))).toBe(false)
    expect(isFromHost(withStep({ detail: '' }))).toBe(false)
  })

  it('refuses a stage that comes after a later one, and a stage that does not exist', () => {
    const page: LoadStep = { stage: 'page', by: 'Orivon', label: 'Fetching /', state: 'running', startedMs: 900 }
    expect(isFromHost(message({ steps: [NAME, page, CONTENT] }))).toBe(false)
    expect(isFromHost(message({ steps: [CONTENT, NAME] }))).toBe(false)
    expect(isFromHost(message({ steps: [NAME, CONTENT, page] }))).toBe(true)
    expect(isFromHost(withStep({ stage: 'later' }))).toBe(false)
    expect(isFromHost(withStep({ stage: 'route' }))).toBe(false)
    const route: LoadStep = { ...NAME, stage: 'route', by: 'Tunnel', label: 'Connecting' }
    expect(isFromHost(message({ steps: [route, NAME, CONTENT] }))).toBe(true)
  })

  it('refuses a fraction outside 0 to 1 and one that is not a number', () => {
    expect(isFromHost(withStep({ fraction: 0 }))).toBe(true)
    expect(isFromHost(withStep({ fraction: 1 }))).toBe(true)
    for (const fraction of [2, -0.1, Number.NaN, Number.POSITIVE_INFINITY, '0.5']) expect(isFromHost(withStep({ fraction }))).toBe(false)
  })

  it('refuses a key it does not know, in the message, the steps and a step', () => {
    expect(isFromHost(message({}, { extra: 1 }))).toBe(false)
    expect(isFromHost(message({ extra: 1 }))).toBe(false)
    expect(isFromHost(withStep({ extra: 1 } as never))).toBe(false)
  })

  it('refuses a state it does not know, and an end time on a step still going', () => {
    expect(isFromHost(withStep({ state: 'paused' }))).toBe(false)
    expect(isFromHost(withStep({ state: 'running', endedMs: 900 }))).toBe(false)
    expect(isFromHost(withStep({ state: 'asking', endedMs: 900 }))).toBe(false)
    expect(isFromHost(withStep({ state: 'done' }))).toBe(false)
  })

  it('refuses a step that ended before it started', () => {
    expect(isFromHost(withStep({ state: 'done', startedMs: 900, endedMs: 900 }))).toBe(true)
    expect(isFromHost(withStep({ state: 'done', startedMs: 900, endedMs: 899 }))).toBe(false)
  })

  it('refuses a step still running once the load has ended, and accepts one that asks', () => {
    expect(isFromHost(message({ steps: [NAME, CONTENT], ended: 'failed' }))).toBe(false)
    expect(isFromHost(message({ steps: [NAME, { ...CONTENT, state: 'asking', fraction: undefined, limitMs: undefined }], ended: 'failed' }))).toBe(true)
  })

  it('refuses times that are not finite and not negative', () => {
    for (const startedMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, '5', undefined]) expect(isFromHost(withStep({ startedMs }))).toBe(false)
    for (const limitMs of [-1, Number.NaN, Number.POSITIVE_INFINITY, '5']) expect(isFromHost(withStep({ limitMs }))).toBe(false)
    expect(isFromHost(message({ startedAt: -1 }))).toBe(false)
    expect(isFromHost(message({ startedAt: Number.NaN }))).toBe(false)
    expect(isFromHost(message({ startedAt: undefined }))).toBe(false)
  })

  it('refuses text a person cannot be shown: control, bidi and unpaired surrogate characters', () => {
    for (const text of ['a\nb', 'a\u0000b', 'a‮b', 'a‍b']) {
      expect(isFromHost(withStep({ detail: text }))).toBe(false)
      expect(isFromHost(withStep({ by: text }))).toBe(false)
      expect(isFromHost(withStep({ label: text }))).toBe(false)
    }
  })

  it('refuses a count of folded steps that is not a count, and an end that is not one', () => {
    for (const folded of [-1, 1.5, Number.NaN, '2']) expect(isFromHost(message({ folded }))).toBe(false)
    expect(isFromHost(message({ ended: 'maybe' }))).toBe(false)
  })

  it('refuses steps that are not a list, and a step that is not an object', () => {
    expect(isFromHost(message({ steps: 'many' }))).toBe(false)
    expect(isFromHost(message({ steps: [null] }))).toBe(false)
    expect(isFromHost(message({ steps: { length: 1 } }))).toBe(false)
    expect(isFromHost({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'direct' })).toBe(false)
  })

  it('needs the route the load travels, and only a route the host knows', () => {
    for (const route of ['direct', 'nym', 'socks5', 'integration']) expect(isFromHost(message({}, { route }))).toBe(true)
    for (const route of [undefined, '', 'tor', 'Direct', 'direct ', 0, null, ['direct']]) expect(isFromHost(message({}, { route }))).toBe(false)
    const { route: _route, ...without } = message() as Record<string, unknown>
    expect(isFromHost(without)).toBe(false)
  })

  it('accepts every host the server serves: a name with a leading underscore, or any other character a host line holds', () => {
    for (const host of ['_foo.eth', 'foo_bar.eth', 'a+b.eth', '1.eth', 'a'.repeat(249) + '.eth']) expect(isFromHost(message({}, { host, partition: `https://${host}` }))).toBe(true)
  })

  it('refuses a host the verifier does not serve and a partition that is not an origin', () => {
    for (const host of ['example.com', 'Vitalik.eth', 'vitalik.eth.', 5, undefined, 'a'.repeat(300) + '.eth']) expect(isFromHost(message({}, { host }))).toBe(false)
    for (const partition of ['', 'vitalik.eth', 'https://', 'https://a b', 5, undefined, `https://${'a'.repeat(300)}`]) expect(isFromHost(message({}, { partition }))).toBe(false)
  })
})

describe('what structured cloning carries beside the fields', () => {
  /** The way a message reaches main: serialised by the host's process, deserialised in main's. */
  const received = (sent: unknown): Record<string, unknown> => deserialize(serialize(sent)) as Record<string, unknown>
  const steps = (sent: Record<string, unknown>): Record<string, unknown> => sent['steps'] as Record<string, unknown>

  it('refuses a property parked on the list of steps, on the steps, on a step, and on the message', () => {
    const own = (): Record<string, unknown> => structuredClone(message())
    const onList = own()
    Object.assign(steps(onList)['steps'] as object, { junk: 'x'.repeat(1000) })
    const onSteps = own()
    Object.assign(steps(onSteps), { junk: 'x'.repeat(1000) })
    const onStep = own()
    Object.assign((steps(onStep)['steps'] as object[])[0] as object, { junk: 'x'.repeat(1000) })
    const onMessage = Object.assign(own(), { junk: 'x'.repeat(1000) })
    const list = received(onList)
    expect(Object.keys(steps(list)['steps'] as object)).toContain('junk')
    for (const sent of [onList, onSteps, onStep, onMessage]) expect(isFromHost(received(sent))).toBe(false)
  })

  it('refuses a list with a hole in it, and one that is shorter or longer than the steps it names', () => {
    const sparse = message()
    ;(steps(sparse)['steps'] as unknown[]).length = 5
    expect(isFromHost(received(sparse))).toBe(false)
    const holed = message({ steps: [NAME, CONTENT] })
    delete (steps(holed)['steps'] as unknown[])[0]
    expect(isFromHost(received(holed))).toBe(false)
  })

  it('makes a copy of the checked steps that shares nothing with what was received, and holds only the fields', () => {
    const sent = received(message({ steps: [NAME, CONTENT], folded: 2, ended: 'loaded' }))
    const checked = steps(sent) as unknown as Parameters<typeof copyOfLoadSteps>[0]
    const copy = copyOfLoadSteps(checked)
    expect(copy).toEqual(checked)
    expect(copy).not.toBe(checked)
    expect(copy.steps).not.toBe(checked.steps)
    expect(copy.steps[0]).not.toBe(checked.steps[0])
    expect(Object.keys(copy).sort()).toEqual(['ended', 'folded', 'startedAt', 'steps'])
    expect(Object.keys(copy.steps[1] ?? {}).sort()).toEqual(['by', 'detail', 'fraction', 'label', 'limitMs', 'stage', 'startedMs', 'state'])
  })

  it('leaves out the fields a step does not have, as the host sends them', () => {
    const copy = copyOfLoadSteps({ startedAt: 1, steps: [{ stage: 'name', by: 'ENS', label: 'Finding', state: 'running', startedMs: 0 }] })
    expect(copy).toEqual({ startedAt: 1, steps: [{ stage: 'name', by: 'ENS', label: 'Finding', state: 'running', startedMs: 0 }] })
    expect(Object.keys(copy.steps[0] ?? {}).sort()).toEqual(['by', 'label', 'stage', 'startedMs', 'state'])
  })
})

describe('a snapshot the host makes is a message main accepts', () => {
  const accepted = (progress: LoadProgress): boolean => isFromHost({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'direct', steps: progress.snapshot() })

  it('with steps the core cleaned: an empty name, control characters, bidi marks, loose whitespace, a cut text', () => {
    let tick = 1_700_000_000_000
    const progress = new LoadProgress(() => tick++)
    progress.open({ stage: 'name', by: '', label: '   ' }).report('')
    progress.open({ stage: 'name', by: 'En‮s', label: 'Find\n\n  where\t it points' }).report('a\u0000b  c‮', 0.5)
    progress.open({ stage: 'content', by: 'x'.repeat(5000), label: 'y'.repeat(5000), limitMs: 6200 }).report('z'.repeat(5000), 2)
    progress.open({ stage: 'content', by: '\u{1F600}'.repeat(60), label: '\u{1F600}'.repeat(100) }).report('\u{1F600}'.repeat(150), Number.NaN)
    progress.open({ stage: 'page', by: '​', label: '\u0007' })
    expect(accepted(progress)).toBe(true)
    progress.end('failed')
    expect(accepted(progress)).toBe(true)
  })

  it('with more steps than a snapshot lists: the oldest ended steps of the content stage are folded away', () => {
    const progress = new LoadProgress()
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found 1 record')
    for (let index = 0; index < 40; index++) {
      const step = progress.open({ stage: 'content', by: `Source ${String(index)}`, label: 'Loading the content', limitMs: 6000 })
      if (index % 3 === 0) step.failed(`did not answer within ${String(index)} s`)
      else if (index % 3 === 1) step.skipped()
      else step.done('verified')
    }
    progress.open({ stage: 'content', by: 'Last', label: 'Loading the content' }).asking('waiting for your answer')
    const snapshot = progress.snapshot()
    expect(snapshot.steps).toHaveLength(MAX_LOAD_STEPS)
    expect(snapshot.folded).toBeGreaterThan(0)
    expect(accepted(progress)).toBe(true)
    progress.end('loaded')
    expect(accepted(progress)).toBe(true)
  })

  it('with the steps a load that ended settled: still running ones stopped after a failure, skipped after a load', () => {
    for (const how of ['failed', 'loaded'] as const) {
      const progress = new LoadProgress()
      progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found 1 record')
      progress.open({ stage: 'content', by: 'IPFS', label: 'Loading the content' }).report('3 blocks', 0.3)
      progress.open({ stage: 'content', by: 'Web server', label: 'Loading the content' }).asking('waiting for your answer')
      progress.end(how)
      const settled = progress.snapshot().steps.map((step) => step.state)
      expect(settled).toEqual(how === 'failed' ? ['done', 'failed', 'asking'] : ['done', 'skipped', 'asking'])
      expect(accepted(progress)).toBe(true)
    }
  })

  it('with a step that ended although the clock went back, and with an unpaired surrogate cut out of a line', () => {
    let tick = 5_000
    const progress = new LoadProgress(() => tick)
    const step = progress.open({ stage: 'name', by: 'En\ud800s', label: 'Fin\udc00ding' })
    step.report('a\ud83d')
    tick = 4_000
    step.done('b\udc00')
    progress.open({ stage: 'content', by: 'IPFS', label: 'Loading' })
    tick = 3_000
    progress.end('failed')
    expect(accepted(progress)).toBe(true)
  })

  it('in every stage order the core opens them', () => {
    const progress = new LoadProgress()
    const stages: LoadStage[] = ['page', 'content', 'route', 'name', 'content', 'page']
    for (const stage of stages) progress.open({ stage, by: 'A', label: 'B' })
    expect(accepted(progress)).toBe(true)
  })
})

describe('isFromHost load-progress: the files a page asked for', () => {
  const FILES = { asked: 7, served: 4, failed: 1, bytes: 120_000, waiting: '/assets/index-5f3a.js', lastEndedMs: 3200 }
  const withFiles = (files: unknown, over: object = {}): Record<string, unknown> => message({ steps: [NAME], ended: 'loaded', files, ...over })
  const received = (sent: unknown): Record<string, unknown> => deserialize(serialize(sent)) as Record<string, unknown>
  const steps = (sent: Record<string, unknown>): Record<string, unknown> => sent['steps'] as Record<string, unknown>

  it('accepts the files of a load that ended, of one that goes, and of one with none still being sent', () => {
    expect(isFromHost(withFiles(FILES))).toBe(true)
    expect(isFromHost(withFiles(FILES, { ended: undefined }))).toBe(true)
    expect(isFromHost(withFiles({ asked: 3, served: 3, failed: 0, bytes: 0 }))).toBe(true)
    expect(isFromHost(withFiles({ asked: 3, served: 2, failed: 1, bytes: 9, lastEndedMs: 0 }))).toBe(true)
  })

  it('accepts the files a load lists after it has counted a snapshot of them', () => {
    const progress = new LoadProgress()
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found 1 record')
    progress.end('loaded')
    const ended = progress.file('/a.js')
    progress.file(`/${'x'.repeat(300)}`).received(1024)
    ended.done()
    expect(isFromHost({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'direct', steps: progress.snapshot() })).toBe(true)
  })

  it('accepts the count of files the page\'s own client cancelled, and refuses one that makes more files than were asked', () => {
    expect(isFromHost(withFiles({ ...FILES, cancelled: 2 }))).toBe(true)
    expect(isFromHost(withFiles({ ...FILES, cancelled: 0 }))).toBe(true)
    expect(isFromHost(withFiles({ ...FILES, cancelled: 3 }))).toBe(false)
  })

  it('refuses a count that is not a non-negative safe integer, in any of the five', () => {
    for (const field of ['asked', 'served', 'failed', 'cancelled', 'bytes'] as const) {
      // The count of cancelled files is the one a load may not tell at all.
      for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, '3', null, ...(field === 'cancelled' ? [] : [undefined])]) {
        expect(isFromHost(withFiles({ ...FILES, [field]: bad })), `${field}: ${String(bad)}`).toBe(false)
      }
    }
  })

  it('refuses files that were not asked, and more served and failed than asked', () => {
    expect(isFromHost(withFiles({ asked: 0, served: 0, failed: 0, bytes: 0 }))).toBe(false)
    expect(isFromHost(withFiles({ ...FILES, asked: 4 }))).toBe(false)
    expect(isFromHost(withFiles({ ...FILES, asked: 5 }))).toBe(true)
    expect(isFromHost(withFiles({ ...FILES, served: 7 }))).toBe(false)
  })

  it('refuses a waiting path that is empty, over 80 characters, or not a line a person can be shown, and accepts one of 80', () => {
    expect(isFromHost(withFiles({ ...FILES, waiting: '/'.padEnd(MAX_STEP_LABEL, 'x') }))).toBe(true)
    for (const bad of ['', '/'.padEnd(MAX_STEP_LABEL + 1, 'x'), '/a\nb', '/a‮b', '/a\u0000b', '/a\ud800b', 7, null]) {
      expect(isFromHost(withFiles({ ...FILES, waiting: bad })), String(bad)).toBe(false)
    }
  })

  it('refuses a time of the last file that is not a duration', () => {
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '3', null]) expect(isFromHost(withFiles({ ...FILES, lastEndedMs: bad })), String(bad)).toBe(false)
  })

  it('refuses a field it does not know, a list, and a value that is not a record', () => {
    expect(isFromHost(withFiles({ ...FILES, path: '/secret/page.html' }))).toBe(false)
    expect(isFromHost(withFiles([FILES]))).toBe(false)
    for (const bad of [null, 7, 'files', true]) expect(isFromHost(withFiles(bad))).toBe(false)
  })

  it('copies the files field by field, leaves out those a load does not have, and shares nothing with the message', () => {
    const sent = received(withFiles({ ...FILES, junk: 'x' }))
    expect(isFromHost(sent)).toBe(false)
    const checked = steps(received(withFiles(FILES))) as unknown as Parameters<typeof copyOfLoadSteps>[0]
    const copy = copyOfLoadSteps(checked)
    expect(copy.files).toEqual(FILES)
    expect(copy.files).not.toBe(checked.files)
    expect(Object.keys(copy.files ?? {}).sort()).toEqual(['asked', 'bytes', 'failed', 'lastEndedMs', 'served', 'waiting'])
    const bare = copyOfLoadSteps({ startedAt: 1, steps: [], files: { asked: 1, served: 1, failed: 0, bytes: 5 } })
    expect(Object.keys(bare.files ?? {}).sort()).toEqual(['asked', 'bytes', 'failed', 'served'])
    const left = copyOfLoadSteps({ startedAt: 1, steps: [], files: { asked: 3, served: 1, failed: 0, cancelled: 2, bytes: 5 } })
    expect(left.files).toEqual({ asked: 3, served: 1, failed: 0, cancelled: 2, bytes: 5 })
    expect(copyOfLoadSteps({ startedAt: 1, steps: [] })).not.toHaveProperty('files')
  })
})
