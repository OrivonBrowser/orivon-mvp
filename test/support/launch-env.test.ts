import { describe, expect, it } from 'vitest'
import { withWalletTestValue } from './launch-env.mjs'

describe('the test values a launch hands to the integration hosts', () => {
  it('carry the wallet phrase under the package name, keeping what a spec handed over', () => {
    expect(JSON.parse(withWalletTestValue(undefined, 'test test'))).toEqual({ 'orivon.wallet': 'test test' })
    expect(JSON.parse(withWalletTestValue('{"orivon.other":"x"}', 'test test'))).toEqual({ 'orivon.other': 'x', 'orivon.wallet': 'test test' })
    expect(JSON.parse(withWalletTestValue('{"orivon.wallet":"own"}', 'test test'))).toEqual({ 'orivon.wallet': 'own' })
  })

  it('carry no phrase for an empty mnemonic, and drop a value that is not a JSON object', () => {
    expect(JSON.parse(withWalletTestValue(undefined, ''))).toEqual({})
    expect(JSON.parse(withWalletTestValue('not json', '  '))).toEqual({})
    expect(JSON.parse(withWalletTestValue('[1]', 'test'))).toEqual({ 'orivon.wallet': 'test' })
  })
})
