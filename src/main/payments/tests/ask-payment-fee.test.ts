import { describe, expect, it } from 'vitest'
import { FeeUnreadable } from '../../../payments/facilitator.js'
import { transferFacilitator } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { MAX_ETH_FEE_PER_GAS } from '../../../packages/wallet/eth/money/fees.js'
import { withLaterLegMargin } from '../../../payments/fees.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import type { NetworkCost, QuotedLeg } from '../../../payments/types.js'
import { FEE_ROSE_WORDS, NO_ROUTE_WORDS, NOT_PREPARED_WORDS, TOO_LATE_WORDS } from '../ask-payment.js'
import { NOW, SITE, PAYEE, ETH, USDC, DAI, swapper, hop, setup, NEVER_CUSTODIAL, asked, PAYING_WORDS } from './ask-payment-rig.js'
import type { Opened } from './ask-payment-rig.js'

/** A facilitator that moves one asset to itself, 1:1, and states what the network charges on top of it. */
function carrier (id: string, asset: string, network: NetworkCost | undefined): Facilitator {
  return {
    id,
    origin: `https://${id}.example`,
    mechanisms: ['transfer'],
    serves: (from, to) => from.asset === asset && to.asset === asset,
    quote: async (request) => [{
      from: request.from, to: request.to, mechanism: 'transfer', input: request.amount, output: request.amount, fee: { asset: ETH, amount: 1_000n },
      ...(network === undefined ? {} : { network }), expiresAt: NOW + 3_600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['nobody'], ifItFails: 'nothing leaves your wallet'
    } satisfies QuotedLeg],
    prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? '0xvault' })
  }
}

/** The only way to pay is two steps, ETH into DAI and DAI into the payee's USDC, and the last states what it costs. */
function twoHops (last: NetworkCost): Facilitator[] {
  const second = hop('hop-b', 'DAI', 'USDC', { expected: 60, worst: 600 })
  return [hop('hop-a', 'ETH', 'DAI', { expected: 60, worst: 600 }), { ...second, quote: async (request) => (await second.quote(request)).map((quoted) => ({ ...quoted, network: last })) }]
}

