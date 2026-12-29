import { createServer } from 'node:net'
import { createSocket } from 'node:dgram'
import type { AddressInfo, Server } from 'node:net'
import type { Socket as DgramSocket } from 'node:dgram'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { listenTcp } from '../adapters/node-adapters.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import type { Broker } from '../broker-contracts.js'

// What a page can time of `orivon.net.listen` and `udpBind` on a port held for another principal, against a port another program really holds, through the real adapters. The adapters
// skip a held port with no system call, so its refusal returns before the system's own refusal of a taken port would. This file MEASURES that and reports it; it asserts only what it can
// prove: every answer reads alike and nothing is opened on the held port. Whether a page can read the difference is PROVISIONAL, and a run that sees no gap here proves nothing on another
// machine or another system (Windows binds through Winsock and reports a failed bind later than Linux does): the Windows and macOS run is owed.
//
// Each round times the held port and two taken ports, in a random order, one at a time, around the broker's call. The two-sample Kolmogorov-Smirnov statistic D of held against taken is
// printed beside D of the two taken ports against each other, which is the noise between two genuinely taken ports, and the critical value at the 0.001 level. A gap is "seen" when D reaches
// it. The same harness is also run against the held port's answer with a fixed pause added, so the line says how small a gap it reads on this machine. Nothing here fails on a gap: a gap that is
// seen is the finding, recorded under the lane's TODO line; the day a pause or a stand-in dial closes it, the report line becomes the assertion.

const C_001 = 1.949
const SLOW_REFUSAL_MS = 100
const FAST_ROUNDS = 300
const SLOW_ROUNDS = 20
const ROOM = '1024-65535'
const ADDED_PAUSE_NS = 250_000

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

const criticalValue = (rounds: number): number => C_001 * Math.sqrt(2 / rounds)

function median (values: readonly number[]): number {
  const sorted = [...values].sort((x, y) => x - y)
  return sorted[Math.floor(sorted.length / 2)] ?? NaN
}

function shuffled<T> (items: readonly T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j] as T, copy[i] as T]
  }
  return copy
}

const seenByThePage = (error: { code: string, message: string, platformCode?: string }): string => JSON.stringify({ code: error.code, message: error.message, platformCode: error.platformCode })

async function freeTcpPort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

async function freeUdpPort (): Promise<number> {
  const probe = createSocket('udp4')
  await new Promise<void>((resolve) => { probe.bind(0, '127.0.0.1', resolve) })
  const { port } = probe.address()
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

interface Ports {
  readonly held: number
  readonly taken: readonly [number, number]
}

interface Stage {
  readonly broker: Broker
  readonly tcp: Ports
  readonly udp: Ports
  readonly stop: () => Promise<void>
}

/** A broker over the real adapters, one held port for each kind, and two ports a program on this machine really holds for each. */
async function stage (): Promise<Stage> {
  const holders: Array<Server | DgramSocket> = []
  const takenTcp = async (): Promise<number> => {
    const server = createServer()
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    holders.push(server)
    return (server.address() as AddressInfo).port
  }
  const takenUdp = async (): Promise<number> => {
    const socket = createSocket('udp4')
    await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
    holders.push(socket)
    return socket.address().port
  }
  const tcp: Ports = { held: await freeTcpPort(), taken: [await takenTcp(), await takenTcp()] }
  const udp: Ports = { held: await freeUdpPort(), taken: [await takenUdp(), await takenUdp()] }
  const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set([tcp.held, udp.held]), nodes: () => new Set(), declared: () => [], routeFront: () => false })
  const broker = createBroker(baseDeps({ ownLoopbackPort, listen: listenTcp, bind: bindUdp }))
  broker.registerApp(APP, manifestWith({ net: { tcp: { listen: { local: [ROOM] } }, udp: { bind: { local: [ROOM] } } } }))
  await broker.grant(APP, 'tcp.listen.local', [ROOM])
  await broker.grant(APP, 'udp.bind.local', [ROOM])
  const stop = async (): Promise<void> => {
    for (const holder of holders) await new Promise<void>((resolve) => { holder.close(() => { resolve() }) })
  }
  return { broker, tcp, udp, stop }
}

type Attempt = (port: number) => Promise<{ code: string, message: string, platformCode?: string }>

interface Sample {
  readonly held: number[]
  readonly heldPaused: number[]
  readonly first: number[]
  readonly second: number[]
  readonly answers: Set<string>
}

