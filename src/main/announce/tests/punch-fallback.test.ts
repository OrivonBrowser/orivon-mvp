// The announcer and the publish port together, as `index.ts` joins them: a node started to punch says punching cannot work, the port starts it again to
// listen, and the person is told what can still be done only once the node listens and is still not reached.

import { describe, expect, it } from 'vitest'
import type { PunchState } from '../../../protocols/ipfs-node/reach.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { createPublishPort } from '../../../packages/ipfs/node/publish-port.js'
import { LISTEN, LISTENING, PUNCHING, world } from '../../../packages/ipfs/node/tests/publish-port-rig.test-helpers.js'
import { createAnnouncer } from '../announcer.js'
import { AnnounceStats } from '../stats.js'
import { PUBLISH } from '../yes-sheet.js'
import { CID, CLEAN, callOf } from './announcer-rig.test-helpers.js'

/**
 * A computer whose router maps no port, with the real publish port. Its node starts by reading the port's options when it is told to start again, as
 * the controller does, and says what `state` says only while it was started to punch: a node that listens says nothing of punching.
 */
function started (): { announcer: ReturnType<typeof createAnnouncer>, port: ReturnType<typeof createPublishPort>, w: ReturnType<typeof world>, state: { punch: PunchState, reachable: boolean }, asked: QuestionSpec[], stats: AnnounceStats } {
  const asked: QuestionSpec[] = []
  const state = { punch: 'checking' as PunchState, reachable: false }
  const w = world()
  w.settings.held = true
  w.node.state = 'ready'
  const holder: { port?: ReturnType<typeof createPublishPort> } = {}
  const port = createPublishPort({ ...w.deps, node: { ...w.deps.node, recycle: () => { w.node.recycles += 1; holder.port?.options() } } })
  holder.port = port
  port.options()
  w.router.answer({ state: 'none' })
  expect(port.options()).toEqual(PUNCHING)
  const announced = new Set<string>()
  const stats = new AnnounceStats(() => {}, () => false, () => ({ portOpening: true, mapping: w.router.current().state, via: port.via(), fellBack: port.fellBack() }))
  const announcer = createAnnouncer({
    verifier: {
      verifierIpfsPins: async () => ({ ok: true, pins: [{ cid: CID }] }) as HostReplies['ipfs-pins'],
      verifierIpfsPublish: async (_caller, op) => {
        if (op.op === 'provide') { announced.add(op.cid); return { ok: true, published: { op: 'provide', cid: op.cid, blocks: 1, bytes: 1 } } as HostReplies['ipfs-publish'] }
        if (op.op === 'keys') return { ok: true, published: { op: 'keys', keys: [] } } as HostReplies['ipfs-publish']
        const punching = port.via() === 'punch'
        return { ok: true, published: { op: 'provided', provided: [...announced].map((cid) => ({ cid, announced: null })), reachable: !punching && state.reachable, punch: punching ? state.punch : 'off' } } as HostReplies['ipfs-publish']
      }
    },
    check: async () => CLEAN,
    ask: async (_sender, spec) => { asked.push(spec); return { response: PUBLISH, checkboxChecked: false, clicked: true } },
    relaySet: () => false,
    portOpens: () => true,
    onYes: port.yes,
    reach: { mapping: port.mapping, tunnel: () => false, settled: port.settled, port: port.port, via: port.via, punchable: port.punchable, punchFailed: port.punchFailed, fellBack: port.fellBack },
    sleep: async (ms) => { w.clock.advance(ms) },
    stats,
    askBeforeAnnounce: false
  })
  return { announcer, port, w, state, asked, stats }
}

const titles = (asked: QuestionSpec[]): string[] => asked.map((spec) => spec.title ?? '')
/** The watch runs outside the call that announced, and every wait of it is instant here. */
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 30)) }

describe('a node that punches and says it cannot', () => {
  it.each(['symmetric-nat', 'no-public-relay'] as const)('is started again to listen on its port for %s, and the person is told what can still be done once it listens and is still not reached', async (cause) => {
    const { announcer, port, w, state, asked, stats } = started()
    state.punch = cause
    expect(await announcer.provide(callOf(), CID)).toMatchObject({ verdict: 'ok' })
    await settle()
    expect(w.node.recycles).toBe(2)
    expect(port.via()).toBe('port')
    expect(port.fellBack()).toBe(cause)
    expect(port.options()).toEqual(LISTENING)
    expect(titles(asked)).toEqual(['Visitors cannot open this site now'])
    expect(asked[0]?.message).toContain(cause === 'symmetric-nat' ? 'Your router gives each computer' : 'No public relay answered')
    const steps = (asked[0]?.detail ?? '').split('\n').filter((line) => /^\d\. /.test(line))
    expect(steps).toHaveLength(5)
    expect(steps[2]).toBe(`3. Forward TCP port ${String(LISTEN)} to this computer, by hand, in your router`)
    expect(stats.reading().reach).toMatchObject({ via: 'port', fellBack: cause })
  })

  it('tells the person nothing when the port, forwarded by hand, serves: the listening node is reached', async () => {
    const { announcer, w, state, asked } = started()
    state.punch = 'symmetric-nat'
    state.reachable = true
    await announcer.provide(callOf(), CID)
    await settle()
    expect(w.node.recycles).toBe(2)
    expect(asked).toEqual([])
  })

  it('does not start the node again for a second announce, a read of published, or the other word', async () => {
    const { announcer, w, state } = started()
    state.punch = 'symmetric-nat'
    await announcer.provide(callOf(), CID)
    await settle()
    expect(w.node.recycles).toBe(2)
    state.punch = 'no-public-relay'
    await announcer.published(callOf())
    await announcer.provide(callOf(), CID)
    await settle()
    expect(w.node.recycles).toBe(2)
  })

  it('is sent back by a read of published when no announce is being watched', async () => {
    const { announcer, port, w, state } = started()
    state.punch = 'no-public-relay'
    expect(await announcer.published(callOf())).toMatchObject({ reach: 'unreachable', reason: 'no-public-relay' })
    expect(w.node.recycles).toBe(2)
    expect(port.fellBack()).toBe('no-public-relay')
    expect(port.via()).toBe('port')
  })

  it('reads the node that listens as it reads any: checking until it has run for the settle, then what visitors find', async () => {
    const { announcer, w, state } = started()
    state.punch = 'symmetric-nat'
    await announcer.published(callOf())
    expect(await announcer.published(callOf())).toMatchObject({ reach: 'checking' })
    w.clock.advance(120_000)
    expect(await announcer.published(callOf())).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
  })

  it('leaves a node that punches and is ready alone', async () => {
    const { announcer, w, state } = started()
    state.punch = 'ready'
    state.reachable = true
    expect(await announcer.published(callOf())).toMatchObject({ reach: 'punch' })
    expect(w.node.recycles).toBe(1)
  })
})
