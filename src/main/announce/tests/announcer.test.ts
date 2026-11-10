import { describe, expect, it, vi } from 'vitest'
import type { MappingState } from '../../../protocols/ipfs-node/reach.js'
import type { IpfsKey, IpfsProvided, IpfsPageOp, IpfsPublished } from '../../../protocols/verifier-host/keep-protocol.js'
import type { CodeFailure, HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { PreviewAsk } from '../../preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { NO_WAY_WORDS, PAUSED_WORDS, createAnnouncer } from '../announcer.js'
import type { AnnounceCall, Announcer } from '../announcer.js'
import { AnnounceStats } from '../stats.js'
import { NOT_NOW, PUBLISH } from '../yes-sheet.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const SITE = 'site:https://a.example'
const OTHER_SITE = 'site:https://b.example'

const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }
const PUBLISH_ANYWAY: PublishVerdict = { ok: true, via: 'answered', warnings: [] }
const finding = (kind: 'secret' | 'location' | 'image-metadata'): { kind: typeof kind, severity: 'block', path: string, reason: string } => ({ kind, severity: 'block', path: 'a.txt', reason: 'x' })

interface Setup {
  readonly announcer: Announcer
  readonly stats: AnnounceStats
  /** Everything that happened, in order: the pins read, the check, the sheet and each operation the node was sent. */
  readonly events: string[]
  /** The operations the node was sent, by caller. */
  readonly sent: Array<{ readonly caller: string, readonly op: IpfsPageOp }>
  readonly asked: QuestionSpec[]
  readonly lines: string[]
  readonly previewed: PreviewAsk[]
  /** How many times the announcer said that what the node keeps may have changed. */
  readonly changes: { count: number }
  readonly state: {
    relay: boolean
    /** Whether the router may be asked for a port. */
    portOpens: boolean
    /** What the router did, whether the node follows a tunnel, whether it ran long enough to be believed, and whether peers can reach it. */
    mapping: MappingState
    tunnel: boolean
    settled: boolean
    reachable: boolean
    /** Fails the opening of the port that follows a yes. */
    yesFails: boolean
    /** Whether the person keeps published sites announced. */
    announcing: boolean
    verdict: PublishVerdict | Error
    answer: Partial<QuestionResult>
    /** Roots each caller keeps. */
    pins: Record<string, string[]>
    /** What each caller has announced, with when a peer took the record. */
    provided: Record<string, IpfsProvided[]>
    keys: Record<string, IpfsKey[]>
    pinsFailure: CodeFailure | undefined
    nodeFailure: CodeFailure | undefined
    askBefore: boolean
    /** How many times a partition of the caller has been retired. */
    retirements: number
    onLink: (() => void) | undefined
    holdSheet: Promise<void> | undefined
  }
}

function setup (options: { relay?: boolean, announcing?: boolean, previews?: boolean, port?: boolean, mapping?: MappingState } = {}): Setup {
  const events: string[] = []
  const sent: Setup['sent'] = []
  const asked: QuestionSpec[] = []
  const lines: string[] = []
  const previewed: PreviewAsk[] = []
  const changes = { count: 0 }
  const state: Setup['state'] = {
    relay: options.relay ?? true,
    portOpens: options.port ?? false,
    mapping: options.mapping ?? { state: 'off' },
    tunnel: false,
    settled: true,
    reachable: true,
    yesFails: false,
    announcing: options.announcing ?? true,
    verdict: CLEAN,
    answer: { response: PUBLISH, clicked: true },
    pins: { [SITE]: [CID], [OTHER_SITE]: [CID, OTHER] },
    provided: {},
    keys: { [SITE]: [{ label: 'site', name: NAME, cid: null, sequence: null, published: null }] },
    pinsFailure: undefined,
    nodeFailure: undefined,
    askBefore: true,
    retirements: 0,
    onLink: undefined,
    holdSheet: undefined
  }
  const stats = new AnnounceStats((line) => { lines.push(line) }, () => state.relay)
  const nodeReply = (caller: string, op: IpfsPageOp): HostReplies['ipfs-publish'] => {
    const failed = (failure: CodeFailure): HostReplies['ipfs-publish'] => ({ ok: false, failure, reason: 'x' }) as HostReplies['ipfs-publish']
    if (state.nodeFailure !== undefined) return failed(state.nodeFailure)
    const published = (answer: IpfsPublished): HostReplies['ipfs-publish'] => ({ ok: true, published: answer })
    const own = state.provided[caller] ?? (state.provided[caller] = [])
    const keys = state.keys[caller] ?? (state.keys[caller] = [])
    switch (op.op) {
      case 'provide':
        if (!(state.pins[caller] ?? []).includes(op.cid)) return failed('not-found')
        if (!own.some((item) => item.cid === op.cid)) own.push({ cid: op.cid, announced: null })
        return published({ op: 'provide', cid: op.cid, blocks: 3, bytes: 1200 })
      case 'unprovide': {
        const index = own.findIndex((item) => item.cid === op.cid)
        if (index === -1) return failed('not-found')
        own.splice(index, 1)
        return published({ op: 'unprovide', cid: op.cid })
      }
      case 'provided': return published({ op: 'provided', provided: [...own], reachable: state.reachable })
      case 'key-create':
        keys.push({ label: op.label, name: NAME, cid: null, sequence: null, published: null })
        return published({ op: 'key-create', label: op.label, name: NAME })
      case 'keys': return published({ op: 'keys', keys: [...keys] })
      case 'name-publish': {
        const key = keys.find((item) => item.label === op.label)
        if (key === undefined) return failed('not-found')
        return published({ op: 'name-publish', name: key.name, cid: op.cid, sequence: 1, peers: 2 })
      }
    }
  }
  const announcer = createAnnouncer({
    verifier: {
      verifierIpfsPins: async (caller) => {
        events.push('pins')
        if (state.pinsFailure !== undefined) return { ok: false, failure: state.pinsFailure, reason: 'x' } as HostReplies['ipfs-pins']
        return { ok: true, pins: (state.pins[caller] ?? []).map((cid) => ({ cid })) } as HostReplies['ipfs-pins']
      },
      verifierIpfsPublish: async (caller, op) => {
        events.push(`node:${op.op}`)
        sent.push({ caller, op })
        return nodeReply(caller, op)
      }
    },
    check: async (_caller, _cid, _context: GateContext) => {
      events.push('check')
      if (state.verdict instanceof Error) throw state.verdict
      return state.verdict
    },
    ask: async (_sender, spec, signal, onLink) => {
      events.push('ask')
      asked.push(spec)
      state.onLink = onLink
      if (state.holdSheet !== undefined) await state.holdSheet
      if (signal.aborted) return { response: NOT_NOW, checkboxChecked: false }
      return { response: NOT_NOW, checkboxChecked: false, ...state.answer }
    },
    previews: options.previews === true
      ? async (ask) => {
        previewed.push(ask)
        return { ok: true }
      }
      : undefined,
    relaySet: () => state.relay,
    portOpens: () => state.portOpens,
    onYes: async () => {
      events.push('open-port')
      if (state.yesFails) throw new Error('no node')
    },
    ...(options.port !== undefined || options.mapping !== undefined ? { reach: { mapping: () => state.mapping, tunnel: () => state.tunnel, settled: () => state.settled, port: () => 51_234 } } : {}),
    sleep: async () => { state.settled = true },
    announcing: () => state.announcing,
    onChange: () => { changes.count += 1 },
    stats,
    retirementsOf: () => state.retirements,
    get askBeforeAnnounce () { return state.askBefore }
  })
  return { announcer, stats, events, sent, asked, lines, previewed, changes, state }
}

