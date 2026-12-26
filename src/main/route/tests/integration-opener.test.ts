// The opener a front uses for a host on the integration path: what it refuses before anything is asked, what each answer of the name
// chain makes it dial, and that no answer, however it fails, ends with a dial the answer did not name.

import { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameDecision } from '../../../protocols/name-router.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import { FrontRefusal, ROUTED_NAME_NOT_CARRIED } from '../front.js'
import type { FrontTarget } from '../front.js'
import { createFrontCounts } from '../integration-counts.js'
import { ASK_MARGIN_MS, CHROMIUM_CONNECT_WAIT_MS, createIntegrationOpener, MAX_ADDRESSES_TRIED, NAME_BUSY, NAME_NEEDS_HTTPS, NAME_NO_PUBLIC_ADDRESS, NAME_NOT_HERE, NAME_PORT_NOT_CARRIED, NAME_TIMED_OUT, NAME_UNDECIDED, OUTCOME_SLACK_MS } from '../integration-opener.js'
import { createAskLimit } from '../ask-limit.js'
import { createHostConnections } from '../host-connections.js'
import type { HostConnections } from '../host-connections.js'
import { RelayRefusal } from '../name-relay/relay-failures.js'
import type { AskLimit } from '../ask-limit.js'
import { NameOutcomeBusy } from '../../verifier/name-outcome-asker.js'
import type { TunnelKind } from '../route-state.js'
import type { IntegrationRoute, IntegrationShared } from '../integration-opener.js'

afterEach(() => { vi.useRealTimers() })

const PUBLIC_A = '93.184.216.34'
const PUBLIC_B = '8.8.8.8'
const PUBLIC_V6 = '2606:4700::1111'

const tagged = (tag: string): Socket => Object.assign(new Socket(), { tag })
const tagOf = (socket: Socket): string => (socket as Socket & { tag: string }).tag

function targetOf (host: string, port = 443, signal: AbortSignal = new AbortController().signal): FrontTarget {
  const authority = host.includes(':') ? `[${host}]` : host
  return { host, port, url: `${port === 80 ? 'http' : 'https'}://${authority}${port === 80 || port === 443 ? '' : `:${String(port)}`}/`, signal }
}

async function refusal (attempt: Promise<unknown>): Promise<FrontRefusal> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(FrontRefusal)
  return error as FrontRefusal
}

function rig (options: {
  outcome?: NameOutcome | (() => Promise<NameOutcome>) | unknown
  verifier?: (port: 443 | 80, tunnel: TunnelKind | undefined) => number | undefined
  verifierDial?: () => Promise<Socket>
  connections?: HostConnections
  addressDial?: (address: string) => Promise<Socket>
  pace?: RoutePace
  addressDials?: Record<string, Error | 'ok'>
  engineDial?: Error | 'ok'
  engineHold?: () => Promise<Socket>
  mayDial?: (address: string) => boolean
  portOf?: (address: string, port: number) => number
  groups?: Parameters<NameRouter['setGroups']>[0]
  clientWaitMs?: number
  tunnel?: TunnelKind | undefined
  asks?: AskLimit
} = {}) {
  const router = new NameRouter()
  router.setGroups(options.groups ?? [{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }, { key: '.com', rows: [{ kind: 'engine', id: 'chromium', state: 'on' }] }])
  const asked: string[] = []
  const askedOn: Array<TunnelKind | undefined> = []
  const signals: AbortSignal[] = []
  const dials: string[] = []
  const counts = createFrontCounts('name')
  const outcome = options.outcome ?? { kind: 'content' }
  const shared: IntegrationShared = {
    router,
    askOutcome: async (host, via, signal) => {
      asked.push(host)
      askedOn.push(via)
      signals.push(signal)
      return typeof outcome === 'function' ? await (outcome as () => Promise<NameOutcome>)() : outcome as NameOutcome
    },
    verifierPort: options.verifier ?? ((port) => port === 443 ? 4443 : undefined),
    ...(options.connections === undefined ? {} : { connections: options.connections }),
    dialVerifier: async (port) => { dials.push(`verifier:${String(port)}`); return options.verifierDial === undefined ? tagged(`verifier:${String(port)}`) : await options.verifierDial() },
    ...(options.mayDial === undefined ? {} : { mayDial: options.mayDial }),
    ...(options.portOf === undefined ? {} : { portOf: options.portOf })
  }
  const route: IntegrationRoute = {
    counts,
    pace: options.pace ?? DIRECT_ROUTE,
    tunnel: options.tunnel,
    asks: options.asks ?? createAskLimit(),
    ...(options.clientWaitMs === undefined ? {} : { clientWaitMs: options.clientWaitMs }),
    dialAddress: async (target, address) => {
      dials.push(`address:${address}:${String(target.port)}`)
      const answer = options.addressDials?.[address] ?? 'ok'
      if (answer !== 'ok') throw answer
      return options.addressDial === undefined ? tagged(`address:${address}`) : await options.addressDial(address)
    },
    dialEngine: async (target) => {
      dials.push(`engine:${target.host}:${String(target.port)}`)
      if (options.engineDial !== undefined && options.engineDial !== 'ok') throw options.engineDial
      return options.engineHold === undefined ? tagged('engine') : await options.engineHold()
    }
  }
  return { open: createIntegrationOpener(shared), route, router, asked, askedOn, signals, dials, counts }
}

