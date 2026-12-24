// An integration holds the grants a site holds, in the one ledger: its principal is a key beside the origins, and every
// capability the broker serves reads `ledger.currentGrant(principal, kind)` as it reads it for a site: connect, connectSecure and lookup
// included, which check the granted patterns against the resolved addresses (T12). With no grant a principal
// gets the same `denied` and the same words a site gets; with the grant it is served. An extension's principal and an `internal:`
// caller are no key, so every capability refuses them with `internal`. Two principals of one origin, and a principal and the
// site that offers it, share no grant, no socket count, no folder and no secret.

import { describe, expect, it } from 'vitest'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { Broker, CreateBrokerOptions, SecureDialTarget } from '../broker-contracts.js'
import { originHash } from '../grants/origin-hash.js'
import { rejection, thrown } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import { INTERNAL_PRINCIPALS } from '../policy/principal.js'
import { baseDeps, manifestWith, memoryLedgerStorage, okListenedServer, okSecureSocket, okUdpSocket, stubFs } from './index.test-helpers.js'

const SITE = 'https://x.example'
const PRINCIPAL = 'integration:https://x.example#node'
const SIBLING = 'integration:https://x.example#btc'
const FILE_PRINCIPAL = 'integration:file:///home/me/page.html#node'
const EXTENSION = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
const HOLDERS: ReadonlyArray<readonly [string, string]> = [['a site', SITE], ['an integration', PRINCIPAL], ['an integration offered from a file', FILE_PRINCIPAL]]

/** Strings that are no key: an extension's principal and every internal caller. */
const NO_KEY: ReadonlyArray<readonly [string, string]> = [['an extension', EXTENSION], ...INTERNAL_PRINCIPALS.map((name): readonly [string, string] => [name, name])]

const SEED = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const BYTES = new Uint8Array([1, 2, 3])

function brokerWith (overrides: Partial<CreateBrokerOptions> = {}): Broker {
  return createBroker(baseDeps({
    keychain: { getSeed: async () => SEED, isPersistent: async () => true },
    webContextHost: { open: async () => 'host-1', evaluate: async () => 'ok', close: async () => {} },
    listen: async () => okListenedServer({ localAddress: '127.0.0.1' }),
    bind: async () => okUdpSocket({ localAddress: '127.0.0.1' }),
    isNetworkBroadcast: () => false,
    ...overrides
  }))
}

/** What a kind is granted over, and how a call that needs it is made: the one table every holder runs through. */
interface Capability {
  readonly kind: CapabilityKind
  readonly patterns: readonly Pattern[]
  /** Kinds a call needs besides `kind`, granted to the holder in both runs. */
  readonly alongside?: ReadonlyArray<readonly [CapabilityKind, readonly Pattern[]]>
  readonly call: (broker: Broker, holder: string) => unknown
}

