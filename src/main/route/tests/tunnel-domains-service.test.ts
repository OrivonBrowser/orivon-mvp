import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { builtIn, installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { createFoundDomains, proxyAddressOf } from '../tunnel-domains-service.js'
import type { FoundRegistry } from '../tunnel-domains-service.js'
import { FoundDomainsStore } from '../tunnel-domains-store.js'
import type { FoundCarrier } from '../../../protocols/found-domains.js'

const PROXY: FoundCarrier = { kind: 'socks5', address: '127.0.0.1:9050' }
const TUNNEL_PRINCIPAL = 'integration:https://tunnel.example#carrier'
const TUNNEL: FoundCarrier = { kind: 'integration', principal: TUNNEL_PRINCIPAL }

const tunnelRow = (principal = TUNNEL_PRINCIPAL): IntegrationEntry => ({ id: principal.slice('integration:'.length), principal, type: 'tunnel', key: BROWSER_SCOPE, builtIn: false, name: 'Carrier', scope: 'browser', state: 'off', order: 0 }) as unknown as IntegrationEntry

function registry (initial: readonly IntegrationEntry[], extra: { blocked?: boolean, unreadable?: (origin: string) => boolean } = {}) {
  let entries = initial
  const listeners = new Set<() => void>()
  const service: FoundRegistry = {
    entries: () => entries,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    blockedFiles: () => extra.blocked === true ? [{ name: 'installed.json' }] as never : [],
    holdsUnreadable: (origin) => extra.unreadable?.(origin) === true
  }
  return { service, set: (next: readonly IntegrationEntry[]) => { entries = next; for (const listener of [...listeners]) listener() } }
}

function settingsOf (initial: string) {
  let value = initial
  const listeners = new Set<(change: { key: string }) => void>()
  return {
    settings: { get: () => value, onChange: (listener: (change: { key: string }) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    set: (next: string, key = 'network.route.proxy') => { value = next; for (const listener of [...listeners]) listener({ key }) }
  }
}

function setup (options: { entries?: readonly IntegrationEntry[], path?: string } = {}) {
  const path = options.path ?? join(mkdtempSync(join(tmpdir(), 'found-service-')), 'found-domains.json')
  const lines: string[] = []
  const store = new FoundDomainsStore(path, () => {})
  const rows = registry(options.entries ?? [tunnelRow()])
  const make = (): ReturnType<typeof createFoundDomains> => createFoundDomains({ store: new FoundDomainsStore(path, () => {}), integrations: rows.service, now: () => 42, log: (line) => lines.push(line) })
  return { path, lines, rows, store, service: make(), make }
}

const onDisk = (path: string): string[] => (JSON.parse(readFileSync(path, 'utf8')) as { found: Array<{ domain: string }> }).found.map((entry) => entry.domain)

describe('recording a found domain', () => {
  it('keeps it across a restart, tells the listeners and leaves one line naming the domain and the kind of carrier, never a host', () => {
    const { service, lines, path, make } = setup()
    const heard = vi.fn()
    service.onChange(heard)
    expect(service.record('.tunnelled', PROXY)).toMatchObject({ ok: true, entry: { domain: '.tunnelled', carrier: PROXY, foundAt: 42, state: 'on' } })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(lines).toEqual(['[route] .tunnelled is found to be resolved by the proxy'])
    expect(make().list().map((entry) => entry.domain)).toEqual(['.tunnelled'])
    expect(onDisk(path)).toEqual(['.tunnelled'])
  })

  it('is refused for what may not be found, `.alt` among them, and for a domain recorded already, changing and saying nothing', () => {
    const { service, lines } = setup({ entries: [tunnelRow(), ...seeded(builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] }))] })
    const heard = vi.fn()
    service.onChange(heard)
    expect(service.record('.alt', PROXY)).toEqual({ ok: false, reason: 'unfit' })
    expect(service.record('.com', PROXY)).toEqual({ ok: false, reason: 'unfit' })
    expect(service.record('.eth', PROXY)).toEqual({ ok: false, reason: 'unfit' })
    expect(service.record('.tunnelled', PROXY).ok).toBe(true)
    expect(service.record('.tunnelled', TUNNEL)).toEqual({ ok: false, reason: 'known' })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(lines).toHaveLength(1)
  })

  it('is refused for a domain an installed name resolver claims, read as the registry stands when it is asked', () => {
    const resolver = installed(resolverDeclaration('a', ['.claimed']), '.claimed')
    const { service, rows } = setup({ entries: seeded(resolver) })
    expect(service.record('.claimed', PROXY)).toEqual({ ok: false, reason: 'unfit' })
    rows.set([])
    expect(service.record('.claimed', PROXY).ok).toBe(true)
  })

  it('is forgotten once a name resolver is installed for it, which then decides those names, and said once', () => {
    const { service, rows, path, lines } = setup()
    service.record('.claimed', PROXY)
    service.record('.tunnelled', PROXY)
    rows.set([tunnelRow(), ...seeded(installed(resolverDeclaration('a', ['.claimed']), '.claimed'))])
    expect(service.list().map((entry) => entry.domain)).toEqual(['.tunnelled'])
    expect(onDisk(path)).toEqual(['.tunnelled'])
    expect(lines.filter((line) => line.includes('a name resolver now answers it'))).toEqual(['[route] .claimed forgotten: a name resolver now answers it'])
  })

  it('is refused for a domain a built-in resolver holds a group for', () => {
    const { service } = setup({ entries: seeded(builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] })) })
    expect(service.record('.eth', PROXY)).toEqual({ ok: false, reason: 'unfit' })
  })
})

