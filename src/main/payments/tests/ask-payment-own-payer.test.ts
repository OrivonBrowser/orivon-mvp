// Who pays a send made in the wallet page: the page and the one send. The sheet and the gate name the page; the runner is handed the page and the send's token as the payer, so that the
// signature its payment asks for is found for that payment's send alone.
import { describe, expect, it } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import { TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import type { QuotedLeg } from '../../../payments/types.js'
import { NOTHING_CARRIES_WORDS } from '../ask-payment.js'
import { ownSendPayer } from '../../wallet/own-send-origin.js'
import { OWN_SEND_ORIGIN } from '../../wallet/send-book.js'
import { NOW, ETH, USDC, asked, setup } from './ask-payment-rig.js'
import type { Opened } from './ask-payment-rig.js'

const direct: Facilitator = {
  id: TRANSFER_ID,
  origin: 'https://direct.example',
  mechanisms: ['transfer'],
  serves: (from, to) => from.asset === 'USDC' && to.asset === 'USDC',
  quote: async (request) => [{
    from: request.from, to: request.to, mechanism: 'transfer', input: request.amount, output: request.amount, fee: { asset: ETH, amount: 1_000n },
    expiresAt: NOW + 3_600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['nobody'], ifItFails: 'nothing leaves your wallet'
  } satisfies QuotedLeg],
  prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? '0xvault' })
}

const held = [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }]

describe('the payer of a send made in the wallet page', () => {
  it('is the wallet page and the send\'s token, and the sheet is named for the page alone', async () => {
    const made = setup({ origin: OWN_SEND_ORIGIN, own: { rows: [], cautions: [], token: 'send-token' }, held, only: () => [direct] })
    const { result, pay } = await asked(made)
    expect(made.opens[0]?.spec.asker).toEqual({ kind: 'internal', label: 'Your wallet' })
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(made.begun[0]?.payer).toEqual({ origin: ownSendPayer('send-token'), sender: 7 })
  })

  it('is the page\'s origin as it was for a payment a site asked for, which carries no token', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [{ ...direct, id: 'dex-a' }] })
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await result
    expect(made.begun[0]?.payer.origin).not.toContain('#')
  })
})

describe('a send made in the wallet page with nothing on that only transfers', () => {
  it.each([['turned off or removed', []], ['only a swap is on', [{ ...direct, id: 'dex-a', mechanisms: ['swap' as const] }]]])('says that nothing can carry it, whatever the person holds (%s)', async (_case, facilitators) => {
    const made = setup({ origin: OWN_SEND_ORIGIN, own: { rows: [], cautions: [], token: 'send-token' }, held, only: () => facilitators })
    const { result } = await asked(made)
    expect(made.bodyOf().notice).toBe(NOTHING_CARRIES_WORDS)
    made.opens[0]?.answer('cancelled')
    expect(await result).toEqual({ kind: 'closed' })
  })
})

describe('what the sheet tells the one who asked of the person\'s Confirm', () => {
  const own = { rows: [], cautions: [], token: 'send-token' }

  it('says it as soon as the person confirmed and before the network is asked for the payment', async () => {
    const order: string[] = []
    let release: () => void = () => {}
    const slow: Facilitator = { ...direct, prepare: async (leg) => { order.push('prepare'); await new Promise<void>((resolve) => { release = resolve }); return { input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? '0xvault' } } }
    const made = setup({ origin: OWN_SEND_ORIGIN, own, held, only: () => [slow], onConfirm: () => { order.push('confirmed') } })
    const { result, pay } = await asked(made)
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
    await made.until(() => order.includes('prepare'))
    expect(order).toEqual(['confirmed', 'prepare'])
    release()
    expect(await result).toMatchObject({ kind: 'confirmed' })
  })

  it('says nothing when the person closes the sheet', async () => {
    const order: string[] = []
    const made = setup({ origin: OWN_SEND_ORIGIN, own, held, only: () => [direct], onConfirm: () => { order.push('confirmed') } })
    const { result } = await asked(made)
    made.opens[0]?.answer('cancelled')
    expect(await result).toEqual({ kind: 'closed' })
    expect(order).toEqual([])
  })
})
