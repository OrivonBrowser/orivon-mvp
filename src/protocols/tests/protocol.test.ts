import { describe, expect, it } from 'vitest'
import type { NameResolver } from '../resolution/providers.js'
import { defineProtocol, describeProtocol, namespacesOf } from '../protocol.js'
import { BUILTIN_PROTOCOLS } from '../builtin.js'

const noop: NameResolver['resolve'] = async () => []

describe('describeProtocol', () => {
  it('accepts a scheme protocol and a top-level-domain protocol, and freezes what it returns', () => {
    const ipfs = describeProtocol({ id: 'ipfs', schemes: ['ipfs', 'ipns'], topLevelDomains: [] })
    expect(namespacesOf(ipfs)).toEqual(['ipfs:', 'ipns:'])
    expect(namespacesOf(describeProtocol({ id: 'ens', schemes: [], topLevelDomains: ['eth'] }))).toEqual(['.eth'])
    expect(Object.isFrozen(ipfs) && Object.isFrozen(ipfs.schemes)).toBe(true)
  })

  it.each([
    [{ id: 'Bad', schemes: ['x'], topLevelDomains: [] }, /lowercase/],
    [{ id: 'p', schemes: ['IPFS'], topLevelDomains: [] }, /lowercase/],
    [{ id: 'p', schemes: ['ip-fs'], topLevelDomains: [] }, /lowercase/],
    [{ id: 'p', schemes: ['https'], topLevelDomains: [] }, /reserved/],
    [{ id: 'p', schemes: ['javascript'], topLevelDomains: [] }, /reserved/],
    [{ id: 'p', schemes: ['orivon-app'], topLevelDomains: [] }, /lowercase/],
    [{ id: 'p', schemes: ['orivonx'], topLevelDomains: [] }, /reserved/],
    [{ id: 'p', schemes: [], topLevelDomains: ['localhost'] }, /reserved/],
    [{ id: 'p', schemes: [], topLevelDomains: ['orivon'] }, /reserved/],
    [{ id: 'p', schemes: [], topLevelDomains: ['-eth'] }, /not a top-level domain/],
    [{ id: 'p', schemes: [], topLevelDomains: [] }, /serves no scheme/],
    [{ id: 'p', schemes: ['a', 'a'], topLevelDomains: [] }, /twice/],
    [{ id: 'p', schemes: ['a'], topLevelDomains: [], rowsOnly: true as const }, /holds only rows/],
    [{ id: 'p', schemes: [], topLevelDomains: ['eth'], rowsOnly: true as const }, /holds only rows/]
  ])('refuses %o', (descriptor, message) => {
    expect(() => describeProtocol(descriptor)).toThrow(message)
  })

  it('accepts a protocol that holds only rows and serves no namespace, which no shell routes', () => {
    const rows = describeProtocol({ id: 'rows', schemes: [], topLevelDomains: [], rowsOnly: true })
    expect(namespacesOf(rows)).toEqual([])
    expect(rows.rowsOnly).toBe(true)
    expect(Object.isFrozen(rows)).toBe(true)
    const gatherer = { id: 'g', supports: () => true, mount: async () => { throw new Error('not used') } }
    expect(defineProtocol(rows, { sources: [{ row: 'https', gatherer }] }).sources.map((source) => source.row)).toEqual(['https'])
  })

  it('accepts a loading screen, trims it, freezes it and keeps an absent detail absent', () => {
    const base = { id: 'ipfs', schemes: ['ipfs'], topLevelDomains: [] }
    const full = describeProtocol({ ...base, loadingScreen: { title: '  Loading from IPFS ', detail: ' Checked. ' } })
    expect(full.loadingScreen).toEqual({ title: 'Loading from IPFS', detail: 'Checked.' })
    expect(Object.isFrozen(full.loadingScreen)).toBe(true)
    const bare = describeProtocol({ ...base, loadingScreen: { title: 'Loading' } })
    expect(bare.loadingScreen).toEqual({ title: 'Loading' })
    expect('detail' in (bare.loadingScreen ?? {})).toBe(false)
    expect('loadingScreen' in describeProtocol(base)).toBe(false)
  })

  it.each([
    [{ title: '' }, /loadingScreen title/],
    [{ title: '   ' }, /loadingScreen title/],
    [{ title: 'x'.repeat(49) }, /loadingScreen title/],
    [{ title: 'a\nb' }, /loadingScreen title/],
    [{ title: 'a\u007fb' }, /loadingScreen title/],
    [{ title: 'ok', detail: '' }, /loadingScreen detail/],
    [{ title: 'ok', detail: 'x'.repeat(141) }, /loadingScreen detail/],
    [{ title: 'ok', detail: 'a\tb' }, /loadingScreen detail/]
  ])('refuses the loading screen %o', (loadingScreen, message) => {
    expect(() => describeProtocol({ id: 'p', schemes: ['p'], topLevelDomains: [], loadingScreen })).toThrow(message)
  })

  it('takes a title of 48 characters and a detail of 140', () => {
    const screen = describeProtocol({ id: 'p', schemes: ['p'], topLevelDomains: [], loadingScreen: { title: 'x'.repeat(48), detail: 'y'.repeat(140) } }).loadingScreen
    expect(screen?.title).toHaveLength(48)
    expect(screen?.detail).toHaveLength(140)
  })

  it('holds for every built-in protocol, whose namespaces never overlap', () => {
    const namespaces = BUILTIN_PROTOCOLS.flatMap((p) => namespacesOf(describeProtocol(p)))
    expect(new Set(namespaces).size).toBe(namespaces.length)
  })
})

