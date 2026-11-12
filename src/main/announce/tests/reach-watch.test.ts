// The watch that tells the person visitors cannot open a site: what it does when the node says punching cannot work and the browser sends the node back
// to listening, so that the notice is shown only once the node listens again, and only when it is still not reached.

import { describe, expect, it } from 'vitest'
import type { NodeReach, Reach } from '../../../protocols/ipfs-node/reach.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { createReachWatch } from '../reach-watch.js'

const PORT = 51_234

/** A node whose answers the test scripts one by one, and a browser that sends it back to listening when told to. */
function world (script: NodeReach[], options: { fallsBack?: boolean, settledAfter?: number, relay?: boolean, mapping?: 'none' | 'not-public' | 'mapped' } = {}): { watch: ReturnType<typeof createReachWatch>, asked: QuestionSpec[], falls: string[], recorded: Reach[], reads: number[], sleeps: number[] } {
  const asked: QuestionSpec[] = []
  const falls: string[] = []
  const recorded: Reach[] = []
  const reads = [0]
  const sleeps: number[] = []
  let listening = false
  let settled = true
  const readingOf = (answer: NodeReach): Reach => {
    if (options.relay === true && answer.reachable) return { reach: 'relay' }
    if (answer.punch === 'symmetric-nat' || answer.punch === 'no-public-relay') return { reach: 'unreachable', reason: answer.punch }
    if (answer.reachable) return { reach: 'direct' }
    if (!settled) return { reach: 'checking' }
    return { reach: 'unreachable', reason: options.mapping === 'not-public' ? 'router-not-public' : options.mapping === 'mapped' ? 'blocked' : 'no-port-mapping' }
  }
  const watch = createReachWatch({
    hasWay: () => true,
    settled: () => settled,
    port: () => PORT,
    reachNow: async () => {
      const answer = script[Math.min(reads[0] ?? 0, script.length - 1)]
      reads[0] = (reads[0] ?? 0) + 1
      return answer
    },
    reading: readingOf,
    record: (reading) => { recorded.push(reading) },
    ask: async (_sender, spec) => { asked.push(spec); return { response: 0, checkboxChecked: false } },
    sleep: async (ms) => { sleeps.push(ms); if (options.settledAfter !== undefined && sleeps.length >= options.settledAfter) settled = true },
    ...(options.fallsBack === undefined ? {} : {
      fallBack: (cause: string) => { falls.push(cause); if (options.fallsBack === true) { listening = true; settled = false }; return options.fallsBack === true },
      listens: () => listening
    })
  })
  return { watch, asked, falls, recorded, reads, sleeps }
}

const NOT_REACHED: NodeReach = { reachable: false }
const SYMMETRIC: NodeReach = { reachable: false, punch: 'symmetric-nat' }
const NO_RELAY: NodeReach = { reachable: false, punch: 'no-public-relay' }
const titles = (asked: QuestionSpec[]): string[] => asked.map((spec) => spec.title ?? '')
const steps = (spec: QuestionSpec | undefined): string[] => (spec?.detail ?? '').split('\n').filter((line) => /^\d\. /.test(line))

