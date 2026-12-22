import { describe, expect, it, vi } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { createDoorPay, orderOf } from '../door-pay.js'

const accept = { asset: { code: 'COIN_0_1', asset: 'COIN' }, amount: '0.5', to: 'payee' }
const order = (more: Record<string, unknown> = {}) => ({ unit: { symbol: 'COIN', decimals: 8 }, accepts: [accept], deadlineAt: 5, ...more }) as never

describe('the order a `pay` step builds', () => {
  it('is read into an offer and what planning needs, and carries the other members of a way to the sheet', () => {
    const read = orderOf(order({ accepts: [{ ...accept, other: 'x' }] }))
    expect(read?.offer).toEqual({ amount: { value: '0.5', unit: 'COIN', decimals: 8 }, accepts: [{ index: 0, asset: accept.asset, to: 'payee', other: 'x' }], deadlineAt: 5 })
    expect(read?.ask.accepts).toEqual([{ asset: accept.asset, amount: '0.5', until: 5 }])
  })

  it('takes no member that could name the index or the asset, and nothing that is not an order', () => {
    expect(orderOf(order({ accepts: [{ ...accept, index: 7 }] }))).toBeUndefined()
    const bad = [order({ accepts: [] }), order({ accepts: new Array(9).fill(accept) }), order({ accepts: [{ ...accept, amount: '-1' }] }), order({ accepts: [{ ...accept, to: '' }] }),
      order({ accepts: [{ ...accept, a: 'x', b: 'x', c: 'x', d: 'x' }] }), order({ unit: { symbol: 'COIN', decimals: 99 } }), order({ deadlineAt: 'soon' }), null as never]
    for (const each of bad) expect(orderOf(each)).toBeUndefined()
  })
})

describe('the payment', () => {
  const tools = { abandoned: new AbortController().signal, caller: { stillOn: () => true, id: {} }, payGrant: async () => ({}) } as unknown as CompatTools

  it('answers the receipt once paid, after waiting while the sheet asks', async () => {
    const answers = [{ status: 'asking' }, { status: 'paid', receipt: { accepted: 0 } }]
    const requests = { beginInternal: vi.fn(async () => ({ id: 'p' })), status: vi.fn(async () => answers.shift() as never) }
    expect(await createDoorPay(requests)('https://a.example', order(), tools)).toEqual({ accepted: 0 })
    expect(requests.beginInternal).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://a.example' }))
  })

  it('rejects denied for a payment not made, and invalid for no order, without asking for one', async () => {
    const requests = { beginInternal: vi.fn(async () => ({ id: 'p' })), status: vi.fn(async () => ({ status: 'denied' }) as never) }
    await expect(createDoorPay(requests)('https://a.example', order(), tools)).rejects.toMatchObject({ code: 'denied' })
    requests.beginInternal.mockClear()
    await expect(createDoorPay(requests)('https://a.example', null, tools)).rejects.toMatchObject({ code: 'invalid' })
    expect(requests.beginInternal).not.toHaveBeenCalled()
  })
})
