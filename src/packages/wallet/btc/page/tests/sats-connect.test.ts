import { describe, expect, it } from 'vitest'
import { addressObjects, balanceResult, connectionResult, errorOfOrivon, infoResult, networkResult, planRequest, SatsRpcError, SERVED_METHODS, sameNetwork } from '../sats-connect.js'
import type { BitcoinPlan, GivenAddress } from '../sats-connect.js'

const PAYMENT: GivenAddress = { purpose: 'payment', address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu', publicKey: `02${'ab'.repeat(32)}`, addressType: 'p2wpkh' }
const ORDINALS: GivenAddress = { purpose: 'ordinals', address: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr', publicKey: 'cd'.repeat(32), addressType: 'p2tr' }

function refusal (method: string, params?: unknown): SatsRpcError {
  try {
    planRequest({ method, ...(params === undefined ? {} : { params }) })
  } catch (error) {
    expect(error).toBeInstanceOf(SatsRpcError)
    return error as SatsRpcError
  }
  throw new Error(`${method} was planned`)
}

const plan = (method: string, params?: unknown): BitcoinPlan => planRequest({ method, ...(params === undefined ? {} : { params }) })

describe('the methods that read or end a connection', () => {
  it('plans getInfo, getBalance and wallet_disconnect with no parameters, and refuses parameters they do not take', () => {
    expect(plan('getInfo')).toEqual({ kind: 'info' })
    expect(plan('getBalance')).toEqual({ kind: 'balance' })
    expect(plan('wallet_disconnect')).toEqual({ kind: 'disconnect' })
    expect(plan('getInfo', {})).toEqual({ kind: 'info' })
    expect(refusal('getBalance', { all: true }).code).toBe(-32602)
  })

  it('answers getInfo with the name Orivon, a version a library reads and the methods it serves', () => {
    const info = infoResult()
    expect(info).toMatchObject({ name: 'Orivon', platform: 'web', supports: ['wbip004'] })
    expect(info['version']).toMatch(/^\d+\.\d+\.\d+$/)
    expect(info['methods']).toEqual([...SERVED_METHODS])
    expect(SERVED_METHODS).not.toContain('runes_getBalance')
  })
})

describe('connecting', () => {
  it('plans getAddresses and getAccounts for the purposes this wallet serves, and leaves the others out of the answer', () => {
    expect(plan('getAddresses', { purposes: ['payment', 'ordinals'] })).toEqual({ kind: 'connect', answer: 'addresses', purposes: ['payment', 'ordinals'], network: undefined })
    expect(plan('getAccounts', { purposes: ['ordinals', 'payment', 'payment'] })).toEqual({ kind: 'connect', answer: 'accounts', purposes: ['ordinals', 'payment'], network: undefined })
    expect(plan('getAddresses', { purposes: ['payment', 'stacks', 'spark'], message: 'hello' })).toMatchObject({ purposes: ['payment'] })
  })

  it('refuses purposes that name nothing the wallet serves, or a purpose that does not exist', () => {
    expect(refusal('getAddresses', { purposes: ['stacks'] }).code).toBe(-32602)
    expect(refusal('getAddresses', { purposes: [] }).code).toBe(-32602)
    expect(refusal('getAddresses', { purposes: ['payment', 'savings'] }).code).toBe(-32602)
    expect(refusal('getAddresses').code).toBe(-32602)
    expect(refusal('getAccounts', ['payment']).code).toBe(-32602)
  })

  it('plans wallet_connect with payment and ordinals unless the page names others, and reads the network it names', () => {
    expect(plan('wallet_connect')).toEqual({ kind: 'connect', answer: 'connection', purposes: ['payment', 'ordinals'], network: undefined })
    expect(plan('wallet_connect', { addresses: ['payment'], network: 'Mainnet', message: 'Sign in' })).toEqual({ kind: 'connect', answer: 'connection', purposes: ['payment'], network: 'Mainnet' })
    expect(refusal('wallet_connect', { network: 'Dogecoin' }).code).toBe(-32602)
    expect(refusal('wallet_connect', { addresses: ['stacks'] }).code).toBe(-32602)
  })

  it('compares the network a page names with the wallet\'s by name, and treats Signet and Testnet4 as other chains', () => {
    expect(sameNetwork(undefined, 'mainnet')).toBe(true)
    expect(sameNetwork('Mainnet', 'mainnet')).toBe(true)
    expect(sameNetwork('Testnet', 'mainnet')).toBe(false)
    expect(sameNetwork('Testnet', 'testnet')).toBe(true)
    expect(sameNetwork('Signet', 'testnet')).toBe(false)
    expect(sameNetwork('Testnet4', 'testnet')).toBe(false)
  })

  it('shapes the address objects, the connection and the network as the library reads them', () => {
    expect(addressObjects([PAYMENT, ORDINALS], ['ordinals', 'payment'])).toEqual([
      { address: ORDINALS.address, publicKey: ORDINALS.publicKey, purpose: 'ordinals', addressType: 'p2tr', walletType: 'software' },
      { address: PAYMENT.address, publicKey: PAYMENT.publicKey, purpose: 'payment', addressType: 'p2wpkh', walletType: 'software' }
    ])
    expect(addressObjects([PAYMENT], ['ordinals'])).toEqual([])
    expect(connectionResult([PAYMENT, ORDINALS], ['payment'], 'mainnet')).toMatchObject({ id: PAYMENT.address, walletType: 'software', network: { bitcoin: { name: 'Mainnet' } } })
    expect(networkResult('testnet')).toMatchObject({ bitcoin: { name: 'Testnet' } })
  })

  it('answers a balance as decimal strings', () => {
    expect(balanceResult(12_345, 777)).toEqual({ confirmed: '12345', unconfirmed: '777', total: '13122' })
  })
})

describe('signMessage', () => {
  it('plans a BIP-322 signature, with the protocol named or left out, and refuses ECDSA', () => {
    expect(plan('signMessage', { address: PAYMENT.address, message: 'hi' })).toEqual({ kind: 'sign-message', address: PAYMENT.address, message: 'hi' })
    expect(plan('signMessage', { address: PAYMENT.address, message: 'hi', protocol: 'BIP322' })).toMatchObject({ kind: 'sign-message' })
    expect(refusal('signMessage', { address: PAYMENT.address, message: 'hi', protocol: 'ECDSA' }).code).toBe(-32602)
  })

  it('refuses a missing address, a message that is not text or is too long, and a missing object', () => {
    expect(refusal('signMessage', { message: 'hi' }).code).toBe(-32602)
    expect(refusal('signMessage', { address: PAYMENT.address, message: 5 }).code).toBe(-32602)
    expect(refusal('signMessage', { address: PAYMENT.address, message: 'a'.repeat(65_537) }).code).toBe(-32602)
    expect(refusal('signMessage').code).toBe(-32602)
  })
})

describe('signPsbt', () => {
  const psbt = Buffer.from('psbt\xff-not-checked-here').toString('base64')

  it('plans the PSBT text as sent, the inputs by address and the broadcast flag', () => {
    expect(plan('signPsbt', { psbt, signInputs: { [PAYMENT.address]: [0, 2, 2] }, broadcast: true })).toEqual({ kind: 'sign-psbt', psbt, signInputs: new Map([[PAYMENT.address, [0, 2]]]), broadcast: true })
    expect(plan('signPsbt', { psbt })).toEqual({ kind: 'sign-psbt', psbt, signInputs: undefined, broadcast: false })
  })

  it('refuses a PSBT that is not base64 or is too large, and inputs it cannot read', () => {
    for (const bad of ['', 'not base64!', 'abc', 'a'.repeat(349_532), 5, undefined]) expect(refusal('signPsbt', { psbt: bad }).code, String(bad).slice(0, 12)).toBe(-32602)
    for (const signInputs of [[], {}, { x: [] }, { x: [-1] }, { x: [1.5] }, { x: ['0'] }, { x: [100] }, 'x']) expect(refusal('signPsbt', { psbt, signInputs }).code, JSON.stringify(signInputs)).toBe(-32602)
    expect(refusal('signPsbt', { psbt, broadcast: 'yes' }).code).toBe(-32602)
    expect(refusal('signPsbt', { psbt, signInputs: Object.fromEntries(Array.from({ length: 9 }, (_, at) => [`a${String(at)}`, [0]])) }).code).toBe(-32602)
  })
})

describe('sendTransfer', () => {
  it('plans each recipient as an address and a whole number of satoshis', () => {
    expect(plan('sendTransfer', { recipients: [{ address: PAYMENT.address, amount: 1000 }, { address: ORDINALS.address, amount: 546 }] })).toEqual({
      kind: 'send-transfer', recipients: [{ address: PAYMENT.address, amountSats: 1000 }, { address: ORDINALS.address, amountSats: 546 }]
    })
  })

  it('refuses no recipients, too many, a fraction, a zero, a string amount and a missing address', () => {
    for (const recipients of [[], undefined, 'x', [{ address: PAYMENT.address, amount: 0.5 }], [{ address: PAYMENT.address, amount: 0 }], [{ address: PAYMENT.address, amount: '5' }], [{ amount: 5 }], [5], Array.from({ length: 100 }, () => ({ address: PAYMENT.address, amount: 1 }))]) {
      expect(refusal('sendTransfer', { recipients }).code, JSON.stringify(recipients)?.slice(0, 40)).toBe(-32602)
    }
  })
})

describe('what is not served', () => {
  it('answers -32601 Method not supported to runes, ordinals, stacks and every other wallet method', () => {
    for (const method of ['runes_getBalance', 'runes_transfer', 'ord_getInscriptions', 'ord_sendInscriptions', 'stx_getAddresses', 'stx_signMessage', 'wallet_requestPermissions', 'wallet_getAccount', 'wallet_addNetwork', 'signMultipleTransactions', 'createInscription', 'eth_accounts', '']) {
      const error = refusal(method)
      expect(error.code, method).toBe(-32601)
      expect(error.message).toBe('Method not supported')
    }
  })
})

describe('the errors a library reads', () => {
  it('reads a decline, a grant taken away and a closed call as the standard\'s user rejection', () => {
    for (const code of ['denied', 'closed', 'revoked']) expect(errorOfOrivon(code).code).toBe(-32000)
    expect(errorOfOrivon('invalid').code).toBe(-32602)
    expect(errorOfOrivon('unavailable').code).toBe(-32603)
    expect(errorOfOrivon('anything else').code).toBe(-32603)
  })
})