const callOf = (caller = SITE, signal: AbortSignal = new AbortController().signal): AnnounceCall => ({ caller, origin: caller.slice(5), sender: 7, ms: 60_000, signal })
const announces = (sent: Setup['sent']): number => sent.filter(({ op }) => op.op === 'provide' || op.op === 'name-publish').length

async function rejection (promise: Promise<unknown>): Promise<{ code?: string, message?: string }> {
  try {
    await promise
  } catch (error) {
    return error as { code?: string, message?: string }
  }
  throw new Error('expected the call to be refused')
}

describe('provide: the order of the checks', () => {
  it('checks the folder is the caller\'s, then scans, then asks the person, and only then announces', async () => {
    const { announcer, events } = setup()
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 3, bytes: 1200 })
    expect(events).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
  })

  it('refuses text that is no content id as invalid, before anything is asked of anyone, with or without a relay', async () => {
    for (const relay of [true, false]) {
      const { announcer, events } = setup({ relay })
      expect((await rejection(announcer.provide(callOf(), 'not a content id'))).code).toBe('invalid')
      expect(events).toEqual([])
    }
  })

  it('answers unavailable in words that name the relay when none is set, and reads, scans, asks and announces nothing', async () => {
    const { announcer, events, stats } = setup({ relay: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error.code).toBe('unavailable')
    expect(error.message).toBe(NO_WAY_WORDS)
    expect(error.message).toMatch(/relay/)
    expect(events).toEqual([])
    expect(stats.reading().announces).toMatchObject({ 'no-way': 1, ok: 0 })
  })

  it('answers unavailable in words of its own when the person switched announcing off, and reads, scans, asks and announces nothing', async () => {
    const { announcer, events, stats, sent } = setup({ announcing: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error.code).toBe('unavailable')
    expect(error.message).toBe(PAUSED_WORDS)
    expect(PAUSED_WORDS).not.toBe(NO_WAY_WORDS)
    expect(events).toEqual([])
    expect(sent).toEqual([])
    expect(stats.reading().announces).toMatchObject({ paused: 1, 'no-way': 0, ok: 0 })
  })

  it('says a relay is missing before it says announcing is switched off, since a relay is what the person must set first', async () => {
    const { announcer, stats } = setup({ relay: false, announcing: false })
    expect((await rejection(announcer.provide(callOf(), CID))).message).toBe(NO_WAY_WORDS)
    expect(stats.reading().announces).toMatchObject({ 'no-way': 1, paused: 0 })
  })

  it('refuses a folder the caller does not keep as invalid, and scans, asks and announces nothing; another site\'s folder is the same', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.provide(callOf(), OTHER))).code).toBe('invalid')
    expect((await rejection(announcer.provide(callOf('site:https://c.example'), CID))).code).toBe('invalid')
    expect(events).toEqual(['pins', 'pins'])
    expect(sent).toEqual([])
  })

  it('answers unavailable, not invalid, when the node cannot say what the caller keeps, and announces nothing', async () => {
    const { announcer, state, sent, events } = setup()
    state.pinsFailure = 'unavailable'
    expect((await rejection(announcer.provide(callOf(), CID))).code).toBe('unavailable')
    expect(events).toEqual(['pins'])
    expect(sent).toEqual([])
  })

  it('announces nothing when the check itself fails', async () => {
    const { announcer, state, sent, asked, stats } = setup()
    state.verdict = new Error('the scan broke')
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'unscanned', reason: 'unavailable' })
    expect(asked).toEqual([])
    expect(sent).toEqual([])
    expect(stats.reading().announces).toMatchObject({ unscanned: 1, ok: 0 })
  })

  it('announces nothing when the node refuses the announce, and tells the caller the node could not', async () => {
    const { announcer, state, sent } = setup()
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.provide(callOf(), CID))).code).toBe('unavailable')
    expect(sent.map(({ op }) => op.op)).toEqual(['provide'])
  })
})

