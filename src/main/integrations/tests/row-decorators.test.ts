import { describe, expect, it } from 'vitest'
import { withKeptKeys } from '../row-decorators.js'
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
