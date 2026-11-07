import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import { installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { followNamespaceClaims } from '../namespace-claims.js'

function rows (...namespaces: string[]): IntegrationEntry[] {
  return [...seeded(...namespaces.map((namespace) => installed(resolverDeclaration(`r${namespace.slice(1)}`, [namespace]), namespace)))]
}

function rig (mapped: readonly string[], initial: IntegrationEntry[], gained: (namespaces: readonly string[]) => void = () => {}) {
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  addresses.mapNamespaces(installedNamesDescriptor(mapped))
  const listeners = new Set<() => void>()
  let entries = initial
  let revoked: (entry: IntegrationEntry) => string | undefined = () => undefined
  const lines: string[] = []
  const stop = followNamespaceClaims({
    entries: () => entries,
    revocationOf: (entry) => revoked(entry),
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }, addresses, (line) => lines.push(line), gained)
  const change = (next: IntegrationEntry[], withRevoked = revoked): void => { entries = next; revoked = withRevoked; for (const listener of [...listeners]) listener() }
  return { addresses, lines, change, stop, listeners }
}

describe('the namespaces resolvers claim while the browser runs', () => {
  it('are claimed at once for the rows already there, and nothing is pending for what the launch mapped', () => {
    const { addresses, lines } = rig(['.sol'], rows('.sol'))
    expect(addresses.claimedByVerifier('name.sol')).toBe(true)
    expect(addresses.pendingNamespaces()).toEqual([])
    expect(lines).toEqual([])
  })

  it('follow a resolver installed, switched off and removed, and tell the log once what waits for a restart', () => {
    const { addresses, lines, change } = rig(['.sol'], rows('.sol'))
    change(rows('.sol', '.orv'))
    expect(addresses.claimedByVerifier('id.orv')).toBe(true)
    expect(addresses.routesToVerifier('id.orv')).toBe(false)
    expect(addresses.pendingNamespaces()).toEqual(['.orv'])
    change(rows('.sol', '.orv'))
    expect(lines).toEqual(['[integrations] namespaces claimed that open after a restart: .orv'])
    change(rows('.sol'))
    expect(addresses.claimedByVerifier('id.orv')).toBe(false)
    expect(addresses.claimedByVerifier('name.sol')).toBe(true)
    expect(addresses.pendingNamespaces()).toEqual([])
  })

  it('drop a row the revocation list turns off, and one that is reserved, on their own', () => {
    const { addresses, change } = rig([], rows('.sol'))
    const all = rows('.sol', '.orv', '.com')
    change(all, (entry) => entry.key === '.orv' ? 'It was withdrawn.' : undefined)
    expect(addresses.pendingNamespaces()).toEqual(['.sol'])
    expect(addresses.claimedByVerifier('id.orv')).toBe(false)
    expect(addresses.claimedByVerifier('example.com')).toBe(false)
  })

  it('stop when told to', () => {
    const { addresses, change, stop, listeners } = rig([], rows('.sol'))
    stop()
    expect(listeners.size).toBe(0)
    change(rows('.orv'))
    expect(addresses.claimedByVerifier('id.orv')).toBe(false)
    expect(addresses.claimedByVerifier('name.sol')).toBe(true)
  })
})

describe('a claim that adds a namespace waiting for a restart', () => {
  it('is told to the caller once, with the new ones, after the claim is in force', () => {
    const gained = vi.fn<(namespaces: readonly string[]) => void>()
    const { addresses, change } = rig(['.sol'], rows('.sol'), (namespaces) => { gained(namespaces); expect(addresses.claimedByVerifier('id.orv')).toBe(true) })
    expect(gained).not.toHaveBeenCalled()
    change(rows('.sol', '.orv'))
    expect(gained.mock.calls).toEqual([[['.orv']]])
    change(rows('.sol', '.orv'))
    change(rows('.sol', '.orv', '.bonk'))
    expect(gained.mock.calls).toEqual([[['.orv']], [['.bonk']]])
  })

  it('is not told for the first claim, for one the launch mapped, or for a namespace that leaves', () => {
    const gained = vi.fn<(namespaces: readonly string[]) => void>()
    const { change } = rig([], rows('.orv'), gained)
    expect(gained).not.toHaveBeenCalled()
    change(rows('.sol'))
    expect(gained.mock.calls).toEqual([[['.sol']]])
    change([])
    expect(gained).toHaveBeenCalledTimes(1)
    const mappedBefore = vi.fn<(namespaces: readonly string[]) => void>()
    const mapped = rig(['.sol'], [], mappedBefore)
    mapped.change(rows('.sol'))
    expect(mappedBefore).not.toHaveBeenCalled()
  })
})
