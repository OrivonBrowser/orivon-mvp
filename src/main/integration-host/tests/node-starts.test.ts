// A dial of an integration to the port of its package's node while the node is still starting: held until the node's page listens, and refused as ever when nothing brings the node up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NODE_START_WAIT_MS, createNodeStarts, dialNodesThatStart, nodeStageOf } from '../node-starts.js'
import type { NodeStage } from '../node-starts.js'
import type { RouteNet } from '../route-net.js'

const ORIGIN = 'https://nodes.example'
const NODE = `integration:${ORIGIN}#node`
const READER = `integration:${ORIGIN}#reader`
const WAITS = `[integration-host] a connection waits for ${NODE}, which is starting, to take port 24600`
const STRANGER = 'integration:https://other.example#reader'
const PORT = 24_600

const row = (principal: string, local?: readonly string[]): Pick<IntegrationEntry, 'principal' | 'declaration'> => ({
  principal,
  declaration: { type: 'network-node', id: 'node', name: 'A node', hosting: 'page', entry: 'node.html', codes: ['SOME_NET_0_1'], ...(local === undefined ? {} : { capabilities: { net: { tcp: { listen: { local } } } } }) }
} as Pick<IntegrationEntry, 'principal' | 'declaration'>)

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

/** A node that declares `PORT` and is at `stage`, a broker that refuses a dial to it until its page listens, and the reader's `net` over both. */
function rig (stage: NodeStage | 'none' = 'starting', local: readonly string[] = [String(PORT)]) {
  const node = { stage: stage === 'none' ? undefined : stage as NodeStage | undefined, listens: false }
  const ups: number[] = []
  const logs: string[] = []
  const starts = createNodeStarts({
    entries: () => [row(NODE, local), row(READER)],
    stageOf: (principal) => principal === NODE ? node.stage : 'running',
    listens: (principal) => principal === NODE && node.listens,
    onUp: (since) => { ups.push(since) },
    log: (line) => { logs.push(line) }
  })
  starts.settle()
  const dialled: string[] = []
  const dial = async (_origin: string, { host, port }: { host: string, port: number }): Promise<never> => {
    dialled.push(`${host}:${String(port)}`)
    if (!node.listens) throw fail('unreachable', 'the network operation failed', undefined, 'ECONNREFUSED')
    return { opened: true } as never
  }
  const net = { connect: vi.fn(dial), connectSecure: vi.fn(dial), lookup: vi.fn(), udpBind: vi.fn(), listen: vi.fn(), listenSecure: vi.fn() } as unknown as RouteNet
  const netOf = (caller: string, reaches: (port: number) => boolean = () => true): RouteNet => dialNodesThatStart(net, caller, reaches, starts.up)
  const listen = (): void => { node.listens = true; starts.settle() }
  const step = (next: NodeStage | undefined): void => { node.stage = next; starts.settle() }
  return { starts, node, ups, logs, dialled, netOf, listen, step }
}

/** What a dial came to by now: `held`, or how it ended. */
async function stateOf (dial: Promise<unknown>): Promise<string> {
  const ended = dial.then(() => 'open', (error: { platformCode?: string }) => error.platformCode ?? 'failed')
  await vi.advanceTimersByTimeAsync(0)
  return await Promise.race([ended, Promise.resolve('held')])
}

const TO_NODE = { host: 'localhost', port: PORT }

