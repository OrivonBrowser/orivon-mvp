import { describe, expect, it } from 'vitest'
import { createIntegrationAddressList } from '../integration-address-list.js'

function listOf (answer: unknown, formats: readonly string[] = [], strikes: string[] = []) {
  const calls: Array<{ fn: string, args: readonly unknown[] }> = []
  const list = createIntegrationAddressList({
    id: 'https://list.example#mine',
    code: 'ETH_0_1',
    label: 'My accounts',
    formats,
    call: async (fn, args) => {
      calls.push({ fn, args })
      if (answer instanceof Error) throw answer
      return answer
    },
    strike: (reason) => { strikes.push(reason) }
  })
  return { list, calls, strikes }
}

describe('an installed Address list', () => {
  it('describes a list that derives its addresses at a template, asking only for the coin', async () => {
    const { list, calls, strikes } = listOf({ kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' })
    expect(await list.describe()).toEqual({ id: 'https://list.example#mine', code: 'ETH_0_1', label: 'My accounts', kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' })
    expect(calls).toEqual([{ fn: 'describe', args: ['ETH_0_1'] }])
    expect(strikes).toEqual([])
  })

  it('keeps the spelling of the key when the coin has it', async () => {
    const { list } = listOf({ kind: 'derivation', pathTemplate: 'm/84\'/0\'/0\'/0/{i}', format: 'p2wpkh' }, ['p2wpkh', 'p2tr'])
    expect(await list.describe()).toMatchObject({ kind: 'derivation', format: 'p2wpkh' })
  })

  it('describes a list that only shows addresses, which has no template', async () => {
    const { list } = listOf({ kind: 'fixed' })
    expect(await list.describe()).toEqual({ id: 'https://list.example#mine', code: 'ETH_0_1', label: 'My accounts', kind: 'fixed' })
  })

  describe.each([
    ['no kind', {}],
    ['a kind the standard does not name', { kind: 'derived', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }],
    ['a derivation list with no template', { kind: 'derivation' }],
    ['a template that is not text', { kind: 'derivation', pathTemplate: 7 }],
    ['a template with no {i}', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/0' }],
    ['a template with two {i}', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/{i}\'/1/{i}' }],
    ['a template longer than the standard allows', { kind: 'derivation', pathTemplate: `m/${'1/'.repeat(200)}{i}` }],
    ['a fixed list with a template', { kind: 'fixed', pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }],
    ['a spelling the coin does not have', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}', format: 'p2wpkh' }],
    ['a field the standard does not have', { kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/1/{i}', addresses: ['0x1'] }]
  ])('an answer with %s', (_name, answer) => {
    it('says nothing and is counted against the list', async () => {
      const { list, strikes } = listOf(answer)
      expect(await list.describe()).toBeUndefined()
      expect(strikes).toHaveLength(1)
    })
  })

  it('says nothing, with no count, when the list cannot answer', async () => {
    const down = listOf(new Error('down'))
    expect(await down.list.describe()).toBeUndefined()
    const empty = listOf(undefined)
    expect(await empty.list.describe()).toBeUndefined()
    expect(down.strikes).toEqual([])
    expect(empty.strikes).toEqual([])
  })

  it('counts an answer that is no record', async () => {
    const { list, strikes } = listOf(7)
    expect(await list.describe()).toBeUndefined()
    expect(strikes).toHaveLength(1)
  })
})
