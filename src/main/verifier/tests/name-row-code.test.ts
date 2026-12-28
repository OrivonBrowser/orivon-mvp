import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { nameResolutionSource } from '../../integrations/tests/ens-row.test-helpers.js'
import { builtIn, installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { codeOf, mayAnswerAddress, providerOf } from '../name-row-code.js'

const [ENS_ROW] = nameResolutionSource() as [NewBuiltIn]

const resolver = (id: string, codes?: readonly string[]): ReturnType<typeof installed> =>
  installed({ ...resolverDeclaration(id, ['.orv']), ...(codes === undefined ? {} : { codes }) } as Integration, '.orv', 'https://one.example')

const rowOf = (input: ReturnType<typeof installed> | NewBuiltIn): ReturnType<typeof seeded>[number] => {
  const row = seeded(input).find((entry) => entry.engine !== true)
  if (row === undefined) throw new Error('no row')
  return row
}

describe('what a name resolver row provides', () => {
  it('is asked over the highest names code it provides, and none when it provides none', () => {
    expect(codeOf(rowOf(resolver('a', ['NAMES_0_1', 'NAMES_0_3'])))).toBe('NAMES_0_3')
    expect(codeOf(rowOf(resolver('b', ['NAMES_0_2', 'NAMES_0_1'])))).toBe('NAMES_0_2')
    expect(codeOf(rowOf(resolver('c', ['ETH_NET_0_1_READONLY'])))).toBeUndefined()
  })

  it('may answer an address only as an installed resolver asked over the code that carries addresses', () => {
    expect(mayAnswerAddress(rowOf(resolver('a', ['NAMES_0_1', 'NAMES_0_3'])))).toBe(true)
    expect(mayAnswerAddress(rowOf(resolver('b', ['NAMES_0_1'])))).toBe(false)
    expect(mayAnswerAddress(rowOf(resolver('c')))).toBe(false)
  })

  it('is behind a shipped row by the provider its description names, and behind an installed row by its principal', () => {
    expect(providerOf(rowOf(builtIn('other', 'name-resolution', '.orv', { provider: 'builtin-other' })))).toBe('builtin-other')
    expect(providerOf(rowOf(builtIn('plain', 'name-resolution', '.orv')))).toBeUndefined()
    const row = rowOf(resolver('a'))
    expect(providerOf(row)).toBe(row.principal)
  })

  it('is never the host\'s own ENS row, and never a shipped row no provider of the build stands behind, whatever it provides', () => {
    expect(mayAnswerAddress(rowOf(ENS_ROW))).toBe(false)
    expect(mayAnswerAddress(rowOf(builtIn('other', 'name-resolution', '.orv', { provides: ['NAMES_0_3'] })))).toBe(false)
  })
})