describe('what the opener refuses before it asks the chain anything', () => {
  it('refuses a host the router puts on the engine path, and a name that is no URL', async () => {
    const { open, route, asked, dials, counts } = rig()
    expect((await refusal(open(targetOf('example.com'), route))).reason).toBe(NAME_NOT_HERE)
    expect((await refusal(open(targetOf('localhost'), route))).status).toBe(403)
    expect((await refusal(open({ host: 'x.orv', port: 443, url: 'not a url', signal: new AbortController().signal }, route))).status).toBe(403)
    expect(asked).toEqual([])
    expect(dials).toEqual([])
    expect(counts.reading()).toMatchObject({ refused: 3, lastRefusal: 'not-integration' })
  })

  it.each(['shop.orv.', 'shop.orv..', 'a..orv', '.orv.'])('refuses the spelling %s with the words of a name no route carries', async (host) => {
    const { open, route, asked, counts } = rig()
    const refused = await refusal(open({ host, port: 443, url: `https://${host}/`, signal: new AbortController().signal }, route))
    expect(refused.status).toBe(403)
    expect(refused.reason).toBe(ROUTED_NAME_NOT_CARRIED)
    expect(asked).toEqual([])
    expect(counts.reading().lastRefusal).toBe('spelling')
  })

  it.each([8443, 22, 5000, 65535])('refuses port %i: only 443 and 80 are carried', async (port) => {
    const { open, route, asked, counts } = rig()
    const refused = await refusal(open(targetOf('shop.orv', port), route))
    expect(refused.reason).toBe(NAME_PORT_NOT_CARRIED)
    expect(asked).toEqual([])
    expect(counts.reading().lastRefusal).toBe('port')
  })

  it('reads the host the way Chromium does, so one spelling is asked about and decided', async () => {
    const { open, route, asked, router } = rig()
    await open({ host: 'Shop.ORV', port: 443, url: 'https://Shop.ORV/', signal: new AbortController().signal }, route)
    expect(asked).toEqual(['shop.orv'])
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
  })
})

describe('a name under a found domain', () => {
  // A `*` group with an integration row above the engine puts every name on the path; a domain found for a proxy is a group of its own with the engine row alone, so its names are not.
  const groups = [
    { key: '*', rows: [{ kind: 'integration' as const, id: 'resolver', state: 'on' as const }] },
    { key: '.tunnelled', rows: [{ kind: 'engine' as const, id: 'found:.tunnelled', state: 'on' as const }] }
  ]

  it.each(['shop.tunnelled', 'sub.shop.tunnelled', 'SHOP.TUNNELLED'])('is no host of the integration path, so the chain is never asked about %s', async (host) => {
    const { open, route, asked, dials, counts } = rig({ groups })
    const refused = await refusal(open(targetOf(host), route))
    expect(refused.status).toBe(403)
    expect(refused.reason).toBe(NAME_NOT_HERE)
    expect({ asked, dials }).toEqual({ asked: [], dials: [] })
    expect(counts.reading()).toMatchObject({ refused: 1, lastRefusal: 'not-integration' })
  })

  it('does not stop an ordinary name under the same groups', async () => {
    const { open, route, asked } = rig({ groups })
    await open(targetOf('example.com'), route)
    expect(asked).toEqual(['example.com'])
  })
})


describe('content and every way the chain ends without something to dial', () => {
  it.each<NameOutcome>([
    { kind: 'content' },
    { kind: 'stop', reason: 'not-found' },
    { kind: 'stop', reason: 'stopped' },
    { kind: 'stop', reason: 'revoked' }
  ])('dials the verifier\'s own listener for %j, and records content', async (outcome) => {
    const { open, route, router, dials, counts } = rig({ outcome })
    const socket = await open(targetOf('shop.orv'), route)
    expect(tagOf(socket)).toBe('verifier:4443')
    expect(dials).toEqual(['verifier:4443'])
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
    expect(counts.reading()).toMatchObject({ content: 1, address: 0, engine: 0, refused: 0 })
  })

  it.each<TunnelKind | undefined>([undefined, 'nym', 'socks5', 'integration'])('dials the verifier\'s listener of the route the front is on (%s), which is how the verifier knows the route of every request it carries', async (tunnel) => {
    const { open, route, dials } = rig({ tunnel, verifier: (port, via) => port === 443 ? 4000 + ['', 'nym', 'socks5', 'integration'].indexOf(via ?? '') : undefined })
    const socket = await open(targetOf('shop.orv'), route)
    const expected = `verifier:${String(4000 + ['', 'nym', 'socks5', 'integration'].indexOf(tunnel ?? ''))}`
    expect(tagOf(socket)).toBe(expected)
    expect(dials).toEqual([expected])
  })

  it('has no http listener of the verifier to dial for port 80 today, and says so instead of sending plain http anywhere', async () => {
    const { open, route, dials, router, counts } = rig()
    const refused = await refusal(open(targetOf('shop.orv', 80), route))
    expect(refused.status).toBe(403)
    expect(refused.reason).toBe(NAME_NEEDS_HTTPS)
    expect(dials).toEqual([])
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading().lastRefusal).toBe('no-listener')
  })

  it('dials the verifier\'s http listener for port 80 once it has one', async () => {
    const { open, route, dials } = rig({ verifier: (port) => port === 80 ? 8080 : 4443 })
    expect(tagOf(await open(targetOf('shop.orv', 80), route))).toBe('verifier:8080')
    expect(dials).toEqual(['verifier:8080'])
  })

  it('counts a verifier that did not answer as a refusal, with a reason that names no one', async () => {
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'r', state: 'on' }] }])
    const counts = createFrontCounts('tunnel')
    const open = createIntegrationOpener({ router, askOutcome: async () => ({ kind: 'content' }), verifierPort: () => 4443, dialVerifier: async () => { throw new Error('ECONNREFUSED 127.0.0.1:4443') } })
    const refused = await refusal(open(targetOf('shop.orv'), { counts, pace: DIRECT_ROUTE, tunnel: undefined, asks: createAskLimit(), dialAddress: async () => tagged('a'), dialEngine: async () => tagged('e') }))
    expect(refused.status).toBe(502)
    expect(refused.reason).not.toContain('4443')
    expect(counts.reading()).toMatchObject({ content: 0, refused: 1, lastRefusal: 'dial-failed' })
  })
})

