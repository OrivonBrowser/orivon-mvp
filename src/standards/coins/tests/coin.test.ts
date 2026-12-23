import { describe, expect, it } from 'vitest'
import { COIN_CODES, COIN_FILES, coinFile, coinPayloadTypes, formatsOf, invoicesFor, payloadTypesOf, requiresOf, settledAt } from '../index.js'
import { validateCoin } from '../coin.js'

const good = { format: 'orivon-coin/1', code: 'ETH_0_1', payloadTypes: ['eth-transaction'], requires: { scheme: 'secp256k1-ecdsa', capabilities: ['sign'], keyList: ['m/44\'/60\'/{*}'] } }

describe('the coin files', () => {
  it('name the module that proves a coin\'s reads for Ethereum alone, and refuse a module that is no code of Orivon\'s own', () => {
    expect(COIN_FILES.flatMap((file) => file.provenBy === undefined ? [] : [[file.code, file.provenBy]])).toEqual([['ETH_0_1', 'ETH_NET_0_1']])
    expect(validateCoin({ ...good, provenBy: 'ETH_NET_0_1' })).toMatchObject({ ok: true, file: { provenBy: 'ETH_NET_0_1' } })
    for (const provenBy of ['https://node.example', 7, null]) expect(validateCoin({ ...good, provenBy }).ok, String(provenBy)).toBe(false)
  })

  it('settle a Bitcoin payment at one block, and never one of a coin whose file does not say how many it takes', () => {
    expect([settledAt('BTC_0_1', 0), settledAt('BTC_0_1', 1)]).toEqual([false, true])
    expect(settledAt('ETH_0_1', 1_000)).toBe(false)
    expect(settledAt('XMR_0_1', 1_000)).toBe(false)
    expect(validateCoin({ ...good, confirmations: 6 })).toMatchObject({ ok: true, file: { confirmations: 6 } })
    for (const confirmations of [0, 1.5, '1', 101]) expect(validateCoin({ ...good, confirmations }).ok, String(confirmations)).toBe(false)
  })

  it('are one for each code the wallet signs for, in the order its rows start in', () => {
    expect(COIN_CODES).toEqual(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'])
    expect(COIN_FILES.every((file) => file.format === 'orivon-coin/1')).toBe(true)
  })

  it('name each payload type once and no digest type', () => {
    const types = coinPayloadTypes()
    expect(new Set(types).size).toBe(types.length)
    expect(types.filter((type) => type.startsWith('digest-'))).toEqual([])
  })

  it('read as the lists the wallet had before they were files', () => {
    expect(payloadTypesOf('ETH_0_1')).toEqual(['eth-transaction', 'eth-personal-message', 'eth-typed-data'])
    expect(payloadTypesOf('BTC_0_1')).toEqual(['btc-psbt', 'btc-bip322', 'btc-bip137', 'btc-swap-refund'])
    expect(payloadTypesOf('NOSTR_0_1')).toEqual(['nostr-event'])
    expect(requiresOf('BTC_0_1')?.keyList).toEqual(['m/84\'/{*}', 'm/86\'/{*}'])
    expect(requiresOf('BTC_0_1')?.reserved).toContain('m/49\'/0\'/{*}')
    expect(requiresOf('NOSTR_0_1')?.capabilities).toEqual(['sign', 'nip44-v2'])
  })

  it('name the spellings of a key only for a coin that has more than one', () => {
    expect(formatsOf('BTC_0_1')).toEqual(['p2wpkh', 'p2tr', 'p2wpkh-testnet', 'p2tr-testnet', 'p2wpkh-regtest', 'p2tr-regtest'])
    expect(formatsOf('ETH_0_1')).toEqual([])
    expect(formatsOf('NOSTR_0_1')).toEqual([])
    expect(formatsOf('XMR_0_1')).toEqual([])
    expect(formatsOf('constructor')).toEqual([])
  })

  it('say which coin an invoice is asked in, by the asset it is paid as and by the coin itself', () => {
    expect(invoicesFor({ code: 'LN_0_1', asset: 'BTC' })).toEqual({ coin: 'BTC_0_1', form: 'bolt11', only: true })
    expect(invoicesFor({ code: 'BTC_0_1', asset: 'BTC' })).toEqual({ coin: 'BTC_0_1', form: 'bolt11', only: false })
    for (const asset of [{ code: 'LN_0_1', asset: 'USDC' }, { code: 'ETH_0_1', asset: 'BTC' }, { code: 'ETH_0_1', asset: 'ETH' }]) expect(invoicesFor(asset), JSON.stringify(asset)).toBeUndefined()
  })

  it('give nothing for a code with no file, and nothing from the prototype', () => {
    expect(payloadTypesOf('XMR_0_1')).toEqual([])
    expect(payloadTypesOf('constructor')).toEqual([])
    expect(coinFile('__proto__')).toBeUndefined()
    expect(requiresOf('XMR_0_1')).toBeUndefined()
  })
})

describe('validateCoin', () => {
  it('takes a file that follows the format', () => {
    expect(validateCoin(good).ok).toBe(true)
  })

  it('reads formats as none when the file names none, and as the spellings it names', () => {
    expect(validateCoin(good)).toMatchObject({ ok: true, file: { formats: [] } })
    expect(validateCoin({ ...good, formats: ['p2wpkh', 'p2wpkh-testnet'] })).toMatchObject({ ok: true, file: { formats: ['p2wpkh', 'p2wpkh-testnet'] } })
  })

  it.each([
    ['another format', { ...good, format: 'orivon-coin/2' }],
    ['a code a site defines', { ...good, code: 'ETH_0_1@example.com' }],
    ['a digest type', { ...good, payloadTypes: ['digest-ecdsa'] }],
    ['no payload type', { ...good, payloadTypes: [] }],
    ['a payload type listed twice', { ...good, payloadTypes: ['eth-transaction', 'eth-transaction'] }],
    ['a key list that is no template', { ...good, requires: { ...good.requires, keyList: ['m/44\'/60\'/0\'/0/0'] } }],
    ['a format that is no word', { ...good, formats: ['P2WPKH'] }],
    ['a format listed twice', { ...good, formats: ['p2wpkh', 'p2wpkh'] }],
    ['invoices with no asset', { ...good, invoices: { form: 'bolt11', code: 'LN_0_1' } }],
    ['invoices with a field of their own', { ...good, invoices: { form: 'bolt11', code: 'LN_0_1', asset: 'BTC', note: 'x' } }],
    ['a field it does not name', { ...good, extra: true }],
    ['a field of requires it does not name', { ...good, requires: { ...good.requires, chain: 'x' } }]
  ])('refuses %s', (_name, file) => {
    expect(validateCoin(file).ok).toBe(false)
  })
})
