import { describe, expect, it } from 'vitest'
import { parseBitcoinUri } from '../../../protocols/links/bip321.js'
import { LIGHTNING_WORDS, NO_AMOUNT_WORDS, PRIVATE_WORDS, planOf } from '../bitcoin-link-plan.js'

const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

function plan (url: string, privateSession = false) {
  const link = parseBitcoinUri(url)
  if (!link.ok) throw new Error(`not a link: ${url}`)
  return planOf(link.value, privateSession)
}

describe('what a bitcoin: link asks', () => {
  it('is a payment of the stated amount to the address on the chain, with the words the page wrote kept apart', () => {
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001&label=Order&message=1042`)).toEqual({ kind: 'pay', address: ADDRESS, sats: 100_000, network: 'mainnet', says: 'Order: 1042' })
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001`)).toMatchObject({ kind: 'pay', says: undefined })
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001&label=Shop`)).toMatchObject({ says: 'Shop' })
  })

  it('takes the on-chain address of a link with no address in its path', () => {
    expect(plan(`bitcoin:?bc=${ADDRESS}&amount=0.001`)).toMatchObject({ kind: 'pay', address: ADDRESS })
  })

  it('says that Lightning is not payable yet when the link has no on-chain address but a Lightning instruction', () => {
    expect(plan(`bitcoin:?lno=lno1${'q'.repeat(30)}`)).toEqual({ kind: 'say', words: LIGHTNING_WORDS })
  })

  it('says it cannot pay a link with an amount missing or zero', () => {
    expect(plan(`bitcoin:${ADDRESS}`)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
    expect(plan(`bitcoin:${ADDRESS}?amount=0`)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
  })

  it('says the private window pays nothing before it reads the rest', () => {
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001`, true)).toEqual({ kind: 'say', words: PRIVATE_WORDS })
    expect(plan(`bitcoin:?lno=lno1${'q'.repeat(30)}`, true)).toEqual({ kind: 'say', words: PRIVATE_WORDS })
  })
})
