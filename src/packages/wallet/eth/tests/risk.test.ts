import { readEthPayload } from '../../../coin-lib/eth/eth-decoder.js'
// The cases of how a signature of ETH_0_1 is rated, run on the Crypto as the browser calls it: `read` with the asking site in `about`. A request the Crypto cannot read is refused,
// which the browser draws as one it cannot read at Severe.
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../../coin-lib/sign-payloads/eth.js'
import { encodeDepositWithExpiry } from '../../../coin-lib/eth/thorchain-calls.js'
import { hex } from '@scure/base'
import { screened } from './read-support.js'

const SITE = 'https://app.example'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const SPENDER = '0x1111111111111111111111111111111111111111'
const OWNER = '0x2222222222222222222222222222222222222222'
const NFT = '0x5555555555555555555555555555555555555555'
const MAX = (1n << 256n) - 1n
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const word = (value: bigint): string => value.toString(16).padStart(64, '0')
const addressWord = (address: string): string => address.slice(2).toLowerCase().padStart(64, '0')

const base = { type: 'eip1559', chainId: 1, nonce: 9, gas: 100_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const
const transaction = (fields: { to?: `0x${string}` | null, data?: `0x${string}`, value?: bigint }): Uint8Array =>
  ethPayload('eth-transaction', hexToBytes(serializeTransaction({ ...base, ...fields } as TransactionSerializable).slice(2)))
const call = (to: `0x${string}`, selector: string, ...words: string[]): Uint8Array => transaction({ to, data: `0x${selector}${words.join('')}` })
const message = (value: string): Uint8Array => ethPayload('eth-personal-message', text(value))
const typed = (request: unknown): Uint8Array => ethPayload('eth-typed-data', text(JSON.stringify(request)))

const permit = (verifyingContract: string, value: string) => ({
  types: {
    EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
    Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }]
  },
  primaryType: 'Permit',
  domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract },
  message: { owner: OWNER, spender: SPENDER, value, nonce: 0, deadline: 1_893_456_000 }
})

const signIn = (domain: string, scheme?: string, extra: { uri?: string, statement?: string, resources?: readonly string[] } = {}): string => [
  `${scheme === undefined ? '' : `${scheme}://`}${domain} wants you to sign in with your Ethereum account:`,
  '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826', '', extra.statement ?? 'Sign in.', '', `URI: ${extra.uri ?? `${scheme ?? 'https'}://${domain}/login`}`, 'Version: 1', 'Chain ID: 1', 'Nonce: abcd1234efgh', 'Issued At: 2030-01-01T00:00:00.000Z',
  ...(extra.resources === undefined ? [] : ['Resources:', ...extra.resources.map((resource) => `- ${resource}`)])
].join('\n')

const idOf = (address: string): string => `caip10:eip155:1:${address.toLowerCase()}`
const eth = async (payload: Uint8Array, payloadType: string, origin: string | undefined | null = SITE) => await screened(payload, payloadType, origin === null ? undefined : origin)