describe('a dial to a node of the same package that is starting', () => {
  it.each(['due', 'starting', 'running'] as const)('is held while its host is %s, and opens the moment its page listens', async (stage) => {
    const { netOf, listen, dialled, logs } = rig(stage)
    const dial = netOf(READER).connect(READER, TO_NODE)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await stateOf(dial)).toBe('held')
    listen()
    expect(await stateOf(dial)).toBe('open')
    expect(dialled).toEqual([`localhost:${String(PORT)}`, `localhost:${String(PORT)}`])
    expect(logs).toEqual([WAITS, `[integration-host] ${NODE} took port ${String(PORT)}: 1 connection waited for it, 5000 ms after it was first missed`])
  })

  it('is held for a secure dial too', async () => {
    const { netOf, listen } = rig()
    const dial = netOf(READER).connectSecure(READER, TO_NODE as never)
    expect(await stateOf(dial)).toBe('held')
    listen()
    expect(await stateOf(dial)).toBe('open')
  })

  it('is made again at once when the page took the port between the refusal and the question', async () => {
    const { starts, node } = rig()
    const refusedFirst = vi.fn(async () => { if (refusedFirst.mock.calls.length > 1) return { opened: true } as never; node.listens = true; throw fail('unreachable', 'the network operation failed', undefined, 'ECONNREFUSED') })
    const net = dialNodesThatStart({ connect: refusedFirst } as unknown as RouteNet, READER, () => true, starts.up)
    expect(await stateOf(net.connect(READER, TO_NODE))).toBe('open')
  })

  it('costs nothing when the node listens: it is dialled once', async () => {
    const { netOf, listen, dialled } = rig()
    listen()
    expect(await stateOf(netOf(READER).connect(READER, TO_NODE))).toBe('open')
    expect(dialled).toHaveLength(1)
  })
})

