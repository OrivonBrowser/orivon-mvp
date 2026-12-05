import { hex } from '@scure/base'
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { messagePayload } from '../../btc/message-frame.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, type SpendInput } from '../../btc/tests/psbt-fixtures.js'
import { ethPayload } from '../../sign-payloads/eth.js'
import { encodeNostrEvent } from '../../sign-payloads/nostr.js'
import { encodeDepositWithExpiry } from '../../eth/thorchain-calls.js'
import { screenPayload } from '../sign-screening.js'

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
const eth = (payload: Uint8Array, payloadType: string, origin: string | undefined | null = SITE) => screenPayload({ payloadType, payload, origin: origin === null ? undefined : origin })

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

describe('an Ethereum transaction', () => {
  it('rates a value transfer high', () => {
    expect(eth(transaction({ to: SPENDER, value: 10n ** 18n }), 'eth-transaction').risk).toBe('high')
    expect(eth(call(USDC, 'a9059cbb', addressWord(SPENDER), word(5n)), 'eth-transaction').risk).toBe('high')
  })

  it('rates an unlimited approval and a grant over a whole collection severe, and names the address that gains power', () => {
    const unlimited = eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(MAX)), 'eth-transaction')
    expect(unlimited).toMatchObject({ risk: 'severe', power: { chainId: 1, address: SPENDER } })
    expect(unlimited).not.toHaveProperty('contract')
    const forAll = eth(call(NFT, 'a22cb465', addressWord(SPENDER), word(1n)), 'eth-transaction')
    expect(forAll).toMatchObject({ risk: 'severe', contract: { address: NFT }, power: { address: SPENDER } })
  })

  it('rates a limited approval high and a revoke medium', () => {
    expect(eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(5_000_000n)), 'eth-transaction').risk).toBe('high')
    expect(eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(0n)), 'eth-transaction').risk).toBe('medium')
  })

  it('rates a transferFrom at a contract it does not know severe, since it may move an NFT, and one at a known token high', () => {
    expect(eth(call('0x4444444444444444444444444444444444444444', '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(1234n)), 'eth-transaction').risk).toBe('severe')
    expect(eth(call(USDC, '23b872dd', addressWord(OWNER), addressWord(SPENDER), word(5n)), 'eth-transaction').risk).toBe('high')
  })

  it('names the vault of a THORChain deposit as the address that gains power over it, beside the router as the contract', () => {
    const router = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
    const data = encodeDepositWithExpiry(SPENDER, null, 10n ** 18n, '=:BTC.BTC:your wallet:0', 1_893_456_000n)
    const screening = eth(transaction({ to: router, value: 10n ** 18n, data: `0x${hex.encode(data)}` }), 'eth-transaction')
    expect(screening).toMatchObject({ risk: 'high', contract: { chainId: 1, address: router }, power: { chainId: 1, address: SPENDER } })
    expect(screening.call).toBeUndefined()
    expect(eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction').power).toBeUndefined()
  })

  it('rates a call it cannot name and the creation of a contract high, with the contract called as the subject', () => {
    const unknown = eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction')
    expect(unknown).toMatchObject({ risk: 'high', contract: { chainId: 1, address: '0x7777777777777777777777777777777777777777' } })
    expect(unknown.power).toBeUndefined()
    expect(eth(transaction({ to: null, data: `0x${'60'.repeat(40)}` }), 'eth-transaction').risk).toBe('high')
  })

  it('hands over the data of a call no reader claimed, and of no other kind of request', () => {
    const open = eth(call('0x7777777777777777777777777777777777777777', '12345678', word(1n)), 'eth-transaction')
    expect(open.call).toEqual({ data: hexToBytes(`12345678${word(1n)}`), value: 0n })
    const claimed = [
      eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(5n)), 'eth-transaction'),
      eth(call(USDC, 'a9059cbb', addressWord(SPENDER), word(5n)), 'eth-transaction'),
      eth(transaction({ to: SPENDER, value: 1n }), 'eth-transaction'),
      eth(transaction({ to: null, data: `0x${'60'.repeat(40)}` }), 'eth-transaction'),
      eth(message('hello'), 'eth-personal-message')
    ]
    for (const screening of claimed) expect(screening.call).toBeUndefined()
  })

  it('hands over the coin the transaction sends with the data of a call no reader claimed', () => {
    const paid = eth(transaction({ to: '0x7777777777777777777777777777777777777777', data: `0x12345678${word(1n)}`, value: 10n ** 18n }), 'eth-transaction')
    expect(paid.call).toEqual({ data: hexToBytes(`12345678${word(1n)}`), value: 10n ** 18n })
  })

  it('hands over no data when it is too short to hold a selector', () => {
    expect(eth(transaction({ to: SPENDER, data: '0x1234' }), 'eth-transaction').call).toBeUndefined()
  })

  it('names no contract for a plain transfer', () => {
    expect(eth(transaction({ to: SPENDER, value: 1n }), 'eth-transaction').contract).toBeUndefined()
  })
})

