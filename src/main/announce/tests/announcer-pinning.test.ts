import { describe, expect, it, vi } from 'vitest'
import type { IpfsProvided, IpfsPageOp, IpfsPublished } from '../../../protocols/verifier-host/keep-protocol.js'
import type { CodeFailure, HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { PinReading } from '../../pinning/pinning-service.js'
import type { KeepOutcome, ReleaseOutcome } from '../../pinning/pinning-stats.js'
import type { PublishVerdict } from '../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createAnnouncer } from '../announcer.js'
import type { AnnounceCall, Announcer } from '../announcer.js'
import { UNREADABLE_WORDS } from '../pin-after-announce.js'
import type { PinningSide } from '../pin-after-announce.js'
import { AnnounceStats } from '../stats.js'
import { NOT_NOW, PUBLISH } from '../yes-sheet.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const SITE = 'site:https://a.example'
const HOST = 'pins.example.org'
const ORIGIN = '/ip4/203.0.113.7/tcp/4001/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja/p2p-circuit/p2p/12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'
const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }

interface Setup {
  readonly announcer: Announcer
  readonly asked: QuestionSpec[]
  readonly sent: IpfsPageOp[]
  readonly kept: Array<{ cid: string, origins: readonly string[] }>
  readonly released: string[]
  /** Who each release was asked for. */
  readonly releasedFor: Array<{ readonly caller: string, readonly origin: string | undefined, readonly sender: number | undefined }>
  readonly state: {
    host: string | undefined
    nameFails: boolean
    verdict: PublishVerdict
    answer: Partial<QuestionResult>
    announced: IpfsProvided[]
    /** The addresses the node says a folder it announced can be fetched from. */
    origins: string[]
    pins: string[]
    nodeFailure: CodeFailure | undefined
    keepOutcome: KeepOutcome
    releaseOutcome: ReleaseOutcome
    readings: Map<string, PinReading>
    /** The folders the service was asked about, one entry for each ask. */
    statesAsked: string[][]
    statesFail: boolean
    asked: number
    /** Runs while the sheet is up. */
    whileAsking: (() => void) | undefined
  }
}

/** `null` for a person with no pinning service set. */
function setup (host: string | null = HOST): Setup {
  const asked: QuestionSpec[] = []
  const sent: IpfsPageOp[] = []
  const kept: Setup['kept'] = []
  const released: string[] = []
  const releasedFor: Setup['releasedFor'] = []
  const state: Setup['state'] = { host: host ?? undefined, nameFails: false, verdict: CLEAN, answer: { response: PUBLISH, clicked: true }, announced: [], origins: [ORIGIN], pins: [CID, OTHER], nodeFailure: undefined, keepOutcome: 'asked', releaseOutcome: 'released', readings: new Map(), statesAsked: [], statesFail: false, asked: 0, whileAsking: undefined }
  const stats = new AnnounceStats(() => {}, () => true)
  const pinning: PinningSide = {
    name: async () => {
      if (state.nameFails) throw new Error('the vault is locked')
      return state.host
    },
    keep: async (cid, origins) => {
      kept.push({ cid, origins })
      return state.keepOutcome
    },
    release: async (cid, who) => {
      released.push(cid)
      releasedFor.push(who)
      return state.releaseOutcome
    },
    states: async (cids) => {
      state.statesAsked.push([...cids])
      if (state.statesFail) throw new Error('the service did not answer')
      return new Map(cids.map((cid): [string, PinReading] => [cid, state.readings.get(cid) ?? { state: 'none' }]))
    }
  }
  const nodeReply = (op: IpfsPageOp): HostReplies['ipfs-publish'] => {
    const failed = (failure: CodeFailure): HostReplies['ipfs-publish'] => ({ ok: false, failure, reason: 'x' }) as HostReplies['ipfs-publish']
    if (state.nodeFailure !== undefined) return failed(state.nodeFailure)
    const published = (answer: IpfsPublished): HostReplies['ipfs-publish'] => ({ ok: true, published: answer })
    switch (op.op) {
      case 'provide':
        if (!state.announced.some((item) => item.cid === op.cid)) state.announced.push({ cid: op.cid, announced: null, ...(state.origins.length > 0 && { origins: state.origins }) })
        return published({ op: 'provide', cid: op.cid, blocks: 3, bytes: 1200 })
      case 'unprovide': {
        const index = state.announced.findIndex((item) => item.cid === op.cid)
        if (index === -1) return failed('not-found')
        state.announced.splice(index, 1)
        return published({ op: 'unprovide', cid: op.cid })
      }
      case 'provided': return published({ op: 'provided', provided: [...state.announced], reachable: true })
      case 'keys': return published({ op: 'keys', keys: [{ label: 'site', name: NAME, cid: null, sequence: null, published: null }] })
      case 'name-publish': return published({ op: 'name-publish', name: NAME, cid: op.cid, sequence: 1, peers: 2 })
      default: return failed('refused')
    }
  }
  const announcer = createAnnouncer({
    verifier: {
      verifierIpfsPins: async () => ({ ok: true, pins: state.pins.map((cid) => ({ cid })) }) as HostReplies['ipfs-pins'],
      verifierIpfsPublish: async (_caller, op) => {
        sent.push(op)
        return nodeReply(op)
      }
    },
    check: async () => state.verdict,
    ask: async (_sender, spec) => {
      asked.push(spec)
      state.asked += 1
      state.whileAsking?.()
      return { response: NOT_NOW, checkboxChecked: false, ...state.answer }
    },
    relaySet: () => true,
    stats,
    pinning
  })
  return { announcer, asked, sent, kept, released, releasedFor, state }
}

