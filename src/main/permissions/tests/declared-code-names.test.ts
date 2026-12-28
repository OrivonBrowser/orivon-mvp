import { describe, expect, it } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import { declaredCodeNames } from '../declared-code-names.js'

const ORIGIN = 'https://site.example'

function brokerDeclaring (standards: readonly string[] | undefined, known: readonly string[]): Broker {
  return {
    app: { manifest: async () => ({ standards }) },
    use: { plan: (_origin: string, codes: readonly string[]) => ({ origin: ORIGIN, unasked: true, codes: codes.map((code) => ({ code, known: known.includes(code), groups: [], declined: false })) }) }
  } as unknown as Broker
}

describe('declaredCodeNames', () => {
  it('names nothing for a manifest that declares no code', async () => {
    expect(await declaredCodeNames(brokerDeclaring(undefined, []), undefined, ORIGIN)).toEqual([])
    expect(await declaredCodeNames(brokerDeclaring([], []), undefined, ORIGIN)).toEqual([])
  })

  it('lists only the codes this browser describes, by code when it has no title', async () => {
    expect(await declaredCodeNames(brokerDeclaring(['ETH_NET_0_1', 'NOPE_0_1'], ['ETH_NET_0_1']), undefined, ORIGIN)).toEqual(['ETH_NET_0_1'])
  })
})