describe('the record', () => {
  it('finds the record of a host by its top-level domain, and a host under no found domain has none', () => {
    const { service } = setup()
    service.record('.tunnelled', PROXY)
    expect(service.foundFor('shop.tunnelled')?.carrier).toEqual(PROXY)
    expect(service.foundFor('shop.example.com')).toBeUndefined()
  })

  it('switches a domain off and on, and forgets it, each time saved, heard and said once', () => {
    const { service, lines, path } = setup()
    service.record('.tunnelled', PROXY)
    const heard = vi.fn()
    service.onChange(heard)
    expect(service.setState('.tunnelled', 'off')).toBe(true)
    expect(service.setState('.tunnelled', 'off'), 'a repeat').toBe(false)
    expect(service.list()[0]?.state).toBe('off')
    expect(JSON.parse(readFileSync(path, 'utf8')).found[0].state).toBe('off')
    expect(service.forget('.TUNNELLED')).toBe(true)
    expect(service.forget('.tunnelled')).toBe(false)
    expect(service.setState('.tunnelled', 'on')).toBe(false)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(onDisk(path)).toEqual([])
    expect(lines.slice(1)).toEqual(['[route] .tunnelled is switched off', '[route] .tunnelled is forgotten as a domain found for the proxy'])
  })

  it('stays what it was shown when the file cannot be written', () => {
    const failing = createFoundDomains({ store: { read: () => [], write: () => false } as never, now: () => 1, log: () => {} })
    expect(failing.record('.tunnelled', PROXY).ok).toBe(true)
    expect(failing.list()).toHaveLength(1)
  })

  it('forgets the listener it is told to', () => {
    const { service } = setup()
    const heard = vi.fn()
    service.onChange(heard)()
    service.record('.tunnelled', PROXY)
    expect(heard).not.toHaveBeenCalled()
  })
})

describe('the proxy that carries a domain', () => {
  it('names an address the way the record writes it, whatever the setting\'s spelling', () => {
    expect(proxyAddressOf('127.0.0.1:9050')).toBe('127.0.0.1:9050')
    expect(proxyAddressOf('socks5://Localhost:9150')).toBe('localhost:9150')
    expect(proxyAddressOf('[::1]:9050')).toBe('[::1]:9050')
    for (const none of ['', 'nonsense', '127.0.0.1', '127.0.0.1:99999']) expect(proxyAddressOf(none), none).toBeUndefined()
  })

  it('takes its domains with it when the address is cleared or changed, and only then', () => {
    const { service, path } = setup()
    const { settings, set } = settingsOf('127.0.0.1:9050')
    service.followProxy(settings)
    expect(service.proxyCarrier()).toEqual(PROXY)
    service.record('.tunnelled', PROXY)
    service.record('.other-tld', TUNNEL)
    set('socks5://127.0.0.1:9050')
    set('x', 'privacy.secureDns')
    expect(service.list().map((entry) => entry.domain), 'the same address, spelled another way, and another setting').toEqual(['.tunnelled', '.other-tld'])
    const heard = vi.fn()
    service.onChange(heard)
    set('127.0.0.1:9150')
    expect(service.list().map((entry) => entry.domain), 'the integration\'s domain stays').toEqual(['.other-tld'])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(onDisk(path)).toEqual(['.other-tld'])
    expect(service.proxyCarrier()).toEqual({ kind: 'socks5', address: '127.0.0.1:9150' })
    service.record('.third', service.proxyCarrier() as FoundCarrier)
    set('')
    expect(service.list().map((entry) => entry.domain)).toEqual(['.other-tld'])
    expect(service.proxyCarrier()).toBeUndefined()
  })

  it('forgets at start the domains found for an address that is no longer the proxy\'s, which the settings were changed from outside to', () => {
    const { service, make, path } = setup()
    service.record('.tunnelled', PROXY)
    const restarted = make()
    expect(restarted.list()).toHaveLength(1)
    restarted.followProxy(settingsOf('127.0.0.1:9999').settings)
    expect(restarted.list()).toEqual([])
    expect(onDisk(path)).toEqual([])
  })

  it('keeps the domains of the address the settings still hold at start', () => {
    const { service, make } = setup()
    service.record('.tunnelled', PROXY)
    const restarted = make()
    restarted.followProxy(settingsOf('127.0.0.1:9050').settings)
    expect(restarted.list()).toHaveLength(1)
  })

  it('says once what went with the proxy, naming the domains and no host', () => {
    const { service, lines } = setup()
    service.record('.tunnelled', PROXY)
    service.record('.second', PROXY)
    lines.length = 0
    const { settings, set } = settingsOf('127.0.0.1:9050')
    service.followProxy(settings)
    set('')
    expect(lines).toEqual(['[route] .tunnelled .second forgotten: the proxy is no longer there'])
  })

  it('stops following the settings when told to', () => {
    const { service } = setup()
    const { settings, set } = settingsOf('127.0.0.1:9050')
    service.followProxy(settings)
    service.record('.tunnelled', PROXY)
    service.stop()
    set('')
    expect(service.list()).toHaveLength(1)
  })
})