const callOf = (): AnnounceCall => ({ caller: SITE, origin: SITE.slice(5), sender: 7, ms: 60_000, signal: new AbortController().signal })
const text = (spec: QuestionSpec): string => JSON.stringify(spec)

describe('provide: the pinning service is asked after the announce, and named before it', () => {
  it('names the service on the sheet, announces, and then asks the service to keep the folder with the addresses the node gave', async () => {
    const { announcer, asked, kept, sent } = setup()
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 3, bytes: 1200 })
    expect(text(asked[0] as QuestionSpec)).toContain(HOST)
    expect(text(asked[0] as QuestionSpec)).toContain('you pay it')
    await vi.waitFor(() => { expect(kept).toEqual([{ cid: CID, origins: [ORIGIN] }]) })
    expect(sent.map((op) => op.op)).toEqual(['provide', 'provided'])
  })

  it('asks nothing of the service, and the sheet names none, when no service is set', async () => {
    const { announcer, asked, kept, state } = setup(null)
    await announcer.provide(callOf(), CID)
    expect(text(asked[0] as QuestionSpec)).not.toContain('pinning service')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(kept).toEqual([])
    expect(state.asked).toBe(1)
  })

  it('asks nothing of the service for a folder the person said Not now to, for a folder the check stopped, or for an announce the node refused', async () => {
    const declined = setup()
    declined.state.answer = { response: NOT_NOW, clicked: true }
    expect(await declined.announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    const stopped = setup()
    stopped.state.verdict = { ok: false, answer: 'dismissed', findings: [] }
    expect(await stopped.announcer.provide(callOf(), CID)).toEqual({ verdict: 'dismissed' })
    const refused = setup()
    refused.state.nodeFailure = 'unavailable'
    await expect(refused.announcer.provide(callOf(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    for (const run of [declined, stopped, refused]) expect(run.kept).toEqual([])
  })

  it('does not ask a folder it does not keep, whatever the service', async () => {
    const { announcer, kept, asked } = setup()
    await expect(announcer.provide(callOf(), 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq')).rejects.toMatchObject({ code: 'invalid' })
    expect(asked).toEqual([])
    expect(kept).toEqual([])
  })

  it('still announces when the service cannot be read, with a sheet that names none and no copy asked', async () => {
    const { announcer, asked, kept, state } = setup()
    state.nameFails = true
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(text(asked[0] as QuestionSpec)).not.toContain(HOST)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(kept).toEqual([])
  })

  it('asks nothing when the service set after the sheet is not the one the sheet named', async () => {
    const { announcer, state, kept } = setup()
    state.whileAsking = () => { state.host = 'another.example.org' }
    await announcer.provide(callOf(), CID)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(kept).toEqual([])
  })

  it('asks the service without addresses when the node gives none', async () => {
    const { announcer, state, kept } = setup()
    state.origins = []
    await announcer.provide(callOf(), CID)
    await vi.waitFor(() => { expect(kept).toEqual([{ cid: CID, origins: [] }]) })
  })

  it('answers the page before the service has answered', async () => {
    const never = new Promise<never>(() => {})
    const held = createAnnouncer({
      verifier: {
        verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as HostReplies['ipfs-pins'],
        verifierIpfsPublish: async (_caller, op) => ({ ok: true, published: op.op === 'provide' ? { op: 'provide', cid: CID, blocks: 1, bytes: 1 } : { op: 'provided', provided: [], reachable: true } }) as HostReplies['ipfs-publish']
      },
      check: async () => CLEAN,
      ask: async () => ({ response: PUBLISH, checkboxChecked: false, clicked: true }),
      relaySet: () => true,
      stats: new AnnounceStats(() => {}, () => true),
      pinning: { name: async () => HOST, keep: async () => await never, release: async () => 'released', states: async () => new Map() }
    })
    expect(await held.provide(callOf(), CID)).toEqual({ verdict: 'ok', blocks: 1, bytes: 1 })
  })
})

describe('the yes to a sheet and the service it named', () => {
  it('asks again, naming the service, when the yes was given on a sheet that named none', async () => {
    const { announcer, asked, state, kept } = setup(null)
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    state.host = HOST
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(2)
    expect(text(asked[1] as QuestionSpec)).toContain(HOST)
    await vi.waitFor(() => { expect(kept).toHaveLength(1) })
  })

  it('does not ask a second time for a yes given on the sheet that named the service, and a service that holds the folder is asked and says so', async () => {
    const { announcer, asked, kept, state } = setup()
    await announcer.provide(callOf(), CID)
    state.keepOutcome = 'already-held'
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
    await vi.waitFor(() => { expect(kept).toHaveLength(2) })
  })

  it('covers announcing with no service set when the yes was given on the sheet that named one', async () => {
    const { announcer, asked, state } = setup()
    await announcer.provide(callOf(), CID)
    state.host = undefined
    await announcer.provide(callOf(), CID)
    expect(asked).toHaveLength(1)
  })

  it('asks the sheet that names the service even after Publish anyway on the check\'s sheet, and announces nothing when the person says Not now to it', async () => {
    const { announcer, asked, state, sent } = setup()
    state.verdict = { ok: true, via: 'answered', warnings: [] }
    state.answer = { response: NOT_NOW, clicked: true }
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(text(asked[0] as QuestionSpec)).toContain(HOST)
    expect(sent).toEqual([])
  })

  it('asks the sheet, naming no service, after Publish anyway when none is set, and announces only after the person publishes on it', async () => {
    const { announcer, asked, state, sent } = setup(null)
    state.verdict = { ok: true, via: 'answered', warnings: [] }
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    expect(asked).toHaveLength(1)
    expect(text(asked[0] as QuestionSpec)).not.toContain('pinning service')
    expect(sent.map((op) => op.op)).toEqual(['provide'])
    state.answer = { response: NOT_NOW, clicked: true }
    await announcer.unprovide(callOf(), CID)
    expect(await announcer.provide(callOf(), CID)).toEqual({ verdict: 'declined' })
    expect(sent.filter((op) => op.op === 'provide')).toHaveLength(1)
  })

  it('asks the person once for two calls at the same time, and for one service', async () => {
    const { announcer, asked } = setup()
    await Promise.all([announcer.provide(callOf(), CID), announcer.provide(callOf(), CID)])
    expect(asked).toHaveLength(1)
  })
})

describe('naming a folder does not ask the service', () => {
  it('asks nothing of the service when a name is published, and promises no copy on its sheet', async () => {
    const { announcer, asked, kept } = setup()
    expect(await announcer.namePublish(callOf(), 'site', CID)).toMatchObject({ verdict: 'ok' })
    expect(text(asked[0] as QuestionSpec)).not.toContain('pinning service')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(kept).toEqual([])
  })
})

describe('unprovide: the service lets go of what this computer stopped announcing', () => {
  it('asks the service to let the folder go once the node confirmed it was announced', async () => {
    const { announcer, released } = setup()
    await announcer.provide(callOf(), CID)
    expect(await announcer.unprovide(callOf(), CID)).toBe(true)
    await vi.waitFor(() => { expect(released).toEqual([CID]) })
  })

  it('asks the service in the name of the caller, its origin and its tab, so a folder another caller still keeps can be spared', async () => {
    const { announcer, releasedFor } = setup()
    await announcer.provide(callOf(), CID)
    await announcer.unprovide(callOf(), CID)
    await vi.waitFor(() => { expect(releasedFor).toHaveLength(1) })
    expect(releasedFor[0]).toMatchObject({ caller: SITE, origin: SITE.slice(5), sender: 7 })
  })

  it('asks the service nothing for a folder that was not announced, or a content id the caller never kept', async () => {
    const { announcer, released } = setup()
    expect(await announcer.unprovide(callOf(), OTHER)).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(released).toEqual([])
  })

  it('stops announcing even when the service cannot be asked', async () => {
    const { announcer, released, state: run } = setup()
    await announcer.provide(callOf(), CID)
    run.releaseOutcome = 'token'
    expect(await announcer.unprovide(callOf(), CID)).toBe(true)
    await vi.waitFor(() => { expect(released).toEqual([CID]) })
  })
})

/** The node's record that this caller announced these folders. */
const announcedBy = (run: Setup['state'], ...cids: string[]): void => { run.announced.push(...cids.map((cid): IpfsProvided => ({ cid, announced: 1_700_000_000_000 }))) }

describe('published: what the service holds of each folder', () => {
  it('says none for every folder when no service is set, and never reads the service', async () => {
    const { announcer, state: run } = setup(null)
    announcedBy(run, CID, OTHER)
    run.readings.set(CID, { state: 'pinned' })
    const list = await announcer.published(callOf())
    expect(list.sites.map((site) => site.pin)).toEqual([{ state: 'none' }, { state: 'none' }])
  })

  it('carries the state the service holds for each folder, and the reason in words', async () => {
    const { announcer, state: run } = setup()
    announcedBy(run, CID, OTHER)
    run.readings.set(CID, { state: 'pinned' })
    run.readings.set(OTHER, { state: 'failed', reason: 'the service says the account has no funds left' })
    const list = await announcer.published(callOf())
    expect(list.sites).toEqual([
      expect.objectContaining({ cid: CID, pin: { state: 'pinned' } }),
      expect.objectContaining({ cid: OTHER, pin: { state: 'failed', reason: 'the service says the account has no funds left' } })
    ])
  })

  it('says unknown, in words, when the service could not be read, and the list still comes', async () => {
    const { announcer, state: run } = setup()
    announcedBy(run, CID, OTHER)
    run.statesFail = true
    const list = await announcer.published(callOf())
    expect(list.sites.map((site) => site.pin)).toEqual([{ state: 'unknown', reason: UNREADABLE_WORDS }, { state: 'unknown', reason: UNREADABLE_WORDS }])
  })

  it('never tells the page which service holds it, or anything of how to reach it', async () => {
    const { announcer, state: run } = setup()
    announcedBy(run, CID)
    run.readings.set(CID, { state: 'queued' })
    const list = await announcer.published(callOf())
    expect(JSON.stringify(list)).not.toContain(HOST)
  })

  it('asks the service only about the folders this caller announced, and reads none for one it keeps but never announced, even when the service holds it', async () => {
    const { announcer, state: run } = setup()
    announcedBy(run, CID)
    run.readings.set(CID, { state: 'pinned' })
    run.readings.set(OTHER, { state: 'pinned' })
    const list = await announcer.published(callOf())
    expect(list.sites).toEqual([
      expect.objectContaining({ cid: CID, announced: 'yes', pin: { state: 'pinned' } }),
      expect.objectContaining({ cid: OTHER, announced: 'no', pin: { state: 'none' } })
    ])
    expect(run.statesAsked).toEqual([[CID]])
  })

  it('asks the service nothing when the caller kept folders and announced none', async () => {
    const { announcer, state: run } = setup()
    run.readings.set(CID, { state: 'pinned' })
    run.readings.set(OTHER, { state: 'pinned' })
    const list = await announcer.published(callOf())
    expect(list.sites.map((site) => site.pin)).toEqual([{ state: 'none' }, { state: 'none' }])
    expect(run.statesAsked).toEqual([])
  })

  it('reads a folder after it was announced, and none again once the caller stopped announcing it', async () => {
    const { announcer, state: run } = setup()
    announcedBy(run, CID)
    run.readings.set(CID, { state: 'pinned' })
    expect((await announcer.published(callOf())).sites[0]?.pin).toEqual({ state: 'pinned' })
    expect(await announcer.unprovide(callOf(), CID)).toBe(true)
    expect((await announcer.published(callOf())).sites[0]?.pin).toEqual({ state: 'none' })
  })
})
