import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveClaim } from '../../../integrations/claim-order.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, builtIn, installed, installedId, seeded } from '../../../integrations/tests/fixtures.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_ADDRESSES, BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { createProtocolScopes } from '../../../integrations/protocol-scopes.js'
import type { ScopeSite } from '../../../integrations/protocol-scopes.js'
import { claimAddressesFrom, claimSchemesFrom, createSchemeClaimFeed, followSchemeClaims, protocolEntryOf, protocolProviderOf } from '../scheme-claims.js'

const protocol = (id: string, schemes: readonly string[], extra: Record<string, unknown> = {}): Integration => ({ type: 'protocol', id, name: id.toUpperCase(), schemes, ...extra }) as Integration

function rows (id: string, schemes: readonly string[], extra: Record<string, unknown> = {}): IntegrationEntry[] {
  return [...seeded(...schemes.map((scheme) => installed(protocol(id, schemes, extra), scheme)))]
}

function source (initial: readonly IntegrationEntry[]) {
  const listeners = new Set<() => void>()
  let entries = initial
  let revoked: (entry: IntegrationEntry) => string | undefined = () => undefined
  let reach = 'none'
  return {
    entries: () => entries,
    revocationOf: (entry: IntegrationEntry) => revoked(entry),
    reachOf: () => reach,
    moveReach (next: string) { reach = next; for (const listener of [...listeners]) listener() },
    onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    change (next: readonly IntegrationEntry[], withRevoked = revoked) { entries = next; revoked = withRevoked; for (const listener of [...listeners]) listener() },
    listeners
  }
}

function rig (...initial: Array<readonly IntegrationEntry[]>) {
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  const sources = initial.map(source)
  const lines: string[] = []
  const following = followSchemeClaims(sources, addresses, (line) => lines.push(line))
  return { addresses, sources, lines, following }
}