function pause (ns: number): void {
  const until = process.hrtime.bigint() + BigInt(ns)
  while (process.hrtime.bigint() < until) { /* a busy pause: a timer would be coarser than the gap read */ }
}

/** Rounds of the held port and the two taken ports in a random order, one at a time, each timed around the broker's call; the held port's time is also kept with a fixed pause added. */
async function sample (ports: Ports, rounds: number, attempt: Attempt): Promise<Sample> {
  const out: Sample = { held: [], heldPaused: [], first: [], second: [], answers: new Set() }
  const series = [['held', ports.held, out.held], ['first', ports.taken[0], out.first], ['second', ports.taken[1], out.second]] as const
  for (let round = 0; round < rounds; round += 1) {
    for (const [name, port, times] of shuffled(series)) {
      const began = process.hrtime.bigint()
      const answer = await attempt(port)
      const took = Number(process.hrtime.bigint() - began)
      times.push(took)
      if (name === 'held') out.heldPaused.push(took + ADDED_PAUSE_NS)
      out.answers.add(seenByThePage(answer))
    }
  }
  return out
}

async function roundsFor (ports: Ports, attempt: Attempt): Promise<number> {
  const began = Date.now()
  await attempt(ports.taken[0])
  return Date.now() - began < SLOW_REFUSAL_MS ? FAST_ROUNDS : SLOW_ROUNDS
}

const micro = (nanoseconds: number): string => (nanoseconds / 1000).toFixed(1)

describe('the time a refusal takes, held port against a port another program holds', () => {
  let on: Stage
  beforeAll(async () => { on = await stage() }, 30_000)
  afterAll(async () => { await on.stop() })

  const kinds: ReadonlyArray<readonly [string, (stage: Stage) => Ports, (stage: Stage) => Attempt]> = [
    ['listen', (stage) => stage.tcp, (stage) => async (port) => await rejection(stage.broker.net.listen(APP, { port }))],
    ['udpBind', (stage) => stage.udp, (stage) => async (port) => await rejection(stage.broker.net.udpBind(APP, { port }))]
  ]

  it.each(kinds)('%s: every answer reads alike, nothing opens on the held port, and the difference in time is measured', async (name, portsOf, attemptOf) => {
    const ports = portsOf(on)
    const attempt = attemptOf(on)
    const rounds = await roundsFor(ports, attempt)

    const times = await sample(ports, rounds, attempt)
    const gap = ksStatistic(times.held, times.first)
    const noise = ksStatistic(times.first, times.second)
    const power = ksStatistic(times.heldPaused, times.first)
    const critical = criticalValue(rounds)

    const verdict = gap >= critical ? 'A GAP IS SEEN' : 'no gap seen at this size (not a proof that there is none)'
    console.info(`[held-port timing] ${name}: ${verdict}; D(held, taken)=${gap.toFixed(3)} against ${critical.toFixed(3)} at ${String(rounds)} rounds; D(taken, taken)=${noise.toFixed(3)}; `
      + `medians (us) held ${micro(median(times.held))}, taken ${micro(median(times.first))} and ${micro(median(times.second))}; `
      + `with ${String(ADDED_PAUSE_NS / 1000)} us added to the held time D=${power.toFixed(3)} (${power >= critical ? 'the harness reads a gap of that size here' : 'the harness does not read a gap of that size here: no verdict above stands'})`)

    expect(times.answers.size, `every answer reads alike (${JSON.stringify([...times.answers])})`).toBe(1)
    expect(JSON.parse([...times.answers][0] ?? '{}'), 'the answer of a taken port').toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    expect(await bindable(name, ports.held), 'the held port is free still: nothing was opened on it').toBe(true)
  }, 20 * 60_000)
})

/** Whether `port` can be bound now: nothing the broker did left it held. */
async function bindable (kind: string, port: number): Promise<boolean> {
  if (kind === 'udpBind') {
    const socket = createSocket('udp4')
    const bound = await new Promise<boolean>((resolve) => { socket.once('error', () => { resolve(false) }); socket.bind(port, '127.0.0.1', () => { resolve(true) }) })
    await new Promise<void>((resolve) => { try { socket.close(() => { resolve() }) } catch { resolve() } })
    return bound
  }
  const server = createServer()
  const bound = await new Promise<boolean>((resolve) => { server.once('error', () => { resolve(false) }); server.listen(port, '127.0.0.1', () => { resolve(true) }) })
  if (bound) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return bound
}
