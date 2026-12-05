import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { HostPool, HostReading } from '../host-pool.js'
import { endHostsOnMove } from '../host-moves.js'
import { createTunnelHolds } from '../tunnel-holds.js'

const NODE = 'integration:https://node.example#btc' as Principal
const OTHER_NODE = 'integration:https://node.example#ltc' as Principal
const SHOP = 'integration:https://node.example#shop' as Principal

const host = (principal: Principal, state: HostReading['state'] = 'live'): HostReading => ({ principal, kind: 'page', background: false, source: 'installed', state })
const never = (): Promise<void> => new Promise<void>(() => {})

/** The hosts the pool holds, and the principals that hold a call they were handed for a tunnel. */
function world (hosts: readonly HostReading[], holding: readonly Principal[] = hosts.map((each) => each.principal)) {
  const slept: string[] = []
  const restarted: string[] = []
  const logged: string[] = []
  const heard: Array<(match: (principal: string) => boolean, ends: 'holding' | 'running') => Promise<void>> = []
  const holds = createTunnelHolds()
  const ended: Principal[] = []
  for (const principal of holding) holds.begin(principal, () => { ended.push(principal) })
  let leaves: (principal: Principal) => Promise<void> = async () => {}
  const pool: Pick<HostPool, 'reading' | 'sleepAtOnce'> = {
    reading: () => ({ hosts }),
    sleepAtOnce: async (principal) => { slept.push(principal); await leaves(principal) }
  }
  endHostsOnMove({
    pool, holds,
    onMoved: (listener) => { heard.push(listener); return () => {} },
    restart: async (principal) => { restarted.push(principal) },
    log: (message) => { logged.push(message) }
  })
  return { slept, restarted, logged, holds, ended, moved: async (match: (principal: string) => boolean, ends: 'holding' | 'running' = 'holding'): Promise<void> => { await heard[0]?.(match, ends) }, leaving: (next: (principal: Principal) => Promise<void>) => { leaves = next } }
}

const nodes = (principal: string): boolean => principal === NODE || principal === OTHER_NODE

describe('what a move of the route an integration\'s host leaves by does to a host that holds a call for a tunnel', () => {
  it('puts every host the move names that holds such a call to sleep at once, those still starting among them, and starts them again once they have left', async () => {
    const { slept, restarted, holds, moved } = world([host(NODE), host(SHOP), host(OTHER_NODE, 'restarting')])

    await moved(nodes)

    expect(slept).toEqual([NODE, OTHER_NODE])
    expect(restarted).toEqual([NODE, OTHER_NODE])
    expect(holds.holding(NODE), 'what the host held is gone with it').toBe(false)
    expect(holds.holding(SHOP), 'a host the move did not name keeps what it holds').toBe(true)
  })

  it('leaves a host that holds no call for a tunnel running: its sockets ended, and what it opens next is no call\'s', async () => {
    const { slept, restarted, moved } = world([host(NODE), host(OTHER_NODE)], [OTHER_NODE])

    await moved(nodes)

    expect(slept).toEqual([OTHER_NODE])
    expect(restarted).toEqual([OTHER_NODE])
  })

  it('puts to sleep every running host the move names when it ends every running host, whether the host holds a call for a tunnel or not: a call it answers or makes on its own behalf began on the old route', async () => {
    const { slept, restarted, ended, moved } = world([host(NODE), host(OTHER_NODE), host(SHOP)], [OTHER_NODE])

    await moved(nodes, 'running')

    expect(slept, 'the node that holds nothing leaves with the one that holds a call; a host the move did not name stays').toEqual([NODE, OTHER_NODE])
    expect(restarted).toEqual([NODE, OTHER_NODE])
    expect(ended, 'the call the held host was handed is told as ever').toEqual([OTHER_NODE])
  })

  it('leaves a host that is not running when it ends every running host: only a call waiting for it is told, and it starts on the new route', async () => {
    const { slept, ended, moved } = world([host(SHOP)], [NODE])

    await moved(nodes, 'running')

    expect(slept).toEqual([])
    expect(ended).toEqual([NODE])
  })

  it('answers once the hosts have left, not before: the hub refuses what they open until then', async () => {
    const { slept, restarted, moved, leaving } = world([host(NODE)])
    let leave: () => void = () => {}
    leaving(async () => { await new Promise<void>((resolve) => { leave = resolve }) })

    let answered = false
    const waiting = moved(nodes).then(() => { answered = true })
    await Promise.resolve()
    expect(slept).toEqual([NODE])
    expect(answered).toBe(false)
    expect(restarted, 'nothing starts on the new route while the old host is still there').toEqual([])

    leave()
    await waiting
    expect(answered).toBe(true)
    expect(restarted).toEqual([NODE])
  })

  it('asks a principal once however many hosts it has, and does nothing when no host that moved holds a call', async () => {
    const { slept, moved } = world([host(NODE), { ...host(NODE), route: 'nym' }])
    await moved(nodes)
    expect(slept).toEqual([NODE])

    const none = world([host(SHOP)])
    await none.moved(nodes)
    expect(none.slept).toEqual([])
  })

  it('starts again the hosts that left and says, and then fails, for one that did not leave', async () => {
    const { restarted, logged, holds, moved, leaving } = world([host(NODE), host(OTHER_NODE)])
    leaving(async (principal) => { if (principal === OTHER_NODE) throw new Error('the host did not exit') })

    await expect(moved(nodes)).rejects.toThrow(/did not leave/)

    expect(restarted).toEqual([NODE])
    expect(logged.join('\n')).toContain(OTHER_NODE)
    expect(holds.holding(OTHER_NODE), 'a host that is still there still holds its call').toBe(true)
  })

  it('ends every call the move names that a host holds, also one the pool lists no host for, which still waits for its host to start: the host it is handed would start on the new route', async () => {
    const { slept, ended, moved } = world([host(SHOP)], [NODE, OTHER_NODE, SHOP])

    await moved(nodes)

    expect(ended.sort(), 'both calls of the hosts that moved are told, and the call of the host that did not move is not').toEqual([NODE, OTHER_NODE].sort())
    expect(slept, 'no host of those ran, so none is put to sleep').toEqual([])
  })

  it('goes on holding a call taken while the host was leaving: the move after it ends the host again, and that call with it', async () => {
    // The route of the entry goes socks5, nym, off: the call the nym move finds is the one taken during the first move's sleep.
    const { slept, ended, holds, moved, leaving } = world([host(NODE)])
    leaving(async () => { holds.begin(NODE, () => { ended.push(NODE) }) })

    await moved(nodes)

    expect(slept).toEqual([NODE])
    expect(ended, 'the call the first move found is told').toEqual([NODE])
    expect(holds.holding(NODE), 'the call taken during the sleep is the new host\'s to hold').toBe(true)

    leaving(async () => {})
    await moved(nodes)

    expect(slept, 'the second move ends the host that holds it').toEqual([NODE, NODE])
    expect(ended, 'and tells the call').toEqual([NODE, NODE])
    expect(holds.holding(NODE)).toBe(false)
  })

  it('removes its listener with the function it returns', () => {
    const remove = vi.fn()
    const stop = endHostsOnMove({ pool: { reading: () => ({ hosts: [] }), sleepAtOnce: never }, holds: createTunnelHolds(), onMoved: () => remove, restart: async () => {}, log: () => {} })
    stop()
    expect(remove).toHaveBeenCalledTimes(1)
  })
})

