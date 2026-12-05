import { describe, expect, it } from 'vitest'
import { pinOfList, templateOfPin } from '../address-list.js'

const derivation = { kind: 'derivation', id: 'x', code: 'BTC_0_1', label: 'x', pathTemplate: 'm/84\'/0\'/0\'/0/{i}' } as const

describe('the template a pin records', () => {
  it('is the template the list was pinned at, with or without a format', () => {
    expect(templateOfPin(pinOfList(derivation))).toBe(derivation.pathTemplate)
    expect(templateOfPin(pinOfList({ ...derivation, format: 'p2wpkh' }))).toBe(derivation.pathTemplate)
  })

  it('is nothing for a list that only shows addresses, and for text that is no pin', () => {
    expect(templateOfPin(pinOfList({ kind: 'fixed', id: 'x', code: 'BTC_0_1', label: 'x' }))).toBeUndefined()
    expect(templateOfPin('')).toBeUndefined()
    expect(templateOfPin('not json')).toBeUndefined()
    expect(templateOfPin('{"a":1}')).toBeUndefined()
    expect(templateOfPin('["derivation", 5]')).toBeUndefined()
  })
})
