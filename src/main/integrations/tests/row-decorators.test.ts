import { describe, expect, it } from 'vitest'
import { withKeptKeys, withVerified } from '../row-decorators.js'
import type { PageList } from '../page-rows.js'

const list = (notes: Record<string, string | undefined>): PageList => ({
  rows: Object.entries(notes).map(([id, note]) => ({ id, key: 'k', ...(note === undefined ? {} : { note }) }) as never),
  groups: [],
  gaps: []
})

describe('which rows say, on Remove, that their keys go with them', () => {
  const account = (held: 'here' | 'device' | 'elsewhere') => ({ type: 'account', id: 'keys', name: 'Keys', descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held }, context: { maxPayloadSize: 1 } }] })
  const entries = [
    { id: 'here', builtIn: false, declaration: account('here') },
    { id: 'device', builtIn: false, declaration: account('device') },
    { id: 'builtin-here', builtIn: true, declaration: account('here') },
    { id: 'node', builtIn: false, declaration: { type: 'network-node', id: 'node', name: 'Node' } },
    { id: 'none', builtIn: false }
  ] as never

  it('marks an installed Account that holds keys on this computer, read from its declaration, and no other row', () => {
    const marked = withKeptKeys(list({ here: undefined, device: undefined, 'builtin-here': undefined, node: undefined, none: undefined }), entries)
    expect(marked.rows.map((row) => [row.id, row.keepsKeys])).toEqual([['here', true], ['device', undefined], ['builtin-here', undefined], ['node', undefined], ['none', undefined]])
  })

  it('returns the list it was given when no row keeps keys', () => {
    const rows = list({ device: undefined })
    expect(withKeptKeys(rows, (entries as unknown[]).slice(1) as never)).toBe(rows)
  })
})

describe('which rows of a Crypto or an Address list say how they were checked', () => {
  const rows = (): PageList => ({
    rows: [
      { id: 'earned', type: 'crypto', key: 'ETH_0_1', builtIn: false },
      { id: 'carried', type: 'address-list', key: 'ETH_0_1', builtIn: false },
      { id: 'plain', type: 'crypto', key: 'ETH_0_1', builtIn: false },
      { id: 'built-in', type: 'crypto', key: 'ETH_0_1', builtIn: true },
      { id: 'node', type: 'network-node', key: 'ETH_0_1', builtIn: false }
    ] as never,
    groups: [],
    gaps: []
  })

  it('marks a row that earned the mark as verified and a row that came with the build, with no count, as came with the browser', () => {
    const marked = withVerified(rows(), (id) => id === 'earned', (id) => id === 'carried' || id === 'built-in' || id === 'node' || id === 'earned')
    expect(marked.rows.map((row) => [row.id, row.verified, row.cameWithBrowser])).toEqual([['earned', true, undefined], ['carried', undefined, true], ['plain', undefined, undefined], ['built-in', undefined, undefined], ['node', undefined, undefined]])
  })

  it('says nothing of how it came when the caller knows of no carried row', () => {
    expect(withVerified(rows(), () => false).rows.every((row) => row.cameWithBrowser === undefined && row.verified === undefined)).toBe(true)
  })
})