describe('provide: the verdict reaches the caller as a value, and only ok announces', () => {
  const verdicts: Array<[string, PublishVerdict, unknown]> = [
    ['exclude', { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['private/key.txt', 'a'.repeat(2000)] }, { verdict: 'exclude', paths: ['private/key.txt'] }],
    ['ask-agent', { ok: false, answer: 'ask-agent', findings: [finding('secret'), finding('location'), finding('secret')] }, { verdict: 'ask-agent', kinds: ['secret', 'location'] }],
    ['dismissed', { ok: false, answer: 'dismissed', findings: [finding('image-metadata')] }, { verdict: 'dismissed' }],
    ['unscanned (invalid)', { ok: false, answer: 'unscanned', reason: 'invalid' }, { verdict: 'unscanned', reason: 'invalid' }],
    ['unscanned (not-kept)', { ok: false, answer: 'unscanned', reason: 'not-kept' }, { verdict: 'unscanned', reason: 'not-kept' }],
    ['unscanned (unavailable)', { ok: false, answer: 'unscanned', reason: 'unavailable' }, { verdict: 'unscanned', reason: 'unavailable' }],
    ['unscanned (cancelled)', { ok: false, answer: 'unscanned', reason: 'cancelled' }, { verdict: 'unscanned', reason: 'cancelled' }]
  ]

  it.each(verdicts)('%s: the caller is told and the person is not asked, nothing is announced and nothing is remembered', async (_name, verdict, expected) => {
    const { announcer, state, sent, asked, stats } = setup()
    state.verdict = verdict
    expect(await announcer.provide(callOf(), CID)).toEqual(expected)
    expect(asked).toEqual([])
    expect(sent).toEqual([])
    expect(announcer.yes.size).toBe(0)
    const reading = stats.reading()
    expect(reading.verdicts[verdict.ok ? 'ok' : verdict.answer]).toBe(1)
    expect(reading.announces.ok).toBe(0)
  })

  it('never lets an unscanned folder through, whatever else says yes: a remembered yes, a switched-off sheet', async () => {
    const { announcer, state, sent } = setup()
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    await announcer.unprovide(callOf(), CID)
    announcer.yes.remember(SITE, CID)
    state.askBefore = false
    state.verdict = { ok: false, answer: 'unscanned', reason: 'unavailable' }
    sent.length = 0
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'unscanned', reason: 'unavailable' })
    expect(announces(sent)).toBe(0)
  })

  it('tells the caller the folder was not announced, and not why, when the person said Not now or closed the sheet', async () => {
    for (const answer of [{ response: NOT_NOW, clicked: true as const }, { response: NOT_NOW }, { response: PUBLISH }]) {
      const { announcer, state, sent } = setup()
      state.answer = answer
      expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
      expect(sent).toEqual([])
      expect(announcer.yes.size).toBe(0)
    }
  })
})