describe('what the sheet says of the network fee', () => {
  const GAS: NetworkCost = { kind: 'gas', asset: ETH, amount: 10n ** 19n }

  it('says what is held back when nothing else can pay: the amount is covered and the fee is not', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe(`Nothing you hold can pay this and its network fee right now. What you hold in USDC (Ethereum) covers the amount, but not the network fee, paid in ETH (Ethereum). ${PAYING_WORDS}`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('lists a way held back beside the routes that are offered, and offers the others', async () => {
    const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    const body = made.bodyOf()
    // Every route that is offered starts with the swap the Ether pays; the transfer of the token, which has no Ether for its gas, starts none.
    expect(body.routes.length).toBeGreaterThan(0)
    expect(body.routes.map((row) => row.legs[0]?.what)).toEqual(body.routes.map(() => 'swap via dex-a'))
    expect(body.notice).toBe(`Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered. ${PAYING_WORDS}`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('says it beside the words for rules that dim every row, since a way left out for the fee is still left out', async () => {
    const made = setup({ rules: NEVER_CUSTODIAL, held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-b', custodial: true, fee: 100_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    const body = made.bodyOf()
    expect(body.selected).toBeUndefined()
    expect(body.notice).toBe(`${NO_ROUTE_WORDS} Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered. ${PAYING_WORDS}`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('says it beside the words for a deadline no offered route meets', async () => {
    const made = setup({ deadlineIn: 59_000, held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe(`${TOO_LATE_WORDS} Not offered, because what you hold would not also cover the network fee: USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered. ${PAYING_WORDS}`)
    made.opens[0]?.answer('reject')
    await result
  })

  it('asks whether the payee holds code, with the payee\'s address and nothing else, and reserves what the Crypto answers for that payee only when it does or cannot be told', async () => {
    const stated: NetworkCost = { kind: 'gas', asset: ETH, amount: 1_000n, byPayee: true }
    const held = [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }]
    for (const [code, offered] of [[false, 1], [true, 0], [null, 0]] as const) {
      const made = setup({ held, code, payeeCost: 10n ** 19n, only: () => [carrier('direct', 'USDC', stated)] })
      const { result } = await asked(made)
      expect(made.bodyOf().routes, `code ${String(code)}`).toHaveLength(offered)
      expect(made.codes).toEqual([PAYEE])
      made.opens[0]?.answer('reject')
      await result
    }
  })

  it('says the fee could not be read or is above what is paid, and logs it, when that is why nothing is offered', async () => {
    const down: Facilitator = { ...carrier('direct', 'USDC', undefined), quote: async () => { throw new FeeUnreadable() } }
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [down] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe('The network fee could not be read, or is above what is paid here, so no way to pay can be offered.')
    expect(made.logs).toEqual([`[pay] ways to pay for ${SITE} were left out: the network fee could not be read, or is above what is paid here`])
    made.opens[0]?.answer('reject')
    await result
  })

  it('says nothing can pay, not that the fee could not be read, when what is held is short and the fee of a way the person has none of could not be read either', async () => {
    const down: Facilitator = { ...carrier('swap-down', 'DAI', undefined), serves: (from, to) => from.asset === 'DAI' && to.asset === 'USDC', quote: async () => { throw new FeeUnreadable() } }
    const made = setup({ held: [{ asset: USDC, balance: 24_999_999n }], only: () => [carrier('direct', 'USDC', GAS), down] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe(`Nothing you hold can pay this right now. ${PAYING_WORDS}`)
    expect(made.logs).toEqual([])
    made.opens[0]?.answer('reject')
    await result
  })

  it('says a payee that is a contract cannot be paid through several steps, rather than that nothing is held', async () => {
    const stated: NetworkCost = { kind: 'gas', asset: ETH, amount: 1_000n, byPayee: true }
    for (const [code, words, logged] of [
      [true, 'This payee is a contract, which cannot be paid from here through more than one step, so those ways to pay are not offered.', 'the payee holds code, and a route of several steps cannot be priced for it'],
      [null, 'Whether this payee is a contract could not be read, so ways to pay it through more than one step are not offered.', 'the code at the payee could not be read, and a route of several steps cannot be priced without it']
    ] as const) {
      const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], code, only: () => twoHops(stated) })
      const { result } = await asked(made)
      expect(made.bodyOf().routes).toEqual([])
      expect(made.bodyOf().notice).toBe(words)
      expect(made.logs).toEqual([`[pay] ways to pay for ${SITE} were left out: ${logged}`])
      made.opens[0]?.answer('reject')
      await result
    }
    const account = setup({ held: [{ asset: ETH, balance: 10n ** 18n }], code: false, only: () => twoHops(stated) })
    const offered = await asked(account)
    expect(account.bodyOf().routes).toHaveLength(1)
    expect(account.bodyOf().notice).toBeUndefined()
    expect(account.codes).toEqual([PAYEE])
    account.opens[0]?.answer('reject')
    await offered.result
  })

  it('says nothing of the fee when the way is covered with it, or when the amount itself is not held', async () => {
    const covered = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 19n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const first = await asked(covered)
    expect(covered.bodyOf().routes).toHaveLength(1)
    expect(covered.bodyOf().notice).toBeUndefined()
    covered.opens[0]?.answer('reject')
    await first.result
    const short = setup({ held: [{ asset: USDC, balance: 24_999_999n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const second = await asked(short)
    expect(short.bodyOf().notice).toBe(`Nothing you hold can pay this right now. ${PAYING_WORDS}`)
    short.opens[0]?.answer('reject')
    await second.result
  })
})

describe('what the sheet says of holdings that fall short', () => {
  const GAS: NetworkCost = { kind: 'gas', asset: ETH, amount: 10n ** 19n }
  const WALLET_PAGE = /the wallet page lists your addresses and copies them/

  it('says only the paying address counts, which it is in its short form, and how to bring Ether and tokens to it, whenever an Ethereum way is held back for the fee', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().notice).toContain('only what the paying address, 0x9858..da94, holds counts, not what sits at your other addresses')
    expect(made.bodyOf().notice).toMatch(WALLET_PAGE)
    made.opens[0]?.answer('reject')
    await result
  })

  it('names no address it could not read, and still says the paying address is the only one that counts', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }], only: () => [carrier('direct', 'USDC', GAS)], ownAddress: async () => undefined })
    const { result } = await asked(made)
    expect(made.bodyOf().notice).toContain('Of Ether and tokens, only what the paying address holds counts, not what sits at your other addresses.')
    made.opens[0]?.answer('reject')
    await result
  })

  it('says it beside the ways that are offered too, since a way left out for the fee is left out for the same reason', async () => {
    const made = setup({ held: [{ asset: ETH, balance: 10n ** 18n }, { asset: USDC, balance: 25_000_000n }], only: (prepared) => [swapper({ id: 'dex-a', custodial: false, fee: 400_000_000_000_000n }, prepared), carrier('direct', 'USDC', GAS)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes.length).toBeGreaterThan(0)
    expect(made.bodyOf().notice).toContain('0x9858..da94')
    made.opens[0]?.answer('reject')
    await result
  })

  it('says nothing of an address when the holding is not the reason: a fee that could not be read, a payee that is a contract, or a way that is offered', async () => {
    const down: Facilitator = { ...carrier('direct', 'USDC', undefined), quote: async () => { throw new FeeUnreadable() } }
    const unread = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [down] })
    const first = await asked(unread)
    expect(unread.bodyOf().notice).not.toMatch(/paying address/)
    unread.opens[0]?.answer('reject')
    await first.result
    const covered = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 19n }], only: () => [carrier('direct', 'USDC', GAS)] })
    const second = await asked(covered)
    expect(covered.bodyOf().notice).toBeUndefined()
    covered.opens[0]?.answer('reject')
    await second.result
  })
})

describe('the fee that could not be read, or is above what is paid, through the real transfer integration', () => {
  const fees = (read: Awaited<ReturnType<Parameters<typeof transferFacilitator>[0]['ethereumFees']>>) => transferFacilitator({
    now: () => NOW,
    testNetworks: () => false,
    receiptsProvable: () => true,
    ethereumChain: async () => 1,
    ethereumFees: async () => read,
    bitcoinFeeRate: async () => null
  })

  it.each([
    ['cannot be read', null],
    ['is above the bound', { maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n, maxPriorityFeePerGas: 1n }]
  ] as const)('offers no way to pay while the node\'s fee %s, says so rather than that nothing is held, and logs it once', async (_name, read) => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [fees(read)] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toEqual([])
    expect(made.bodyOf().notice).toBe('The network fee could not be read, or is above what is paid here, so no way to pay can be offered.')
    expect(made.logs).toEqual([`[pay] ways to pay for ${SITE} were left out: the network fee could not be read, or is above what is paid here`])
    made.opens[0]?.answer('reject')
    await result
  })

  it('offers the way with the same holding once the fee is within the bound, so the words follow the fee and not the holding', async () => {
    const made = setup({ held: [{ asset: USDC, balance: 25_000_000n }, { asset: ETH, balance: 10n ** 18n }], only: () => [fees({ maxFeePerGas: MAX_ETH_FEE_PER_GAS, maxPriorityFeePerGas: 1n })] })
    const { result } = await asked(made)
    expect(made.bodyOf().routes).toHaveLength(1)
    expect(made.bodyOf().notice).toBeUndefined()
    made.opens[0]?.answer('reject')
    await result
  })
})

describe('the fee of a later step, read again when the person presses Pay', () => {
  const FIRST = 10n ** 15n
  const RESERVED = withLaterLegMargin(FIRST)
  const DURATION = { expected: 60, worst: 600 }

  /** ETH into DAI and DAI into the payee's USDC, the second step stating the going fee it is told to. */
  function rising (gas: { amount: bigint, down: boolean }): Facilitator[] {
    const second = hop('hop-b', 'DAI', 'USDC', DURATION)
    return [hop('hop-a', 'ETH', 'DAI', DURATION), {
      ...second,
      quote: async (request) => {
        if (gas.down) throw new FeeUnreadable()
        return (await second.quote(request)).map((quoted) => ({ ...quoted, network: { kind: 'gas', asset: ETH, amount: gas.amount } satisfies NetworkCost }))
      }
    }]
  }

  const pressPay = async (made: ReturnType<typeof setup>, pay: string): Promise<void> => {
    ;(made.opens[0] as Opened).payment.pay(pay)
    made.opens[0]?.answer('confirm')
  }

  it('lets the payment go when the fee has risen within what the plan reserved, to the wei', async () => {
    const gas = { amount: FIRST, down: false }
    const made = setup({ held: [{ asset: ETH, balance: 25_000_000n + RESERVED }], only: () => rising(gas) })
    const { result, pay } = await asked(made)
    expect(made.bodyOf().routes).toHaveLength(1)
    gas.amount = RESERVED
    await pressPay(made, pay)
    expect(await result).toMatchObject({ kind: 'confirmed' })
    expect(made.begun).toHaveLength(1)
  })

  it('draws the sheet again with words and starts nothing when the fee has risen a wei past it, and reads the rows again', async () => {
    const gas = { amount: FIRST, down: false }
    const made = setup({ held: [{ asset: ETH, balance: 25_000_000n + RESERVED }], only: () => rising(gas) })
    const { result, pay } = await asked(made)
    gas.amount = RESERVED + 1n
    await pressPay(made, pay)
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.bodyOf(1).notice).toBe(FEE_ROSE_WORDS)
    // The rows were read again at the dearer fee, which the holding no longer covers.
    expect(made.bodyOf(1).routes).toEqual([])
    expect(made.logs).toContain(`[pay] the network fee of step 2 for ${SITE} rose past what the route reserved at Pay; nothing was sent`)
    made.opens[1]?.answer('reject')
    await result
  })

  it('starts nothing when the fee of a later step cannot be read at Pay, and says the payment could not be prepared', async () => {
    const gas = { amount: FIRST, down: false }
    const made = setup({ held: [{ asset: ETH, balance: 25_000_000n + RESERVED }], only: () => rising(gas) })
    const { result, pay } = await asked(made)
    gas.down = true
    await pressPay(made, pay)
    await made.until(() => made.opens.length > 1)
    expect(made.begun).toEqual([])
    expect(made.bodyOf(1).notice).toBe(NOT_PREPARED_WORDS)
    expect(made.logs).toContain(`[pay] the network fee of a later step for ${SITE} could not be read at Pay; nothing was sent`)
    made.opens[1]?.answer('reject')
    await result
  })
})
