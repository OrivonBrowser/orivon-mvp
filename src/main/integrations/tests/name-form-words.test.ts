// What an install says of the way a resolver's names are written: in the resolver's own row, at that type's risk.

import { describe, expect, it } from 'vitest'
import { nameResolutionRow } from '../../../standards/risk-table.js'
import { newFormsFact, resolverRow } from '../name-form-words.js'
import type { Integration } from '../../../contracts/index.js'

type Resolver = Extract<Integration, { readonly type: 'name-resolution' }>
const resolver = (writtenAs?: Resolver['writtenAs']): Resolver => ({ type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.example'], ...(writtenAs === undefined ? {} : { writtenAs }) })

describe('the row of a name resolver', () => {
  it('is the type\'s row when it declares no form', () => {
    expect(resolverRow(resolver())).toEqual(nameResolutionRow(undefined))
  })

  it('adds what its names look like, at the same risk', () => {
    const own = nameResolutionRow(undefined)
    expect(resolverRow(resolver([{ namespace: '.example', sign: '@', places: ['between', 'before'] }, { namespace: '.other', sign: '!', places: ['after'] }])))
      .toEqual({ risk: own.risk, words: `${own.words}; the address bar offers names written like name@place, @place and place! through it` })
  })

  it('words the line of an update', () => {
    expect(newFormsFact(['name@place'])).toBe('The address bar now offers names written like name@place through it')
  })
})