describe('provide: the person\'s yes', () => {
  it('shows a sheet that names the page, the folder, where it will be reachable and that it cannot be taken back', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    const [spec] = asked
    expect(spec?.origin).toBe('https://a.example')
    expect(spec?.facts?.join('\n')).toContain(`${CID.slice(0, 8)}...${CID.slice(-6)}`)
    expect(spec?.facts?.join('\n')).not.toContain(CID)
    expect(spec?.facts?.join('\n')).toMatch(/Reachable: from this computer/)
    expect(`${spec?.message ?? ''} ${spec?.facts?.join(' ') ?? ''}`).toMatch(/cannot be taken back/)
    expect(spec?.buttons).toEqual(['Not now', 'Publish'])
    expect(spec?.cancelId).toBe(NOT_NOW)
    expect(spec?.guarded).toContain(PUBLISH)
  })

  it('keeps the yes for that caller and that folder: the same bytes are not asked about twice', async () => {
    const { announcer, asked, stats } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    expect(stats.reading().sheet).toMatchObject({ asked: 1, publish: 1, remembered: 1 })
  })

  it('asks again for a folder once a partition of the caller was retired, as a Delete of the site does, since the yes was for the site as it was', async () => {
    const { announcer, asked, state } = setup()
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    state.retirements = 1
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
  })

  it('asks again for another folder of the same caller and for the same folder of another caller', async () => {
    const { announcer, asked, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    await announcer.provide(callOf(), CID)
    await announcer.provide(callOf(), OTHER)
    await announcer.provide(callOf(OTHER_SITE), CID)
    expect(asked).toHaveLength(3)
  })

  it('does not keep a Not now: the next call asks again', async () => {
    const { announcer, asked, state } = setup()
    state.answer = { response: NOT_NOW, clicked: true }
    await announcer.provide(callOf(), CID)
    state.answer = { response: PUBLISH, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(2)
  })

  it('does not take Publish anyway on the scan sheet for the yes: the announce sheet follows it, and the node is asked only after the person publishes on it', async () => {
    const { announcer, state, asked, events, stats } = setup()
    state.verdict = PUBLISH_ANYWAY
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(events).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.title).toBe('Publish this site?')
    expect(announcer.yes.has(SITE, CID)).toBe(true)
    expect(stats.reading().sheet).toMatchObject({ asked: 1, publish: 1 })
    expect(stats.reading().sheet).not.toHaveProperty('given-by-scan')
  })

  it('announces nothing, and keeps no yes, when the person says Not now to the announce sheet after Publish anyway on the scan sheet', async () => {
    const { announcer, state, asked, sent, stats } = setup()
    state.verdict = PUBLISH_ANYWAY
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(asked).toHaveLength(1)
    expect(sent).toEqual([])
    expect(announcer.yes.has(SITE, CID)).toBe(false)
    expect(announcer.yes.size).toBe(0)
    expect(stats.reading().announces).toMatchObject({ declined: 1, ok: 0 })
    expect(stats.reading().sheet).toMatchObject({ asked: 1, 'not-now': 1, publish: 0 })
  })

  it('announces nothing when the announce sheet is closed without an answer after Publish anyway on the scan sheet', async () => {
    const { announcer, state, sent } = setup()
    state.verdict = PUBLISH_ANYWAY
    state.answer = { response: PUBLISH }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(sent).toEqual([])
  })

  it('asks no second time for a folder whose announce yes is kept, or while the sheet is switched off, though the scan was answered with Publish anyway', async () => {
    const kept = setup()
    kept.state.verdict = PUBLISH_ANYWAY
    kept.announcer.yes.remember(SITE, CID)
    expect(await kept.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(kept.asked).toEqual([])
    const off = setup()
    off.state.verdict = PUBLISH_ANYWAY
    off.state.askBefore = false
    expect(await off.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(off.asked).toEqual([])
  })

  it('asks no one while the sheet is switched off, and still runs the check first', async () => {
    const { announcer, state, asked, events } = setup()
    state.askBefore = false
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toEqual([])
    expect(events).toEqual(['pins', 'check', 'open-port', 'node:provide'])
  })

  it('shows one sheet when the same caller asks twice at once', async () => {
    const { announcer, state, asked } = setup()
    let release: () => void = () => {}
    state.holdSheet = new Promise<void>((resolve) => { release = resolve })
    const first = announcer.provide(callOf(), CID)
    const second = announcer.provide(callOf(), CID)
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect(await Promise.all([first, second])).toEqual([{ verdict: 'ok', blocks: 3, bytes: 1200 }, { verdict: 'ok', blocks: 3, bytes: 1200 }])
    expect(asked).toHaveLength(1)
  })

  it('announces nothing when the call ends while the sheet is up, and keeps no yes', async () => {
    const { announcer, state, sent, stats } = setup()
    const controller = new AbortController()
    let release: () => void = () => {}
    state.holdSheet = new Promise<void>((resolve) => { release = resolve })
    const running = rejection(announcer.provide(callOf(SITE, controller.signal), CID))
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    release()
    expect((await running).code).toBe('unavailable')
    expect(sent).toEqual([])
    expect(announcer.yes.size).toBe(0)
    expect(stats.reading().announces).toMatchObject({ stopped: 1, ok: 0 })
  })

  it('announces nothing when the call ended before the sheet was shown', async () => {
    const { announcer, asked, sent } = setup()
    const controller = new AbortController()
    controller.abort()
    expect((await rejection(announcer.provide(callOf(SITE, controller.signal), CID))).code).toBe('unavailable')
    expect(asked).toEqual([])
    expect(sent).toEqual([])
  })

  it('keeps the yes when the node fails after it, so a retry does not ask again', async () => {
    const { announcer, state, asked } = setup()
    state.nodeFailure = 'unavailable'
    await rejection(announcer.provide(callOf(), CID))
    state.nodeFailure = undefined
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(1)
  })

  it('gives the sheet a link that opens the sealed preview of that folder for that caller', async () => {
    const { announcer, asked, previewed, state, stats } = setup({ previews: true })
    state.holdSheet = Promise.resolve()
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.link).toMatch(/preview/i)
    state.onLink?.()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(previewed).toHaveLength(1)
    expect(previewed[0]).toMatchObject({ caller: SITE, cid: CID, origin: 'https://a.example', sender: 7 })
    expect(stats.reading().sheet.previewed).toBe(1)
  })

  it('draws no link when the browser has no previews', async () => {
    const { announcer, state } = setup()
    await announcer.provide(callOf(), CID)
    expect(state.onLink).toBeUndefined()
  })
})

describe('unprovide', () => {
  it('stops the announce, forgets the yes so announcing again is a new question, and says so', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    expect(await announcer.unprovide(callOf(), CID)).toBe(true)
    expect(announcer.yes.has(SITE, CID)).toBe(false)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
  })

  it('answers false for a folder that was not announced, which includes another site\'s announce', async () => {
    const { announcer } = setup()
    await announcer.provide(callOf(OTHER_SITE), CID)
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
  })

  it('refuses text that is no content id as invalid', async () => {
    const { announcer } = setup()
    expect((await rejection(announcer.unprovide(callOf(), 'nope'))).code).toBe('invalid')
  })

  it('needs no relay to stop announcing: the node answers for itself', async () => {
    const { announcer } = setup({ relay: false })
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
  })
})