describe('the tunnel integration that carries a domain', () => {
  it('takes its domains with it when it is no longer installed, at the registry\'s change', () => {
    const { service, rows, path } = setup()
    service.record('.tunnelled', TUNNEL)
    service.record('.other-tld', PROXY)
    rows.set([tunnelRow(), tunnelRow('integration:https://another.example#second')])
    expect(service.list()).toHaveLength(2)
    rows.set([])
    expect(service.list().map((entry) => entry.domain)).toEqual(['.other-tld'])
    expect(onDisk(path)).toEqual(['.other-tld'])
  })

  it('keeps them while it is installed and switched off, and when another row of the registry changes', () => {
    const { service, rows } = setup()
    service.record('.tunnelled', TUNNEL)
    rows.set([{ ...tunnelRow(), state: 'off' }, ...seeded(builtIn('ens', 'name-resolution', '.eth'))])
    expect(service.list()).toHaveLength(1)
  })

  it('forgets at start the domains of an integration the registry no longer holds', () => {
    const { service, make, rows } = setup()
    service.record('.tunnelled', TUNNEL)
    rows.set([])
    const restarted = make()
    expect(restarted.list()).toEqual([])
  })

  it('counts a row of the type tunnel alone as the integration being installed', () => {
    const { service, rows } = setup()
    service.record('.tunnelled', TUNNEL)
    rows.set([{ ...tunnelRow(), type: 'name-resolution' } as IntegrationEntry])
    expect(service.list()).toEqual([])
  })

  it('forgets nothing while the registry cannot say what is installed: a file it set aside, or a record it kept that may be the integration\'s', () => {
    const base = setup()
    base.service.record('.tunnelled', TUNNEL)
    const blocked = registry([], { blocked: true })
    const keptBlocked = createFoundDomains({ store: new FoundDomainsStore(base.path, () => {}), integrations: blocked.service, log: () => {} })
    blocked.set([])
    expect(keptBlocked.list()).toHaveLength(1)
    const unread = registry([], { unreadable: (origin) => origin === 'https://tunnel.example' })
    const keptUnread = createFoundDomains({ store: new FoundDomainsStore(base.path, () => {}), integrations: unread.service, log: () => {} })
    unread.set([])
    expect(keptUnread.list()).toHaveLength(1)
    const elsewhere = registry([], { unreadable: (origin) => origin === 'https://other.example' })
    expect(createFoundDomains({ store: new FoundDomainsStore(base.path, () => {}), integrations: elsewhere.service, log: () => {} }).list()).toEqual([])
  })

  it('stops following the registry when told to', () => {
    const { service, rows } = setup()
    service.record('.tunnelled', TUNNEL)
    service.stop()
    rows.set([])
    expect(service.list()).toHaveLength(1)
  })
})

describe('with a registry that cannot be read', () => {
  it('forgets no domain, and says why once', () => {
    const lines: string[] = []
    const broken = { ...registry([]).service, entries: () => { throw new Error('the registry file cannot be read') } }
    const service = createFoundDomains({ store: { read: () => [{ domain: '.tunnelled', carrier: TUNNEL, foundAt: 1, state: 'on' }], write: () => true } as never, integrations: broken, log: (line) => lines.push(line) })
    expect(service.list()).toHaveLength(1)
    expect(lines).toHaveLength(1)
  })
})

describe('with no registry', () => {
  it('claims no domain for a resolver and forgets no tunnel integration', () => {
    const service = createFoundDomains({ store: new FoundDomainsStore(undefined), log: () => {} })
    expect(service.record('.tunnelled', TUNNEL).ok).toBe(true)
    expect(service.list()).toHaveLength(1)
  })
})
