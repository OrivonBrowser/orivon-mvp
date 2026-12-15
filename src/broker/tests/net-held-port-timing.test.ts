import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { dialTcp } from '../adapters/node-adapters.js'
import { dialTls } from '../adapters/tls-adapter.js'
import { createClosedPort } from '../adapters/closed-port.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import type { Broker } from '../broker-contracts.js'
import type { ClosedPort } from '../broker-options.js'

// What a page can time of `orivon.net.connect` and `connectSecure`, against real sockets and the real dials: a port held for another principal takes the time a closed port takes, because it is
// dialled as one (the port kept closed in its place). The round trip of a held port and of two free ports is timed in a random order, one at a time, and the two-sample Kolmogorov-Smirnov
// statistic of held against free must stay under its critical value at the 0.001 level. A broker built with no port kept closed answers a held port at once, and the same harness must see that
// (D at or above the critical value), or the check above could pass because it cannot see the gap. The failure message names the statistic between the two free ports, which is the noise
// between two genuinely closed ports, so a noisy machine reads differently from a real gap. Linux and macOS refuse a closed loopback port in microseconds; Windows retries for about a second.

const C_001 = 1.949
const SLOW_DIAL_MS = 100
const FAST_ROUNDS = 300
const SLOW_ROUNDS = 20
const ROOM = '1024-65535'

const seenByThePage = (error: { code: string, message: string, platformCode?: string, handleId?: string }): string =>
  JSON.stringify({ code: error.code, message: error.message, platformCode: error.platformCode, handleId: error.handleId })

/** The two-sample Kolmogorov-Smirnov statistic: the largest distance between the two empirical distributions. */
function ksStatistic (a: readonly number[], b: readonly number[]): number {
  const left = [...a].sort((x, y) => x - y)
  const right = [...b].sort((x, y) => x - y)
  let i = 0
  let j = 0
  let worst = 0
  while (i < left.length && j < right.length) {
    const value = Math.min(left[i] ?? Infinity, right[j] ?? Infinity)
    while (i < left.length && (left[i] ?? Infinity) <= value) i += 1
    while (j < right.length && (right[j] ?? Infinity) <= value) j += 1
    worst = Math.max(worst, Math.abs(i / left.length - j / right.length))
  }
  return worst
}

/** The statistic above which two samples of `rounds` each are drawn from different distributions, at the 0.001 level. */
function criticalValue (rounds: number): number {
  return C_001 * Math.sqrt(2 / rounds)
}

function shuffled<T> (items: readonly T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j] as T, copy[i] as T]
  }
  return copy
}

async function freePort (avoid: readonly number[]): Promise<number> {
  for (;;) {
    const probe = createServer()
    await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
    const { port } = probe.address() as AddressInfo
    await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
    if (!avoid.includes(port)) return port
  }
}

async function until<T> (read: () => T | undefined): Promise<T> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('timed out waiting for the port kept closed')
    await new Promise((resolve) => { setTimeout(resolve, 5) })
  }
}

interface Stage {
  readonly broker: Broker
  readonly held: number
  readonly free: readonly [number, number]
  readonly accepted: () => number
  readonly stop: () => Promise<void>
}

/** A real listener held through the check the browser uses, two free ports, and a broker that dials for real with a loopback grant for both. */
async function stage (keepClosed: boolean): Promise<Stage> {
  let accepted = 0
  const server: Server = createServer((socket) => { accepted += 1; socket.destroy() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const held = (server.address() as AddressInfo).port
  const closedPort: ClosedPort | undefined = keepClosed ? createClosedPort((port) => port === held) : undefined
  const kept = closedPort === undefined ? undefined : await until(() => closedPort.current())
  const first = await freePort([held, ...(kept === undefined ? [] : [kept])])
  const second = await freePort([held, first, ...(kept === undefined ? [] : [kept])])
  const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set([held]), nodes: () => new Set(), declared: () => [], routeFront: () => false, closed: () => closedPort?.current() })
  const broker = createBroker(baseDeps({ dial: dialTcp, dialSecure: dialTls, ownLoopbackPort, ...(closedPort === undefined ? {} : { closedPort }) }))
  const patterns = [`127.0.0.1:${ROOM}`, `localhost:${ROOM}`]
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: patterns }, https: { connect: patterns } } }))
  await broker.grant(APP, 'tcp.connect', patterns)
  await broker.grant(APP, 'https.connect', patterns)
  return { broker, held, free: [first, second], accepted: () => accepted, stop: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) } }
}

