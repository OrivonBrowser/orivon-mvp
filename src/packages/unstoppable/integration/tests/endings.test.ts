// The endings the resolver claims, held to what the browser lets a resolver answer for without the person's yes.
import { describe, expect, it } from 'vitest'
import { isEngineFirstNamespace, isReservedNamespace } from '../../../../integrations/reserved.js'
import { MAX_NAMESPACES } from '../../../../loader/manifest/integration-values.js'
import { installedNamesDescriptor } from '../../../../protocols/installed-names.js'
import { rootZoneHolds } from '../../../../protocols/reserved-names.js'
import { ENDINGS, homeOf } from '../endings.js'
import file from '../endings.json' with { type: 'json' }

describe('the endings of Unstoppable Domains', () => {
  it('are each on one chain', () => {
    const all = Object.values(file.chains).flat()
    expect(new Set(all).size).toBe(all.length)
    expect(ENDINGS).toHaveLength(all.length)
    expect(['crypto', 'ath', 'wif', 'sonic'].map(homeOf)).toEqual(['polygon', 'base', 'solana', 'sonic'])
    expect(homeOf('com')).toBeUndefined()
    expect(homeOf('eth')).toBeUndefined()
    expect(homeOf('constructor')).toBeUndefined()
  })

  it('are none the internet serves, reserves or could not route', () => {
    expect(ENDINGS.filter((ending) => rootZoneHolds(ending) || isEngineFirstNamespace(`.${ending}`))).toEqual([])
    expect(ENDINGS.filter((ending) => isReservedNamespace(`.${ending}`))).toEqual([])
    expect(ENDINGS.filter((ending) => installedNamesDescriptor([`.${ending}`]) === undefined)).toEqual([])
    expect(ENDINGS.length).toBeLessThanOrEqual(MAX_NAMESPACES)
  })

  it('leave out one no web address can hold', () => {
    expect(file.noAddress).toEqual(['888'])
    expect(() => new URL('https://brad.888/')).toThrow()
    expect(homeOf('888')).toBeUndefined()
  })
})