describe('the schemes protocol integrations claim while the browser runs', () => {
  it('reach the address table in the person\'s order of the schemes that share an identity, and again when the person moves one', () => {
    const entries = [...seeded(installed(protocol('first', ['anet'], { identity: 'ipfs' }), 'anet'), installed(protocol('second', ['bnet'], { identity: 'ipfs' }), 'bnet'), installed(protocol('lone', ['lnet']), 'lnet'))]
    const { addresses, sources } = rig(entries)
    expect(addresses.claimedSchemes().map((claim) => claim.scheme)).toEqual(['anet', 'bnet', 'lnet'])
    let heard = 0
    addresses.onClaimsChanged(() => { heard += 1 })
    const among = claimedSchemes(entries, () => undefined).filter((claim) => claim.identity === 'ipfs').map((claim) => ({ id: claim.row, key: claim.scheme }))
    sources[0]?.change(accepted(moveClaim(entries, { id: installedId('second'), key: 'bnet' }, among, 0)))
    expect(addresses.claimedSchemes().map((claim) => claim.scheme)).toEqual(['bnet', 'anet', 'lnet'])
    expect(heard).toBe(1)
  })

  it('are claimed at once for the rows already there, and served as a descriptor\'s scheme is', () => {
    const { addresses } = rig(rows('mynet', ['mynet'], { followsNames: true, loadingScreen: { title: 'Reading' } }))
    expect(addresses.servedUrl('mynet://thing/x')).toBe('https://mynet.orivon/thing/x')
    expect(addresses.claimedSchemes()).toHaveLength(1)
    expect(addresses.claimedSchemes()[0]).toMatchObject({ scheme: 'mynet', followsNames: true, loadingScreen: { title: 'Reading' }, by: { name: 'MYNET' } })
  })

  it('follow a row installed, switched off and removed', () => {
    const { addresses, sources } = rig([])
    sources[0]?.change(rows('mynet', ['mynet', 'othernet']))
    expect(addresses.servesScheme('mynet') && addresses.servesScheme('othernet')).toBe(true)
    sources[0]?.change(accepted(setState(rows('mynet', ['mynet', 'othernet']), { id: installedId('mynet'), key: 'mynet' }, 'off')))
    expect(addresses.servesScheme('mynet')).toBe(false)
    expect(addresses.servesScheme('othernet')).toBe(true)
    sources[0]?.change([])
    expect(addresses.servesScheme('othernet')).toBe(false)
  })

  it('stop claiming a scheme whose row the revocation list turns off', () => {
    const { addresses, sources } = rig(rows('mynet', ['mynet']))
    sources[0]?.change(rows('mynet', ['mynet']), () => 'It was withdrawn.')
    expect(addresses.servesScheme('mynet')).toBe(false)
  })

  it('claim the union of every registry, the first registry settling a scheme two of them claim', () => {
    const { addresses, sources, following } = rig(rows('first', ['same', 'onlyfirst']), rows('second', ['same', 'onlysecond']))
    const handleOf = (scheme: string): string => addresses.claimedSchemes().find((claim) => claim.scheme === scheme)?.by.row as string
    expect(addresses.claimedSchemes().map((claim) => claim.scheme)).toEqual(['same', 'onlyfirst', 'onlysecond'])
    expect(following.rowOf(handleOf('same'))).toEqual({ row: installedId('first'), scheme: 'same' })
    expect(following.rowOf(handleOf('onlysecond'))).toEqual({ row: installedId('second'), scheme: 'onlysecond' })
    sources[0]?.change([])
    expect(addresses.claimedSchemes().map((claim) => claim.scheme)).toEqual(['same', 'onlysecond'])
    expect(following.rowOf(handleOf('same'))).toEqual({ row: installedId('second'), scheme: 'same' })
  })

  it('give each row an opaque handle that says nothing of its id, and map it back to the row only while that row claims', () => {
    const { addresses, sources, following } = rig(rows('mynet', ['mynet']))
    const handle = addresses.claimedSchemes()[0]?.by.row as string
    expect(handle).toMatch(/^[a-z0-9]{1,32}$/)
    expect(handle).not.toContain('mynet')
    expect(following.rowOf(handle)).toEqual({ row: installedId('mynet'), scheme: 'mynet' })
    expect(following.rowOf('unknown')).toBeUndefined()
    sources[0]?.change([])
    expect(following.rowOf(handle)).toBeUndefined()
  })

  it('say in the log which claims the table left out', () => {
    const { lines } = rig([...seeded(installed(protocol('web', ['web']), 'web'), installed(protocol('longnet', ['a'.repeat(32)]), 'a'.repeat(32)))])
    expect(lines.filter((line) => line.includes('is not a scheme that can be a host label'))).toHaveLength(1)
  })

  it('stop when told to', () => {
    const { addresses, sources, following } = rig(rows('mynet', ['mynet']))
    following.stop()
    expect(sources[0]?.listeners.size).toBe(0)
    sources[0]?.change([])
    expect(addresses.servesScheme('mynet')).toBe(true)
  })
})

describe('the claims the verifier host is told', () => {
  it('are the table\'s claims, handed to a host started now and sent to a running one only when they changed', () => {
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const send = vi.fn()
    const feed = createSchemeClaimFeed({ claims: () => addresses.claimedSchemes(), send })
    const claim = (scheme: string): ReturnType<ProtocolAddresses['claimedSchemes']>[number] => ({ scheme, followsNames: false, by: { row: 'r1', name: 'Name' } })
    expect(feed.entries()).toEqual([])
    feed.changed()
    expect(send).not.toHaveBeenCalled()
    addresses.claimSchemes([claim('mynet')])
    feed.changed()
    expect(send).toHaveBeenCalledWith({ type: 'protocol-schemes', schemes: [claim('mynet')] })
    feed.changed()
    expect(send).toHaveBeenCalledTimes(1)
    addresses.claimSchemes([])
    feed.changed()
    expect(send).toHaveBeenLastCalledWith({ type: 'protocol-schemes', schemes: [] })
  })

  it('count what a host was given at its start, so a change after it is not lost and one before it is not repeated', () => {
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const send = vi.fn()
    const feed = createSchemeClaimFeed({ claims: () => addresses.claimedSchemes(), send })
    addresses.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'r1', name: 'Name' } }])
    expect(feed.entries()).toHaveLength(1)
    feed.changed()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('the browser\'s own address table', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  it('follows the registry once told of it, for namespaces and for schemes, and is read by everything that shows an address', () => {
    const registry = source([])
    claimAddressesFrom(registry)
    registry.change(rows('mynet', ['mynet']))
    expect(BUILTIN_ADDRESSES.servedUrl('mynet://thing/x')).toBe('https://mynet.orivon/thing/x')
    expect(BUILTIN_ADDRESSES.displayUrl('https://thing.mynet.orivon/x')).toBe('mynet://thing/x')
    registry.change([])
    expect(BUILTIN_ADDRESSES.servedUrl('mynet://thing/x')).toBeUndefined()
  })

  it('claims the union of the registries it is given', () => {
    const one = source(rows('mynet', ['mynet']))
    const two = source(rows('othernet', ['othernet']))
    const following = claimSchemesFrom([one, two])
    expect(BUILTIN_ADDRESSES.claimedSchemes().map((claim) => claim.scheme)).toEqual(['mynet', 'othernet'])
    following.stop()
  })
})