describe('an Ethereum transaction', () => {
  it('rates a value transfer high', async () => {
    expect((await eth(transaction({ to: SPENDER, value: 10n ** 18n }), 'eth-transaction')).risk).toBe('high')
    expect((await eth(call(USDC, 'a9059cbb', addressWord(SPENDER), word(5n)), 'eth-transaction')).risk).toBe('high')
  })

  it('rates an unlimited approval and a grant over a whole collection severe, and names the address that gains power', async () => {
    const unlimited = await eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(MAX)), 'eth-transaction')
    expect(unlimited).toMatchObject({ risk: 'severe', power: idOf(SPENDER) })
    expect(unlimited).not.toHaveProperty('contract')
    const forAll = await eth(call(NFT, 'a22cb465', addressWord(SPENDER), word(1n)), 'eth-transaction')
    expect(forAll).toMatchObject({ risk: 'severe', contract: idOf(NFT), power: idOf(SPENDER) })
  })

  it('rates a limited approval high and a revoke medium', async () => {
    expect((await eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(5_000_000n)), 'eth-transaction')).risk).toBe('high')
    expect((await eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(0n)), 'eth-transaction')).risk).toBe('medium')
  })

  it('rates a call that also sends coin no lower than the transfer of it', async () => {
    const revoke = `0x095ea7b3${addressWord(SPENDER)}${word(0n)}` as const
    expect((await eth(transaction({ to: USDC, data: revoke, value: 10n ** 18n }), 'eth-transaction')).risk).toBe('high')
  })

  it('rates a transferFrom at a contract it does not know severe, since it may move an NFT, and one at a known token high', async () => {
    expect((await eth(call('0x4444444444444444444444444444444444444444', '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(1234n)), 'eth-transaction')).risk).toBe('severe')
    expect((await eth(call(USDC, '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(5n)), 'eth-transaction')).risk).toBe('high')
  })

  it('names the vault of a THORChain deposit as the address that gains power over it, beside the router as the contract', async () => {
    const router = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
    const data = encodeDepositWithExpiry(SPENDER, null, 10n ** 18n, '=:BTC.BTC:your wallet:0', 1_893_456_000n)
    const screening = await eth(transaction({ to: router, value: 10n ** 18n, data: `0x${hex.encode(data)}` }), 'eth-transaction')
    expect(screening).toMatchObject({ risk: 'high', contract: idOf(router), power: idOf(SPENDER) })
    expect(screening.more).toBeUndefined()
    expect((await eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction')).power).toBeUndefined()
  })

  it('rates a call it cannot name and the creation of a contract high, with the contract called as the subject', async () => {
    const unknown = await eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction')
    expect(unknown).toMatchObject({ risk: 'high', contract: idOf('0x7777777777777777777777777777777777777777') })
    expect(unknown.power).toBeUndefined()
    expect((await eth(transaction({ to: null, data: `0x${'60'.repeat(40)}` }), 'eth-transaction')).risk).toBe('high')
  })

  it('asks to hear more of a call no reader claimed, and of no other kind of request', async () => {
    const open = await eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction')
    expect(open.more).toBe(true)
    const claimed = [
      await eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(5n)), 'eth-transaction'),
      await eth(call(USDC, 'a9059cbb', addressWord(SPENDER), word(5n)), 'eth-transaction'),
      await eth(transaction({ to: SPENDER, value: 1n }), 'eth-transaction'),
      await eth(transaction({ to: null, data: `0x${'60'.repeat(40)}` }), 'eth-transaction'),
      await eth(message('hello'), 'eth-personal-message')
    ]
    for (const screening of claimed) expect(screening.more).toBeUndefined()
  })

  it('asks to hear more of a call no reader claimed that sends coin with it', async () => {
    const paid = await eth(transaction({ to: '0x7777777777777777777777777777777777777777', data: `0x12345678${word(1n)}`, value: 10n ** 18n }), 'eth-transaction')
    expect(paid.more).toBe(true)
  })

  it('asks nothing of data too short to hold a selector', async () => {
    expect(await (await eth(transaction({ to: SPENDER, data: '0x1234' }), 'eth-transaction')).more).toBeUndefined()
  })

  it('names no contract for a plain transfer', async () => {
    expect((await eth(transaction({ to: SPENDER, value: 1n }), 'eth-transaction')).contract).toBeUndefined()
  })
})

describe('the warnings of the reading', () => {
  it('are drawn as cautions for every kind of Ethereum request', async () => {
    expect((await eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(MAX)), 'eth-transaction')).cautions.join(' ')).toContain('Unlimited approval')
    expect((await eth(typed(permit(USDC, MAX.toString())), 'eth-typed-data')).cautions.join(' ')).toContain('Unlimited approval')
    const recap = signIn('app.example', undefined, { resources: ['urn:recap:eyJhdHQiOnt9fQ'] })
    expect(await eth(message(recap), 'eth-personal-message')).toMatchObject({ warnings: [], cautions: ['It also gives the site permissions to act for you'] })
  })

  it('stay apart from the dangers the asking site makes worth saying', async () => {
    const elsewhere = await eth(message(signIn('evil.example', undefined, { uri: 'https://evil.example/' })), 'eth-personal-message')
    expect(elsewhere.warnings).toEqual(['It is written for a different site than the one asking'])
    expect(elsewhere.cautions).toEqual([])
  })

  it('are empty for a request that warns of nothing, and a request that cannot be read is refused', async () => {
    expect((await eth(transaction({ to: SPENDER, value: 10n ** 18n }), 'eth-transaction')).cautions).toEqual([])
    expect(await eth(text('x'), 'unheard-of')).toMatchObject({ ok: false })
  })
})

describe('Ethereum typed data', () => {
  it('rates an unlimited permit severe, with the spender as the power and a pinned token not lent to the rating', async () => {
    const screening = await eth(typed(permit(USDC, MAX.toString())), 'eth-typed-data')
    expect(screening).toMatchObject({ risk: 'severe', power: idOf(SPENDER) })
    expect(screening).not.toHaveProperty('contract')
  })

  it('rates a limited permit high and any other typed data high', async () => {
    expect(await eth(typed(permit(USDC, '5000000')), 'eth-typed-data')).toMatchObject({ risk: 'high', power: idOf(SPENDER) })
    const order = { types: { EIP712Domain: [{ name: 'name', type: 'string' }], Order: [{ name: 'size', type: 'uint256' }] }, primaryType: 'Order', domain: { name: 'Market' }, message: { size: 1 } }
    expect((await eth(typed(order), 'eth-typed-data')).risk).toBe('high')
  })
})

describe('Permit2 transfers that carry a witness, and a token\'s own authorisation', () => {
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'
  const witnessRequest = (primaryType: string, batch: boolean) => ({
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }],
      TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
      Witness: [{ name: 'note', type: 'string' }],
      [primaryType]: [{ name: 'permitted', type: batch ? 'TokenPermissions[]' : 'TokenPermissions' }, { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }, { name: 'witness', type: 'Witness' }]
    },
    primaryType,
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    message: { permitted: batch ? [{ token: USDC, amount: MAX.toString() }] : { token: USDC, amount: MAX.toString() }, spender: SPENDER, nonce: 0, deadline: 1_893_456_000, witness: { note: 'x' } }
  })

  it.each([['PermitWitnessTransferFrom', false], ['PermitBatchWitnessTransferFrom', true]] as const)('reads %s as a permit: severe when unlimited, with the spender as the power', async (name, batch) => {
    const screening = await eth(typed(witnessRequest(name, batch)), 'eth-typed-data')
    expect(screening).toMatchObject({ risk: 'severe', power: idOf(SPENDER) })
  })

  it('does not read a transfer permit of zero as ending an allowance, and keeps the spender rated high', async () => {
    const request = witnessRequest('PermitWitnessTransferFrom', false)
    const zero = typed({ ...request, message: { ...request.message, permitted: { token: USDC, amount: '0' } } })
    expect(readEthPayload(zero)).toMatchObject({ kind: 'permit', headline: expect.stringMatching(/^Let .* spend up to 0 USDC$/) })
    expect(await eth(zero, 'eth-typed-data')).toMatchObject({ risk: 'high', power: idOf(SPENDER) })
  })

  it('names no contract for typed data it cannot read at Permit2 or at a known token, so neither lends its level', async () => {
    const authorisation = {
      types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      domain: { chainId: 1, verifyingContract: USDC },
      message: { from: OWNER, to: SPENDER, value: '5', validAfter: 0, validBefore: 1_893_456_000, nonce: `0x${'00'.repeat(32)}` }
    }
    const screening = await eth(typed(authorisation), 'eth-typed-data')
    expect(screening.risk).toBe('high')
    expect(screening.contract).toBeUndefined()
    expect((await eth(typed({ ...authorisation, domain: { chainId: 1, verifyingContract: PERMIT2 } }), 'eth-typed-data')).contract).toBeUndefined()
    expect((await eth(typed({ ...authorisation, domain: { chainId: 1, verifyingContract: NFT } }), 'eth-typed-data')).contract).toBe(idOf(NFT))
  })
})

describe('an Ethereum message', () => {
  it('rates readable text medium and bytes it cannot show high', async () => {
    expect((await eth(message('hello'), 'eth-personal-message')).risk).toBe('medium')
    expect((await eth(ethPayload('eth-personal-message', Uint8Array.of(0xff, 0xfe, 0x00, 0x01)), 'eth-personal-message')).risk).toBe('high')
  })

  it('rates a sign-in for the asking site medium', async () => {
    expect(await eth(message(signIn('app.example')), 'eth-personal-message')).toMatchObject({ risk: 'medium', warnings: [] })
    expect((await eth(message(signIn('APP.example', 'https')), 'eth-personal-message')).risk).toBe('medium')
    expect((await eth(message(signIn('localhost:3000', undefined, { uri: 'http://localhost:3000/login' })), 'eth-personal-message', 'http://localhost:3000')).risk).toBe('medium')
  })

  it('rates a sign-in written for another site high with a warning, whatever else a request says', async () => {
    for (const [domain, origin] of [['evil.example', SITE], ['app.example.evil.example', SITE], ['app.example:8443', SITE], ['app.example', 'https://app.example:8443'], ['xn--pple-43d.example', SITE]] as const) {
      const screening = await eth(message(signIn(domain)), 'eth-personal-message', origin)
      expect(screening.risk, `${domain} for ${origin}`).toBe('high')
      expect(screening.warnings).toHaveLength(1)
    }
  })

  it('counts a scheme other than the origin\'s as a mismatch, and a caller with no origin as one too', async () => {
    expect((await eth(message(signIn('app.example', 'http')), 'eth-personal-message')).risk).toBe('high')
    expect((await eth(message(signIn('app.example', 'https')), 'eth-personal-message', 'http://app.example')).risk).toBe('high')
    expect((await eth(message(signIn('app.example')), 'eth-personal-message', null)).risk).toBe('high')
    expect((await eth(message(signIn('app.example')), 'eth-personal-message', 'ipfs://bafy')).risk).toBe('high')
  })

  it('rates a sign-in whose address is on another site than the one it names high, though it is written for the asking site', async () => {
    for (const uri of ['https://evil.example/login', 'https://api.app.example/', 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK', 'https://app.example@evil.example/']) {
      const screening = await eth(message(signIn('app.example', undefined, { uri })), 'eth-personal-message')
      expect(screening, uri).toMatchObject({ risk: 'high', warnings: [] })
    }
    expect((await eth(message(signIn('app.example', undefined, { uri: 'https://app.example/a/b?c=d' })), 'eth-personal-message')).risk).toBe('medium')
  })

  it('rates a sign-in whose address is on the asking host in another scheme high, and says so', async () => {
    const screening = await eth(message(signIn('app.example', undefined, { uri: 'http://app.example/login' })), 'eth-personal-message')
    expect(screening).toMatchObject({ risk: 'high', warnings: ['The address it is for is not on the site asking'] })
    expect((await eth(message(signIn('app.example', undefined, { uri: 'http://app.example/login' })), 'eth-personal-message', 'http://app.example')).risk).toBe('medium')
  })

  it('rates a sign-in written for another site high with the warning, its address being elsewhere too', async () => {
    const screening = await eth(message(signIn('evil.example', undefined, { uri: 'https://evil.example/' })), 'eth-personal-message')
    expect(screening).toMatchObject({ risk: 'high', warnings: ['It is written for a different site than the one asking'] })
  })

  it('refuses a sign-in too long for a wallet to sign, whether it is written for the asking site or not, so the browser draws it at Severe', async () => {
    const statement = 'x'.repeat(65_537)
    expect(await eth(message(signIn('app.example', undefined, { statement })), 'eth-personal-message')).toMatchObject({ ok: false })
    expect(await eth(message(signIn('evil.example', undefined, { statement })), 'eth-personal-message')).toMatchObject({ ok: false })
  })

  it('rates a sign-in for the asking site with a long statement high, so Sign takes two presses, and a short one medium', async () => {
    const clause = ' I also give 0xAbCd1234 full control of this account.'
    expect(await eth(message(signIn('app.example', undefined, { statement: 'x'.repeat(500) })), 'eth-personal-message')).toMatchObject({ risk: 'medium', warnings: [] })
    expect(await eth(message(signIn('app.example', undefined, { statement: 'x'.repeat(501) })), 'eth-personal-message')).toMatchObject({ risk: 'high', warnings: [] })
    expect((await eth(message(signIn('app.example', undefined, { statement: `${'x'.repeat(60_000)}${clause}` })), 'eth-personal-message')).risk).toBe('high')
    // A statement padded with characters that draw as blank space is long however little of it can be seen.
    for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0']) {
      expect((await eth(message(signIn('app.example', undefined, { statement: `Sign in.${blank.repeat(20_000)}${clause}` })), 'eth-personal-message')).risk, `U+${blank.codePointAt(0)?.toString(16) ?? ''}`).toBe('high')
    }
  })

  it('asks High for a text that opens as a sign-in and is not one, and leaves a mention of signing in as a message', async () => {
    expect((await eth(message('app.example wants you to sign in with your Ethereum account:\nnot an address'), 'eth-personal-message')).risk).toBe('high')
    expect((await eth(message('Note: the shop wants you to read this.'), 'eth-personal-message')).risk).toBe('medium')
  })
})

describe('a payload the Crypto cannot match to its type', () => {
  it('is refused when the bytes are not what the type says, or the type is unknown, or the bytes are junk', async () => {
    for (const [payload, type] of [[message('hi'), 'eth-transaction'], [transaction({ to: SPENDER, value: 1n }), 'eth-personal-message'], [Uint8Array.of(1, 2, 3), 'eth-transaction'], [message('hi'), 'toString'], [message('hi'), 'unknown-type'], [new Uint8Array(), 'digest']] as const) {
      expect(await eth(payload, type), type).toMatchObject({ ok: false })
    }
  })
})
