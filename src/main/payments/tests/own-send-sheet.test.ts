// What the sheet of a send made in the wallet is: the browser's own payment, planned over the transfers alone, named for the person who made it.
import { describe, expect, it, vi } from 'vitest'
import { TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import type { OwnSendFacts } from '../../wallet/send-door.js'
import type { PaymentFrame } from '../../shell/confirm-sheet/payment-body.js'
import { specOf } from '../ask-payment-spec.js'
import { readOffer } from '../pay-offer.js'
import { ownSendServices } from '../own-send-sheet.js'
import { PAYEES } from './payees.js'
import type { PlanServices } from '../payment-plan.js'

const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const frame = { operationScore: 'not rated', risk: 'medium', body: { kind: 'shell' }, confirmLabel: 'Pay' } as unknown as PaymentFrame
const read = await readOffer({ amount: { value: '0.5', unit: 'ETH' }, accepts: [{ code: 'ETH_0_1', to: TO }] }, 0, PAYEES)
if (!read.ok) throw new Error(read.message)
const NAMED: OwnSendFacts = {
  rows: [
    { label: 'Paid to', value: 'alice.example' },
    { label: 'Account', value: TO },
    { label: 'Answered by', value: 'Example names' },
    { label: 'Proof', value: 'Not proven' }
  ],
  cautions: ['Not proven'],
  token: 'send-token'
}
const TYPED: OwnSendFacts = { rows: [{ label: 'Paid to', value: 'An address you typed' }, { label: 'Account', value: TO }], cautions: [], token: 'send-token' }

const facilitator = (id: string, ...mechanisms: string[]): Facilitator => ({ id, mechanisms: mechanisms.length > 0 ? mechanisms : [id === 'builtin:swap' ? 'swap' : 'transfer'], quote: vi.fn(async () => []) }) as unknown as Facilitator
const services = (ids: readonly string[]): PlanServices => ({ facilitators: () => ids.map((id) => facilitator(id)) }) as unknown as PlanServices

describe('the facilitators of an own send', () => {
  it('plans over the transfers alone: a swap facilitator is never asked to quote', () => {
    const swap = facilitator('builtin:swap')
    const direct = facilitator(TRANSFER_ID)
    const planned = ownSendServices({ ...services([]), facilitators: () => [swap, direct] } as unknown as PlanServices, NAMED)
    expect(planned.facilitators(OWN_SEND_ORIGIN)).toEqual([direct])
    expect(swap.quote).not.toHaveBeenCalled()
  })

  it('takes no facilitator that also does something else, or says nothing of what it does', () => {
    const mixed = facilitator('https://mixed.example#t', 'transfer', 'swap')
    const silent = { ...facilitator('https://silent.example#t'), mechanisms: [] } as Facilitator
    expect(ownSendServices({ ...services([]), facilitators: () => [mixed, silent] } as unknown as PlanServices, NAMED).facilitators(OWN_SEND_ORIGIN)).toEqual([])
  })

  it('is no facilitator at all when no transfer is on, rather than another one', () => {
    expect(ownSendServices(services(['builtin:swap']), NAMED).facilitators(OWN_SEND_ORIGIN)).toEqual([])
  })

  it('leaves a site\'s planning as it was: every facilitator, the very same services', () => {
    const same = services(['builtin:swap', TRANSFER_ID])
    expect(ownSendServices(same, undefined)).toBe(same)
  })
})

describe('the spec of an own send', () => {
  const site = { level: null }
  it('names the wallet as the asker, sends rather than pays, and draws Amount, Paid to, Account, Answered by, Proof in that order', () => {
    const spec = specOf(OWN_SEND_ORIGIN, site, read.offer, false, frame, NAMED)
    expect(spec.asker).toEqual({ kind: 'internal', label: 'Your wallet' })
    expect(spec.verb).toBe('send 0.5 ETH')
    expect(spec.facts.headline).toBe('Send 0.5 ETH')
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Amount', 'Paid to', 'Account', 'Answered by', 'Proof'])
    expect(spec.facts.rows.find((row) => row.label === 'Account')?.value).toBe(TO)
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'Not proven' }])
  })

  it('shows a typed address as that above the account, with no answerer, no proof and no caution', () => {
    const spec = specOf(OWN_SEND_ORIGIN, site, read.offer, false, frame, TYPED)
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Amount', 'Paid to', 'Account'])
    expect(spec.facts.rows.find((row) => row.label === 'Paid to')?.value).toBe('An address you typed')
    expect(spec.facts.chips).toEqual([])
  })

  it('leaves a site\'s spec as it was', () => {
    const spec = specOf('https://shop.example', { level: null }, read.offer, false, frame)
    expect(spec.asker).toMatchObject({ kind: 'site' })
    expect(spec.verb).toBe('pay 0.5 ETH')
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Amount'])
  })
})
