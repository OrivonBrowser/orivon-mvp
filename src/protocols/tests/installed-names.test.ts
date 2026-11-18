import { describe, expect, it } from 'vitest'
import { ADDRESS_SUFFIX, describeProtocol, namespacesOf } from '../protocol.js'
import { BUILTIN_PROTOCOLS } from '../builtin.js'
import { INSTALLED_NAMES_ID, installedNamesDescriptor } from '../installed-names.js'
import { HOME_NETWORK_SUFFIXES, RESERVED_TOP_LEVEL_DOMAINS } from '../reserved-names.js'

describe('installedNamesDescriptor', () => {
  it('serves the namespaces installed resolvers claim as one protocol, frozen', () => {
    const descriptor = installedNamesDescriptor(['.sol', '.bonk'])
    expect(descriptor?.id).toBe(INSTALLED_NAMES_ID)
    expect(namespacesOf(descriptor ?? { id: 'x', schemes: [], topLevelDomains: [] })).toEqual(['.sol', '.bonk'])
    expect(descriptor?.schemes).toEqual([])
    expect(Object.isFrozen(descriptor)).toBe(true)
  })

  it('leaves out a namespace a built-in protocol declares, since that built-in serves it', () => {
    expect(installedNamesDescriptor(['.eth'])).toBeUndefined()
    expect(namespacesOf(installedNamesDescriptor(['.eth', '.sol']) ?? { id: 'x', schemes: [], topLevelDomains: [] })).toEqual(['.sol'])
  })

  it('drops a reserved or malformed entry on its own and keeps the rest', () => {
    const descriptor = installedNamesDescriptor(['.localhost', '.sol', '.123', '.a.b', 'sol', '.-x', '.SOL', '', '.tunnelled', '.orivon', '.bonk'])
    expect(namespacesOf(descriptor ?? { id: 'x', schemes: [], topLevelDomains: [] })).toEqual(['.sol', '.tunnelled', '.bonk'])
  })

  it('names a namespace once however often it is listed', () => {
    expect(installedNamesDescriptor(['.sol', '.sol'])?.topLevelDomains).toEqual(['sol'])
  })

  it('is undefined when nothing is left', () => {
    expect(installedNamesDescriptor([])).toBeUndefined()
    expect(installedNamesDescriptor(['.localhost', 'x'])).toBeUndefined()
  })

  it('reads the built-ins it is given', () => {
    const own = describeProtocol({ id: 'mine', schemes: [], topLevelDomains: ['sol'] })
    expect(installedNamesDescriptor(['.sol', '.bonk'], [...BUILTIN_PROTOCOLS, own])?.topLevelDomains).toEqual(['bonk'])
  })
})

describe('the special-use names', () => {
  it('include the address suffix every scheme is served under, which no protocol may claim as a top-level domain', () => {
    expect(RESERVED_TOP_LEVEL_DOMAINS.has(ADDRESS_SUFFIX)).toBe(true)
    expect(() => describeProtocol({ id: 'p', schemes: [], topLevelDomains: [ADDRESS_SUFFIX] })).toThrow(/reserved/)
  })

  it.each(['alt', 'arpa', 'example', 'internal', 'invalid', 'local', 'localdomain', 'localhost', 'test', 'lan', 'home', 'corp', 'mail', 'intranet', 'private'])('refuses .%s to a protocol', (domain) => {
    expect(() => describeProtocol({ id: 'p', schemes: [], topLevelDomains: [domain] })).toThrow(/reserved/)
  })
})

describe('the names a home network uses for its own machines', () => {
  it('are all reserved, so a name one of them ends in is never routed to the verifier', () => {
    for (const suffix of HOME_NETWORK_SUFFIXES) expect(RESERVED_TOP_LEVEL_DOMAINS.has(suffix.split('.').at(-1) as string), suffix).toBe(true)
  })
})