describe('the warnings of the browser\'s own reading', () => {
  it('are handed over for every kind of Ethereum request, so the sheet can draw them whatever the Crypto that read it says', () => {
    expect(eth(call(USDC, '095ea7b3', addressWord(SPENDER), word(MAX)), 'eth-transaction').readingWarnings).toEqual([expect.stringContaining('Unlimited approval')])
    expect(eth(typed(permit(USDC, MAX.toString())), 'eth-typed-data').readingWarnings).toEqual([expect.stringContaining('Unlimited approval')])
    const recap = signIn('app.example', undefined, { resources: ['urn:recap:eyJhdHQiOnt9fQ'] })
    expect(eth(message(recap), 'eth-personal-message')).toMatchObject({ warnings: [], readingWarnings: ['It also gives the site permissions to act for you'] })
  })

  it('stay apart from the screening\'s own warnings, which only this layer can write', () => {
    const elsewhere = eth(message(signIn('evil.example', undefined, { uri: 'https://evil.example/' })), 'eth-personal-message')
    expect(elsewhere.warnings).toEqual(['It is written for a different site than the one asking'])
    expect(elsewhere.readingWarnings).toEqual([])
  })

  it('are empty for a request that warns of nothing, and absent for a request the browser cannot read', () => {
    expect(eth(transaction({ to: SPENDER, value: 10n ** 18n }), 'eth-transaction').readingWarnings).toEqual([])
    expect(screenPayload({ payloadType: 'unheard-of', payload: text('x'), origin: SITE })).not.toHaveProperty('readingWarnings')
  })
})