const CAPABILITIES: readonly Capability[] = [
  { kind: 'tcp.connect', patterns: ['93.184.216.34:443'], call: async (broker, holder) => await broker.net.connect(holder, { host: '93.184.216.34', port: 443 }) },
  { kind: 'https.connect', patterns: ['93.184.216.34:443'], call: async (broker, holder) => await broker.net.connectSecure(holder, { host: '93.184.216.34', port: 443 }) },
  { kind: 'tcp.connect', patterns: ['localhost:443'], call: async (broker, holder) => await broker.net.lookup(holder, { hostname: 'localhost' }) },
  { kind: 'udp.send', patterns: ['localhost:6881'], call: async (broker, holder) => await broker.net.lookup(holder, { hostname: 'localhost' }) },
  { kind: 'fs', patterns: [], call: async (broker, holder) => { await broker.fs.writeFile(holder, 'a.txt', BYTES) } },
  { kind: 'fs', patterns: [], call: async (broker, holder) => { await broker.fs.mkdir(holder, 'dir') } },
  { kind: 'id', patterns: ['P-256'], call: async (broker, holder) => await broker.id.publicKey(holder, { curve: 'P-256' }) },
  { kind: 'id', patterns: ['P-256'], call: async (broker, holder) => await broker.id.sign(holder, { curve: 'P-256', payload: BYTES }) },
  { kind: 'secrets', patterns: [], call: async (broker, holder) => await broker.secrets.encrypt(holder, BYTES) },
  { kind: 'trust.score', patterns: [], call: (broker, holder) => { broker.trust.requireScoreGrant(holder) } },
  { kind: 'fetch', patterns: [], call: (broker, holder) => { broker.fetch.requireFetchGrant(holder) } },
  { kind: 'fetch', patterns: [], call: (broker, holder) => { broker.fetch.acquire(holder).release() } },
  { kind: 'web.embed', patterns: ['https://embedded.example'], call: async (broker, holder) => { await broker.embed.setScript(holder, { source: 'window.x = 1' }) } },
  { kind: 'web.context', patterns: ['https://example.com'], call: async (broker, holder) => await broker.web.openContext(holder, { origin: 'https://example.com' }) },
  { kind: 'tcp.listen.local', patterns: ['30000-30010'], call: async (broker, holder) => await broker.net.listen(holder, { port: 30000 }) },
  { kind: 'tcp.listen.network', patterns: ['30000-30010'], call: async (broker, holder) => await broker.net.listen(holder, { port: 30000, scope: 'network' }) },
  { kind: 'udp.bind.local', patterns: ['6881-6889'], call: async (broker, holder) => await broker.net.udpBind(holder, { port: 6881 }) },
  { kind: 'udp.bind.network', patterns: ['6881-6889'], call: async (broker, holder) => await broker.net.udpBind(holder, { port: 6881, scope: 'network' }) },
  {
    kind: 'udp.send',
    patterns: ['93.184.216.34:6881'],
    alongside: [['udp.bind.local', ['6881-6889']]],
    call: async (broker, holder) => {
      const socket = await broker.net.udpBind(holder, { port: 6881 })
      const outcome = await socket.send({ data: BYTES, address: '93.184.216.34', port: 6881, family: 'IPv4' })
      if (!outcome.sent) throw Object.assign(new Error(outcome.code), { code: outcome.code })
    }
  },
  {
    kind: 'udp.send.lan',
    patterns: ['*'],
    alongside: [['udp.bind.local', ['6881-6889']], ['udp.send', ['*:*']]],
    call: async (broker, holder) => {
      const socket = await broker.net.udpBind(holder, { port: 6881 })
      const outcome = await socket.send({ data: BYTES, address: '192.168.1.5', port: 6881, family: 'IPv4' })
      if (!outcome.sent) throw Object.assign(new Error(outcome.code), { code: outcome.code })
    }
  }
]

