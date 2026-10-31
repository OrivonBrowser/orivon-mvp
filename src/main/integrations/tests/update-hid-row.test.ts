import { describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrantItem } from '../../../integrations/grant-record.js'
import { withoutDroppedHid } from '../update-apply.js'

const base: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [] }
const item = (id: string): IntegrationGrantItem => ({ id, on: true, risk: 3, optional: false })
const held = [item('account'), item('hid')]

describe('the hid row after an accepted update', () => {
  it('is kept while the new declaration lists filters', () => {
    const next: Integration = { ...base, hid: [{ vendorId: 0x2c97 }] }
    expect(withoutDroppedHid(held, next).map((grant) => grant.id)).toEqual(['account', 'hid'])
  })

  it('is dropped when the new declaration lists none, or is no Account', () => {
    expect(withoutDroppedHid(held, base).map((grant) => grant.id)).toEqual(['account'])
    expect(withoutDroppedHid(held, { ...base, hid: [] }).map((grant) => grant.id)).toEqual(['account'])
  })
})
