import { describe, expect, it } from 'vitest'
import { HELIOS } from '../../resolution/records.js'
import type { AnsweredBy } from '../../resolution/records.js'
import type { Eip1193Provider } from '../../resolution/eth-net-selection.js'
import * as entries from '../helios-entry.js'

const provider: Eip1193Provider = { request: async () => '0x1' }

describe('the entry of a node that runs in the host', () => {
  it('takes its identity, name and proof from the descriptor it is given, never from a constant of its own', () => {
    const other: AnsweredBy = { id: 'another-client', provider: 'Another', proven: false }
    expect(entries.processNodeEntry(other, provider)).toEqual({ id: 'another-client', name: 'Another', proven: false, provider })
    expect(entries.processNodeEntry({ ...other, proven: true }, provider).proven).toBe(true)
  })

  it('is the light client the host runs when that is the descriptor, and a selection of it alone has that one entry', () => {
    expect(entries.heliosEntry(provider)).toEqual({ id: HELIOS.id, name: HELIOS.provider, proven: HELIOS.proven, provider })
    expect(entries.heliosOnly(provider)({ host: 'a.eth' })).toEqual([entries.heliosEntry(provider)])
  })

  it('exports no constant that names the client\'s id: the id is a field of the descriptor', () => {
    expect(Object.keys(entries).sort()).toEqual(['heliosEntry', 'heliosOnly', 'processNodeEntry'])
  })
})
