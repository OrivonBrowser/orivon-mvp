import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { HostPool, HostReading } from '../host-pool.js'
import { endNodeHostsOnMove } from '../node-host-moves.js'

const NODE = 'integration:https://node.example#btc' as Principal
const OTHER_NODE = 'integration:https://node.example#ltc' as Principal
const SHOP = 'integration:https://node.example#shop' as Principal

const host = (principal: Principal, state: HostReading['state'] = 'live'): HostReading => ({ principal, kind: 'page', background: false, source: 'installed', state })
const never = (): Promise<void> => new Promise<void>(() => {})

function world (hosts: readonly HostReading[]) {
  const slept: string[] = []
  const restarted: string[] = []
  const logged: string[] = []
  const heard: Array<(match: (principal: string) => boolean) => Promise<void>> = []
  let leaves: (principal: Principal) => Promise<void> = async () => {}
  const pool: Pick<HostPool, 'reading' | 'sleepAtOnce'> = {
    reading: () => ({ hosts }),
    sleepAtOnce: async (principal) => { slept.push(principal); await leaves(principal) }
  }
  endNodeHostsOnMove({
    pool,
    onMoved: (listener) => { heard.push(listener); return () => {} },
    restart: async (principal) => { restarted.push(principal) },
    log: (message) => { logged.push(message) }
  })
  return { slept, restarted, logged, moved: async (match: (principal: string) => boolean): Promise<void> => { await heard[0]?.(match) }, leaving: (next: (principal: Principal) => Promise<void>) => { leaves = next } }
}

const nodes = (principal: string): boolean => principal === NODE || principal === OTHER_NODE

describe('what a move of the route a network node\'s host leaves by does to its host', () => {
  it('puts every host that is a node to sleep at once, those still starting among them, and no other host, and starts them again once they have left', async () => {
    const { slept, restarted, moved } = world([host(NODE), host(SHOP), host(OTHER_NODE, 'restarting')])

    await moved(nodes)

    expect(slept).toEqual([NODE, OTHER_NODE])
    expect(restarted).toEqual([NODE, OTHER_NODE])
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

  it('asks a principal once however many hosts it has, and does nothing when no node has a host', async () => {
    const { slept, moved } = world([host(NODE), { ...host(NODE), route: 'nym' }])
    await moved(nodes)
    expect(slept).toEqual([NODE])

    const none = world([host(SHOP)])
    await none.moved(nodes)
    expect(none.slept).toEqual([])
  })

  it('starts again the hosts that left and says, and then fails, for one that did not leave', async () => {
    const { restarted, logged, moved, leaving } = world([host(NODE), host(OTHER_NODE)])
    leaving(async (principal) => { if (principal === OTHER_NODE) throw new Error('the host did not exit') })

    await expect(moved(nodes)).rejects.toThrow(/did not leave/)

    expect(restarted).toEqual([NODE])
    expect(logged.join('\n')).toContain(OTHER_NODE)
  })

  it('removes its listener with the function it returns', () => {
    const remove = vi.fn()
    const stop = endNodeHostsOnMove({ pool: { reading: () => ({ hosts: [] }), sleepAtOnce: never }, onMoved: () => remove, restart: async () => {}, log: () => {} })
    stop()
    expect(remove).toHaveBeenCalledTimes(1)
  })
})