describe('the provider that answers for the row of a claimed scheme', () => {
  const withPrincipal = (entries: readonly IntegrationEntry[], id: string): IntegrationEntry[] => entries.map((entry) => ({ ...entry, principal: `integration:https://${id}.example#${id}` }) as IntegrationEntry)
  const handleOf = (addresses: ProtocolAddresses, scheme: string): string => addresses.claimedSchemes().find((claim) => claim.scheme === scheme)?.by.row as string

  it('is the principal of the active row, for the handle of that row and that scheme and for no other', () => {
    const { addresses, sources } = rig(withPrincipal(rows('mynet', ['mynet', 'othernet']), 'mynet'))
    const mynet = handleOf(addresses, 'mynet')
    expect(protocolProviderOf(sources, mynet, 'mynet')).toBe('integration:https://mynet.example#mynet')
    expect(protocolProviderOf(sources, mynet, 'othernet')).toBeUndefined()
    expect(protocolProviderOf(sources, 'p000000000000', 'mynet')).toBeUndefined()
    expect(protocolProviderOf(sources, mynet, 'nosuch')).toBeUndefined()
  })

  it('is read from the registry now: a row switched off, revoked or removed since its claim is answered by nobody', () => {
    const { addresses, sources } = rig(withPrincipal(rows('mynet', ['mynet']), 'mynet'))
    const handle = handleOf(addresses, 'mynet')
    sources[0]?.change(withPrincipal(rows('mynet', ['mynet']), 'mynet'), () => 'It was withdrawn.')
    expect(protocolProviderOf(sources, handle, 'mynet')).toBeUndefined()
    sources[0]?.change(withPrincipal(accepted(setState(rows('mynet', ['mynet']), { id: installedId('mynet'), key: 'mynet' }, 'off')), 'mynet'))
    expect(protocolProviderOf(sources, handle, 'mynet')).toBeUndefined()
    sources[0]?.change([])
    expect(protocolProviderOf(sources, handle, 'mynet')).toBeUndefined()
  })

  it('is the first registry\'s row when two registries claim one scheme, and the second\'s only for the scheme it alone claims', () => {
    const { addresses, sources } = rig(withPrincipal(rows('first', ['same']), 'first'), withPrincipal(rows('second', ['same', 'onlysecond']), 'second'))
    expect(protocolProviderOf(sources, handleOf(addresses, 'same'), 'same')).toBe('integration:https://first.example#first')
    expect(protocolProviderOf(sources, handleOf(addresses, 'onlysecond'), 'onlysecond')).toBe('integration:https://second.example#second')
  })
})

describe('the row of a claimed scheme', () => {
  const handleOf = (addresses: ProtocolAddresses, scheme: string): string => addresses.claimedSchemes().find((claim) => claim.scheme === scheme)?.by.row as string

  it('is the entry of the active row for the handle of that row and that scheme, installed or built in, and no other', () => {
    const builtInRow = seeded(builtIn('webthree', 'protocol', 'webthree'))
    const { addresses, sources } = rig([...rows('mynet', ['mynet']), ...builtInRow])
    expect(protocolEntryOf(sources, handleOf(addresses, 'mynet'), 'mynet')?.id).toBe(installedId('mynet'))
    expect(protocolEntryOf(sources, handleOf(addresses, 'webthree'), 'webthree')).toMatchObject({ id: 'builtin:webthree', builtIn: true })
    expect(protocolEntryOf(sources, handleOf(addresses, 'mynet'), 'webthree')).toBeUndefined()
    expect(protocolEntryOf(sources, 'p000000000000', 'mynet')).toBeUndefined()
  })

  it('is read from the registry now, so a row taken away since its claim is no entry', () => {
    const { addresses, sources } = rig(rows('mynet', ['mynet']))
    const handle = handleOf(addresses, 'mynet')
    sources[0]?.change([])
    expect(protocolEntryOf(sources, handle, 'mynet')).toBeUndefined()
  })
})

