import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { declaredDeadlineMs } from '../channel-hub.js'

function registry () {
  const module = moduleJson()
  module.functions.broadcastTransaction.effect = 'account'
  delete module.functions.broadcastTransaction.deadlineMs
  return createStandardRegistry([module as StandardModule]).asView()
}

describe('the deadline the host channel reads from the standard', () => {
  const view = registry()

  it('is the function\'s own', () => {
    expect(declaredDeadlineMs(view, 'BTC_NET_0_1', 'getBlockHeight')).toBe(10_000)
  })

  it('is none for a function of an Account that declares none', () => {
    expect(declaredDeadlineMs(view, 'BTC_NET_0_1', 'broadcastTransaction')).toBeUndefined()
  })

  it('is the longest a call may take for a function or a code the standard does not hold, never none', () => {
    expect(declaredDeadlineMs(view, 'BTC_NET_0_1', 'noSuchFunction')).toBe(USE_LIMITS.maxCallMs)
    expect(declaredDeadlineMs(view, 'BTC_NET_0_1', 'toString')).toBe(USE_LIMITS.maxCallMs)
    expect(declaredDeadlineMs(view, 'NO_SUCH_CODE_0_1', 'getBlockHeight')).toBe(USE_LIMITS.maxCallMs)
  })
})
