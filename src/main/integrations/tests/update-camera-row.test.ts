import { describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrantItem } from '../../../integrations/grant-record.js'
import { withoutDroppedCamera } from '../update-apply.js'

const base: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [] }
const item = (id: string): IntegrationGrantItem => ({ id, on: true, risk: 5, optional: id !== 'account' })
const held = [item('account'), item('hid'), item('camera')]

describe('the camera row after an accepted update', () => {
  it('is kept while the new declaration still declares the camera', () => {
    const next: Integration = { ...base, camera: true }
    expect(withoutDroppedCamera(held, next).map((grant) => grant.id)).toEqual(['account', 'hid', 'camera'])
  })

  it('is dropped when the new declaration does not declare it, or is no Account, and the other rows stay', () => {
    expect(withoutDroppedCamera(held, base).map((grant) => grant.id)).toEqual(['account', 'hid'])
    expect(withoutDroppedCamera(held, { type: 'dashboard', id: 'home', name: 'Home' }).map((grant) => grant.id)).toEqual(['account', 'hid'])
  })

  it('leaves a switch the person turned off as it was', () => {
    const off = [item('account'), { ...item('camera'), on: false }]
    expect(withoutDroppedCamera(off, { ...base, camera: true })).toEqual(off)
  })
})