describe('an address answer', () => {
  it.each(['address', 'engine'] as const)('fails once the connection of a host that stood as content and is now answered %s, so no stamped request is carried there', async (kind) => {
    const { open, route, router, dials, counts } = rig({ outcome: kind === 'engine' ? { kind } : { kind, addresses: [PUBLIC_A] } })
    router.record('shop.orv', 'content', undefined)
    await expect(open(targetOf('shop.orv'), route)).rejects.toBeInstanceOf(FrontRefusal)
    expect(router.decisionOf('shop.orv', undefined)).toBe(kind)
    expect(counts.reading()).toMatchObject({ refused: 1, lastRefusal: 'answer-moved' })
    await open(targetOf('shop.orv'), route)
    expect(counts.reading()).toMatchObject({ [kind]: 1, refused: 1 })
  })

  it('dials the address through the route and records address', async () => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] } })
    const socket = await open(targetOf('shop.orv', 80), route)
    expect(tagOf(socket)).toBe(`address:${PUBLIC_A}`)
    expect(dials).toEqual([`address:${PUBLIC_A}:80`])
    expect(router.decisionOf('shop.orv', undefined)).toBe('address')
    expect(counts.reading()).toMatchObject({ address: 1, content: 0 })
  })

  it('records the providers the answer was proven through with the decision, once the dial has resolved, and records none for an answer that named none', async () => {
    const proven = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A], provedBy: ['na', 'nb'] } })
    await proven.open(targetOf('shop.orv'), proven.route)
    expect(proven.router.answerOf('shop.orv', undefined)).toEqual({ decision: 'address', rows: ['resolver'], provedBy: ['na', 'nb'] })
    const unnamed = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] } })
    await unnamed.open(targetOf('shop.orv'), unnamed.route)
    expect(unnamed.router.answerOf('shop.orv', undefined)).toEqual({ decision: 'address', rows: ['resolver'] })
    const failing = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A], provedBy: ['na'] }, addressDials: { [PUBLIC_A]: new Error('refused') } })
    await refusal(failing.open(targetOf('shop.orv'), failing.route))
    expect(failing.router.provedByOf('shop.orv', undefined)).toEqual([])
  })

  it.each([
    ['loopback', '127.0.0.1'],
    ['a private address', '10.0.0.5'],
    ['a private address of the home network', '192.168.1.20'],
    ['link-local (cloud metadata)', '169.254.169.254'],
    ['the unspecified address', '0.0.0.0'],
    ['IPv6 loopback', '::1'],
    ['an IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['a name', 'shop.example'],
    ['a decimal number Node would read as an address', '2130706433']
  ])('refuses 403 when the only address is %s, and dials nothing', async (_why, address) => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'address', addresses: [address] } })
    const refused = await refusal(open(targetOf('shop.orv'), route))
    expect(refused.status).toBe(403)
    expect(refused.reason).toBe(NAME_NO_PUBLIC_ADDRESS)
    expect(dials).toEqual([])
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading().lastRefusal).toBe('no-public-address')
  })

  it('keeps only the public addresses, in the order given, and tries the next when one fails', async () => {
    const { open, route, dials } = rig({
      outcome: { kind: 'address', addresses: ['127.0.0.1', PUBLIC_A, '10.1.1.1', PUBLIC_V6, PUBLIC_B] },
      addressDials: { [PUBLIC_A]: new Error('refused'), [PUBLIC_V6]: 'ok' }
    })
    expect(tagOf(await open(targetOf('shop.orv'), route))).toBe(`address:${PUBLIC_V6}`)
    expect(dials).toEqual([`address:${PUBLIC_A}:443`, `address:${PUBLIC_V6}:443`])
  })

  it(`tries at most ${String(MAX_ADDRESSES_TRIED)} addresses, then refuses with the route's own reason`, async () => {
    const reason = new FrontRefusal(502, 'the route says why')
    const many = ['8.8.8.8', '8.8.4.4', '1.1.1.1', '9.9.9.9', '208.67.222.222']
    const { open, route, dials, counts } = rig({ outcome: { kind: 'address', addresses: many }, addressDials: Object.fromEntries(many.map((address) => [address, reason])) })
    expect(await refusal(open(targetOf('shop.orv'), route))).toBe(reason)
    expect(dials).toHaveLength(MAX_ADDRESSES_TRIED)
    expect(counts.reading()).toMatchObject({ address: 0, refused: 1, lastRefusal: 'dial-failed' })
  })

  it('dials a loopback address only through the check it is given, which a test build\'s seam is', async () => {
    const seam = rig({ outcome: { kind: 'address', addresses: ['127.0.0.1'] }, mayDial: () => true })
    expect(tagOf(await seam.open(targetOf('shop.orv'), seam.route))).toBe('address:127.0.0.1')
    const strict = rig({ outcome: { kind: 'address', addresses: ['127.0.0.1'] } })
    await refusal(strict.open(targetOf('shop.orv'), strict.route))
  })
})

