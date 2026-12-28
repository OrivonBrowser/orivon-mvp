import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { addressBadgesOf } from '../address-badges.js'
import { builtIn, installed, resolverDeclaration, seeded } from './support.js'

const none = (): undefined => undefined

/** A protocol that serves `mynet://` and brings no rows. */
const reader: Integration = { type: 'protocol', id: 'reader', name: 'Reader', schemes: ['mynet'] } as unknown as Integration

describe('what History marks an address by', () => {
  it('is nothing in a profile with no protocol and no resolver', () => {
    expect(addressBadgesOf(seeded(), none)).toEqual({ schemes: [], domains: [] })
  })

  it('names the scheme of a protocol that is on, whoever installed it', () => {
    expect(addressBadgesOf(seeded(installed(reader, 'mynet')), none).schemes).toEqual(['mynet'])
  })

  it('leaves out the scheme of a protocol that is off or that Orivon turned off', () => {
    const [row] = seeded(installed(reader, 'mynet'))
    if (row === undefined) throw new Error('no row')
    expect(addressBadgesOf([{ ...row, state: 'off' }], none).schemes).toEqual([])
    expect(addressBadgesOf([row], () => 'It was withdrawn.').schemes).toEqual([])
  })

  it('names the namespace of a resolver, on or off, as the resolver writes it', () => {
    const rows = seeded(builtIn('first', 'name-resolution', '.eth'), installed(resolverDeclaration('sol', ['.sol']), '.sol'))
    expect(addressBadgesOf(rows, none).domains).toEqual(['.eth', '.sol'])
    expect(addressBadgesOf(rows.map((row) => ({ ...row, state: 'off' as const })), none).domains).toEqual(['.eth', '.sol'])
  })

  it('names no namespace for an engine row, for the row of every other name or for a resolver Orivon turned off', () => {
    const rows = seeded(engineRowOf('.eth'), engineRowOf('*'), installed(resolverDeclaration('any', ['*']), '*'), installed(resolverDeclaration('sol', ['.sol']), '.sol'))
    expect(addressBadgesOf(rows, (entry) => entry.key === '.sol' ? 'It was withdrawn.' : undefined).domains).toEqual([])
  })
})
