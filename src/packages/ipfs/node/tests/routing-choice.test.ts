// The node's page takes its routing from the package's lookup-service switch, read from the values its host is lent, and starts its node again when the switch is turned.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { ROUTING_OPTION } from '../../../../protocols/ipfs-node/protocol.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../../lookup-service-offer.js'
import { nodeArguments, routingModeOf } from '../config.js'
import { WATCH_MS, createRoutingChoice, lookupChoiceOf } from '../routing-choice.js'
import type { ValuesFetch } from '../routing-choice.js'

const lent = (text: unknown, status = 200): ValuesFetch => async () => ({ status, json: async () => ({ values: { [LOOKUP_SERVICE_VALUE]: text } }) })

/** A host whose switch the person can turn: what the page's fetch of the values answers now. */
function host (initial: string): { readonly ask: ValuesFetch, readonly set: (text: string) => void, readonly asked: string[] } {
  let text = initial
  const asked: string[] = []
  return { ask: async (path) => { asked.push(path); return await lent(text)(path) }, set: (next) => { text = next }, asked }
}

describe('the switch as the node\'s page reads it', () => {
  it('asks the host\'s values, and is on or off as they say', async () => {
    const asked: string[] = []
    expect(await lookupChoiceOf(async (path) => { asked.push(path); return await lent(LOOKUP_ON)(path) })).toBe(true)
    expect(asked).toEqual([OFFER_VALUES])
    expect(await lookupChoiceOf(lent(LOOKUP_OFF))).toBe(false)
  })

  it('is unknown, not off, for every answer that says neither: no values lent, one that fails, a text that is not the package\'s word, a body that is no values', async () => {
    for (const status of [404, 403, 500, 503]) expect(await lookupChoiceOf(lent(LOOKUP_ON, status)), String(status)).toBeUndefined()
    for (const text of ['ON', true, 1, null, '']) expect(await lookupChoiceOf(lent(text)), String(text)).toBeUndefined()
    expect(await lookupChoiceOf(async () => ({ status: 200, json: async () => null }))).toBeUndefined()
    expect(await lookupChoiceOf(async () => ({ status: 200, json: async () => ({ values: 'on' }) }))).toBeUndefined()
    expect(await lookupChoiceOf(async () => ({ status: 200, json: async () => { throw new SyntaxError('not json') } }))).toBeUndefined()
    expect(await lookupChoiceOf(async () => { throw new TypeError('failed to fetch') })).toBeUndefined()
  })
})

describe('the options a start of the node takes', () => {
  it('select the lookup services while the switch is on, and the IPFS network alone while it is off', async () => {
    const on = await createRoutingChoice({ ask: lent(LOOKUP_ON) }).take()
    expect(on).toEqual({ [ROUTING_OPTION]: 'auto' })
    expect(routingModeOf(on)).toBe('auto')
    const off = await createRoutingChoice({ ask: lent(LOOKUP_OFF) }).take()
    expect(off).toEqual({ [ROUTING_OPTION]: 'light-dht' })
    expect(routingModeOf(off)).toBe('light-dht')
  })

  it('reach the node as its arguments: the delegated routers are named only for the lookup services', async () => {
    const argumentsOf = (options: Readonly<Record<string, string>>): string[] => nodeArguments({ apiPort: 24_451, options })
    const on = argumentsOf(await createRoutingChoice({ ask: lent(LOOKUP_ON) }).take())
    expect(on).toContain('--delegated-router')
    expect(on[on.indexOf('--routing-mode') + 1]).toBe('auto')
    const off = argumentsOf(await createRoutingChoice({ ask: lent(LOOKUP_OFF) }).take())
    expect(off).not.toContain('--delegated-router')
    expect(off[off.indexOf('--routing-mode') + 1]).toBe('light-dht')
  })

  it('are the light DHT, which tells no service anything, whenever the switch cannot be read', async () => {
    for (const status of [404, 409, 500]) expect(await createRoutingChoice({ ask: lent(LOOKUP_ON, status) }).take(), String(status)).toEqual({ [ROUTING_OPTION]: 'light-dht' })
    expect(await createRoutingChoice({ ask: lent('maybe') }).take()).toEqual({ [ROUTING_OPTION]: 'light-dht' })
    expect(await createRoutingChoice({ ask: async () => { throw new TypeError('down') } }).take()).toEqual({ [ROUTING_OPTION]: 'light-dht' })
  })

  it('say in the page\'s log which routing a start took, and that the switch could not be read when it could not', async () => {
    const lines: string[] = []
    await createRoutingChoice({ ask: lent(LOOKUP_ON), log: (line) => { lines.push(line) } }).take()
    await createRoutingChoice({ ask: lent(LOOKUP_OFF), log: (line) => { lines.push(line) } }).take()
    await createRoutingChoice({ ask: lent(LOOKUP_ON, 404), log: (line) => { lines.push(line) } }).take()
    expect(lines).toEqual([
      '[ipfs-node] the node starts with the lookup services on',
      '[ipfs-node] the node starts with the lookup services off',
      '[ipfs-node] the lookup-service switch could not be read, so the node asks the IPFS network only'
    ])
  })

  it('are the switch as it stands at each start, so a node that starts again takes the choice the person made meanwhile', async () => {
    const lend = host(LOOKUP_ON)
    const choice = createRoutingChoice({ ask: lend.ask })
    expect(routingModeOf(await choice.take())).toBe('auto')
    lend.set(LOOKUP_OFF)
    expect(routingModeOf(await choice.take())).toBe('light-dht')
    lend.set(LOOKUP_ON)
    expect(routingModeOf(await choice.take())).toBe('auto')
  })
})

