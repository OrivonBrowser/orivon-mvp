// A name resolver row that cannot answer (the install has no grant for it, so the call is denied, which the host reads as an unavailable resolver) ends the chain: the name never falls to the engine row behind it,
// which is the only way a name reaches DNS. Only a plain "not found" from a row that is on lets the chain go on.
import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import { walkChain } from '../name-chain.js'
import type { AskRow, ChainRow } from '../name-chain.js'

const chain = (ask: AskRow): readonly ChainRow[] => [{ kind: 'integration', state: 'on', name: 'ENS', ask }, { kind: 'engine', state: 'on' }]
const request = { signal: new AbortController().signal }

describe('a chain whose resolver row cannot answer', () => {
  it('ends in the failure and never reaches the engine row, whatever the failure is but a plain not-found', async () => {
    for (const failure of ['unavailable', 'invalid-name'] as const) {
      const end = await walkChain(chain(async () => { throw new ResolutionError(failure, `${failure} words`) }), 'shop.eth', request)
      expect(end.kind, failure).toBe('stop')
    }
  })

  it('goes on to the engine row only when the row says the name is not there', async () => {
    const end = await walkChain(chain(async () => { throw new ResolutionError('not-found', 'nothing') }), 'shop.eth', request)
    expect(end.kind).toBe('engine')
  })
})