/** The code and words a call refuses with, or undefined when it is served. */
async function refusal (call: () => unknown): Promise<{ code: string, message: string } | undefined> {
  try {
    await call()
    return undefined
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
}

/** Makes the call as `holder`, holding the kinds it needs alongside and, when `granted`, the kind itself. A string that is no key holds nothing, and the call is made as it is. */
async function run (capability: Capability, holder: string, granted: boolean): Promise<{ code: string, message: string } | undefined> {
  const broker = brokerWith()
  const key = HOLDERS.some(([, each]) => each === holder)
  if (key) for (const [kind, patterns] of capability.alongside ?? []) await broker.grant(holder, kind, patterns)
  if (key && granted) await broker.grant(holder, capability.kind, capability.patterns)
  const outcome = await refusal(() => capability.call(broker, holder))
  if (key) await broker.dropOrigin(holder)
  return outcome
}

describe('every capability reads the ledger for an integration as it reads it for a site', () => {
  describe.each(CAPABILITIES.map((capability, index) => [`${capability.kind} (${String(index)})`, capability] as const))('%s', (_name, capability) => {
    it('answers denied, with the same words, when nothing was granted', async () => {
      const outcomes = await Promise.all(HOLDERS.map(async ([, holder]) => await run(capability, holder, false)))
      const [site, ...principals] = outcomes
      expect(site?.code).toBe('denied')
      for (const outcome of principals) expect(outcome).toEqual(site)
    })

    it.each(HOLDERS)('serves %s once the grant is held', async (_who, holder) => {
      expect(await run(capability, holder, true)).toBeUndefined()
    })

    it.each(NO_KEY)('refuses %s with internal', async (_who, holder) => {
      expect((await run(capability, holder, true))?.code).toBe('internal')
    })
  })

  it.each(NO_KEY)('holds no grant for %s: granting and revoking one is internal', async (_who, holder) => {
    const broker = brokerWith()
    expect((await rejection(broker.grant(holder, 'fs', []))).code).toBe('internal')
    expect((await rejection(broker.revokePersisted(holder, 'fs'))).code).toBe('internal')
    expect((await rejection(broker.registerApp(holder, manifestWith({})))).code).toBe('internal')
    expect((await rejection(broker.forgetOrigin(holder))).code).toBe('internal')
    expect(broker.app.hasGrantsSync(holder)).toBe(false)
    expect(broker.app.heldSync(holder, 'fs')).toBe(false)
  })

  it('names every kind the broker answers with a method of its own in the table above', () => {
    // A kind added to CapabilityKind fails to compile here until it is placed: in the table when the broker serves a call for it,
    // or here as one that is not. The media kinds, the clipboard, HID, the installed list and the id are answered from the same ledger by the shell or a control method, not by a broker method.
    // `bare.worker` has a method, and its grant is decided by the origin and never by a grant an integration holds: no principal is an origin that may run one (`src/main/consent/bare-worker-consent.ts`).
    const inTable: Record<CapabilityKind, boolean> = {
      'tcp.connect': true, 'https.connect': true, 'media.camera': false, 'media.microphone': false, 'media.screen': false, 'clipboard.read': false, 'devices.hid': false, 'integrations.list': false, 'install.id': false, 'native.run': false, 'bare.worker': false,
      'tcp.listen.local': true, 'tcp.listen.network': true, 'tcp.router': false, 'udp.bind.local': true, 'udp.bind.network': true, 'udp.send': true, 'udp.send.lan': true, 'udp.discovery': false, resources: false,
      fs: true, id: true, 'web.context': true, 'web.embed': true, secrets: true, 'trust.score': true, fetch: true
    }
    const served = new Set(CAPABILITIES.map(({ kind }) => kind))
    for (const [kind, expected] of Object.entries(inTable)) expect(served.has(kind as CapabilityKind), kind).toBe(expected)
  })

  it('answers the shell\'s own readers from the ledger for a principal, for every kind', async () => {
    const broker = brokerWith()
    for (const kind of ['tcp.connect', 'https.connect', 'media.camera', 'media.microphone', 'media.screen', 'clipboard.read', 'devices.hid'] as const) {
      expect(broker.app.heldSync(PRINCIPAL, kind), kind).toBe(false)
      await broker.grant(PRINCIPAL, kind, ['*:*'])
      expect(broker.app.heldSync(PRINCIPAL, kind), kind).toBe(true)
      expect(broker.app.grantedPatternsSync(PRINCIPAL, kind), kind).toEqual(['*:*'])
      expect(broker.app.heldSync(SITE, kind), kind).toBe(false)
    }
  })
})

/** The addresses a name resolves to in the connect tests below. */
const ANSWERS: Readonly<Record<string, readonly string[]>> = { 'example.com': ['93.184.216.34'], 'rebind.example': ['10.0.0.8'], 'lan.example': ['192.168.0.10'] }

function reachBroker (): Broker {
  return brokerWith({
    resolve: async (host) => ANSWERS[host] ?? [],
    resolveLookup: async (host) => (ANSWERS[host] ?? []).map((address) => ({ address, family: 'IPv4' as const }))
  })
}

type Held = ReadonlyArray<readonly [CapabilityKind, readonly Pattern[]]>

/** What one call answers for each holder in turn, each holding `held`: the words of its refusal, or `served`. */
async function reachOutcomes (held: Held, call: (broker: Broker, holder: string) => unknown): Promise<string[]> {
  const outcomes: string[] = []
  for (const [, holder] of HOLDERS) {
    const broker = reachBroker()
    for (const [kind, patterns] of held) await broker.grant(holder, kind, patterns)
    const outcome = await refusal(() => call(broker, holder))
    outcomes.push(outcome === undefined ? 'served' : `${outcome.code}: ${outcome.message}`)
    await broker.dropOrigin(holder)
  }
  return outcomes
}

/** The outcome every holder shares: a site and an integration are checked by one rule, so the outcomes are one. */
function sameForEveryHolder (outcomes: readonly string[]): string {
  expect(new Set(outcomes).size, JSON.stringify(outcomes)).toBe(1)
  return outcomes[0] ?? ''
}

describe('connect, connectSecure and lookup check the granted patterns for an integration as for a site', () => {
  const connect = (host: string, port = 443) => async (broker: Broker, holder: string) => await broker.net.connect(holder, { host, port })
  const secure = (host: string, port = 443) => async (broker: Broker, holder: string) => await broker.net.connectSecure(holder, { host, port })
  const lookup = (hostname: string) => async (broker: Broker, holder: string) => await broker.net.lookup(holder, { hostname })

  it('serves the server a pattern names and refuses every other', async () => {
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], connect('example.com')))).toBe('served')
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], connect('other.example')))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], connect('example.com', 8443)))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['https.connect', ['example.com:443']]], secure('example.com')))).toBe('served')
    expect(sameForEveryHolder(await reachOutcomes([['https.connect', ['example.com:443']]], secure('other.example')))).toMatch(/^denied: /)
  })

  it('serves a kind only to the grant of that kind', async () => {
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], secure('example.com')))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['https.connect', ['example.com:443']]], connect('example.com')))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['https.connect', ['example.com:443']]], lookup('example.com')))).toMatch(/^denied: /)
  })

  it('refuses a private or loopback address unless a pattern names it', async () => {
    for (const [wide, named, address] of [['*:*', '192.168.0.10:443', '192.168.0.10'], ['*:*', '127.0.0.1:443', '127.0.0.1'], ['*:*', 'lan.example:443', 'lan.example']] as const) {
      expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', [wide]]], connect(address))), `${address} under ${wide}`).toMatch(/^denied: /)
      if (address !== 'lan.example') expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', [named]]], connect(address))), `${address} under ${named}`).toBe('served')
    }
  })

  it('refuses a name whose answers are not all reachable, as a rebinding answer is', async () => {
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['rebind.example:443']]], connect('rebind.example')))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['*:*']]], connect('rebind.example')))).toMatch(/^denied: /)
  })

  it('answers a lookup its pattern covers with the public addresses, and denied for a name no pattern covers', async () => {
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], lookup('example.com')))).toBe('served')
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['example.com:443']]], lookup('other.example')))).toMatch(/^denied: /)
    expect(sameForEveryHolder(await reachOutcomes([['tcp.connect', ['rebind.example:443']]], lookup('rebind.example')))).toMatch(/^unreachable: /)
  })

  it('stands a loopback port in for a name in a test build only after the name\'s own pattern matched, and never for a name no pattern names', async () => {
    const dialed: SecureDialTarget[] = []
    const asked: string[] = []
    const broker = brokerWith({
      testServer: (server) => { asked.push(server); return server === 'example.com:443' ? 41000 : undefined },
      dialSecure: async (target) => { dialed.push(target); return okSecureSocket() }
    })
    await broker.grant(PRINCIPAL, 'https.connect', ['example.com:443'])
    await broker.net.connectSecure(PRINCIPAL, { host: 'example.com', port: 443 })
    expect(dialed).toEqual([{ host: 'example.com', port: 41000, addresses: ['127.0.0.1'] }])

    expect((await rejection(broker.net.connectSecure(SIBLING, { host: 'example.com', port: 443 }))).code).toBe('denied')
    await broker.grant(SIBLING, 'https.connect', ['other.example:443'])
    expect((await rejection(broker.net.connectSecure(SIBLING, { host: 'example.com', port: 443 }))).code).toBe('denied')
    expect(dialed).toHaveLength(1)
    expect(asked).toEqual(['example.com:443'])
    await broker.dropOrigin(PRINCIPAL)
  })
})