describe('the node while the switch is turned', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** A node that runs, as the lifecycle says it does, and counts how often it was ended and started again. */
  function node (running = true): { restarts: number, runs: boolean, running: () => boolean, restart: () => Promise<void> } {
    const watched = {
      restarts: 0,
      runs: running,
      running: () => watched.runs,
      restart: async () => { watched.restarts += 1 }
    }
    return watched
  }

  const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(WATCH_MS) }

  it('is started again when the switch differs from the one it started with, and not before', async () => {
    const lend = host(LOOKUP_ON)
    const lines: string[] = []
    const choice = createRoutingChoice({ ask: lend.ask, log: (line) => { lines.push(line) } })
    const running = node()
    await choice.take()
    const stop = choice.watch(running)
    await settle()
    await settle()
    expect(running.restarts, 'nothing changed').toBe(0)
    lend.set(LOOKUP_OFF)
    await settle()
    expect(running.restarts).toBe(1)
    expect(lines).toContain('[ipfs-node] the lookup-service switch was turned off, so the node starts again')
    stop()
  })

  it('is started again for a switch turned on as well as for one turned off', async () => {
    const lend = host(LOOKUP_OFF)
    const choice = createRoutingChoice({ ask: lend.ask })
    const running = node()
    await choice.take()
    const stop = choice.watch(running)
    lend.set(LOOKUP_ON)
    await settle()
    expect(running.restarts).toBe(1)
    stop()
  })

  it('compares the switch with what the latest start took: the restart it asked for ends the difference, and the next change is a new one', async () => {
    const lend = host(LOOKUP_ON)
    const choice = createRoutingChoice({ ask: lend.ask })
    const running = node()
    // The restart starts the node again, which takes the switch as it stands.
    running.restart = async () => { running.restarts += 1; await choice.take() }
    await choice.take()
    const stop = choice.watch(running)
    lend.set(LOOKUP_OFF)
    await settle()
    await settle()
    await settle()
    expect(running.restarts, 'one restart for one change').toBe(1)
    lend.set(LOOKUP_ON)
    await settle()
    expect(running.restarts).toBe(2)
    stop()
  })

  it('is started again without the lookup services when the switch cannot be read, whatever way it fails, and its next start reads the switch again', async () => {
    const failures: Array<[string, ValuesFetch]> = [
      ['a request that fails', async () => { throw new TypeError('down') }],
      ['an answer that is not 200', async () => await lent(LOOKUP_ON, 500)('')],
      ['a values body that is not json', async () => ({ status: 200, json: async () => { throw new SyntaxError('not json') } })]
    ]
    for (const [name, fail] of failures) {
      const lend = host(LOOKUP_ON)
      let down = false
      const lines: string[] = []
      const choice = createRoutingChoice({ ask: async (path) => down ? await fail(path) : await lend.ask(path), log: (line) => { lines.push(line) } })
      const running = node()
      let taken: Readonly<Record<string, string>> | undefined
      running.restart = async () => { running.restarts += 1; taken = await choice.take() }
      expect(routingModeOf(await choice.take()), name).toBe('auto')
      const stop = choice.watch(running)
      await settle()
      expect(running.restarts, `${name}: nothing failed yet`).toBe(0)
      down = true
      await settle()
      expect(running.restarts, name).toBe(1)
      expect(routingModeOf(taken ?? {}), `${name}: the restart takes the routing that asks no lookup service`).toBe('light-dht')
      expect(lines, name).toContain('[ipfs-node] the lookup-service switch could not be read, so the node starts again asking the IPFS network only')
      await settle()
      await settle()
      expect(running.restarts, `${name}: one restart for one failure, the node is on light-dht now`).toBe(1)
      down = false
      await settle()
      expect(running.restarts, `${name}: a switch that reads on again is a change from light-dht`).toBe(2)
      expect(routingModeOf(taken ?? {}), name).toBe('auto')
      stop()
    }
  })

  it('leaves a node that started without the lookup services alone when the switch cannot be read', async () => {
    for (const fail of [async () => { throw new TypeError('down') }, lent(LOOKUP_ON, 500)] as ValuesFetch[]) {
      const lend = host(LOOKUP_OFF)
      let down = false
      const choice = createRoutingChoice({ ask: async (path) => down ? await fail(path) : await lend.ask(path) })
      const running = node()
      expect(routingModeOf(await choice.take())).toBe('light-dht')
      const stop = choice.watch(running)
      down = true
      await settle()
      await settle()
      expect(running.restarts).toBe(0)
      stop()
    }
    // A node whose start could not read the switch is on light-dht as well, and a failed look leaves it there.
    const unread = createRoutingChoice({ ask: async () => { throw new TypeError('down') } })
    const running = node()
    expect(routingModeOf(await unread.take())).toBe('light-dht')
    const stop = unread.watch(running)
    await settle()
    await settle()
    expect(running.restarts).toBe(0)
    stop()
  })

  it('asks nothing while the node does not run, and reads the switch again when a connection starts it', async () => {
    const lend = host(LOOKUP_ON)
    const choice = createRoutingChoice({ ask: lend.ask })
    const stopped = node(false)
    await choice.take()
    const asked = lend.asked.length
    const stop = choice.watch(stopped)
    lend.set(LOOKUP_OFF)
    await settle()
    await settle()
    expect(lend.asked.length, 'no ask while it does not run').toBe(asked)
    expect(stopped.restarts).toBe(0)
    stopped.runs = true
    expect(routingModeOf(await choice.take()), 'its next start takes the choice made meanwhile').toBe('light-dht')
    stop()
  })

  it('keeps looking after a restart that failed, and stops when told to', async () => {
    const lend = host(LOOKUP_ON)
    const choice = createRoutingChoice({ ask: lend.ask })
    const running = node()
    let fail = true
    running.restart = async () => { running.restarts += 1; if (fail) throw new Error('could not'); await choice.take() }
    await choice.take()
    const stop = choice.watch(running)
    lend.set(LOOKUP_OFF)
    await settle()
    expect(running.restarts).toBe(1)
    fail = false
    await settle()
    expect(running.restarts, 'tried again at the next look').toBe(2)
    stop()
    lend.set(LOOKUP_ON)
    await settle()
    await settle()
    expect(running.restarts, 'no look after stop').toBe(2)
  })

  it('never asks twice at once, however slowly the host answers', async () => {
    let answering = 0
    let most = 0
    const choice = createRoutingChoice({
      ask: async () => {
        answering += 1
        most = Math.max(most, answering)
        await new Promise((resolve) => setTimeout(resolve, WATCH_MS * 3))
        answering -= 1
        return await lent(LOOKUP_ON)('')
      }
    })
    const take = choice.take()
    await vi.advanceTimersByTimeAsync(WATCH_MS * 3)
    await take
    const stop = choice.watch(node())
    await vi.advanceTimersByTimeAsync(WATCH_MS * 10)
    expect(most).toBe(1)
    stop()
  })
})