describe('the port an address is dialled on', () => {
  it('is the port the name was asked on, and the name is kept: only the port the route dials moves, where a test build names one', async () => {
    const plain = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] } })
    await plain.open(targetOf('shop.orv'), plain.route)
    expect(plain.dials).toEqual([`address:${PUBLIC_A}:443`])
    const moved = rig({ outcome: { kind: 'address', addresses: ['127.0.0.1'] }, mayDial: () => true, portOf: (address, port) => address === '127.0.0.1' ? 38443 : port })
    const seen: Array<{ host: string, port: number, url: string }> = []
    await moved.open(targetOf('shop.orv'), { ...moved.route, dialAddress: async (target) => { seen.push({ host: target.host, port: target.port, url: target.url }); return tagged('address') } })
    expect(seen).toEqual([{ host: 'shop.orv', port: 38443, url: 'https://shop.orv:38443/' }])
  })

  it('leaves a name asked on port 80 over plain http on its own url when the port does not move', async () => {
    const { open, route, dials } = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] }, portOf: (_address, port) => port })
    await open(targetOf('shop.orv', 80), route)
    expect(dials).toEqual([`address:${PUBLIC_A}:80`])
  })
})

describe('an engine answer', () => {
  it('records engine and dials by name through the route, never the verifier and never an address', async () => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'engine' } })
    expect(tagOf(await open(targetOf('shop.orv'), route))).toBe('engine')
    expect(dials).toEqual(['engine:shop.orv:443'])
    expect(router.decisionOf('shop.orv', undefined)).toBe('engine')
    expect(counts.reading()).toMatchObject({ engine: 1 })
  })

  it('hands the route the host as Chromium reads it, for a name and for an address', async () => {
    const engine = rig({ outcome: { kind: 'engine' } })
    await engine.open({ host: 'Shop.ORV', port: 443, url: 'https://Shop.ORV/', signal: new AbortController().signal }, engine.route)
    expect(engine.dials).toEqual(['engine:shop.orv:443'])
    const address = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] } })
    const seen: string[] = []
    await address.open({ host: 'Shop.ORV', port: 443, url: 'https://Shop.ORV/', signal: new AbortController().signal }, { ...address.route, dialAddress: async (target) => { seen.push(target.host); return tagged('address') } })
    expect(seen).toEqual(['shop.orv'])
  })

  it('passes the route\'s own refusal on, and counts the host as refused', async () => {
    const reason = new FrontRefusal(403, 'the proxy asks for a sign-in')
    const { open, route, counts } = rig({ outcome: { kind: 'engine' }, engineDial: reason })
    expect(await refusal(open(targetOf('shop.orv'), route))).toBe(reason)
    expect(counts.reading()).toMatchObject({ engine: 0, refused: 1, lastRefusal: 'dial-failed' })
  })

  it('words a route\'s failure that says nothing as one sentence that names no one', async () => {
    const { open, route } = rig({ outcome: { kind: 'engine' }, engineDial: new Error('connect ECONNREFUSED 93.184.216.34:3128') })
    const refused = await refusal(open(targetOf('shop.orv'), route))
    expect(refused.status).toBe(502)
    expect(refused.reason).not.toContain('93.184.216.34')
  })
})

