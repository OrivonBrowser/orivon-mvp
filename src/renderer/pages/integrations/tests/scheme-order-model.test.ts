import { describe, expect, it } from 'vitest'
import { claimKey, dropPlace, nudgePlace, placeWords } from '../scheme-order-model.js'

const claims = [{ id: 'a#one', key: 'anet', name: 'One' }, { id: 'a#two', key: 'bnet', name: 'Two' }, { id: 'a#three', key: 'cnet', name: 'Three' }]

describe('the order of the schemes that share an identity: where a move lands', () => {
  it('counts a drop among the other rows, as the registry does', () => {
    const one = claimKey(claims[0] as (typeof claims)[number])
    expect(dropPlace(claims, one, 0)).toBe(0)
    expect(dropPlace(claims, one, 1)).toBe(0)
    expect(dropPlace(claims, one, 3)).toBe(2)
    expect(dropPlace(claims, claimKey(claims[2] as (typeof claims)[number]), 0)).toBe(0)
  })

  it('nudges one place and stops at either end', () => {
    const two = claimKey(claims[1] as (typeof claims)[number])
    expect(nudgePlace(claims, two, -1)).toBe(0)
    expect(nudgePlace(claims, two, 1)).toBe(2)
    expect(nudgePlace(claims, claimKey(claims[0] as (typeof claims)[number]), -1)).toBeNull()
    expect(nudgePlace(claims, claimKey(claims[2] as (typeof claims)[number]), 1)).toBeNull()
    expect(nudgePlace(claims, 'nobody\nanet', 1)).toBeNull()
  })

  it('says only the first is taken at its word', () => {
    expect(placeWords(0)).toBe('Taken at its word')
    expect(placeWords(1)).not.toBe(placeWords(0))
  })
})