describe('published', () => {
  it('lists what the caller keeps with where it is held, whether it is announced and the names that point at it', async () => {
    const { announcer, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }, { cid: OTHER, announced: null }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 2, published: 1 }]
    expect(await announcer.published(callOf())).toEqual({
      relay: 'set',
      reachable: true,
      reach: 'relay',
      sites: [
        { cid: CID, held: 'this-computer', announced: 'yes', names: [NAME], pin: { state: 'none' } },
        { cid: OTHER, held: 'this-computer', announced: 'pending', names: [], pin: { state: 'none' } }
      ]
    })
  })

  it('says a kept folder is not announced when it is not, and lists only the caller\'s own', async () => {
    const { announcer } = setup()
    expect(await announcer.published(callOf(OTHER_SITE))).toMatchObject({ sites: [{ cid: CID, announced: 'no' }, { cid: OTHER, announced: 'no' }] })
    expect(await announcer.published(callOf())).toMatchObject({ sites: [{ cid: CID, announced: 'no' }] })
  })

  it('says every folder is held here and announced nowhere while no relay is set, without asking the node about announcing', async () => {
    const { announcer, sent } = setup({ relay: false })
    expect(await announcer.published(callOf())).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid: CID, held: 'this-computer', announced: 'no', names: [], pin: { state: 'none' } }] })
    expect(sent).toEqual([])
  })

  it('says the same as with no relay while announcing is switched off: every folder is held here, announced nowhere, with the node not asked about announcing', async () => {
    const { announcer, sent, state } = setup({ announcing: false })
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: CID, sequence: 2, published: 1 }]
    expect(await announcer.published(callOf())).toEqual({ relay: 'none', reachable: false, reach: 'off', sites: [{ cid: CID, held: 'this-computer', announced: 'no', names: [], pin: { state: 'none' } }] })
    expect(sent).toEqual([])
  })

  it('answers unavailable when the node cannot say', async () => {
    const { announcer, state } = setup()
    state.pinsFailure = 'unavailable'
    expect((await rejection(announcer.published(callOf()))).code).toBe('unavailable')
  })
})

describe('addresses', () => {
  it('lists the ipns name of each key the caller made and the ipfs address of each folder it announced, and no one else\'s', async () => {
    const { announcer, state } = setup()
    state.pins[SITE] = [CID, OTHER]
    state.provided[SITE] = [{ cid: CID, announced: 1_700_000_000_000 }, { cid: OTHER, announced: null }]
    state.keys[SITE] = [{ label: 'site', name: NAME, cid: null, sequence: null, published: null }]
    state.keys[OTHER_SITE] = [{ label: 'other', name: 'k51qzi5uqu5dh1111111111111111111111111111111111111111111', cid: null, sequence: null, published: null }]
    expect(await announcer.addresses(callOf())).toEqual([`ipns://${NAME}`, `ipfs://${CID}`, `ipfs://${OTHER}`])
  })

  it('does not list a folder that is kept but not announced, and asks the node nothing about announcing while no relay is set', async () => {
    const { announcer, state, sent } = setup()
    state.pins[SITE] = [CID]
    expect(await announcer.addresses(callOf())).toEqual([`ipns://${NAME}`])
    const without = setup({ relay: false })
    expect(await without.announcer.addresses(callOf())).toEqual([`ipns://${NAME}`])
    expect(without.sent.map((item) => item.op.op)).toEqual(['keys'])
    expect(sent.map((item) => item.op.op)).toEqual(['keys', 'provided'])
  })

  it('answers unavailable when the node cannot say', async () => {
    const { announcer, state } = setup()
    state.nodeFailure = 'unavailable'
    expect((await rejection(announcer.addresses(callOf()))).code).toBe('unavailable')
  })
})

describe('keyCreate', () => {
  it('makes a key under the label and answers its name', async () => {
    const { announcer } = setup()
    expect(await announcer.keyCreate(callOf(), 'my-site.v2')).toEqual({ label: 'my-site.v2', name: NAME })
  })

  it('makes no key while announcing is switched off, in the words of that', async () => {
    const { announcer, sent, stats } = setup({ announcing: false })
    expect(await rejection(announcer.keyCreate(callOf(), 'site'))).toMatchObject({ code: 'unavailable', message: PAUSED_WORDS })
    expect(sent).toEqual([])
    expect(stats.reading().keys).toMatchObject({ paused: 1, made: 0 })
  })

  it('refuses a label that is none as invalid, before anything is sent, and says a relay is needed when none is set', async () => {
    const { announcer, sent } = setup()
    for (const label of ['', 'a b', 'x'.repeat(65), '../up']) expect((await rejection(announcer.keyCreate(callOf(), label))).code).toBe('invalid')
    expect(sent).toEqual([])
    const without = setup({ relay: false })
    const error = await rejection(without.announcer.keyCreate(callOf(), 'site'))
    expect(error).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
    expect(without.sent).toEqual([])
  })
})