describe('an engine answer for a name Chromium\'s own resolution does not find', () => {
  // A name the person put Chromium above the resolvers for is dialled by name. One no DNS has is the verifier's to word: it answers a mount whose chain ends at the engine with
  // Nothing here, as it does with the engine off, so the person never sees a tunnel error for a name that does not exist.
  const NO_SUCH_NAME = new RelayRefusal('not-found')

  it('is handed to the verifier as content once the lookup finds no such name: its listener is dialled and the decision is content', async () => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'engine' }, engineDial: NO_SUCH_NAME })
    expect(tagOf(await open(targetOf('shop.orv'), route))).toBe('verifier:4443')
    expect(dials).toEqual(['engine:shop.orv:443', 'verifier:4443'])
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
    expect(counts.reading()).toMatchObject({ content: 1, engine: 0, refused: 0, lastRefusal: null })
  })

  it('is refused where the front carries no content, and no decision stands: nothing was dialled', async () => {
    const { open, route, router, counts } = rig({ outcome: { kind: 'engine' }, engineDial: NO_SUCH_NAME, verifier: () => undefined })
    const refused = await refusal(open(targetOf('shop.orv'), route))
    expect(refused.status).toBe(403)
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading()).toMatchObject({ engine: 0, refused: 1, lastRefusal: 'no-listener' })
  })

  it('is dialled by name for every other answer of the engine, and a failure that is not a missing name stays a refusal', async () => {
    const found = rig({ outcome: { kind: 'engine' } })
    expect(tagOf(await found.open(targetOf('shop.orv'), found.route))).toBe('engine')
    expect(found.dials).toEqual(['engine:shop.orv:443'])
    for (const word of ['unreachable', 'refused', 'no-answer'] as const) {
      const failed = rig({ outcome: { kind: 'engine' }, engineDial: new RelayRefusal(word) })
      expect((await refusal(failed.open(targetOf('shop.orv'), failed.route))).status, word).not.toBe(200)
      expect(failed.dials, word).toEqual(['engine:shop.orv:443'])
      expect(failed.router.decisionOf('shop.orv', undefined), word).toBeUndefined()
    }
  })

  it('is no hand-over when the client gave up: the connection ends as one abandoned', async () => {
    const abandoned = new AbortController()
    const { open, route, dials } = rig({ outcome: { kind: 'engine' }, engineDial: NO_SUCH_NAME })
    abandoned.abort()
    await refusal(open(targetOf('shop.orv', 443, abandoned.signal), route))
    expect(dials).not.toContain('verifier:4443')
  })

  it('does not change content or an address', async () => {
    const content = rig({ outcome: { kind: 'content' }, engineDial: NO_SUCH_NAME })
    expect(tagOf(await content.open(targetOf('shop.orv'), content.route))).toBe('verifier:4443')
    const address = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] }, engineDial: NO_SUCH_NAME })
    expect(tagOf(await address.open(targetOf('shop.orv'), address.route))).toBe(`address:${PUBLIC_A}`)
  })
})

describe('the decision of a host is recorded once the dial has resolved, and before the socket is handed back', () => {
  /** A dial that ends when the test says so: `started` is true once the opener has made it. */
  function held () {
    const ends: { release: () => void, fail: (error: Error) => void } = { release: () => {}, fail: () => {} }
    const dial = async (): Promise<Socket> => await new Promise<Socket>((resolve, reject) => { ends.release = () => { resolve(tagged('held')) }; ends.fail = reject })
    return { dial, ends }
  }
  const heldAs: ReadonlyArray<readonly [NameDecision, NameOutcome, (dial: () => Promise<Socket>) => Parameters<typeof rig>[0]]> = [
    ['content', { kind: 'content' }, (dial) => ({ verifierDial: dial })],
    ['address', { kind: 'address', addresses: [PUBLIC_A] }, (dial) => ({ addressDial: dial })],
    ['engine', { kind: 'engine' }, (dial) => ({ engineHold: dial })]
  ]

  it.each(heldAs)('stands for %s only when the dial resolves, and a connection that is still dialling leaves what stood alone', async (kind, outcome, hold) => {
    const gate = held()
    const other = kind === 'address' ? 'engine' : 'address'
    const { open, route, router, dials } = rig({ outcome, ...hold(gate.dial) })
    router.record('shop.orv', other, undefined)
    const attempt = open(targetOf('shop.orv'), route)
    await vi.waitFor(() => { expect(dials).toHaveLength(1) })
    expect(router.decisionOf('shop.orv', undefined)).toBe(other)
    gate.ends.release()
    await attempt
    expect(router.decisionOf('shop.orv', undefined)).toBe(kind)
  })

  it.each(heldAs)('records %s nothing when the dial fails, and what stood before stands', async (kind, outcome, hold) => {
    const gate = held()
    const other = kind === 'address' ? 'engine' : 'address'
    const { open, route, router, dials } = rig({ outcome, ...hold(gate.dial) })
    router.record('shop.orv', other, undefined)
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.waitFor(() => { expect(dials).toHaveLength(1) })
    gate.ends.fail(new Error('connect ECONNREFUSED'))
    expect((await attempt).status).toBe(502)
    expect(router.decisionOf('shop.orv', undefined)).toBe(other)
  })

  it('records an address answer that every dial fails nowhere, so no decision stands for ten minutes on an answer that carried nothing', async () => {
    const { open, route, router } = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A, PUBLIC_B] }, addressDials: { [PUBLIC_A]: new Error('refused'), [PUBLIC_B]: new Error('refused') } })
    await refusal(open(targetOf('shop.orv'), route))
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
  })

  it('records only content for a name the engine does not find: the verifier\'s is the one road it was connected on', async () => {
    const { open, route, router } = rig({ outcome: { kind: 'engine' }, engineDial: new RelayRefusal('not-found') })
    const recorded = vi.spyOn(router, 'record')
    await open(targetOf('shop.orv'), route)
    expect(recorded.mock.calls).toEqual([['shop.orv', 'content', undefined]])
  })

  it('records nothing for a connection whose client gave up while it dialled, though the dial resolved', async () => {
    const gate = held()
    const abandoned = new AbortController()
    const { open, route, router, dials } = rig({ outcome: { kind: 'address', addresses: [PUBLIC_A] }, addressDial: gate.dial })
    const attempt = refusal(open(targetOf('shop.orv', 443, abandoned.signal), route))
    await vi.waitFor(() => { expect(dials).toHaveLength(1) })
    abandoned.abort()
    gate.ends.release()
    expect((await attempt).status).toBe(502)
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
  })
})