describe('revokeIntegrations ends the sockets of the principals it matches and nothing else', () => {
  it('ends a principal\'s socket, keeps its grant so the next connect is served, and leaves its sibling and every site alone', async () => {
    const broker = reachBroker()
    for (const holder of [SITE, PRINCIPAL, SIBLING]) await broker.grant(holder, 'tcp.connect', ['example.com:443'])
    const sockets = await Promise.all([SITE, PRINCIPAL, SIBLING].map(async (holder) => await broker.net.connect(holder, { host: 'example.com', port: 443 })))
    expect([SITE, PRINCIPAL, SIBLING].map((holder) => broker.app.socketUsageSync(holder).open)).toEqual([1, 1, 1])

    await broker.revokeIntegrations((principal) => principal === PRINCIPAL)
    await sockets[1]?.closed.catch(() => undefined)

    expect([SITE, PRINCIPAL, SIBLING].map((holder) => broker.app.socketUsageSync(holder).open)).toEqual([1, 0, 1])
    expect(broker.app.heldSync(PRINCIPAL, 'tcp.connect')).toBe(true)
    await broker.net.connect(PRINCIPAL, { host: 'example.com', port: 443 })
    expect(broker.app.socketUsageSync(PRINCIPAL).open).toBe(1)

    await broker.revokeIntegrations()
    await sockets[2]?.closed.catch(() => undefined)
    expect([SITE, PRINCIPAL, SIBLING].map((holder) => broker.app.socketUsageSync(holder).open)).toEqual([1, 0, 0])
    await Promise.all([SITE, PRINCIPAL, SIBLING].map(async (holder) => { await broker.dropOrigin(holder) }))
  })
})