describe('defineProtocol', () => {
  it('registers resolvers under the descriptor', () => {
    const resolver: NameResolver = { id: 'r', namespaces: ['ipfs:'], resolve: noop }
    const protocol = defineProtocol({ id: 'ipfs', schemes: ['ipfs'], topLevelDomains: [] }, { resolvers: [resolver] })
    expect(protocol.resolvers).toEqual([resolver])
    expect(protocol.sources).toEqual([])
  })

  it('refuses a resolver answering a namespace the descriptor does not declare, since the shell would never route it', () => {
    const stray: NameResolver = { id: 'stray', namespaces: ['.sol'], resolve: noop }
    expect(() => defineProtocol({ id: 'ens', schemes: [], topLevelDomains: ['eth'] }, { resolvers: [stray] })).toThrow(/answers \.sol/)
  })
})

describe('defineProtocol sources', () => {
  const descriptor = { id: 'p', schemes: [], topLevelDomains: ['eth'] }
  const gatherer = { id: 'g', supports: () => true, mount: async () => { throw new Error('not used') } }

  it('accepts the rows a protocol offers, and freezes them', () => {
    const protocol = defineProtocol(descriptor, { sources: [{ row: 'ipfs-node', gatherer }, { row: 'https', gatherer }] })
    expect(protocol.sources.map((source) => source.row)).toEqual(['ipfs-node', 'https'])
    expect(Object.isFrozen(protocol.sources) && Object.isFrozen(protocol.sources[0])).toBe(true)
  })

  it('offers no rows by default', () => {
    expect(defineProtocol(descriptor, {}).sources).toEqual([])
  })

  it('refuses a row that is not an id, and a row declared twice', () => {
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'Bad Row', gatherer }] })).toThrow(/source row/)
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'https', gatherer }, { row: 'https', gatherer }] })).toThrow(/twice/)
  })

  it('refuses a row the load order does not have, since the walk would never try it', () => {
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'other-ipfs', gatherer }] })).toThrow(/other-ipfs is not a row of the load order/)
  })

  it('accepts the row an installed integration brought beside the built-in rows, with its type and name', () => {
    const row = 'https://fast.example#gateway'
    const protocol = defineProtocol(descriptor, { sources: [{ row: 'ipfs-gateways', gatherer }, { row, gatherer, installed: { type: 'ipfs', name: 'Fast gateway' } }] })
    expect(protocol.sources.map((source) => source.row)).toEqual(['ipfs-gateways', row])
    expect(protocol.sources[1]?.installed).toEqual({ type: 'ipfs', name: 'Fast gateway' })
    expect(Object.isFrozen(protocol.sources[1]?.installed)).toBe(true)
  })

  it('refuses an installed row that is not a registry id, one that is a built-in row, and one declared twice', () => {
    const installed = { type: 'ipfs', name: 'Fast gateway' } as const
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'other-ipfs', gatherer, installed }] })).toThrow(/not the id of a row an installed integration brought/)
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'ipfs-node', gatherer, installed }] })).toThrow(/not the id of a row an installed integration brought/)
    const row = 'https://fast.example#gateway'
    expect(() => defineProtocol(descriptor, { sources: [{ row, gatherer, installed }, { row, gatherer, installed }] })).toThrow(/twice/)
  })

  it('refuses a registry id for a row that says nothing of what an installed integration brought', () => {
    expect(() => defineProtocol(descriptor, { sources: [{ row: 'https://fast.example#gateway', gatherer }] })).toThrow(/source row/)
  })

  describe('the scheme of what a row serves', () => {
    const own = { id: 'p', schemes: ['ipfs', 'ipns'], topLevelDomains: [] }

    it('is the first scheme of the protocol, unless the row names its own, and none for a protocol with no scheme', () => {
      const protocol = defineProtocol(own, { sources: [{ row: 'ipfs-node', gatherer }, { row: 'ipfs-gateways', gatherer, scheme: 'ipns' }] })
      expect(protocol.sources.map((source) => source.scheme)).toEqual(['ipfs', 'ipns'])
      expect(defineProtocol(descriptor, { sources: [{ row: 'https', gatherer }] }).sources[0]).not.toHaveProperty('scheme')
    })

    it('is none for a protocol whose scheme names one thing and never a name', () => {
      const fixed = defineProtocol({ ...own, followsNames: false }, { sources: [{ row: 'ipfs-node', gatherer }] })
      expect(fixed.sources[0]).not.toHaveProperty('scheme')
    })

    it('refuses a scheme that is not shaped as one, or is one the browser keeps', () => {
      for (const scheme of ['Not A Scheme', '1abc', 'http', 'file', 'orivon']) {
        expect(() => defineProtocol(own, { sources: [{ row: 'ipfs-node', gatherer, scheme }] })).toThrow(/not one an address can have/)
      }
    })
  })
})
