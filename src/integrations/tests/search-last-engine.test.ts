import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { setState } from '../registry-edit.js'
import { entriesOf, searchModeOf } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { accepted, builtIn as plainBuiltIn, installed, installedId, seeded } from './fixtures.js'
import type { NewInstalled } from '../registry-edit.js'

const ref = (id: string): { id: string, key: string } => ({ id, key: 'search' })
const siteEngine = (id: string): Integration => ({ type: 'search', id, name: id.toUpperCase(), url: 'https://search.example/?q=%s' }) as Integration

const ENGINES = 'https://engines.example'
/** The row id of an engine the browser ships: a row added from the package that carries it. */
const shippedId = (name: string): string => installedId(name, ENGINES)
/** An engine the browser ships: its mode is the one its declaration names, as for an engine a site offers. */
const engine = (name: string): NewInstalled => {
  const web3 = name.startsWith('search-web3-')
  const declaration: Integration = { type: 'search', id: name, name: name.toUpperCase(), url: web3 ? 'ipfs://engine.eth/?q=%s' : 'https://engine.example/?q=%s', ...(web3 ? { mode: 'web3' as const } : {}) }
  return installed(declaration, 'search', { origin: ENGINES })
}

/** Two Web3 engines and two Web2 ones, shipped as the browser ships them. */
const shipped = (): readonly IntegrationEntry[] => seeded(
  engine('search-web3-explore'), engine('search-web3-other'),
  engine('search-duckduckgo'), engine('search-brave')
)
const off = (entries: readonly IntegrationEntry[], ...ids: string[]): readonly IntegrationEntry[] => ids.reduce((rows, id) => accepted(setState(rows, ref(id), 'off')), entries)
const stateOf = (entries: readonly IntegrationEntry[], id: string): string | undefined => entriesOf(entries, 'search', 'search').find((row) => row.id === id)?.state

describe('the mode a search row is searched in', () => {
  it('is the one the declaration names (the Web2 when it names none), for a shipped engine as for a site\'s, and none for a row of another type', () => {
    const entries = seeded(engine('search-web3-explore'), engine('search-brave'), installed(siteEngine('mine'), 'search'), plainBuiltIn('ipfs-node', 'network-node', 'IPFS_0_1'))
    expect(Object.fromEntries(entries.map((row) => [row.id, searchModeOf(row)]))).toEqual({
      [shippedId('search-web3-explore')]: 'web3', [shippedId('search-brave')]: 'web2', [installedId('mine')]: 'web2', 'builtin:ipfs-node': undefined
    })
    expect(searchModeOf({ type: 'network-node', declaration: { type: 'search', id: 'x', name: 'X', url: 'ipfs://x.eth/?q=%s', mode: 'web3' } })).toBeUndefined()
    expect(searchModeOf({ type: 'search', declaration: { type: 'search', id: 'search-web3-explore', name: 'X', url: 'https://site.example/?q=%s' } })).toBe('web2')
    expect(searchModeOf({ type: 'search', declaration: { type: 'search', id: 'x', name: 'X', url: 'ipfs://site.eth/?q=%s', mode: 'web3' } })).toBe('web3')
    expect(searchModeOf({ type: 'search' })).toBe('web2')
  })
})

describe('the last search engine on in a mode', () => {
  it('is never turned off in the Web3, with the reason that names the mode, and the entries stay as they were', () => {
    const one = off(shipped(), shippedId('search-web3-other'))
    expect(setState(one, ref(shippedId('search-web3-explore')), 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
    expect(stateOf(one, shippedId('search-web3-explore'))).toBe('on')
  })

  it('is never turned off in the Web2, a site\'s engine counted as one of the Web2', () => {
    const entries = seeded(
      engine('search-web3-explore'), engine('search-duckduckgo'), engine('search-brave'), installed(siteEngine('mine'), 'search')
    )
    const mine = installedId('mine')
    const two = off(entries, shippedId('search-duckduckgo'), shippedId('search-brave'))
    expect(setState(two, ref(mine), 'off')).toEqual({ ok: false, reason: 'last-web2-engine' })
    expect(accepted(setState(entries, ref(mine), 'off')).find((row) => row.id === mine)?.state).toBe('off')
    expect(setState(accepted(setState(two, ref(shippedId('search-brave')), 'on')), ref(mine), 'off')).toMatchObject({ ok: true })
  })

  it('counts each mode apart, so the last of one mode is refused while the other has many on', () => {
    const entries = shipped()
    expect(setState(off(entries, shippedId('search-web3-other')), ref(shippedId('search-web3-explore')), 'off')).toEqual({ ok: false, reason: 'last-web3-engine' })
    expect(setState(off(entries, shippedId('search-brave')), ref(shippedId('search-duckduckgo')), 'off')).toEqual({ ok: false, reason: 'last-web2-engine' })
    expect(accepted(setState(entries, ref(shippedId('search-web3-explore')), 'off')).filter((row) => row.state === 'on').map((row) => row.id)).toEqual([shippedId('search-web3-other'), shippedId('search-duckduckgo'), shippedId('search-brave')])
  })

  it('lets a row that is already off stay off, and any row be turned on, whatever else is on', () => {
    const one = off(shipped(), shippedId('search-web3-other'))
    expect(setState(one, ref(shippedId('search-web3-other')), 'off')).toMatchObject({ ok: true })
    expect(accepted(setState(one, ref(shippedId('search-web3-other')), 'on')).filter((row) => row.state === 'on')).toHaveLength(4)
  })

  it('is turned off by an edit Orivon makes to keep a rule, which says so, and never by one that does not', () => {
    const one = off(shipped(), shippedId('search-web3-other'))
    expect(setState(one, ref(shippedId('search-web3-explore')), 'off', {})).toEqual({ ok: false, reason: 'last-web3-engine' })
    expect(stateOf(accepted(setState(one, ref(shippedId('search-web3-explore')), 'off', { enforced: true })), shippedId('search-web3-explore'))).toBe('off')
  })

  it('is no limit on a type of rows that is not a search engine', () => {
    const entries = seeded(plainBuiltIn('ipfs-node', 'network-node', 'IPFS_0_1'))
    expect(setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off')).toMatchObject({ ok: true })
  })
})
