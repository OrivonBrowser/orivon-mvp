import { describe, expect, it } from 'vitest'
import { parse } from 'tldts'
import { isReservedNamespace } from '../../integrations/reserved.js'
import { BUILTIN_PROTOCOLS } from '../builtin.js'
import { KNOWN_NAMESPACES } from '../known-namespaces.js'
import { installedNamesDescriptor } from '../installed-names.js'

describe('the namespaces Orivon takes from DNS before any resolver is installed', () => {
  it('holds .orv, the namespace of the Orivon ID site\'s resolver', () => {
    expect(KNOWN_NAMESPACES).toContain('.orv')
  })

  it.each(KNOWN_NAMESPACES)('lists %s once, as a dot and a lowercase label', (namespace) => {
    expect(namespace).toMatch(/^\.[a-z]([a-z0-9-]*[a-z0-9])?$/)
    expect(KNOWN_NAMESPACES.filter((other) => other === namespace)).toHaveLength(1)
  })

  it.each(KNOWN_NAMESPACES)('keeps %s out of the reserved names', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
  })

  it.each(KNOWN_NAMESPACES)('keeps %s out of the list of top-level domains ICANN delegates', (namespace) => {
    expect(parse(`x${namespace}`).isIcann).not.toBe(true)
  })

  it.each(KNOWN_NAMESPACES)('lets the address table route %s, which no built-in protocol serves', (namespace) => {
    const descriptor = installedNamesDescriptor([namespace])
    expect(descriptor?.topLevelDomains).toEqual([namespace.slice(1)])
    const served = new Set(BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.topLevelDomains))
    expect(served.has(namespace.slice(1))).toBe(false)
  })

  it('is a list every entry of which the three checks above have read', () => {
    expect(KNOWN_NAMESPACES.length).toBeGreaterThan(0)
    expect(installedNamesDescriptor(KNOWN_NAMESPACES)?.topLevelDomains).toHaveLength(KNOWN_NAMESPACES.length)
  })
})