describe('a node that says punching cannot work', () => {
  it.each([[SYMMETRIC, 'symmetric-nat'], [NO_RELAY, 'no-public-relay']] as const)('is sent back to listening for %j, and the person is told nothing until it listens and is still not reached', async (answer, cause) => {
    const w = world([answer, NOT_REACHED], { fallsBack: true, settledAfter: 1 })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.falls).toEqual([cause])
    expect(w.reads[0]).toBe(2)
    expect(titles(w.asked)).toEqual(['Visitors cannot open this site now'])
    expect(w.asked[0]?.message).toContain(cause === 'symmetric-nat' ? 'Your router gives each computer' : 'No public relay answered')
    expect(steps(w.asked[0])).toHaveLength(5)
    expect(steps(w.asked[0])[2]).toBe(`3. Forward TCP port ${String(PORT)} to this computer, by hand, in your router`)
    expect(steps(w.asked[0])[3]).toMatch(/^4\. Use IPv6/)
  })

  it('does not ask the node again, or tell the person, until the browser says the node has run again', async () => {
    const w = world([SYMMETRIC, { reachable: true }], { fallsBack: true, settledAfter: 3 })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.reads[0]).toBe(2)
    expect(w.sleeps.length).toBe(3)
    expect(w.asked).toEqual([])
  })

  it('tells the person nothing when the node, listening, is reached: a port forwarded by hand serves', async () => {
    const w = world([SYMMETRIC, { reachable: true }], { fallsBack: true, settledAfter: 1 })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.asked).toEqual([])
    expect(w.recorded.map((reading) => reading.reach)).toEqual(['unreachable', 'direct'])
  })

  it('tells the person the router\'s own reason when the listening node is blocked, in the router\'s words and with the port by hand', async () => {
    const w = world([SYMMETRIC, NOT_REACHED], { fallsBack: true, settledAfter: 1, mapping: 'mapped' })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.asked[0]?.message).toContain('Your router opened a port, and visitors still cannot dial it')
    expect(steps(w.asked[0])).toHaveLength(5)
  })

  it('tells it once for the two readings of one condition: the notice of the hole, and the router\'s, which says the same of the listening node', async () => {
    const w = world([SYMMETRIC, NOT_REACHED, NOT_REACHED], { fallsBack: true, settledAfter: 1 })
    await w.watch('site:https://a.example', 'a.example')
    await w.watch('site:https://a.example', 'a.example')
    expect(titles(w.asked)).toEqual(['Visitors cannot open this site now'])
  })

  it('does not tell the router\'s other reason either when the listening node reads router-not-public', async () => {
    const w = world([NO_RELAY, NOT_REACHED, NOT_REACHED], { fallsBack: true, settledAfter: 1, mapping: 'not-public' })
    await w.watch('site:https://a.example', 'a.example')
    await w.watch('site:https://a.example', 'a.example')
    expect(w.asked).toHaveLength(1)
    expect(w.asked[0]?.message).toContain('No public relay answered')
  })

  it('falls back even when the person named a relay and the node is reached through it, and tells nothing', async () => {
    const w = world([{ reachable: true, punch: 'symmetric-nat' }, { reachable: true }], { fallsBack: true, settledAfter: 1, relay: true })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.falls).toEqual(['symmetric-nat'])
    expect(w.recorded[0]).toEqual({ reach: 'relay' })
    expect(w.asked).toEqual([])
  })

  it('shows the notice of the hole as it was when the browser does not send the node back', async () => {
    const w = world([SYMMETRIC], { fallsBack: false })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.falls).toEqual(['symmetric-nat'])
    expect(titles(w.asked)).toEqual(['Visitors cannot open this site now'])
    expect(steps(w.asked[0])).toHaveLength(3)
    expect(w.asked[0]?.detail).not.toMatch(/Forward|IPv6/)
  })

  it('shows the notice of the hole as it was when the browser cannot send the node back at all', async () => {
    const w = world([SYMMETRIC])
    await w.watch('site:https://a.example', 'a.example')
    expect(steps(w.asked[0])).toHaveLength(3)
  })

  it('does not offer the steps that need a port when the node, sent back, does not yet listen', async () => {
    const asked: QuestionSpec[] = []
    const watch = createReachWatch({
      hasWay: () => true,
      settled: () => true,
      port: () => PORT,
      reachNow: async () => SYMMETRIC,
      reading: () => ({ reach: 'unreachable', reason: 'symmetric-nat' }),
      record: () => {},
      ask: async (_sender, spec) => { asked.push(spec); return { response: 0, checkboxChecked: false } },
      sleep: async () => {},
      fallBack: () => true,
      listens: () => false
    })
    await watch('site:https://a.example', 'a.example')
    expect(steps(asked[0])).toHaveLength(3)
  })

  it('asks the browser nothing of a node that is not punching, and shows the router\'s notice as ever', async () => {
    const w = world([NOT_REACHED, NOT_REACHED], { fallsBack: true })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.falls).toEqual([])
    expect(steps(w.asked[0])[1]).toBe(`2. Forward TCP port ${String(PORT)} to this computer, by hand, in your router`)
  })

  it('stops after its tries when the node never runs again, and shows nothing', async () => {
    const w = world([SYMMETRIC], { fallsBack: true })
    await w.watch('site:https://a.example', 'a.example')
    expect(w.asked).toEqual([])
    expect(w.reads[0]).toBe(1)
    expect(w.sleeps.length).toBe(40)
  })
})
