import { describe, expect, it, vi } from 'vitest'
import { BITCOIN_ASSET, directSupportedAssets, ethereumAsset, readDirectAsset } from '../../../payments/assets.js'
import { transferTargetOf } from '../../../payments/facilitators/transfer.js'
import type { CryptoMoney } from '../../wallet/crypto-money.js'
import { payeeJudge } from '../payee-judge.js'
import { readOffer } from '../pay-offer.js'
import { PAYEES } from './payees.js'

const BTC_TO = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const NOW = 1_800_000_000_000
const btc = { code: 'BTC_0_1', to: BTC_TO }
const eth = { code: 'ETH_0_1', to: ETH_TO }
const priced = (...accepts: { code: string, to: string }[]) => ({ amount: { value: '0.0001', unit: 'BTC' }, accepts })
type Said = Awaited<ReturnType<CryptoMoney['recipient']>>
const saying = (answer: Said | Error) => payeeJudge(() => ({ recipient: async () => { if (answer instanceof Error) throw answer; return await Promise.resolve(answer) } }))

describe('who says whether an address can be paid', () => {
  it('is the active Crypto of the coin, asked for the coin and the address as they were written', async () => {
    expect(await PAYEES(BITCOIN_ASSET, BTC_TO)).toBe('payable')
    expect(await PAYEES(BITCOIN_ASSET, BTC_TO.toUpperCase())).toBe('payable')
    expect(await PAYEES(BITCOIN_ASSET, 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx')).toBe('refused')
    expect(await PAYEES(ethereumAsset('sepolia', 'ETH'), ETH_TO)).toBe('payable')
    expect(await PAYEES(BITCOIN_ASSET, ETH_TO)).toBe('refused')
  })

  it('refuses an address the Crypto reads as another one than was written, a blank around it among them', async () => {
    expect(await PAYEES(BITCOIN_ASSET, ` ${BTC_TO}`)).toBe('refused')
    expect(await saying({ ok: true, value: { ok: true, address: 'bc1qother' } })(BITCOIN_ASSET, BTC_TO)).toBe('refused')
  })

  it('is nobody when no Crypto of the coin is on, or it does not answer', async () => {
    expect(await payeeJudge(() => undefined)(BITCOIN_ASSET, BTC_TO)).toBe('unjudged')
    expect(await saying({ ok: false, reason: 'unavailable' })(BITCOIN_ASSET, BTC_TO)).toBe('unjudged')
    expect(await saying(new Error('stopped'))(BITCOIN_ASSET, BTC_TO)).toBe('unjudged')
  })
})

describe('a request whose payees no Crypto here can judge', () => {
  const noBitcoin = payeeJudge((code) => code === 'BTC_0_1' ? undefined : { recipient: async (_asset, text) => await Promise.resolve({ ok: true, value: { ok: true, address: text } }) })

  it('keeps the ways to be paid that one can, each with its place in the request', async () => {
    const read = await readOffer(priced(btc, eth), NOW, noBitcoin)
    expect(read.ok && read.offer.accepts).toEqual([{ index: 1, asset: ethereumAsset('mainnet', 'ETH'), to: ETH_TO }])
    expect(read.ok && read.ask.accepts).toEqual([])
  })

  it('offers nothing when none is left, in words that say nothing of the address, and is refused for an address a Crypto refuses whatever else it lists', async () => {
    expect(await readOffer(priced(btc), NOW, noBitcoin)).toEqual({ ok: false, why: 'unjudged', message: 'an address that no Crypto of BTC_0_1 said anything of' })
    expect(await readOffer(priced(btc, { code: 'BTC_0_1', to: ETH_TO }), NOW, PAYEES)).toEqual({ ok: false, why: 'refused', message: 'an address that is not in the form of BTC_0_1' })
  })

  it('asks for the coin of the chain, not for the asset the page names, and nothing of a chain the browser does not pay on', async () => {
    const judge = vi.fn(PAYEES)
    expect((await readOffer({ ...priced(), accepts: [{ ...eth, asset: 'WHAT', chain: 'sepolia' }] }, NOW, judge)).ok).toBe(true)
    expect(judge.mock.calls).toEqual([[ethereumAsset('sepolia', 'ETH'), ETH_TO]])
    expect((await readOffer({ ...priced(), accepts: [{ ...eth, chain: 'ropsten' }] }, NOW, judge)).ok).toBe(false)
    expect(judge).toHaveBeenCalledTimes(1)
  })
})

describe('where a transfer is signed to', () => {
  it('is the payee its Crypto says can be paid, and a token\'s contract for a token', async () => {
    expect(await transferTargetOf(BITCOIN_ASSET, BTC_TO, PAYEES)).toEqual({ ok: true, target: BTC_TO })
    expect(await transferTargetOf(BITCOIN_ASSET, ETH_TO, PAYEES)).toEqual({ ok: false, reason: 'destination', words: 'not a Bitcoin address' })
    const token = directSupportedAssets(false).map(({ asset }) => readDirectAsset(asset)).find((asset) => asset?.kind === 'token')
    if (token?.kind !== 'token') throw new Error('no token')
    expect(await transferTargetOf(ethereumAsset('mainnet', token.token.symbol), ETH_TO, PAYEES)).toEqual({ ok: true, target: token.token.contract })
    expect(await transferTargetOf(ethereumAsset('mainnet', 'ETH'), token.token.contract, PAYEES)).toMatchObject({ ok: false, reason: 'lost-funds' })
  })

  it('is not said when nobody judged the payee, which refuses nothing', async () => {
    await expect(transferTargetOf(BITCOIN_ASSET, BTC_TO, async () => await Promise.resolve('unjudged'))).rejects.toThrow('no Crypto')
  })
})
