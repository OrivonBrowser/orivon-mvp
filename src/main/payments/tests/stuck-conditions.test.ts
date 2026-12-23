import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createBuiltinHealth } from '../../integrations/builtin-health.js'
import { createOwnConditions } from '../../integrations/own-conditions.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { TRANSFER_DECLARATION } from '../../../packages/wallet/transfer/declaration.js'
import type { StuckPayment } from '../../wallet/payments-feed.js'
import { registerStuckPayments } from '../stuck-conditions.js'

function rig () {
  const stuck = new Map<string, StuckPayment>()
  const listeners = new Set<() => void>()
  const conditions = createOwnConditions()
  registerStuckPayments(conditions, { stuckOf: (id) => stuck.get(id), onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } })
  const entries = seeded(...describeBuiltins({ modules: [] }), installed(TRANSFER_DECLARATION, 'payment', 'https://wallet.orivon.eth'))
  const health = createBuiltinHealth({ ownConditions: conditions, waitWordsOf: () => undefined, entries: () => entries, revocationOf: () => undefined, hasProvider: () => true, onChange: () => () => {}, now: () => 1000 })
  return { stuck, listeners, conditions, health, payment: entries.find((entry) => entry.type === 'payment') as IntegrationEntry, node: entries.find((entry) => entry.type === 'tunnel') as IntegrationEntry }
}

describe('the condition of a facilitator whose leg a payment is stuck at', () => {
  it('is failing with the payment\'s words and the moment it stuck, and the row works again once the payment goes on', () => {
    const { stuck, health, payment } = rig()
    expect(health.healthOf(payment).status).toBe('working')
    stuck.set(payment.id, { reason: 'a payment is stuck: it is waiting for your signature', since: 7 })
    expect(health.healthOf(payment)).toEqual({ status: 'failing', reason: 'a payment is stuck: it is waiting for your signature', since: 7, strikes: 1 })
    stuck.clear()
    expect(health.healthOf(payment).status).toBe('working')
  })

  it('is not what a site that may list the integrations reads', () => {
    const { stuck, health, payment } = rig()
    stuck.set(payment.id, { reason: 'a payment is stuck: your refund is waiting for your signature', since: 7 })
    expect(health.healthOf(payment).status).toBe('failing')
    expect(health.listedHealthOf(payment)).toEqual({ status: 'working' })
  })

  it('leaves a row of another type alone', () => {
    const { stuck, health, node } = rig()
    stuck.set(node.id, { reason: 'x', since: 1 })
    expect(health.healthOf(node).status).toBe('working')
  })

  it('tells the registry when the payments change', () => {
    const { listeners, conditions } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (const listener of [...listeners]) listener()
    expect(told).toBe(1)
  })
})
