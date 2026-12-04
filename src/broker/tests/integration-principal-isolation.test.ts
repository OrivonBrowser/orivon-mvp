// An integration holds the grants a site holds, in the one ledger: its principal is a key beside the origins, and every
// capability the broker serves reads `ledger.currentGrant(principal, kind)` as it reads it for a site. With no grant a principal
// gets the same `denied` and the same words a site gets; with the grant it is served. An extension's principal and an `internal:`
// caller are no key, so every capability refuses them with `internal`. Two principals of one origin, and a principal and the
// site that offers it, share no grant, no socket count, no folder and no secret.

import { describe, expect, it } from 'vitest'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { originHash } from '../grants/origin-hash.js'
import { rejection, thrown } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import { INTERNAL_PRINCIPALS } from '../policy/principal.js'
import { baseDeps, manifestWith, memoryLedgerStorage, okListenedServer, okUdpSocket, stubFs } from './index.test-helpers.js'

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
    // or here as one that is not. Connect and lookup keep the egress path for an integration until its network grants are read
    // there; the media kinds, the clipboard and HID are answered by the shell from the same ledger, not by a broker method.
    const inTable: Record<CapabilityKind, boolean> = {
      'tcp.connect': false, 'https.connect': false, 'media.camera': false, 'media.microphone': false, 'media.screen': false, 'clipboard.read': false, 'devices.hid': false,
      'tcp.listen.local': true, 'tcp.listen.network': true, 'udp.bind.local': true, 'udp.bind.network': true, 'udp.send': true,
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
    const broker = brokerWith()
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