describe('namePublish: the same order of checks, and only for the caller\'s own key and folder', () => {
  it('refuses a key the caller did not make as invalid, and scans, asks and names nothing', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.namePublish(callOf(OTHER_SITE), 'site', CID))).code).toBe('invalid')
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
    expect(sent.map(({ op }) => op.op)).toEqual(['keys'])
  })

  it('refuses a folder the caller does not keep as invalid, and scans, asks and names nothing', async () => {
    const { announcer, events, sent } = setup()
    expect((await rejection(announcer.namePublish(callOf(), 'site', OTHER))).code).toBe('invalid')
    expect(events).not.toContain('check')
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('refuses a malformed label and content id as invalid, before anything is asked of anyone, with or without a relay', async () => {
    for (const relay of [true, false]) {
      const { announcer, events } = setup({ relay })
      expect((await rejection(announcer.namePublish(callOf(), 'a b', CID))).code).toBe('invalid')
      expect((await rejection(announcer.namePublish(callOf(), 'site', 'nope'))).code).toBe('invalid')
      expect(events).toEqual([])
    }
  })

  it('answers unavailable in words that name the relay when none is set, and names nothing', async () => {
    const { announcer, sent } = setup({ relay: false })
    expect(await rejection(announcer.namePublish(callOf(), 'site', CID))).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
    expect(sent).toEqual([])
  })

  it('names nothing while announcing is switched off, in the words of that', async () => {
    const { announcer, sent, stats } = setup({ announcing: false })
    expect(await rejection(announcer.namePublish(callOf(), 'site', CID))).toMatchObject({ code: 'unavailable', message: PAUSED_WORDS })
    expect(sent).toEqual([])
    expect(stats.reading().names).toMatchObject({ paused: 1, ok: 0 })
  })

  it('scans and asks first when the folder is not announced yet, then names it', async () => {
    const { announcer, events } = setup()
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'ok', name: NAME, sequence: 1, peers: 2 })
    expect(events).toEqual(['node:keys', 'pins', 'node:provided', 'check', 'ask', 'open-port', 'node:name-publish'])
  })

  it('asks the announce sheet before naming a folder after Publish anyway on the scan sheet, and names nothing on Not now', async () => {
    const named = setup()
    named.state.verdict = PUBLISH_ANYWAY
    expect(await named.announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(named.events).toEqual(['node:keys', 'pins', 'node:provided', 'check', 'ask', 'open-port', 'node:name-publish'])
    const declined = setup()
    declined.state.verdict = PUBLISH_ANYWAY
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'declined' })
    expect(declined.sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('names a folder that is already announced without scanning or asking again', async () => {
    const { announcer, events } = setup()
    await announcer.provide(callOf(), CID)
    events.length = 0
    expect(await announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(events).not.toContain('check')
    expect(events).not.toContain('ask')
  })

  it('asks again to name a folder whose announce was withdrawn, since the yes went with it', async () => {
    const { announcer, asked } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.unprovide(callOf(), CID)
    await announcer.namePublish(callOf(), 'site', CID)
    expect(asked).toHaveLength(2)
  })

  it.each(cases())('%s: names nothing and tells the caller the verdict', async (_name, verdict, expected) => {
    const { announcer, state, sent } = setup()
    state.verdict = verdict
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual(expected)
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })

  it('names nothing when the person says Not now', async () => {
    const { announcer, state, sent } = setup()
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.namePublish(callOf(), 'site', CID)).toEqual({ verdict: 'declined' })
    expect(sent.some(({ op }) => op.op === 'name-publish')).toBe(false)
  })
})

function cases (): Array<[string, PublishVerdict, unknown]> {
  return [
    ['exclude', { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['a.txt'] }, { verdict: 'exclude', paths: ['a.txt'] }],
    ['ask-agent', { ok: false, answer: 'ask-agent', findings: [finding('location')] }, { verdict: 'ask-agent', kinds: ['location'] }],
    ['dismissed', { ok: false, answer: 'dismissed', findings: [finding('secret')] }, { verdict: 'dismissed' }],
    ['unscanned', { ok: false, answer: 'unscanned', reason: 'unavailable' }, { verdict: 'unscanned', reason: 'unavailable' }]
  ]
}

describe('what the report may hold', () => {
  it('counts every outcome and puts no content id, key, name or label in a count, a log line or the reading', async () => {
    const { announcer, state, stats, lines } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.keyCreate(callOf(), 'secret-label')
    await announcer.namePublish(callOf(), 'site', CID)
    await announcer.published(callOf())
    await announcer.unprovide(callOf(), CID)
    state.verdict = { ok: false, answer: 'dismissed', findings: [] }
    await announcer.provide(callOf(OTHER_SITE), OTHER)
    const reading = stats.reading()
    expect(reading.relaySet).toBe(true)
    expect(reading.announces).toMatchObject({ ok: 1, dismissed: 1 })
    expect(reading.keys).toMatchObject({ made: 1 })
    expect(reading.names).toMatchObject({ ok: 1 })
    expect(reading.lists).toMatchObject({ listed: 1 })
    expect(reading.withdrawals).toMatchObject({ withdrawn: 1 })
    const everything = JSON.stringify(reading) + lines.join('\n')
    for (const secret of [CID, OTHER, NAME, 'secret-label', 'a.example', 'b.example', 'site:']) expect(everything).not.toContain(secret)
  })

  it('states whether a relay is set as of the reading, never its address', () => {
    const { stats, state } = setup({ relay: false })
    expect(stats.reading().relaySet).toBe(false)
    state.relay = true
    expect(stats.reading().relaySet).toBe(true)
  })
})