interface Sample {
  readonly held: number[]
  readonly first: number[]
  readonly second: number[]
  readonly answers: Set<string>
}

type Attempt = (port: number) => Promise<{ readonly error: { code: string, message: string, platformCode?: string, handleId?: string } }>

/** Rounds of the held port and the two free ports, in a random order each round, one at a time, each timed around the broker's call. */
async function sample (on: Stage, rounds: number, attempt: Attempt): Promise<Sample> {
  const out: Sample = { held: [], first: [], second: [], answers: new Set() }
  const series = [['held', on.held, out.held], ['first', on.free[0], out.first], ['second', on.free[1], out.second]] as const
  for (let round = 0; round < rounds; round += 1) {
    for (const [, port, times] of shuffled(series)) {
      const began = process.hrtime.bigint()
      const answer = await attempt(port)
      times.push(Number(process.hrtime.bigint() - began))
      out.answers.add(seenByThePage(answer.error))
    }
  }
  return out
}

/** How many rounds the machine can afford: a refusal that takes a second (Windows) is sampled a few times, one that takes microseconds many. */
async function roundsFor (on: Stage, attempt: Attempt): Promise<number> {
  const began = Date.now()
  await attempt(on.free[0])
  return Date.now() - began < SLOW_DIAL_MS ? FAST_ROUNDS : SLOW_ROUNDS
}

const variants: ReadonlyArray<readonly [string, (on: Stage, host: string) => Attempt, string]> = [
  ['connect to 127.0.0.1', (on, host) => async (port) => ({ error: await rejection(on.broker.net.connect(APP, { host, port })) }), '127.0.0.1'],
  ['connect to localhost', (on, host) => async (port) => ({ error: await rejection(on.broker.net.connect(APP, { host, port })) }), 'localhost'],
  ['connectSecure to 127.0.0.1', (on, host) => async (port) => ({ error: await rejection(on.broker.net.connectSecure(APP, { host, port, rejectUnauthorized: false })) }), '127.0.0.1']
]

const TEST_MS = 20 * 60_000

describe('the time a refusal takes, held port against closed port', () => {
  let kept: Stage
  let unkept: Stage
  beforeAll(async () => {
    kept = await stage(true)
    unkept = await stage(false)
  }, 30_000)
  afterAll(async () => {
    await kept.stop()
    await unkept.stop()
  })

  it.each(variants)('%s: a held port takes the time a closed port takes, to within the noise between two closed ports', async (_name, build, host) => {
    const attempt = build(kept, host)
    const rounds = await roundsFor(kept, attempt)

    const times = await sample(kept, rounds, attempt)
    const gap = ksStatistic(times.held, times.first)
    const noise = ksStatistic(times.first, times.second)

    expect(kept.accepted(), 'the held port\'s listener saw a connection').toBe(0)
    expect(times.answers.size, `every answer reads alike (${JSON.stringify([...times.answers])})`).toBe(1)
    expect(gap, `D(held, free)=${gap.toFixed(3)} against ${criticalValue(rounds).toFixed(3)} at ${String(rounds)} rounds; D(free, free)=${noise.toFixed(3)}`).toBeLessThan(criticalValue(rounds))
  }, TEST_MS)

  // The same harness on a broker that answers a held port at once: it must see the gap that the port kept closed removes, or the assertion above could pass for the harness's own blindness.
  it.each(variants)('%s: the harness sees a held port answered at once, with no port kept closed', async (_name, build, host) => {
    const attempt = build(unkept, host)
    const rounds = await roundsFor(unkept, attempt)

    const times = await sample(unkept, rounds, attempt)
    const gap = ksStatistic(times.held, times.first)

    expect(unkept.accepted()).toBe(0)
    expect(gap, `D(held, free)=${gap.toFixed(3)} against ${criticalValue(rounds).toFixed(3)} at ${String(rounds)} rounds`).toBeGreaterThanOrEqual(criticalValue(rounds))
  }, TEST_MS)
})
