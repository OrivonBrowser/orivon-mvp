import { describe, expect, it } from 'vitest'
import { conditionWordsOf } from '../../../../integrations/condition-report.js'
import type { MappingState, NodeReach, Reach, Unreachable } from '../../../../protocols/ipfs-node/reach.js'
import { REACH_CONDITION_ID, REACH_EVERY_MS, createReachWatch, reachWords } from '../reach-watch.js'
import type { ReachWatchDeps } from '../reach-watch.js'

type Said = { readonly id: string, readonly words: string | undefined, readonly standing: boolean | undefined }

function rig (start: Partial<{ holds: boolean, announcing: boolean, relay: boolean, port: boolean, mapping: MappingState, settled: boolean, node: NodeReach | undefined, falls: boolean }> = {}) {
  const state = { holds: true, announcing: true, relay: false, port: true, mapping: { state: 'none' } as MappingState, settled: true, node: { reachable: false } as NodeReach | undefined, falls: true, ...start }
  const said: Said[] = []
  const readings: Reach[] = []
  const fell: string[] = []
  const timers: Array<{ readonly run: () => void, readonly ms: number }> = []
  const cleared: unknown[] = []
  const deps: ReachWatchDeps = {
    holds: () => state.holds,
    announcing: () => state.announcing,
    relaySet: () => state.relay,
    portOpens: () => state.port,
    mapping: () => state.mapping,
    settled: () => state.settled,
    reachNow: async () => state.node,
    fallBack: (cause) => { fell.push(cause); return state.falls },
    condition: (id, words, options) => { said.push({ id, words, standing: options?.standing }) },
    record: (reading) => { readings.push(reading) },
    setTimer: (run, ms) => { timers.push({ run, ms }); return timers.length },
    clearTimer: (timer) => { cleared.push(timer) },
    log: () => {}
  }
  return { state, said, readings, fell, timers, cleared, watch: createReachWatch(deps) }
}

describe('the node page stating that visitors cannot open what it announces', () => {
  it('states the reason as a standing condition while the node is not reached, and says it once', async () => {
    const { watch, said, readings } = rig()
    await watch.tick()
    await watch.tick()
    expect(said).toEqual([{ id: REACH_CONDITION_ID, words: 'Visitors cannot open this site now: your router opens no port', standing: true }])
    expect(readings).toEqual([{ reach: 'unreachable', reason: 'no-port-mapping' }, { reach: 'unreachable', reason: 'no-port-mapping' }])
    expect(watch.stating()).toBe('no-port-mapping')
  })

  it('names a mapped port that visitors still cannot dial, and replaces the words when the reason changes', async () => {
    const { watch, said, state } = rig()
    await watch.tick()
    state.mapping = { state: 'mapped', port: 4001 }
    await watch.tick()
    expect(said.map((one) => one.words)).toEqual([reachWords('no-port-mapping'), reachWords('blocked')])
  })

  it('clears it once the node can be reached', async () => {
    const { watch, said, state } = rig()
    await watch.tick()
    state.node = { reachable: true }
    state.mapping = { state: 'mapped', port: 4001 }
    await watch.tick()
    expect(said.at(-1)).toEqual({ id: REACH_CONDITION_ID, words: undefined, standing: undefined })
    expect(watch.stating()).toBeUndefined()
    await watch.tick()
    expect(said).toHaveLength(2)
  })

  it('clears it, and looks at nothing, while the page holds nothing, announcing is off or there is no way to be reached', async () => {
    for (const change of [{ holds: false }, { announcing: false }, { port: false, relay: false }] as const) {
      const { watch, said, state } = rig()
      await watch.tick()
      expect(said).toHaveLength(1)
      let asked = 0
      const reading = state.node
      Object.assign(state, change)
      Object.defineProperty(state, 'node', { get: () => { asked += 1; return reading } })
      await watch.tick()
      expect(said.at(-1)?.words).toBeUndefined()
      expect(asked).toBe(0)
    }
  })

  it('reads the router\'s way at each look and asks no router: a grant taken back clears what it stated, and one given back is looked at again', async () => {
    const { watch, said, state } = rig()
    await watch.tick()
    expect(said.map((one) => one.words)).toEqual([reachWords('no-port-mapping')])
    state.port = false
    await watch.tick()
    expect(said.at(-1)?.words).toBeUndefined()
    expect(watch.stating()).toBeUndefined()
    state.port = true
    await watch.tick()
    expect(said.at(-1)?.words).toBe(reachWords('no-port-mapping'))
  })

  it('leaves what it stated as it is while the node cannot say, and while it has not decided', async () => {
    const { watch, said, state } = rig()
    await watch.tick()
    state.node = undefined
    await watch.tick()
    state.node = { reachable: false }
    state.settled = false
    await watch.tick()
    expect(said).toHaveLength(1)
    expect(watch.stating()).toBe('no-port-mapping')
  })

  it('states nothing for a node that has not run long enough to be told it is not reached', async () => {
    const { watch, said } = rig({ settled: false })
    await watch.tick()
    expect(said).toEqual([])
  })

  it('sends a node whose punching cannot work back to listening once, and then states the hole\'s own reason', async () => {
    const { watch, said, fell, state } = rig({ node: { reachable: false, punch: 'symmetric-nat' } })
    await watch.tick()
    expect(fell).toEqual(['symmetric-nat'])
    expect(said).toEqual([])
    await watch.tick()
    expect(fell).toEqual(['symmetric-nat'])
    expect(said.map((one) => one.words)).toEqual([reachWords('symmetric-nat')])
    // The node, listening now, says nothing of punching and the router maps no port: the reason that is stated stays the hole's.
    state.node = { reachable: false }
    await watch.tick()
    expect(said).toHaveLength(1)
    expect(watch.stating()).toBe('symmetric-nat')
  })

  it('does not wait for the fall back to be possible: a node that cannot be started again says its reason as it is', async () => {
    const { watch, said, fell } = rig({ node: { reachable: false, punch: 'no-public-relay' }, falls: false })
    await watch.tick()
    expect(fell).toEqual(['no-public-relay'])
    expect(said.map((one) => one.words)).toEqual([reachWords('no-public-relay')])
  })

  it('looks every fifteen seconds once started, and clears the condition when it stops', async () => {
    const { watch, said, timers, cleared } = rig()
    const stop = watch.watch()
    await watch.tick()
    expect(timers).toHaveLength(1)
    expect(timers[0]?.ms).toBe(REACH_EVERY_MS)
    expect(said).toHaveLength(1)
    stop()
    expect(cleared).toEqual([1])
    expect(said.at(-1)?.words).toBeUndefined()
  })

  it('never lets a failed look reject or stop the ones after it', async () => {
    let calls = 0
    const base = rig()
    const watch = createReachWatch({
      holds: () => true, announcing: () => true, relaySet: () => false, portOpens: () => true, mapping: () => ({ state: 'none' }), settled: () => true,
      reachNow: async () => { calls += 1; if (calls === 1) throw new Error('the node went away'); return { reachable: false } },
      fallBack: () => false, condition: (id, words) => { base.said.push({ id, words, standing: undefined }) }, log: () => {}
    })
    await expect(watch.tick()).resolves.toBeUndefined()
    await watch.tick()
    expect(base.said).toHaveLength(1)
  })

  it('states words of one line that the browser takes as they are, for every reason', () => {
    const reasons: Unreachable[] = ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel', 'symmetric-nat', 'no-public-relay']
    for (const reason of reasons) expect(conditionWordsOf(reachWords(reason))).toBe(reachWords(reason))
  })
})