describe('the handle of a claimed row', () => {
  const PRINCIPAL = 'integration:https://mynet.example#mynet'
  const bundle = (letter: string): string => `sha256:${letter.repeat(64)}`

  /** A registry whose one protocol row runs the files its grant pins, which an update moves. */
  function versioned (pinned: string | null = bundle('a')) {
    let held = pinned
    const told = new Set<(principal: string) => void>()
    const grants = {
      get: (principal: string) => principal === PRINCIPAL && held !== null ? ({ principal, declarationId: 'mynet', declarationHash: 'c'.repeat(64), bundleHash: held, type: 'protocol' } as unknown as IntegrationGrant) : undefined,
      onChange: (listener: (principal: string) => void) => { told.add(listener); return () => { told.delete(listener) } }
    }
    const registry = { ...source(rows('mynet', ['mynet']).map((entry) => ({ ...entry, principal: PRINCIPAL }) as IntegrationEntry)), grants }
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const following = followSchemeClaims([registry], addresses, () => {})
    const handle = (): string | undefined => addresses.claimedSchemes()[0]?.by.row
    return { registry, addresses, following, handle, update: (next: string) => { held = next; for (const listener of [...told]) listener(PRINCIPAL) } }
  }

  it('names the code the row runs, so an update that moves the code is another claim and the old handle names nothing', () => {
    const { registry, following, handle, update } = versioned()
    const before = handle() as string
    expect(following.rowOf(before)).toEqual({ row: installedId('mynet'), scheme: 'mynet' })
    update(bundle('b'))
    const after = handle() as string
    expect(after).not.toBe(before)
    expect(following.rowOf(before)).toBeUndefined()
    expect(following.rowOf(after)).toEqual({ row: installedId('mynet'), scheme: 'mynet' })
    expect(protocolEntryOf([registry], before, 'mynet')).toBeUndefined()
    expect(protocolEntryOf([registry], after, 'mynet')?.id).toBe(installedId('mynet'))
    expect(protocolProviderOf([registry], before, 'mynet')).toBeUndefined()
    expect(protocolProviderOf([registry], after, 'mynet')).toBe(PRINCIPAL)
  })

  it('stays the same while the code does, however often the registry changes', () => {
    const { registry, handle, update } = versioned()
    const first = handle()
    registry.change(registry.entries())
    update(bundle('a'))
    expect(handle()).toBe(first)
  })

  it('is another handle for the same code under another row or another scheme', () => {
    const one = versioned()
    const other = versioned(bundle('a'))
    other.registry.change(rows('othernet', ['othernet']).map((entry) => ({ ...entry, principal: PRINCIPAL }) as IntegrationEntry))
    expect(other.handle()).not.toBe(one.handle())
  })

  it('names the files a row carries in its own record the way it names those a grant pins, so a build that ships new files is a new claim', () => {
    const shipped = (files: string) => rows('mynet', ['mynet']).map((entry) => ({ ...entry, builtIn: true, bundleHash: files }) as IntegrationEntry)
    const registry = source(shipped(bundle('a')))
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([registry], addresses, () => {})
    const first = addresses.claimedSchemes()[0]?.by.row
    registry.change(shipped(bundle('b')))
    expect(addresses.claimedSchemes()[0]?.by.row).not.toBe(first)
  })

  it('is what it was before for a row nothing pins, so a registry that keeps no grants claims as it did', () => {
    const { addresses } = rig(rows('mynet', ['mynet']))
    const { handle } = versioned(null)
    expect(addresses.claimedSchemes()[0]?.by.row).toBe(handle())
  })
})