describe('a connection kept open for a host when the host is answered another way', () => {
  /** An opener whose chain answers what `answer.now` says, so one host can be answered one way and then another. */
  function answered (options: { connections?: HostConnections, tunnel?: TunnelKind } = {}) {
    const answer: { now: NameOutcome } = { now: { kind: 'address', addresses: [PUBLIC_A] } }
    const made = rig({ outcome: async () => answer.now, ...options })
    return { ...made, answer }
  }

  it.each<[string, NameOutcome, NameOutcome]>([
    ['an address then content', { kind: 'address', addresses: [PUBLIC_A] }, { kind: 'content' }],
    ['an address then the engine', { kind: 'address', addresses: [PUBLIC_A] }, { kind: 'engine' }]
  ])('ends the connection opened under the first answer when %s answers it, and keeps the new one', async (_how, first, second) => {
    const { open, route, answer } = answered()
    answer.now = first
    const old = await open(targetOf('shop.orv'), route)
    answer.now = second
    const fresh = await open(targetOf('shop.orv'), route)
    expect(old.destroyed).toBe(true)
    expect(fresh.destroyed).toBe(false)
  })

  it('ends the connection to the verifier when an address answers a host that stood as content, and keeps the one opened after the refused one', async () => {
    const { open, route, answer } = answered()
    answer.now = { kind: 'content' }
    const old = await open(targetOf('shop.orv'), route)
    answer.now = { kind: 'address', addresses: [PUBLIC_A] }
    await expect(open(targetOf('shop.orv'), route)).rejects.toBeInstanceOf(FrontRefusal)
    expect(old.destroyed).toBe(true)
    expect((await open(targetOf('shop.orv'), route)).destroyed).toBe(false)
  })

  it('keeps it for an answer of the same kind, for another host and for another route', async () => {
    const { open, route, answer } = answered()
    const old = await open(targetOf('shop.orv'), route)
    const again = await open(targetOf('shop.orv'), route)
    answer.now = { kind: 'content' }
    const elsewhere = await open(targetOf('other.orv'), route)
    const nym = await open(targetOf('shop.orv'), { ...route, tunnel: 'nym' })
    expect([old.destroyed, again.destroyed, elsewhere.destroyed, nym.destroyed]).toEqual([false, false, false, false])
  })

  it('stays when the new answer cannot be dialled: nothing was handed out in its place', async () => {
    const { open, route, answer } = answered()
    const old = await open(targetOf('shop.orv'), route)
    answer.now = { kind: 'engine' }
    await refusal(open(targetOf('shop.orv'), { ...route, dialEngine: async () => { throw new Error('connect ECONNREFUSED') } }))
    expect(old.destroyed).toBe(false)
  })

  it('is ended by any front that shares the registry, since a host is one host to every front on its route', async () => {
    const connections = createHostConnections()
    const first = answered({ connections })
    const second = answered({ connections })
    const old = await first.open(targetOf('shop.orv'), first.route)
    second.answer.now = { kind: 'content' }
    await second.open(targetOf('shop.orv'), second.route)
    expect(old.destroyed).toBe(true)
  })
})

describe('an engine dial the route refuses for an address or a lookup, which is no name that does not exist', () => {
  it('passes a refusal for an answer that held only addresses Orivon does not dial on as it is, and neither hands the name over nor records it', async () => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'engine' }, engineDial: new RelayRefusal('inside', 403, NAME_NO_PUBLIC_ADDRESS) })
    const refused = await refusal(open(targetOf('shop.orv'), route))
    expect(refused.status).toBe(403)
    expect(refused.reason).toBe(NAME_NO_PUBLIC_ADDRESS)
    expect(dials).toEqual(['engine:shop.orv:443'])
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading()).toMatchObject({ engine: 0, content: 0, refused: 1, lastRefusal: 'no-public-address' })
  })

  it('passes a lookup that failed on as a 502, and neither hands the name over nor records it', async () => {
    const { open, route, router, dials, counts } = rig({ outcome: { kind: 'engine' }, engineDial: new RelayRefusal('unreachable') })
    expect((await refusal(open(targetOf('shop.orv'), route))).status).toBe(502)
    expect(dials).toEqual(['engine:shop.orv:443'])
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading()).toMatchObject({ content: 0, refused: 1, lastRefusal: 'dial-failed' })
  })
})