describe('revokeIntegrations for a route that moved', () => {
  it('ends what leaves this computer or is reached from the network, and leaves a loopback listener, which no route carries, holding its port', async () => {
    const broker = reachBroker()
    await broker.grant(PRINCIPAL, 'tcp.connect', ['example.com:443'])
    await broker.grant(PRINCIPAL, 'tcp.listen.local', ['30000-30010'])
    await broker.grant(PRINCIPAL, 'tcp.listen.network', ['31000-31010'])
    // A datagram socket on loopback sends to any address a held `udp.send` pattern names, so it ends with the route.
    await broker.grant(PRINCIPAL, 'udp.bind.local', ['6881-6889'])
    const over: string[] = []
    const watch = (name: string, { closed }: { readonly closed: Promise<unknown> }): void => { const note = (): void => { over.push(name) }; closed.then(note, note) }
    watch('connection', await broker.net.connect(PRINCIPAL, { host: 'example.com', port: 443 }))
    watch('loopback listener', await broker.net.listen(PRINCIPAL, { port: 30000 }))
    watch('network listener', await broker.net.listen(PRINCIPAL, { port: 31000, scope: 'network' }))
    watch('datagram socket', await broker.net.udpBind(PRINCIPAL, { port: 6881 }))

    await broker.revokeIntegrations((principal) => principal === PRINCIPAL, 'route-moved')
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(over.sort()).toEqual(['connection', 'datagram socket', 'network listener'])

    await broker.revokeIntegrations((principal) => principal === PRINCIPAL)
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(over, 'an integration that is turned off keeps nothing').toContain('loopback listener')
    await broker.dropOrigin(PRINCIPAL)
  })
})

describe('the synchronous readers answer a principal from the ledger too', () => {
  it('reads held kinds, patterns, registration and socket counts under the principal\'s own key', async () => {
    const broker = brokerWith()
    expect(broker.app.hasGrantsSync(PRINCIPAL)).toBe(false)
    expect(broker.app.heldSync(PRINCIPAL, 'tcp.listen.local')).toBe(false)

    await broker.grant(PRINCIPAL, 'tcp.listen.local', ['30000-30010'])
    expect(broker.app.hasGrantsSync(PRINCIPAL)).toBe(true)
    expect(broker.app.heldSync(PRINCIPAL, 'tcp.listen.local')).toBe(true)
    expect(broker.app.grantedPatternsSync(PRINCIPAL, 'tcp.listen.local')).toEqual(['30000-30010'])
    expect(broker.app.hasGrantsSync(SITE)).toBe(false)
    expect(broker.app.hasGrantsSync(SIBLING)).toBe(false)

    expect(broker.app.isRegisteredSync(PRINCIPAL)).toBe(false)
    await broker.registerApp(PRINCIPAL, { ...manifestWith({ net: { concurrentSockets: 3 } }) })
    expect(broker.app.isRegisteredSync(PRINCIPAL)).toBe(true)
    expect(broker.app.isRegisteredSync(SITE)).toBe(false)
    expect(broker.app.socketAllowanceSync(PRINCIPAL)).toBe(3)
    expect(broker.app.socketAllowanceSync(SITE)).not.toBe(3)
    expect(broker.app.socketUsageSync(PRINCIPAL)).toEqual({ open: 0, inFlight: 0, allowance: 3 })
  })

  it('counts a principal\'s sockets apart from its siblings\' and its site\'s', async () => {
    const broker = brokerWith()
    for (const holder of [PRINCIPAL, SIBLING, SITE]) await broker.grant(holder, 'tcp.listen.local', ['30000-30010'])
    await broker.net.listen(PRINCIPAL, { port: 30000 })

    expect(broker.app.socketUsageSync(PRINCIPAL).open).toBe(1)
    expect(broker.app.socketUsageSync(SIBLING).open).toBe(0)
    expect(broker.app.socketUsageSync(SITE).open).toBe(0)
  })
})

