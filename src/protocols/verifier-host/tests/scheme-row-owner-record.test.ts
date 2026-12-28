// A name whose contenthash is an address of an integration's scheme: the walk plans it to the row that claims the scheme and asks that row's integration, as it does a text record.
import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { MountedSite } from '../../resolution/providers.js'
import type { NameRecord } from '../../resolution/records.js'
import { defineProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { schemeRow } from '../scheme-row.js'
import type { SchemeReads } from '../scheme-row.js'
import type { SchemeRowSource } from '../scheme-row-source.js'
import { ethfsFile } from '../../resolution/tests/content-pointers.test-helpers.js'

const POINTER = `0x${'ab'.repeat(20)}`
const SOURCE: SchemeRowSource = { row: 'https://files.example#eth@ethfs', record: 'ethfs', scheme: 'eth', handle: 'p0123456789ab', name: 'eth:// on Ethereum' }

const site = (): MountedSite => ({ gatherer: SOURCE.handle, root: { identity: `ethfs:${POINTER.slice(2)}` }, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'unchecked', refusals: [] }) })

/** The order a fresh profile has once the row is installed: it joins the early sources, after the Swarm node. */
const ORDER: readonly LoadRow[] = [...DEFAULT_LOAD_ORDER.slice(0, 3), { id: SOURCE.row, mode: 'on' }, ...DEFAULT_LOAD_ORDER.slice(3)]

function registryOf (asked: string[]): ProtocolRegistry {
  const reads: SchemeReads = {
    canonical: async (_scheme, written) => { asked.push(written); return written },
    mount: async () => site()
  }
  return new ProtocolRegistry([defineProtocol({ id: 'rows', schemes: [], topLevelDomains: ['eth'] }, { sources: [schemeRow(SOURCE, () => reads)] })])
}

const request = (): Parameters<ProtocolRegistry['walk']>[2] => ({ order: ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, loading: () => {} })

describe('a record that names an address of a scheme an integration claims', () => {
  const pointer = ethfsFile(POINTER)
  const fixture = { via: 'fixture' } as const
  const owner: NameRecord = { type: 'contenthash', pointer, provenance: fixture }
  const text: NameRecord = { type: 'ethfs', key: 'content.ethfs', pointer, provenance: fixture }

  it('is asked of the row when it is the name\'s own contenthash, as when it is a text record', async () => {
    for (const record of [text, owner]) {
      const asked: string[] = []
      const walked = await registryOf(asked).walk('a.eth', [record], request())
      expect(walked.site.servedFrom).toMatchObject({ source: SOURCE.row, record: 'ethfs' })
      expect(asked).toEqual([POINTER])
    }
  })
})