describe('when the chain cannot answer', () => {
  it.each([
    ['rejects', () => { throw new Error('the verifier host is not running') }],
    ['answers nothing', () => undefined],
    ['answers a kind that does not exist', () => ({ kind: 'both' })],
    ['answers an address outcome with no list', () => ({ kind: 'address' })]
  ])('refuses 503 when it %s, and dials nothing', async (_how, answer) => {
    const { open, route, dials, router, counts } = rig({ outcome: async () => await Promise.resolve().then(answer) as never })
    const refused = await refusal(open(targetOf('shop.orv'), route))
    expect(refused.status).toBe(503)
    expect(refused.reason).toBe(NAME_UNDECIDED)
    expect(dials).toEqual([])
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(counts.reading().lastRefusal).toBe('outcome-failed')
  })

  it('refuses 504 once the route\'s pace budget and the slack after it have passed', async () => {
    vi.useFakeTimers()
    const pace: RoutePace = { ...DIRECT_ROUTE, firstWait: () => 1_000 }
    const { open, route, dials, counts } = rig({ pace, outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.advanceTimersByTimeAsync(1_000 + OUTCOME_SLACK_MS - 1)
    expect(counts.reading().refused).toBe(0)
    await vi.advanceTimersByTimeAsync(2)
    const refused = await attempt
    expect(refused.status).toBe(504)
    expect(refused.reason).toBe(NAME_TIMED_OUT)
    expect(dials).toEqual([])
    expect(counts.reading().lastRefusal).toBe('outcome-timeout')
  })

  // Chromium gives up on a CONNECT it has waited 30 s for (`kHttpProxyConnectJobTunnelTimeout`, net/http/http_proxy_connect_job.cc, Chromium 152 in Electron 44), after which the page shows its own tunnel error and nothing of ours.
  it('answers before Chromium\'s wait on a CONNECT ends, whatever the route\'s pace allows, for a front whose client is Chromium', async () => {
    vi.useFakeTimers()
    const { open, route, dials, counts } = rig({ clientWaitMs: CHROMIUM_CONNECT_WAIT_MS, outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.advanceTimersByTimeAsync(CHROMIUM_CONNECT_WAIT_MS - ASK_MARGIN_MS - 1)
    expect(counts.reading().refused).toBe(0)
    await vi.advanceTimersByTimeAsync(2)
    const refused = await attempt
    expect(refused.status).toBe(504)
    expect(refused.reason).toBe(NAME_TIMED_OUT)
    expect(dials).toEqual([])
    expect(counts.reading().lastRefusal).toBe('outcome-timeout')
  })

  it('keeps the route\'s own, shorter budget when that ends first', async () => {
    vi.useFakeTimers()
    const pace: RoutePace = { ...DIRECT_ROUTE, firstWait: () => 1_000 }
    const { open, route, counts } = rig({ pace, clientWaitMs: CHROMIUM_CONNECT_WAIT_MS, outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.advanceTimersByTimeAsync(1_000 + OUTCOME_SLACK_MS + 1)
    expect((await attempt).status).toBe(504)
    expect(counts.reading().lastRefusal).toBe('outcome-timeout')
  })

  it('waits on the route\'s whole budget for a client that does not give up, as an app\'s reach is', async () => {
    vi.useFakeTimers()
    const { open, route, counts } = rig({ outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.advanceTimersByTimeAsync(CHROMIUM_CONNECT_WAIT_MS)
    expect(counts.reading().refused).toBe(0)
    await vi.advanceTimersByTimeAsync(50_000)
    expect((await attempt).status).toBe(504)
  })

  it('waits longer on a slower route', async () => {
    vi.useFakeTimers()
    const slow: RoutePace = { ...DIRECT_ROUTE, firstWait: () => 20_000 }
    const { open, route } = rig({ pace: slow, outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = open(targetOf('shop.orv'), route).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(20_000 + OUTCOME_SLACK_MS - 1)
    let settled = false
    void attempt.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(await attempt).toBeInstanceOf(FrontRefusal)
  })

  it('stops waiting when the client gives up, and dials nothing', async () => {
    const abandoned = new AbortController()
    const { open, route, dials, counts } = rig({ outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv', 443, abandoned.signal), route))
    abandoned.abort()
    await attempt
    expect(dials).toEqual([])
    expect(counts.reading().lastRefusal).toBe('abandoned')
  })

  it('dials nothing for a client that gave up before it asked', async () => {
    const abandoned = new AbortController()
    abandoned.abort()
    const { open, route, asked } = rig()
    await refusal(open(targetOf('shop.orv', 443, abandoned.signal), route))
    expect(asked).toEqual([])
  })
})

describe('the counts of a front', () => {
  it('hold one number per way a host was taken and the latest refusal\'s word, and no host', async () => {
    const outcomes: NameOutcome[] = [{ kind: 'content' }, { kind: 'address', addresses: [PUBLIC_A] }, { kind: 'engine' }, { kind: 'engine' }]
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'r', state: 'on' }] }])
    const counts = createFrontCounts('relay')
    const open = createIntegrationOpener({ router, askOutcome: async () => outcomes.shift() ?? { kind: 'content' }, verifierPort: () => 4443, dialVerifier: async () => tagged('v') })
    const route: IntegrationRoute = { counts, pace: DIRECT_ROUTE, tunnel: undefined, asks: createAskLimit(), dialAddress: async () => tagged('a'), dialEngine: async () => tagged('e') }
    for (let index = 0; index < 4; index++) await open(targetOf(`site${String(index)}.orv`), route)
    await refusal(open(targetOf('site.orv', 25), route))
    const reading = counts.reading()
    expect(reading).toEqual({ label: 'relay', content: 1, address: 1, engine: 2, refused: 1, lastRefusal: 'port' })
    expect(JSON.stringify(reading)).not.toContain('site')
  })
})

describe('the question to the chain', () => {
  it.each<[string, TunnelKind | undefined]>([['no tunnel profile', undefined], ['Nym', 'nym'], ['the proxy', 'socks5'], ['the third-party tunnel', 'integration']])('is asked on the route the front names: %s', async (_name, tunnel) => {
    const { open, route, askedOn } = rig({ tunnel })
    await open(targetOf('shop.orv'), route)
    expect(askedOn).toEqual([tunnel])
  })

  it('records its decision under that route, so a front on another route never reads it', async () => {
    const nym = rig({ tunnel: 'nym', outcome: { kind: 'address', addresses: [PUBLIC_A] } })
    await nym.open(targetOf('shop.orv'), nym.route)
    expect(nym.router.decisionOf('shop.orv', 'nym')).toBe('address')
    expect(nym.router.decisionOf('shop.orv', undefined)).toBeUndefined()
    expect(nym.router.decisionOf('shop.orv', 'socks5')).toBeUndefined()
  })

  it('hands the host a signal that ends when the client gives up, so the walk stops with the connection', async () => {
    const closing = new AbortController()
    const { open, route, signals } = rig({ outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv', 443, closing.signal), route))
    expect(signals[0]?.aborted).toBe(false)
    closing.abort()
    await attempt
    expect(signals[0]?.aborted).toBe(true)
  })

  it('hands the host a signal that ends when the budget runs out, so a walk nobody waits for is stopped', async () => {
    vi.useFakeTimers()
    const { open, route, signals } = rig({ clientWaitMs: CHROMIUM_CONNECT_WAIT_MS, outcome: async () => await new Promise<NameOutcome>(() => {}) })
    const attempt = refusal(open(targetOf('shop.orv'), route))
    await vi.advanceTimersByTimeAsync(CHROMIUM_CONNECT_WAIT_MS - ASK_MARGIN_MS + 1)
    await attempt
    expect(signals[0]?.aborted).toBe(true)
  })

  it('leaves the signal alone once the answer came', async () => {
    const { open, route, signals } = rig()
    await open(targetOf('shop.orv'), route)
    expect(signals[0]?.aborted).toBe(false)
  })
})

describe('the connections a front holds waiting for the chain', () => {
  const stuck = async (): Promise<NameOutcome> => await new Promise<NameOutcome>(() => {})

  it('are at most as many as the front\'s limit: one more is refused 503 busy before anything is asked, and the room comes back when one ends', async () => {
    const asks = createAskLimit(2)
    const first = new AbortController()
    const held = rig({ asks, outcome: stuck })
    const waiting = [refusal(held.open(targetOf('a.orv', 443, first.signal), held.route)), refusal(held.open(targetOf('b.orv'), held.route))]
    expect(held.asked).toEqual(['a.orv', 'b.orv'])
    const refused = await refusal(held.open(targetOf('c.orv'), held.route))
    expect(refused.status).toBe(503)
    expect(refused.reason).toBe(NAME_BUSY)
    expect(held.asked).toEqual(['a.orv', 'b.orv'])
    expect(held.counts.reading().lastRefusal).toBe('busy')
    first.abort()
    await waiting[0]
    const again = refusal(held.open(targetOf('c.orv'), held.route))
    expect(held.asked).toEqual(['a.orv', 'b.orv', 'c.orv'])
    void again
  })

  it('give their place back when the answer comes, too', async () => {
    const asks = createAskLimit(1)
    const { open, route } = rig({ asks })
    await open(targetOf('a.orv'), route)
    await open(targetOf('b.orv'), route)
  })

  it('refuse 503 busy when the walks in flight in all are full, with its own word in the counts', async () => {
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'r', state: 'on' }] }])
    const counts = createFrontCounts('name')
    const open = createIntegrationOpener({ router, askOutcome: async () => { throw new NameOutcomeBusy('full') }, verifierPort: () => 4443 })
    const refused = await refusal(open(targetOf('shop.orv'), { counts, pace: DIRECT_ROUTE, tunnel: undefined, asks: createAskLimit(), dialAddress: async () => tagged('a'), dialEngine: async () => tagged('e') }))
    expect(refused.status).toBe(503)
    expect(refused.reason).toBe(NAME_BUSY)
    expect(counts.reading().lastRefusal).toBe('busy')
  })
})