describe('Ethereum typed data', () => {
  it('rates an unlimited permit severe, with the spender as the power and a pinned token not lent to the rating', () => {
    const screening = eth(typed(permit(USDC, MAX.toString())), 'eth-typed-data')
    expect(screening).toMatchObject({ risk: 'severe', power: { chainId: 1, address: SPENDER } })
    expect(screening).not.toHaveProperty('contract')
  })

  it('rates a limited permit high and any other typed data high', () => {
    expect(eth(typed(permit(USDC, '5000000')), 'eth-typed-data')).toMatchObject({ risk: 'high', power: { address: SPENDER } })
    const order = { types: { EIP712Domain: [{ name: 'name', type: 'string' }], Order: [{ name: 'size', type: 'uint256' }] }, primaryType: 'Order', domain: { name: 'Market' }, message: { size: 1 } }
    expect(eth(typed(order), 'eth-typed-data').risk).toBe('high')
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

  it.each([['PermitWitnessTransferFrom', false], ['PermitBatchWitnessTransferFrom', true]] as const)('reads %s as a permit: severe when unlimited, with the spender as the power', (name, batch) => {
    const screening = eth(typed(witnessRequest(name, batch)), 'eth-typed-data')
    expect(screening).toMatchObject({ risk: 'severe', power: { chainId: 1, address: SPENDER } })
  })

  it('names no contract for typed data it cannot read at Permit2 or at a known token, so neither lends its level', () => {
    const authorisation = {
      types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      domain: { chainId: 1, verifyingContract: USDC },
      message: { from: OWNER, to: SPENDER, value: '5', validAfter: 0, validBefore: 1_893_456_000, nonce: `0x${'00'.repeat(32)}` }
    }
    const screening = eth(typed(authorisation), 'eth-typed-data')
    expect(screening.risk).toBe('high')
    expect(screening.contract).toBeUndefined()
    expect(eth(typed({ ...authorisation, domain: { chainId: 1, verifyingContract: PERMIT2 } }), 'eth-typed-data').contract).toBeUndefined()
    expect(eth(typed({ ...authorisation, domain: { chainId: 1, verifyingContract: NFT } }), 'eth-typed-data').contract).toMatchObject({ address: NFT })
  })
})

describe('an Ethereum message', () => {
  it('rates readable text medium and bytes it cannot show high', () => {
    expect(eth(message('hello'), 'eth-personal-message').risk).toBe('medium')
    expect(eth(ethPayload('eth-personal-message', Uint8Array.of(0xff, 0xfe, 0x00, 0x01)), 'eth-personal-message').risk).toBe('high')
  })

  it('rates a sign-in for the asking site medium', () => {
    expect(eth(message(signIn('app.example')), 'eth-personal-message')).toMatchObject({ risk: 'medium', warnings: [] })
    expect(eth(message(signIn('APP.example', 'https')), 'eth-personal-message').risk).toBe('medium')
    expect(eth(message(signIn('localhost:3000', undefined, { uri: 'http://localhost:3000/login' })), 'eth-personal-message', 'http://localhost:3000').risk).toBe('medium')
  })

  it('rates a sign-in written for another site high with a warning, whatever else a request says', () => {
    for (const [domain, origin] of [['evil.example', SITE], ['app.example.evil.example', SITE], ['app.example:8443', SITE], ['app.example', 'https://app.example:8443'], ['xn--pple-43d.example', SITE]] as const) {
      const screening = eth(message(signIn(domain)), 'eth-personal-message', origin)
      expect(screening.risk, `${domain} for ${origin}`).toBe('high')
      expect(screening.warnings).toHaveLength(1)
    }
  })

  it('counts a scheme other than the origin\'s as a mismatch, and a caller with no origin as one too', () => {
    expect(eth(message(signIn('app.example', 'http')), 'eth-personal-message').risk).toBe('high')
    expect(eth(message(signIn('app.example', 'https')), 'eth-personal-message', 'http://app.example').risk).toBe('high')
    expect(eth(message(signIn('app.example')), 'eth-personal-message', null).risk).toBe('high')
    expect(eth(message(signIn('app.example')), 'eth-personal-message', 'ipfs://bafy').risk).toBe('high')
  })

  it('rates a sign-in whose address is on another site than the one it names high, though it is written for the asking site', () => {
    for (const uri of ['https://evil.example/login', 'https://api.app.example/', 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK', 'https://app.example@evil.example/']) {
      const screening = eth(message(signIn('app.example', undefined, { uri })), 'eth-personal-message')
      expect(screening, uri).toMatchObject({ risk: 'high', warnings: [] })
    }
    expect(eth(message(signIn('app.example', undefined, { uri: 'https://app.example/a/b?c=d' })), 'eth-personal-message').risk).toBe('medium')
  })

  it('rates a sign-in whose address is on the asking host in another scheme high, and says so', () => {
    const screening = eth(message(signIn('app.example', undefined, { uri: 'http://app.example/login' })), 'eth-personal-message')
    expect(screening).toMatchObject({ risk: 'high', warnings: ['The address it is for is not on the site asking'] })
    expect(eth(message(signIn('app.example', undefined, { uri: 'http://app.example/login' })), 'eth-personal-message', 'http://app.example').risk).toBe('medium')
  })

  it('rates a sign-in written for another site high with the warning, its address being elsewhere too', () => {
    const screening = eth(message(signIn('evil.example', undefined, { uri: 'https://evil.example/' })), 'eth-personal-message')
    expect(screening).toMatchObject({ risk: 'high', warnings: ['It is written for a different site than the one asking'] })
  })

  it('rates a sign-in too long for a wallet to sign as one the browser cannot read, whether it is written for the asking site or not', () => {
    const statement = 'x'.repeat(65_537)
    expect(eth(message(signIn('app.example', undefined, { statement })), 'eth-personal-message')).toMatchObject({ risk: 'severe', warnings: ['The browser cannot read this request'] })
    expect(eth(message(signIn('evil.example', undefined, { statement })), 'eth-personal-message')).toMatchObject({ risk: 'severe', warnings: ['The browser cannot read this request'] })
  })

  it('rates a sign-in for the asking site with a long statement high, so Sign takes two presses, and a short one medium', () => {
    const clause = ' I also give 0xAbCd1234 full control of this account.'
    expect(eth(message(signIn('app.example', undefined, { statement: 'x'.repeat(500) })), 'eth-personal-message')).toMatchObject({ risk: 'medium', warnings: [] })
    expect(eth(message(signIn('app.example', undefined, { statement: 'x'.repeat(501) })), 'eth-personal-message')).toMatchObject({ risk: 'high', warnings: [] })
    expect(eth(message(signIn('app.example', undefined, { statement: `${'x'.repeat(60_000)}${clause}` })), 'eth-personal-message').risk).toBe('high')
    // A statement padded with characters that draw as blank space is long however little of it can be seen.
    for (const blank of ['\u2800', '\u3164', '\u115f', '\u1160', '\uffa0']) {
      expect(eth(message(signIn('app.example', undefined, { statement: `Sign in.${blank.repeat(20_000)}${clause}` })), 'eth-personal-message').risk, `U+${blank.codePointAt(0)?.toString(16) ?? ''}`).toBe('high')
    }
  })

  it('reads a text that only resembles a sign-in as a message', () => {
    expect(eth(message('app.example wants you to sign in with your Ethereum account:\nnot an address'), 'eth-personal-message').risk).toBe('medium')
  })
})

describe('a payload the browser cannot match to its type', () => {
  it('is severe when the bytes are not what the type says, or the type is unknown, or the bytes are junk', () => {
    expect(eth(message('hi'), 'eth-transaction').risk).toBe('severe')
    expect(eth(transaction({ to: SPENDER, value: 1n }), 'eth-personal-message').risk).toBe('severe')
    expect(eth(Uint8Array.of(1, 2, 3), 'eth-transaction').risk).toBe('severe')
    expect(eth(message('hi'), 'toString').risk).toBe('severe')
    expect(eth(message('hi'), 'unknown-type').risk).toBe('severe')
    expect(eth(new Uint8Array(), 'digest').risk).toBe('severe')
  })
})

describe('a Nostr event', () => {
  const event = (kind: number, tags: string[][] = []): Uint8Array => encodeNostrEvent({ created_at: 1_700_000_000, kind, tags, content: 'x' }) ?? new Uint8Array()
  const nostr = (payload: Uint8Array) => screenPayload({ payloadType: 'nostr-event', payload, origin: SITE })

  it('is low for the routine kinds, medium for the rest and high for what changes who a key is', () => {
    for (const kind of [1, 6, 7]) expect(nostr(event(kind)).risk, String(kind)).toBe('low')
    for (const kind of [4, 14, 9735]) expect(nostr(event(kind)).risk, String(kind)).toBe('medium')
    for (const kind of [0, 3, 5, 10_002, 22_242]) expect(nostr(event(kind)).risk, String(kind)).toBe('high')
  })

  it('is high for a delegation on a routine kind', () => {
    expect(nostr(event(1, [['delegation', 'a'.repeat(64), 'kind=1', 'b'.repeat(128)]])).risk).toBe('high')
  })

  it('is severe for bytes that are not an event', () => {
    expect(nostr(text('{"kind":1}')).risk).toBe('severe')
  })

  describe('the warnings of the browser\'s own reading', () => {
    const DELEGATION = ['delegation', 'a'.repeat(64), 'kind=1', 'b'.repeat(128)]

    it('say what a delegation and each kind of login let another do, as fixed sentences with no full stop', () => {
      expect(nostr(event(1, [DELEGATION]))).toMatchObject({ warnings: [], readingWarnings: ['It lets another key sign for this key'] })
      expect(nostr(event(22_242, [['relay', 'wss://relay.example/']])).readingWarnings).toEqual(['It proves to a relay that this key is yours'])
      expect(nostr(event(27_235, [['u', 'https://api.example/x'], ['method', 'GET']])).readingWarnings).toEqual(['It lets whoever receives it act as this key for the web request named next'])
      expect(nostr(event(22_242, [['relay', 'wss://relay.example/'], DELEGATION])).readingWarnings).toEqual(['It proves to a relay that this key is yours', 'It lets another key sign for this key'])
    })

    it('hold none of the page\'s words: a login\'s address stays a row of the reading', () => {
      const login = nostr(event(27_235, [['u', 'https://api.example/secret-path'], ['method', 'POST']]))
      expect(JSON.stringify(login.readingWarnings)).not.toMatch(/api\.example|secret-path|POST/)
    })

    it('are empty for an event that warns of nothing, and absent for bytes that are not an event', () => {
      expect(nostr(event(1)).readingWarnings).toEqual([])
      expect(nostr(event(0)).readingWarnings).toEqual([])
      expect(nostr(text('{"kind":1}'))).not.toHaveProperty('readingWarnings')
    })
  })
})

describe('a Bitcoin request', () => {
  const stranger = ownScript(BIP84(1000), 'p2wpkh')
  const change = ownScript(BIP84(0, 1), 'p2wpkh')
  const spend = (amount: bigint, extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT, ...extra })
  const owns = { owns: (script: Uint8Array) => hex.encode(script) === hex.encode(change) }
  const psbt = (inputs: SpendInput[], outputs: Array<{ script: Uint8Array, amount: bigint }>): Uint8Array => buildPsbt(inputs, outputs).bytes
  const btc = (payload: Uint8Array, payloadType = 'btc-psbt') => screenPayload({ payloadType, payload, origin: SITE, btc: owns })

  it('rates a payment high and a spend between the person\'s own addresses high too, as the decoder does', () => {
    expect(btc(psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }, { script: change, amount: 699_000n }])).risk).toBe('high')
  })

  it('rates a transaction whose input amount is not proven severe', () => {
    expect(btc(psbt([spend(1_000_000n, { proof: false })], [{ script: stranger, amount: 300_000n }, { script: change, amount: 699_000n }])).risk).toBe('severe')
  })

  it('rates a message proof medium', () => {
    const frame = messagePayload(ownAddress(BIP84(0), 'p2wpkh'), text('prove it'))
    expect(btc(frame, 'btc-bip322').risk).toBe('medium')
    expect(btc(frame, 'btc-bip137').risk).toBe('medium')
  })

  describe('the warnings of the browser\'s own reading', () => {
    const noteOutput = (text: string): Uint8Array => Uint8Array.from([0x6a, text.length, ...new TextEncoder().encode(text)])

    it('are the decoder\'s lines, as their words, apart from the screening\'s own warnings', () => {
      const burn = btc(psbt([spend(1_000_000n)], [{ script: stranger, amount: 898_000n }, { script: noteOutput('burn'), amount: 100_000n }]))
      expect(burn).toMatchObject({ warnings: [], readingWarnings: ['0.001 BTC is destroyed by a data output'] })
      const expensive = btc(psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }]))
      expect(expensive).toMatchObject({ warnings: [], readingWarnings: ['the fee is very high'] })
    })

    it('name inputs that contradict themselves, and say a fee that two of the decoder\'s lines flag only once', () => {
      const contradicting = psbt([spend(1_000_000n, { txid: 'ab'.repeat(32) })], [{ script: stranger, amount: 900_000n }])
      expect(btc(contradicting).readingWarnings).toEqual(['the inputs contradict themselves, so nothing here can be trusted'])
      const toTheFee = psbt([spend(1_000_000n)], [{ script: noteOutput('hi'), amount: 0n }])
      expect(btc(toTheFee).readingWarnings).toEqual(['the fee is very high'])
    })

    it('are empty for a payment that warns of nothing, for a swap refund of such a PSBT and for a message', () => {
      const plain = psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }, { script: change, amount: 699_000n }])
      expect(btc(plain).readingWarnings).toEqual([])
      expect(btc(plain, 'btc-swap-refund').readingWarnings).toEqual([])
      expect(btc(messagePayload(ownAddress(BIP84(0), 'p2wpkh'), text('prove it')), 'btc-bip322').readingWarnings).toEqual([])
    })

    it('are the same whatever the wallet knows of the outputs, and are absent from a request the browser cannot read', () => {
      const expensive = psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }])
      expect(screenPayload({ payloadType: 'btc-psbt', payload: expensive, origin: SITE }).readingWarnings).toEqual(['the fee is very high'])
      expect(btc(messagePayload(ownAddress(BIP84(0), 'p2wpkh'), text('prove it')), 'btc-psbt')).not.toHaveProperty('readingWarnings')
    })
  })

  it('does not rate a message as a transaction or a transaction as a message', () => {
    const frame = messagePayload(ownAddress(BIP84(0), 'p2wpkh'), text('prove it'))
    expect(btc(frame, 'btc-psbt').risk).toBe('severe')
    expect(btc(psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }]), 'btc-bip322').risk).toBe('severe')
    expect(btc(psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }]), 'btc-bip137').risk).toBe('severe')
  })
})