describe('saying that what the node keeps may have changed', () => {
  it('says so after an announce, a withdrawal, a key made and a name published, once each', async () => {
    const { announcer, changes } = setup()
    await announcer.provide(callOf(), CID)
    expect(changes.count).toBe(1)
    await announcer.keyCreate(callOf(), 'site2')
    expect(changes.count).toBe(2)
    await announcer.namePublish(callOf(), 'site', CID)
    expect(changes.count).toBe(3)
    await announcer.unprovide(callOf(), CID)
    expect(changes.count).toBe(4)
  })

  it('says nothing for a call that changed nothing: a refusal, a Not now, a verdict that stops it, a folder not announced, a node that failed or a listing', async () => {
    const { announcer, changes, state } = setup()
    await rejection(announcer.provide(callOf(), 'nope'))
    await rejection(announcer.provide(callOf(), OTHER))
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    state.answer = { response: PUBLISH, clicked: true }
    state.verdict = { ok: false, answer: 'dismissed', findings: [] }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'dismissed' })
    expect(await announcer.unprovide(callOf(), CID)).toBe(false)
    await announcer.published(callOf())
    state.nodeFailure = 'unavailable'
    await rejection(announcer.keyCreate(callOf(), 'site3'))
    expect(changes.count).toBe(0)
  })

  it('says nothing while announcing is switched off', async () => {
    const { announcer, changes } = setup({ announcing: false })
    await rejection(announcer.provide(callOf(), CID))
    await rejection(announcer.keyCreate(callOf(), 'site'))
    await rejection(announcer.namePublish(callOf(), 'site', CID))
    expect(changes.count).toBe(0)
  })

  it('does not fail a call because the one told of the change throws', async () => {
    const failing = createAnnouncer({
      verifier: { verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as HostReplies['ipfs-pins'], verifierIpfsPublish: async () => ({ ok: true, published: { op: 'provide', cid: CID, blocks: 1, bytes: 1 } }) },
      check: async () => CLEAN,
      ask: async () => ({ response: PUBLISH, clicked: true, checkboxChecked: false }),
      relaySet: () => true,
      onChange: () => { throw new Error('nobody home') },
      stats: new AnnounceStats(() => {}, () => true)
    })
    expect(await failing.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
  })
})

describe('the router\'s port as the way visitors reach this computer', () => {
  it('announces with only the port switch on and no relay named, and opens the port after the yes and before the node announces', async () => {
    const { announcer, events } = setup({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 3, bytes: 1200 })
    expect(events.slice(0, 5)).toEqual(['pins', 'check', 'ask', 'open-port', 'node:provide'])
  })

  it('is unavailable, in words that name both ways, with neither a relay nor the port switch', async () => {
    const { announcer, events } = setup({ relay: false, port: false })
    const error = await rejection(announcer.provide(callOf(), CID))
    expect(error).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
    expect(NO_WAY_WORDS).toMatch(/Open a port/)
    expect(NO_WAY_WORDS).toMatch(/relay/)
    expect(events).toEqual([])
  })

  it('counts no port as a way when the browser was given no switch for it', async () => {
    const made = setup({ relay: false })
    const bare = createAnnouncer({ verifier: { verifierIpfsPins: async () => { throw new Error('unused') }, verifierIpfsPublish: async () => { throw new Error('unused') } }, check: async () => CLEAN, ask: async () => ({ response: NOT_NOW, checkboxChecked: false }), relaySet: () => false, stats: made.stats })
    expect(await rejection(bare.provide(callOf(), CID))).toMatchObject({ code: 'unavailable', message: NO_WAY_WORDS })
  })

  it('opens no port for a person who said Not now, for a folder the check holds back, or for one the site does not keep', async () => {
    const declined = setup({ port: true })
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(declined.events).not.toContain('open-port')
    const held = setup({ port: true })
    held.state.verdict = { ok: false, answer: 'exclude', findings: [finding('secret')], exclude: ['a.txt'] }
    await held.announcer.provide(callOf(), CID)
    expect(held.events).not.toContain('open-port')
    const strange = setup({ port: true })
    await rejection(strange.announcer.provide(callOf(), OTHER))
    expect(strange.events).not.toContain('open-port')
  })

  it('opens no port when the call ends while the sheet is up', async () => {
    const { announcer, events, state } = setup({ port: true })
    const controller = new AbortController()
    state.holdSheet = Promise.resolve().then(() => { controller.abort() })
    await rejection(announcer.provide(callOf(SITE, controller.signal), CID))
    expect(events).not.toContain('open-port')
  })

  it('goes on to announce when opening the port fails: the node is asked and the call is not failed by it', async () => {
    const { announcer, state, events } = setup({ port: true })
    state.yesFails = true
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(events).toContain('node:provide')
  })

  it('opens the port for a name published for a folder not announced yet, and for no name of a folder already announced', async () => {
    const first = setup({ port: true })
    expect(await first.announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(first.events).toContain('open-port')
    const announced = setup({ port: true })
    announced.state.provided[SITE] = [{ cid: CID, announced: 1 }]
    await announced.announcer.namePublish(callOf(), 'site', CID)
    expect(announced.events).not.toContain('open-port')
  })

  it('tells the person on the sheet that visitors and the network see this computer\'s address, and how the folder is reached', async () => {
    const { announcer, asked } = setup({ relay: false, port: true })
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.detail).toContain("this computer's public internet address")
    expect(asked[0]?.detail).toMatch(/relay you name/)
    expect(asked[0]?.facts?.join('\n')).toContain('directly once your router opens a port for it')
  })

  it('tells the sheet the relay alone when no port is opened', async () => {
    const { announcer, asked } = setup({ port: false })
    await announcer.provide(callOf(), CID)
    expect(asked[0]?.facts?.join('\n')).toContain('through the relay you set')
    expect(asked[0]?.facts?.join('\n')).not.toContain('router opens a port')
  })
})