describe('no key is shared', () => {
  it('lets a grant reach only the holder it was made to', async () => {
    const broker = brokerWith()
    await broker.grant(SITE, 'fs', [])
    await broker.grant(PRINCIPAL, 'secrets', [])

    expect((await rejection(broker.fs.readdir(PRINCIPAL, '.'))).code).toBe('denied')
    expect((await rejection(broker.fs.readdir(SIBLING, '.'))).code).toBe('denied')
    expect((await rejection(broker.secrets.encrypt(SITE, BYTES))).code).toBe('denied')
    expect((await rejection(broker.secrets.encrypt(SIBLING, BYTES))).code).toBe('denied')
    expect(await broker.secrets.encrypt(PRINCIPAL, BYTES)).toBeInstanceOf(Uint8Array)

    expect((await broker.app.grants(PRINCIPAL)).map(({ capability }) => capability)).toEqual(['secrets'])
    expect((await broker.app.grants(SITE)).map(({ capability }) => capability)).toEqual(['fs'])
    expect(await broker.app.grants(SIBLING)).toEqual([])
  })

  it('roots each holder\'s files in a folder of its own', async () => {
    const roots = new Map<string, string>()
    const fs = stubFs()
    const broker = brokerWith({ fs: { ...fs, rootFor: (key) => { const root = `/apps/${originHash(key)}`; roots.set(key, root); return root } } })
    for (const holder of [SITE, PRINCIPAL, SIBLING]) {
      await broker.grant(holder, 'fs', [])
      await broker.fs.readdir(holder, '.').catch(() => undefined)
    }

    expect([...roots.keys()].sort()).toEqual([SITE, PRINCIPAL, SIBLING].sort())
    expect(new Set(roots.values()).size).toBe(3)
  })

  it('seals secrets under a key of each holder\'s own', async () => {
    const broker = brokerWith()
    for (const holder of [SITE, PRINCIPAL, SIBLING]) await broker.grant(holder, 'secrets', [])
    const sealed = await broker.secrets.encrypt(PRINCIPAL, BYTES)

    expect(await broker.secrets.decrypt(PRINCIPAL, sealed)).toEqual(BYTES)
    expect((await rejection(broker.secrets.decrypt(SITE, sealed))).code).toBe('invalid')
    expect((await rejection(broker.secrets.decrypt(SIBLING, sealed))).code).toBe('invalid')
  })

  it('derives a public key of each holder\'s own', async () => {
    const broker = brokerWith()
    for (const holder of [SITE, PRINCIPAL, SIBLING]) await broker.grant(holder, 'id', ['P-256'])
    const keys = await Promise.all([SITE, PRINCIPAL, SIBLING].map(async (holder) => (await broker.id.publicKey(holder, { curve: 'P-256' })).join(',')))

    expect(new Set(keys).size).toBe(3)
  })

  it('names a folder after a hash that differs for every holder, and keeps ":" and "#" in what it hashes', () => {
    const hashes = [SITE, PRINCIPAL, SIBLING, FILE_PRINCIPAL, 'integration:https://x.example#nod'].map(originHash)
    expect(new Set(hashes).size).toBe(hashes.length)
    for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('answers a principal that is not exactly one with internal everywhere', async () => {
    const broker = brokerWith()
    for (const spelled of ['integration:https://x.example', 'integration:https://x.example/#node', 'integration:https://x.example:443#node', 'Integration:https://x.example#node', 'integration:https://x.example#Node']) {
      expect((await rejection(broker.fs.readdir(spelled, '.'))).code, spelled).toBe('internal')
      expect((await rejection(broker.grant(spelled, 'fs', []))).code, spelled).toBe('internal')
      expect(thrown(() => broker.trust.requireScoreGrant(spelled)).code, spelled).toBe('internal')
      expect(broker.app.hasGrantsSync(spelled), spelled).toBe(false)
    }
  })
})

describe('a principal is never an app of the lists a site appears in', () => {
  it('is left out of the registered origins and the persisted apps', async () => {
    const storage = memoryLedgerStorage()
    const broker = brokerWith({ ledgerStorage: storage })
    await broker.registerApp(SITE, manifestWith({}))
    await broker.registerApp(PRINCIPAL, manifestWith({}))
    await broker.grant(SITE, 'fs', [])
    await broker.grant(PRINCIPAL, 'fs', [])
    await broker.app.hydrateFromPinnedManifest(SIBLING, manifestWith({}))

    expect(broker.app.registeredOriginsSync()).toEqual([SITE])
    expect(broker.app.persistedAppsSync().map((app) => app.origin)).toEqual([SITE])
    expect(storage.grants.size).toBe(2)
  })

  it('tells a listener keyed on origins the site that offers the integration, never the principal', async () => {
    const broker = brokerWith()
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    const granted = await broker.grant(PRINCIPAL, 'fs', [])
    await broker.revoke(PRINCIPAL, granted.id)
    await broker.grant(FILE_PRINCIPAL, 'fs', [])
    await broker.revokePersisted(FILE_PRINCIPAL, 'fs')

    expect(seen).toEqual([SITE, SITE, 'file:///home/me/page.html', 'file:///home/me/page.html'])
  })
})

describe('the ledger keeps a principal\'s grants as a site\'s, and forgets them', () => {
  it('writes the principal\'s record under its own key and reads it back when it registers again', async () => {
    const storage = memoryLedgerStorage()
    const first = brokerWith({ ledgerStorage: storage })
    await first.registerApp(PRINCIPAL, manifestWith({ fs: {}, secrets: {} }))
    await first.grant(PRINCIPAL, 'fs', [])
    await first.grant(PRINCIPAL, 'secrets', [])
    await first.grant(SITE, 'fs', [])

    expect([...storage.grants.keys()].sort()).toEqual([SITE, PRINCIPAL].sort())
    expect(Object.keys(storage.grants.get(PRINCIPAL) ?? {}).sort()).toEqual(['fs', 'secrets'])
    expect(storage.floors.get(PRINCIPAL)).toBe('1.0.0')

    const second = brokerWith({ ledgerStorage: storage })
    expect(second.app.hasGrantsSync(PRINCIPAL)).toBe(false)
    await second.registerApp(PRINCIPAL, manifestWith({ fs: {}, secrets: {} }))
    expect(second.app.heldSync(PRINCIPAL, 'fs')).toBe(true)
    expect(second.app.heldSync(PRINCIPAL, 'secrets')).toBe(true)
    expect(second.app.hasGrantsSync(SITE)).toBe(false)
    expect(second.app.hasGrantsSync(SIBLING)).toBe(false)
  })

  it('does not read back a kind the registered declaration no longer lists', async () => {
    const storage = memoryLedgerStorage()
    const first = brokerWith({ ledgerStorage: storage })
    await first.registerApp(PRINCIPAL, manifestWith({ fs: {}, secrets: {} }))
    await first.grant(PRINCIPAL, 'fs', [])
    await first.grant(PRINCIPAL, 'secrets', [])

    const second = brokerWith({ ledgerStorage: storage })
    await second.registerApp(PRINCIPAL, { ...manifestWith({ fs: {} }), version: '1.0.1' })
    expect(second.app.heldSync(PRINCIPAL, 'fs')).toBe(true)
    expect(second.app.heldSync(PRINCIPAL, 'secrets')).toBe(false)
  })

  it('keeps nothing on disk for an integration offered from a loopback or plain-http origin, as for a site', async () => {
    const storage = memoryLedgerStorage()
    const broker = brokerWith({ ledgerStorage: storage })
    for (const holder of ['integration:http://x.example#node', 'integration:https://localhost:3000#node', 'integration:https://127.0.0.1:8080#node']) {
      await broker.registerApp(holder, manifestWith({ fs: {} }))
      await broker.grant(holder, 'fs', [])
      expect(broker.app.heldSync(holder, 'fs'), holder).toBe(true)
    }
    expect(storage.grants.size).toBe(0)
    expect(storage.floors.size).toBe(0)
  })

  it('forgets one principal and leaves its site and its sibling as they were', async () => {
    const storage = memoryLedgerStorage()
    const broker = brokerWith({ ledgerStorage: storage, listen: async () => okListenedServer({ localAddress: '127.0.0.1' }) })
    for (const holder of [SITE, PRINCIPAL, SIBLING]) {
      await broker.registerApp(holder, manifestWith({ fs: {}, net: { tcp: { listen: { local: ['30000-30010'] } } } }))
      await broker.grant(holder, 'fs', [])
      await broker.grant(holder, 'tcp.listen.local', ['30000-30010'])
    }
    const server = await broker.net.listen(PRINCIPAL, { port: 30000 })
    const ended = rejection(server.closed)
    const seen: string[] = []
    broker.onGrantsChanged((origin) => { seen.push(origin) })

    await broker.forgetOrigin(PRINCIPAL)

    expect(await ended).toMatchObject({ code: 'revoked' })
    expect(broker.app.isRegisteredSync(PRINCIPAL)).toBe(false)
    expect(broker.app.hasGrantsSync(PRINCIPAL)).toBe(false)
    expect(await broker.versionFloorFor(PRINCIPAL)).toBe('0.0.0')
    expect([...storage.grants.keys()].sort()).toEqual([SITE, SIBLING].sort())
    expect([...storage.floors.keys()].sort()).toEqual([SITE, SIBLING].sort())
    expect(broker.app.heldSync(SITE, 'fs')).toBe(true)
    expect(broker.app.heldSync(SIBLING, 'fs')).toBe(true)
    expect(broker.app.isRegisteredSync(SITE)).toBe(true)
    expect(seen).toContain(SITE)
    expect(seen.every((origin) => origin === SITE)).toBe(true)
  })

  it('does not forget a principal when its site is forgotten', async () => {
    const storage = memoryLedgerStorage()
    const broker = brokerWith({ ledgerStorage: storage })
    for (const holder of [SITE, PRINCIPAL]) {
      await broker.registerApp(holder, manifestWith({ fs: {} }))
      await broker.grant(holder, 'fs', [])
    }

    await broker.forgetOrigin(SITE)

    expect(broker.app.hasGrantsSync(SITE)).toBe(false)
    expect(broker.app.heldSync(PRINCIPAL, 'fs')).toBe(true)
    expect([...storage.grants.keys()]).toEqual([PRINCIPAL])
  })

  it('revokes a principal\'s grant by kind and ends what it authorised, without touching its site\'s', async () => {
    // Each listener lands on the port it asked for, as an adapter's does when one port is asked: a port another principal's listener holds is taken, so two listeners of two principals never share one.
    const broker = brokerWith({ listen: async (ranges) => okListenedServer({ localAddress: '127.0.0.1', localPort: ranges[0]!.lo }) })
    for (const holder of [SITE, PRINCIPAL]) await broker.grant(holder, 'tcp.listen.local', ['30000-30010'])
    const server = await broker.net.listen(PRINCIPAL, { port: 30000 })
    const siteServer = await broker.net.listen(SITE, { port: 30001 })
    const ended = rejection(server.closed)

    expect(await broker.revokePersisted(PRINCIPAL, 'tcp.listen.local')).toBe(true)

    expect(await ended).toMatchObject({ code: 'revoked' })
    expect(broker.app.heldSync(PRINCIPAL, 'tcp.listen.local')).toBe(false)
    expect(broker.app.heldSync(SITE, 'tcp.listen.local')).toBe(true)
    expect(broker.app.socketUsageSync(SITE).open).toBe(1)
    await siteServer.close()
  })
})