describe('a dial that is refused at once', () => {
  it.each([
    ['nothing brings the node up', 'none', READER, TO_NODE],
    ['the browser or the node says it fails', 'stopped', READER, TO_NODE],
    ['the caller is of another package, which may never reach the port', 'starting', STRANGER, TO_NODE],
    ['the caller is the node itself', 'starting', NODE, TO_NODE],
    ['no node lists the port', 'starting', READER, { host: 'localhost', port: PORT + 1 }],
    ['the address is not of this computer', 'starting', READER, { host: '203.0.113.7', port: PORT }]
  ] as const)('is one where %s', async (_why, stage, caller, target) => {
    const { netOf, dialled } = rig(stage)
    expect(await stateOf(netOf(caller).connect(caller, target))).toBe('ECONNREFUSED')
    expect(dialled).toHaveLength(1)
  })

  it('is one of a route that may not reach the port', async () => {
    const { netOf } = rig()
    expect(await stateOf(netOf(READER, () => false).connect(READER, TO_NODE))).toBe('ECONNREFUSED')
  })

  it('is one to a range too wide to say which port its page takes', async () => {
    const { netOf } = rig('starting', ['24000-25000'])
    expect(await stateOf(netOf(READER).connect(READER, TO_NODE))).toBe('ECONNREFUSED')
  })

  it('is one of a failure that is no refusal, which is passed on as it came', async () => {
    const { starts } = rig()
    const net = dialNodesThatStart({ connect: async () => { throw fail('denied', 'not granted') } } as unknown as RouteNet, READER, () => true, starts.up)
    await expect(net.connect(READER, TO_NODE)).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('a node that does not come up', () => {
  it('has the dial refused once its host has had its time since its last step, and every later dial at once', async () => {
    const { netOf, step, logs } = rig('starting')
    await vi.advanceTimersByTimeAsync(5_000)
    step('running')
    await vi.advanceTimersByTimeAsync(8_000)
    const dials = [netOf(READER).connect(READER, TO_NODE), netOf(READER).connect(READER, TO_NODE)]
    for (const dial of dials) dial.catch(() => {})
    await vi.advanceTimersByTimeAsync(NODE_START_WAIT_MS - 8_001)
    expect(await stateOf(dials[0]!)).toBe('held')
    await vi.advanceTimersByTimeAsync(1)
    expect(await Promise.all(dials.map(stateOf))).toEqual(['ECONNREFUSED', 'ECONNREFUSED'])
    expect(await stateOf(netOf(READER).connect(READER, TO_NODE))).toBe('ECONNREFUSED')
    expect(logs).toEqual([WAITS, `[integration-host] ${NODE} did not take port ${String(PORT)} in the 20 s its start is given: a connection that waited for it is refused`])
  })

  it('has the dial refused the moment the browser gives up on it or the person switches it off', async () => {
    for (const gone of ['stopped', undefined] as const) {
      const { netOf, step } = rig()
      const dial = netOf(READER).connect(READER, TO_NODE)
      expect(await stateOf(dial)).toBe('held')
      step(gone)
      expect(await stateOf(dial)).toBe('ECONNREFUSED')
    }
  })

  it('lets go of a dial its page abandoned', async () => {
    const { netOf } = rig()
    const leaving = new AbortController()
    const dial = netOf(READER).connect(READER, { ...TO_NODE, signal: leaving.signal })
    expect(await stateOf(dial)).toBe('held')
    leaving.abort()
    expect(await stateOf(dial)).toBe('ECONNREFUSED')
  })
})

describe('a node that comes up after a dial was refused for want of it', () => {
  it('is told once, with when the first was refused, whatever its host went through meanwhile', async () => {
    const { ups, step, listen, starts, netOf } = rig('starting')
    netOf(READER).connect(READER, TO_NODE).catch(() => {})
    await vi.advanceTimersByTimeAsync(NODE_START_WAIT_MS)
    for (const stage of ['stopped', 'starting', 'running'] as const) step(stage)
    netOf(READER).connect(READER, TO_NODE).catch(() => {})
    await vi.advanceTimersByTimeAsync(NODE_START_WAIT_MS)
    expect(ups).toEqual([])
    listen()
    starts.settle()
    expect(ups).toEqual([1_000_000 + NODE_START_WAIT_MS])
  })

  it('is told for a dial its page gave up, and for one refused while the node was failing', async () => {
    const left = rig()
    const leaving = new AbortController()
    left.netOf(READER).connect(READER, { ...TO_NODE, signal: leaving.signal }).catch(() => {})
    await vi.advanceTimersByTimeAsync(1_000)
    leaving.abort()
    await vi.advanceTimersByTimeAsync(0)
    left.listen()
    expect(left.ups).toEqual([1_001_000])
    const failing = rig('stopped')
    await stateOf(failing.netOf(READER).connect(READER, TO_NODE))
    failing.listen()
    expect(failing.ups).toEqual([1_001_000])
  })

  it('is not told when no dial wanted it, when each that did was held until it listened, or when the one refused was of another package', async () => {
    const { ups, listen, netOf } = rig()
    const dial = netOf(READER).connect(READER, TO_NODE)
    await stateOf(netOf(STRANGER).connect(STRANGER, TO_NODE))
    listen()
    expect(await stateOf(dial)).toBe('open')
    expect(ups).toEqual([])
    const unwanted = rig('due')
    unwanted.listen()
    expect(unwanted.ups).toEqual([])
  })
})

describe('the stage of a node that does not listen', () => {
  type Host = Parameters<typeof nodeStageOf>[0]
  const base: Host = { runs: true, condition: undefined, state: 'idle', background: () => true }
  it.each<readonly [string, Host, NodeStage | undefined]>([
    ['due: it runs in the background and has not begun', base, 'due'],
    ['none: it is off', { ...base, runs: false, state: 'running' }, undefined],
    ['none: it is started by a call, and none asked', { ...base, background: () => false }, undefined],
    ['starting, however it is started', { ...base, state: 'starting', condition: { status: 'starting' }, background: () => false }, 'starting'],
    ['running', { ...base, state: 'running' }, 'running'],
    ['stopped: it fails', { ...base, state: 'running', condition: { status: 'failing', reason: 'x', since: 0, strikes: 3 } }, 'stopped'],
    ['stopped: it could not be started', { ...base, condition: { status: 'needs-setup', reason: 'x', startFailed: true } }, 'stopped']
  ])('is %s', (_what, host, stage) => {
    expect(nodeStageOf(host)).toBe(stage)
  })
})
