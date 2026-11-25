// What the announcer's tests share: the folders and sites they name, the verdicts the check can give, and a rig that stands in for the node, the check, the sheet and the
// pinning service, and records everything that happened to them in order.

import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import type { MappingState, PunchFailure, PunchState } from '../../../protocols/ipfs-node/reach.js'
import type { IpfsKept, IpfsKey, IpfsProvided, IpfsPageOp, IpfsPublished } from '../../../protocols/verifier-host/keep-protocol.js'
import { lacksWords } from '../../../protocols/verifier-host/keep-words.js'
import type { CodeFailure, HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { PreviewAsk } from '../../preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createAnnouncer } from '../announcer.js'
import type { AnnounceCall, Announcer } from '../announcer.js'
import { AnnounceStats } from '../stats.js'
import { NOT_NOW, PUBLISH } from '../yes-sheet.js'

export const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
export const OTHER = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
export const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
export const PEER = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
export const SITE = 'site:https://a.example'
export const OTHER_SITE = 'site:https://b.example'

export const CLEAN: PublishVerdict = { ok: true, via: 'clean', warnings: [] }
export const PUBLISH_ANYWAY: PublishVerdict = { ok: true, via: 'answered', warnings: [] }
export const finding = (kind: 'secret' | 'location' | 'image-metadata'): { kind: typeof kind, severity: 'block', path: string, reason: string } => ({ kind, severity: 'block', path: 'a.txt', reason: 'x' })

export interface Setup {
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
    /** What the node says of punching a hole, or nothing for a node that does not. */
    punch: PunchState | undefined
    /** How the node was last started to be reached. */
    via: 'port' | 'punch' | 'none'
    /** Whether this browser punches a hole when the router maps no port. */
    punchable: boolean
    /** What the browser answers when told punching cannot work: whether the node is on its way back to listening. */
    fallsBack: boolean
    /** Makes the browser fail when told, as one whose node cannot be restarted would. */
    fallThrows: boolean
    /** The causes the browser was told of, in order, and why it says it fell back. */
    fallBacks: PunchFailure[]
    fellBack: PunchFailure | 'none'
    /** Called each time the watch waits, so a test can change what the node says while it does. */
    onSleep: (() => void) | undefined
    /** The node cannot say what it announces when asked outside a call, as a node that is starting or gone cannot. */
    providedFails: boolean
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
    /** The names each caller keeps put again, as the host lists them. */
    kept: Record<string, IpfsKept[]>
    /** What the host answers a put of a record: a put that is done, with two peers, unless a test says otherwise. */
    putAnswer: Extract<IpfsPublished, { readonly op: 'name-put' }> | undefined
    /** How far a node that answers a name's publish early says the put got: `pending` with no peers, or `done` with two; left out, a node that waits for the walk. */
    publishPut: 'done' | 'pending' | undefined
    /** The node's peer id and the addresses it can be dialled at, as the host answers them. */
    peer: { peer: string, addresses: string[] }
    pinsFailure: CodeFailure | undefined
    nodeFailure: CodeFailure | undefined
    /** The reason the host gives for the failure of the pins or of the node, as it states it. */
    failureReason: string
    /** The node runs but was not started to publish, as it is until the person's first yes: it answers the operations that announce with the words of a node that lacks them, and keeps keys and names as on every start. */
    idle: boolean
    askBefore: boolean
    /** What the person's mode answers in the person's place: nothing by default. */
    answeredBy: AnsweredByMode | undefined
    /** How many times a partition of the caller has been retired. */
    retirements: number
    onLink: (() => void) | undefined
    holdSheet: Promise<void> | undefined
  }
}