describe('the calls a host holds that it was handed for a tunnel', () => {
  it('are told once when the route of their host moves, only for the hosts the move names, and stay held until each call ends', () => {
    const holds = createTunnelHolds()
    const told: string[] = []
    const first = holds.begin(NODE, () => { told.push('first') })
    holds.begin(NODE, () => { told.push('second') })
    holds.begin(SHOP, () => { told.push('shop') })
    holds.begin(NODE)

    holds.ended((principal) => principal === NODE)
    holds.ended((principal) => principal === NODE)

    expect(told).toEqual(['first', 'second'])
    expect(holds.holding(NODE), 'a call that heard of the move is still the host\'s until it ends').toBe(true)
    first()
    expect(holds.holding(NODE)).toBe(true)
  })


  it('count until each call has ended, an end taken twice counts once, and a host that left holds no call it told of the move but one begun since', () => {
    const holds = createTunnelHolds()
    const first = holds.begin(NODE)
    const second = holds.begin(NODE)
    expect(holds.holding(NODE)).toBe(true)
    first()
    first()
    expect(holds.holding(NODE), 'the second call goes on').toBe(true)
    second()
    expect(holds.holding(NODE)).toBe(false)

    const late = holds.begin(NODE)
    holds.ended((principal) => principal === NODE)
    const since = holds.begin(NODE)
    holds.clear(NODE)
    expect(holds.holding(NODE), 'a call begun after the move is not one the host that left held').toBe(true)
    since()
    expect(holds.holding(NODE)).toBe(false)
    const fresh = holds.begin(NODE)
    late()
    expect(holds.holding(NODE), 'the end of a call of the host that left does not end the call of its successor').toBe(true)
    fresh()
    expect(holds.holding(NODE)).toBe(false)
  })

  it('keeps a call that was never told of a move when its host is cleared', () => {
    const holds = createTunnelHolds()
    const told: string[] = []
    holds.begin(NODE, () => { told.push('before') })
    holds.ended((principal) => principal === NODE)
    holds.begin(NODE, () => { told.push('after') })

    holds.clear(NODE)
    expect(holds.holding(NODE)).toBe(true)

    holds.ended((principal) => principal === NODE)
    expect(told, 'the call taken after the move is told by the next one').toEqual(['before', 'after'])
  })
})