describe('published: who can open the sites', () => {
  const reachOf = async (options: Parameters<typeof setup>[0], change: (state: Setup['state']) => void = () => {}): Promise<Record<string, unknown>> => {
    const made = setup(options)
    change(made.state)
    return await made.announcer.published(callOf()) as unknown as Record<string, unknown>
  }

  it('says direct when peers reach the computer and no relay is named', async () => {
    expect(await reachOf({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })).toMatchObject({ relay: 'none', reachable: true, reach: 'direct' })
  })

  it('says relay when peers reach it only through the relay the person named', async () => {
    expect(await reachOf({ relay: true, port: true, mapping: { state: 'none' } })).toMatchObject({ relay: 'set', reachable: true, reach: 'relay' })
  })

  it('says direct when a port is mapped, whichever path the check took, because the address is exposed', async () => {
    expect(await reachOf({ relay: true, port: true, mapping: { state: 'mapped', port: 51_234 } })).toMatchObject({ reach: 'direct' })
  })

  it.each([
    [{ state: 'none' } as MappingState, 'no-port-mapping'],
    [{ state: 'not-public' } as MappingState, 'router-not-public'],
    [{ state: 'mapped', port: 51_234 } as MappingState, 'blocked']
  ])('says unreachable, with the reason, when peers cannot reach it and the router said %j', async (mapping, reason) => {
    expect(await reachOf({ relay: false, port: true, mapping }, (state) => { state.reachable = false })).toEqual({ relay: 'none', reachable: false, reach: 'unreachable', reason, sites: expect.any(Array) as unknown })
  })

  it('says checking until the node has run long enough, and never a reason before', async () => {
    const answer = await reachOf({ relay: false, port: true, mapping: { state: 'searching' } }, (state) => { state.reachable = false; state.settled = false })
    expect(answer).toMatchObject({ reach: 'checking' })
    expect(answer).not.toHaveProperty('reason')
  })

  it('says tunnel for a node that follows the tunnel with no relay, without waiting', async () => {
    expect(await reachOf({ relay: false, port: true, mapping: { state: 'off' } }, (state) => { state.reachable = false; state.settled = false; state.tunnel = true })).toMatchObject({ reach: 'unreachable', reason: 'tunnel' })
  })

  it('says off, with no reason, while announcing is switched off', async () => {
    const answer = await reachOf({ announcing: false, port: true })
    expect(answer).toMatchObject({ reach: 'off', relay: 'none' })
    expect(answer).not.toHaveProperty('reason')
  })

  it('says unreachable at once, never checking, when there is no way at all and nothing was asked of the router', async () => {
    expect(await reachOf({ relay: false, port: false }, (state) => { state.settled = false })).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
  })

  it('writes the reach it found for the report, by fixed words', async () => {
    const made = setup({ relay: false, port: true, mapping: { state: 'none' } })
    made.state.reachable = false
    await made.announcer.published(callOf())
    expect(made.stats.reading().reach).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(made.lines).toContain('[ipfs-announce] reach: unreachable (no-port-mapping)')
  })
})

describe('telling the person that visitors cannot open the site', () => {
  const settle = async (): Promise<void> => { await vi.waitFor(() => { /* the watch runs outside the call */ }, { timeout: 50 }); await new Promise((resolve) => setTimeout(resolve, 20)) }

  it('shows one sheet with the reason and the options once the node has settled and visitors still cannot reach it', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    await announcer.provide(callOf(), CID)
    await settle()
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
    expect(asked[1]?.kind).toBe('notice')
    expect(asked[1]?.message).toContain('Your router does not offer automatic port opening')
    expect(asked[1]?.detail).toContain('Forward TCP port 51234 to this computer')
  })

  it('tells each reason once in a run, however many sites are announced', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    state.pins[SITE] = [CID, OTHER]
    await announcer.provide(callOf(), CID)
    await settle()
    await announcer.provide(callOf(), OTHER)
    await settle()
    expect(asked.filter((spec) => spec.title === 'Visitors cannot open this site now')).toHaveLength(1)
  })

  it('shows nothing when peers can reach the computer', async () => {
    const { announcer, asked } = setup({ relay: false, port: true, mapping: { state: 'mapped', port: 51_234 } })
    await announcer.provide(callOf(), CID)
    await settle()
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?'])
  })

  it('waits for the node to settle before it says anything', async () => {
    const { announcer, asked, state } = setup({ relay: false, port: true, mapping: { state: 'none' } })
    state.reachable = false
    state.settled = false
    await announcer.provide(callOf(), CID)
    await settle()
    // The stand-in sleep settles the node: the sheet is shown after a wait, not before it.
    expect(asked.map((spec) => spec.title)).toEqual(['Publish this site?', 'Visitors cannot open this site now'])
  })

  it('answers the announce itself before the sheet about visitors, which is shown afterwards', async () => {
    const made = setup({ relay: false, port: true, mapping: { state: 'none' } })
    made.state.reachable = false
    expect(await made.announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
  })
})
