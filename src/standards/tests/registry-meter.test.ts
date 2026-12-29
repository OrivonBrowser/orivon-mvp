import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../registry.js'
import type { StandardModule } from '../module-format.js'
import { meteredModuleJson, moduleJson } from './module-fixture.js'

const CODE = 'TOKENS_0_1@tokens.eth'
const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])

describe('which groups and functions are metered', () => {
  it('names the meter of a metered group', () => {
    expect(registry.meterOf(CODE, 'spend')?.unit).toBe('tokens')
  })

  it('is nothing for a group with no meter, a group the code does not have, and a code nothing defines', () => {
    expect(registry.meterOf('BTC_NET_0_1', 'read')).toBeNull()
    expect(registry.meterOf(CODE, 'nobody')).toBeNull()
    expect(registry.meterOf('NOTHING_0_1', 'spend')).toBeNull()
  })

  it('gives the meter to the functions of the group that spend, and not to one marked unmetered', () => {
    expect(registry.meterFor(CODE, 'respond')?.bound).toBe('request.maxOutputTokens')
    expect(registry.meterFor(CODE, 'answer')?.unit).toBe('tokens')
    expect(registry.meterFor(CODE, 'models')).toBeNull()
    expect(registry.meterFor('BTC_NET_0_1', 'getBlockHeight')).toBeNull()
    expect(registry.meterFor(CODE, 'nothing')).toBeNull()
  })
})