describe('the schemes a site serves for its own pages', () => {
  const site = (over: Partial<ScopeSite> = {}): ScopeSite => ({ origin: 'https://fixa.eth', declarationId: 'fix', name: 'Fixture', scheme: 'fixproto', followsNames: false, site: 'fixa.eth', ...over })
  const scopeRig = (...initial: Array<readonly IntegrationEntry[]>) => {
    let counter = 0
    const scopes = createProtocolScopes({ token: () => `token${String(++counter).padStart(17, '0')}`, handle: () => `s${String(counter).padStart(5, '0')}` })
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    const sources = initial.map(source)
    followSchemeClaims(sources, addresses, () => {}, scopes)
    return { scopes, addresses, sources }
  }

  it('are claimed while a scope is live, for that site\'s pages only, and no longer once it ends', () => {
    const { scopes, addresses } = scopeRig([])
    expect(addresses.servesScheme('fixproto')).toBe(false)
    scopes.open(site(), 7)
    expect(addresses.servesScheme('fixproto')).toBe(true)
    expect(addresses.claimedSchemes()[0]).toMatchObject({ scheme: 'fixproto', onlyFrom: 'fixa.eth', by: { name: 'Fixture' } })
    scopes.endSite('https://fixa.eth')
    expect(addresses.servesScheme('fixproto')).toBe(false)
  })

  it('stay with the row the person installed: the scope\'s claim is left out while a registry claims the scheme, and comes back when it does not', () => {
    const { scopes, addresses, sources } = scopeRig([])
    scopes.open(site(), 7)
    sources[0]?.change(rows('fix', ['fixproto']))
    expect(addresses.claimedSchemes()).toHaveLength(1)
    expect(addresses.claimedSchemes()[0]?.onlyFrom).toBeUndefined()
    sources[0]?.change([])
    expect(addresses.claimedSchemes()[0]?.onlyFrom).toBe('fixa.eth')
  })

  it('are answered by the integration of the scope the token names, for the scope\'s handle and scheme alone, and by nobody once no scope is live', () => {
    const { scopes, sources } = scopeRig([])
    const scope = scopes.open(site(), 7)
    expect(protocolProviderOf(sources, scope?.handle ?? '', 'fixproto', scope?.token, scopes)).toBe('integration:https://fixa.eth#fix')
    expect(protocolProviderOf(sources, scope?.handle ?? '', 'fixproto', undefined, scopes)).toBeUndefined()
    expect(protocolProviderOf(sources, scope?.handle ?? '', 'otherproto', scope?.token, scopes)).toBeUndefined()
    expect(protocolProviderOf(sources, 's99999', 'fixproto', scope?.token, scopes)).toBeUndefined()
    scopes.endAll()
    expect(protocolProviderOf(sources, scope?.handle ?? '', 'fixproto', scope?.token, scopes)).toBeUndefined()
  })

  it('are never answered by a scope when a registry claims the scheme: the registry\'s handle alone is the row\'s', () => {
    const entries = rows('fix', ['fixproto']).map((entry) => ({ ...entry, principal: 'integration:https://fixa.eth#fix' }) as IntegrationEntry)
    const { scopes, sources } = scopeRig(entries)
    const scope = scopes.open(site(), 7)
    expect(protocolProviderOf(sources, scope?.handle ?? '', 'fixproto', scope?.token, scopes)).toBeUndefined()
  })
})

describe('the handle of a claim names the reach its row was started under', () => {
  const handleOf = (addresses: ProtocolAddresses): string => addresses.claimedSchemes().find((claim) => claim.scheme === 'mynet')?.by.row as string

  it('stays the same for a row that holds no reach, and is new once the row holds one, so the verifier drops what the old one mounted', () => {
    const { addresses, sources, following } = rig(rows('mynet', ['mynet']))
    const none = handleOf(addresses)
    sources[0]?.moveReach('servers:a.example:443')
    const held = handleOf(addresses)
    expect(held).not.toBe(none)
    expect(following.rowOf(held)).toEqual({ row: installedId('mynet'), scheme: 'mynet' })
    expect(following.rowOf(none)).toBeUndefined()
    sources[0]?.moveReach('none')
    expect(handleOf(addresses)).toBe(none)
  })

  it('is the one the row is answered for: the entry of an old handle is refused and the new one is the row', () => {
    const only = source(rows('mynet', ['mynet']))
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([only], addresses, () => undefined)
    const before = handleOf(addresses)
    only.moveReach('servers:a.example:443')
    const after = handleOf(addresses)
    expect(protocolEntryOf([only], before, 'mynet')).toBeUndefined()
    expect(protocolEntryOf([only], after, 'mynet')?.id).toBe(installedId('mynet'))
  })
})
