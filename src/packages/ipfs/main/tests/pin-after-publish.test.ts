import { describe, expect, it } from 'vitest'
import type { PinReading } from '../../../../main/announce/pin-port.js'
import { ASK_AGAIN_MS, MOST_CALLERS, createPinAfterPublish } from '../pin-after-publish.js'
import type { PinAfterPublishDeps } from '../pin-after-publish.js'

const A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const B = 'bafybeiedzixpciwncii3tkkb6qwmkkqhxdlo2tz5pf7tmu3yziqztxestu'

function rig (start: { service?: string | undefined, announces?: Record<string, readonly string[] | Error>, states?: Record<string, PinReading['state']>, callers?: readonly string[] } = {}) {
  const state = { service: 'service.example' as string | undefined, announces: {} as Record<string, readonly string[] | Error>, states: {} as Record<string, PinReading['state']>, callers: ['https://one.example', 'https://two.example'] as readonly string[], now: 1_000_000, ...start }
  const kept: Array<{ cid: string, origins: readonly string[] }> = []
  const asked: string[] = []
  const stated: string[][] = []
  const deps: PinAfterPublishDeps = {
    service: {
      name: async () => state.service,
      keep: async (cid, origins) => { kept.push({ cid, origins }); return 'asked' },
      states: async (cids) => { stated.push([...cids]); return new Map(cids.map((cid): [string, PinReading] => [cid, { state: state.states[cid] ?? 'none' }])) }
    },
    callers: () => state.callers,
    announced: async (caller) => {
      asked.push(caller)
      const answer = state.announces[caller] ?? []
      if (answer instanceof Error) throw answer
      return answer
    },
    now: () => state.now,
    log: () => {}
  }
  return { state, kept, asked, stated, pin: createPinAfterPublish(deps) }
}

describe('the pinning copy of what the node announced', () => {
  it('asks the service to keep each announced root it holds nothing of, once the page counted an announce', async () => {
    const { state, kept, stated, pin } = rig()
    state.announces = { 'https://one.example': [A], 'https://two.example': [B] }
    pin.counted()
    await pin.settled()
    expect(stated).toEqual([[A, B]])
    expect(kept).toEqual([{ cid: A, origins: [] }, { cid: B, origins: [] }])
  })

  it('asks nothing of anyone while no service is set: not a site is listed', async () => {
    const { state, kept, asked, stated, pin } = rig({ service: undefined })
    state.announces = { 'https://one.example': [A] }
    pin.counted()
    await pin.settled()
    expect(asked).toEqual([])
    expect(stated).toEqual([])
    expect(kept).toEqual([])
  })

  it('leaves alone a root the service holds, queues or is taking, and asks again for one whose copy failed', async () => {
    const { state, kept, pin } = rig()
    state.announces = { 'https://one.example': [A, B] }
    state.states = { [A]: 'pinned', [B]: 'failed' }
    pin.counted()
    await pin.settled()
    expect(kept.map((one) => one.cid)).toEqual([B])
    for (const held of ['queued', 'pinning', 'unknown'] as const) {
      const again = rig()
      again.state.announces = { 'https://one.example': [A] }
      again.state.states = { [A]: held }
      again.pin.counted()
      await again.pin.settled()
      expect(again.kept).toEqual([])
    }
  })

  it('does not ask again for a root within a minute of asking, and does after it', async () => {
    const { state, kept, pin } = rig()
    state.announces = { 'https://one.example': [A] }
    pin.counted()
    await pin.settled()
    pin.counted()
    await pin.settled()
    expect(kept).toHaveLength(1)
    state.now += ASK_AGAIN_MS
    pin.counted()
    await pin.settled()
    expect(kept).toHaveLength(2)
  })

  it('reads on past a site that cannot say, and asks the service nothing for a list nobody announced', async () => {
    const { state, kept, stated, pin } = rig()
    state.announces = { 'https://one.example': new Error('no provider'), 'https://two.example': [B] }
    pin.counted()
    await pin.settled()
    expect(kept.map((one) => one.cid)).toEqual([B])
    const none = rig()
    none.pin.counted()
    await none.pin.settled()
    expect(none.stated).toEqual([])
    expect(stated).toHaveLength(1)
  })

  it('asks as many sites as it is told of and no more than its bound', async () => {
    const callers = Array.from({ length: MOST_CALLERS + 5 }, (_, index) => `https://site-${String(index)}.example`)
    const { asked, pin } = rig({ callers })
    pin.counted()
    await pin.settled()
    expect(asked).toHaveLength(MOST_CALLERS)
  })

  it('makes one more pass for a count that grows while one runs, never two at once', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    let open = 0
    let most = 0
    let passes = 0
    const pin = createPinAfterPublish({
      service: { name: async () => { passes += 1; open += 1; most = Math.max(most, open); await gate; open -= 1; return undefined }, keep: async () => 'asked', states: async () => new Map() },
      callers: () => [], announced: async () => [], log: () => {}
    })
    pin.counted()
    pin.counted()
    pin.counted()
    release()
    await pin.settled()
    expect(passes).toBe(2)
    expect(most).toBe(1)
  })

  it('never rejects, whatever the service does', async () => {
    const pin = createPinAfterPublish({
      service: { name: async () => 'service.example', keep: async () => { throw new Error('down') }, states: async () => { throw new Error('down') } },
      callers: () => ['https://one.example'], announced: async () => [A], log: () => {}
    })
    pin.counted()
    await expect(pin.settled()).resolves.toBeUndefined()
  })
})