export function setup (options: { relay?: boolean, announcing?: boolean, previews?: boolean, port?: boolean, mapping?: MappingState } = {}): Setup {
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
    punch: undefined,
    via: 'port',
    punchable: false,
    fallsBack: false,
    fallThrows: false,
    fallBacks: [],
    fellBack: 'none',
    onSleep: undefined,
    providedFails: false,
    yesFails: false,
    announcing: options.announcing ?? true,
    verdict: CLEAN,
    answer: { response: PUBLISH, clicked: true },
    pins: { [SITE]: [CID], [OTHER_SITE]: [CID, OTHER] },
    provided: {},
    keys: { [SITE]: [{ label: 'site', name: NAME, cid: null, sequence: null, published: null }] },
    kept: {},
    putAnswer: undefined,
    publishPut: undefined,
    peer: { peer: PEER, addresses: [`/ip4/93.184.216.34/tcp/4821/p2p/${PEER}`] },
    pinsFailure: undefined,
    nodeFailure: undefined,
    failureReason: 'x',
    idle: false,
    askBefore: true,
    answeredBy: undefined,
    retirements: 0,
    onLink: undefined,
    holdSheet: undefined
  }
  const stats = new AnnounceStats((line) => { lines.push(line) }, () => state.relay, () => ({ portOpening: state.portOpens, mapping: state.mapping.state, via: state.via, fellBack: state.fellBack }))
  const nodeReply = (caller: string, op: IpfsPageOp): HostReplies['ipfs-publish'] => {
    const failed = (failure: CodeFailure, reason = 'x'): HostReplies['ipfs-publish'] => ({ ok: false, failure, reason }) as HostReplies['ipfs-publish']
    if (state.nodeFailure !== undefined) return failed(state.nodeFailure, state.failureReason)
    // A node started to keep and not to announce answers keys and names, and lacks the routes of an announce and where it can be dialled.
    if (state.idle && (op.op === 'provide' || op.op === 'unprovide' || op.op === 'provided')) return failed('unavailable', lacksWords('provide'))
    if (state.idle && op.op === 'peer-addresses') return failed('unavailable', lacksWords('addresses'))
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
      case 'provided': return state.providedFails ? failed('unavailable') : published({ op: 'provided', provided: [...own], reachable: state.reachable, ...(state.punch === undefined ? {} : { punch: state.punch }) })
      case 'key-create':
        keys.push({ label: op.label, name: NAME, cid: null, sequence: null, published: null })
        return published({ op: 'key-create', label: op.label, name: NAME })
      case 'keys': return published({ op: 'keys', keys: [...keys] })
      case 'name-publish': {
        const key = keys.find((item) => item.label === op.label)
        if (key === undefined) return failed('not-found')
        return published({ op: 'name-publish', name: key.name, cid: op.cid, sequence: 1, peers: state.publishPut === 'pending' ? 0 : 2, ...(state.publishPut !== undefined && { put: state.publishPut }) })
      }
      case 'name-put': {
        const answer: Extract<IpfsPublished, { readonly op: 'name-put' }> = state.putAnswer ?? { op: 'name-put', verdict: 'ok', sequence: 4, validUntil: 1_900_000_000_000, checked: 'network', put: 'done', peers: 2 }
        if (answer.verdict === 'ok' && op.every !== undefined) {
          const rows = state.kept[caller] ?? (state.kept[caller] = [])
          rows.splice(0, rows.length, ...rows.filter((row) => row.name !== op.name), { name: op.name, value: '/ipfs/' + CID, validUntil: answer.validUntil, every: op.every, ...(answer.sequence !== undefined && { sequence: answer.sequence }) })
        }
        return published(answer)
      }
      case 'name-kept': return published({ op: 'name-kept', kept: [...(state.kept[caller] ?? [])] })
      case 'name-unkeep': {
        const rows = state.kept[caller] ?? []
        const had = rows.some((row) => row.name === op.name)
        state.kept[caller] = rows.filter((row) => row.name !== op.name)
        return published({ op: 'name-unkeep', kept: had })
      }
      case 'peer-addresses': return published({ op: 'peer-addresses', ...state.peer })
    }
  }
  const announcer = createAnnouncer({
    verifier: {
      verifierIpfsPins: async (caller) => {
        events.push('pins')
        if (state.pinsFailure !== undefined) return { ok: false, failure: state.pinsFailure, reason: state.failureReason } as HostReplies['ipfs-pins']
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
    ...(options.port !== undefined || options.mapping !== undefined ? { reach: { mapping: () => state.mapping, tunnel: () => state.tunnel, settled: () => state.settled, port: () => 51_234, via: () => state.via, punchable: () => state.punchable, punchFailed: (cause: PunchFailure) => { state.fallBacks.push(cause); if (state.fallThrows) throw new Error('no node'); if (state.fallsBack) state.settled = false; return state.fallsBack }, fellBack: () => state.fellBack } } : {}),
    sleep: async () => { state.settled = true; state.onSleep?.() },
    announcing: () => state.announcing,
    onChange: () => { changes.count += 1 },
    stats,
    retirementsOf: () => state.retirements,
    get askBeforeAnnounce () { return state.askBefore },
    answeredByMode: (caller, question) => state.answeredBy?.(caller, question) ?? false
  })
  return { announcer, stats, events, sent, asked, lines, previewed, changes, state }
}

export const callOf = (caller = SITE, signal: AbortSignal = new AbortController().signal): AnnounceCall => ({ caller, origin: caller.slice(5), sender: 7, ms: 60_000, signal })
export const announces = (sent: Setup['sent']): number => sent.filter(({ op }) => op.op === 'provide' || op.op === 'name-publish').length

export async function rejection (promise: Promise<unknown>): Promise<{ code?: string, message?: string }> {
  try {
    await promise
  } catch (error) {
    return error as { code?: string, message?: string }
  }
  throw new Error('expected the call to be refused')
}
