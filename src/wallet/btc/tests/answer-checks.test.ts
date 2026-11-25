import { hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../account.js'
import { BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND, signBtcPayload } from '../../sign-payloads/btc.js'
import { messageAnswer, psbtAnswer, refundAnswer } from '../answer-checks.js'
import { signSimple } from '../bip322.js'
import { swapRefundPath } from '../btc-address-lists.js'
import { createBtcCrypto } from '../btc-crypto.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../btc-paths.js'
import { messagePayload } from '../message-frame.js'
import type { ReadKey } from '../own-scripts.js'
import { checkPsbtAnswer } from '../psbt-answer.js'
import { readPsbt } from '../psbt-inspect.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../swap-refund.js'
import { OWNED, OWNED_TAPROOT, digestV0, ecdsaOver, edited, honest, keyAt, pubAt, signer, withPartial } from './answer-fixtures.js'
import { BIP84, BIP86, buildPsbt, ownAddress, ownScript, publicKeyAt } from './psbt-fixtures.js'
import { swapFixture } from './swap-fixtures.js'

/** The keys of the Account as the wallet's pinned reader gives them: the published test phrase's. */
const readKey: ReadKey = async (_scheme, path) => publicKeyAt(path)

const destination = ownScript(BIP84(30), 'p2wpkh')
const pays = [{ script: destination, amount: 90_000n }]
const spend = (index = 0, over: Record<string, unknown> = {}) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh' as const, ...over })
const taproot = (index = 0) => ({ script: ownScript(BIP86(index), 'p2tr'), amount: 100_000n, path: BIP86(index), kind: 'p2tr' as const })
/** An input of somebody else's: no key of the person's, no origin. */
const foreign = () => ({ script: ownScript(BIP84(500), 'p2wpkh'), amount: 50_000n, proof: true })

const asked = (payload: Uint8Array, path = BIP84(0), over: Partial<SignRequest> = {}): Pick<SignRequest, 'scheme' | 'path' | 'payload' | 'ownIndexes'> => ({
  scheme: path.startsWith('m/86') ? SCHNORR_SCHEME : ECDSA_SCHEME, path, payload, ...over
})

describe('the check of a PSBT answer', () => {
  it('gives back the PSBT it was asked to sign with the checked signatures in it, the one the Crypto\'s own check makes', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    const checked = await psbtAnswer(asked(sent), readKey, answer)
    const expected = checkPsbtAnswer(sent, OWNED, answer)
    if (checked === null || !expected.ok) throw new Error('refused')
    expect(hex.encode(checked)).toBe(hex.encode(expected.psbt))
  })

  it('does the same for a Taproot key-path spend', async () => {
    const sent = buildPsbt([taproot(0)], pays).bytes
    const answer = honest(sent, BIP86(0))
    const checked = await psbtAnswer(asked(sent, BIP86(0)), readKey, answer)
    const expected = checkPsbtAnswer(sent, OWNED_TAPROOT, answer)
    expect(checked !== null && expected.ok && hex.encode(checked) === hex.encode(expected.psbt)).toBe(true)
  })

  it('gives back a PSBT that the Crypto\'s own check accepts again, with the transaction the signer made', async () => {
    const sent = buildPsbt([spend(0), spend(0, { path: BIP84(0, 1), script: ownScript(BIP84(0, 1), 'p2wpkh') })], pays).bytes
    const checked = await psbtAnswer(asked(sent), readKey, honest(sent))
    if (checked === null) throw new Error('refused')
    const again = checkPsbtAnswer(sent, OWNED, checked)
    expect(again.ok && again.txHex).toBe(hex.encode(readPsbt(honest(sent))?.extract() ?? new Uint8Array()))
  })

  it('gives back a Taproot PSBT that the Crypto\'s own check accepts again as well', async () => {
    const sent = buildPsbt([taproot(0), foreign()], pays).bytes
    const checked = await psbtAnswer(asked(sent, BIP86(0)), readKey, honest(sent, BIP86(0)))
    if (checked === null) throw new Error('refused')
    const again = checkPsbtAnswer(sent, OWNED_TAPROOT, checked)
    expect(again.ok && hex.encode(again.psbt)).toBe(hex.encode(checked))
  })

  it('drops what the answer added beyond the checked signatures, an unknown field among it', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const padded = edited(honest(sent), (tx) => {
      tx.updateInput(0, { unknown: [[{ type: 0xf0, key: Uint8Array.of(1) }, Uint8Array.of(2, 3)]] }, true)
      tx.updateOutput(0, { unknown: [[{ type: 0xf1, key: Uint8Array.of(4) }, Uint8Array.of(5, 6)]] })
    })
    expect(readPsbt(padded)?.getInput(0).unknown).toBeDefined()
    const checked = await psbtAnswer(asked(sent), readKey, padded)
    if (checked === null) throw new Error('refused')
    expect(readPsbt(checked)?.getInput(0).unknown).toBeUndefined()
    expect(readPsbt(checked)?.getOutput(0).unknown).toBeUndefined()
    expect(hex.encode(checked)).toBe(hex.encode(await psbtAnswer(asked(sent), readKey, honest(sent)) ?? new Uint8Array()))
  })

  it('refuses bytes that are no PSBT: arbitrary, empty, and large', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    for (const answer of [Uint8Array.from({ length: 70 }, (_, at) => at), new Uint8Array(), new Uint8Array(256 * 1024), sent]) {
      expect(await psbtAnswer(asked(sent), readKey, answer)).toBeNull()
    }
    expect(await psbtAnswer(asked(sent), readKey, undefined as never)).toBeNull()
  })

  it('refuses a PSBT whose output was changed', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const changed = edited(honest(sent), (tx) => tx.updateOutput(0, { script: ownScript(BIP84(31), 'p2wpkh') }, true))
    expect(await psbtAnswer(asked(sent), readKey, changed)).toBeNull()
  })

  it('refuses an extra signature on an input that is not the person\'s, though it verifies under another key', async () => {
    const sent = buildPsbt([spend(0), foreign()], pays).bytes
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const other = BIP84(500)
    const extra = ecdsaOver(digestV0(tx, 1, pubAt(other), SigHash.ALL), keyAt(other), SigHash.ALL)
    const answer = withPartial(honest(sent), 1, pubAt(other), extra)
    expect(await psbtAnswer(asked(sent), readKey, honest(sent))).not.toBeNull()
    expect(await psbtAnswer(asked(sent), readKey, answer)).toBeNull()
  })

  it('judges by the scripts the pinned keys give: the request\'s own index, and the receive key of each index it names', async () => {
    const sent = buildPsbt([spend(5)], pays).bytes
    const answer = honest(sent, BIP84(0), { ownIndexes: [5] })
    expect(await psbtAnswer(asked(sent), readKey, answer)).toBeNull()
    expect(await psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [5] }), readKey, answer)).not.toBeNull()
    expect(await psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [6] }), readKey, answer)).toBeNull()
  })

  it('refuses when the key an input is signed by is not one the Account gives', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    expect(await psbtAnswer(asked(sent), async () => null, answer)).toBeNull()
    expect(await psbtAnswer(asked(sent), async (_scheme, path) => publicKeyAt(path === BIP84(0) ? BIP84(9) : path), answer)).toBeNull()
    expect(await psbtAnswer(asked(sent), async () => { throw new Error('the Account is gone') }, answer)).toBeNull()
  })

  it('refuses a request whose path is no Bitcoin path or whose indexes are no list of indexes', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    expect(await psbtAnswer(asked(sent, 'm/44\'/60\'/0\'/0/0'), readKey, answer)).toBeNull()
    expect(await psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [-1] }), readKey, answer)).toBeNull()
    expect(await psbtAnswer(asked(sent, BIP84(0), { ownIndexes: 'x' as never }), readKey, answer)).toBeNull()
    expect(await psbtAnswer(asked(sent, BIP84(0), { ownIndexes: Array.from({ length: 101 }, (_, at) => at) }), readKey, answer)).toBeNull()
  })
})

describe('the check of a BIP-322 answer', () => {
  const text = new TextEncoder().encode('Hello World')
  const frame = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', network: 'mainnet' | 'regtest' = 'mainnet') => messagePayload(ownAddress(path, kind, network), text)
  const signedBy = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', message = text) => signSimple(message, keyAt(path), ownScript(path, kind)) as Uint8Array

  it('gives back the signature when it proves control of the address of the key at the request\'s path, for native segwit and Taproot', async () => {
    const mine = signedBy(BIP84(4))
    expect(await messageAnswer(asked(frame(BIP84(4)), BIP84(4)), readKey, mine)).toEqual(mine)
    const taprootMine = signedBy(BIP86(2), 'p2tr')
    expect(await messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP86(2)), readKey, taprootMine)).toEqual(taprootMine)
  })

  it('refuses a signature of another key, of another message, or of another address', async () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    expect(await messageAnswer(ask, readKey, signedBy(BIP84(5)))).toBeNull()
    expect(await messageAnswer(ask, readKey, signedBy(BIP84(4), 'p2wpkh', new TextEncoder().encode('Hello Worle')))).toBeNull()
    expect(await messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP86(2)), readKey, signedBy(BIP86(3), 'p2tr'))).toBeNull()
  })

  it('refuses a signature for an address that is not the one of the key at the request\'s path, though it verifies for that address', async () => {
    const elsewhere = frame(BIP84(5))
    const theirs = signedBy(BIP84(5))
    expect(await messageAnswer(asked(elsewhere, BIP84(5)), readKey, theirs)).toEqual(theirs)
    expect(await messageAnswer(asked(elsewhere, BIP84(4)), readKey, theirs)).toBeNull()
  })

  it('refuses a request whose address is of another kind or network than its path, or is no address, or whose path is no Bitcoin path', async () => {
    const mine = signedBy(BIP84(4))
    expect(await messageAnswer(asked(frame(BIP84(4), 'p2wpkh', 'regtest'), BIP84(4)), readKey, mine)).toBeNull()
    expect(await messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP84(4)), readKey, mine)).toBeNull()
    expect(await messageAnswer(asked(new TextEncoder().encode('not an address\nHello'), BIP84(4)), readKey, mine)).toBeNull()
    expect(await messageAnswer(asked(frame(BIP84(4)), 'm/44\'/0\'/0\'/0/0'), readKey, mine)).toBeNull()
  })

  it('refuses bytes that are no witness, an answer that is too large, and a key the Account does not give', async () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    for (const answer of [new Uint8Array(3).fill(7), new Uint8Array(5000).fill(1), new Uint8Array(), undefined as never]) {
      expect(await messageAnswer(ask, readKey, answer)).toBeNull()
    }
    const mine = signedBy(BIP84(4))
    expect(await messageAnswer(ask, async () => null, mine)).toBeNull()
    expect(await messageAnswer(ask, async () => { throw new Error('gone') }, mine)).toBeNull()
  })
})

describe('the check of a swap refund answer', () => {
  const swap = swapFixture(4)
  const home = ownScript(BIP84(0), 'p2wpkh')
  const crypto = createBtcCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null })

  async function ready () {
    const from = { accountId: 'main', path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
    const result = await crypto.prepare({ name: 'signSwapRefund', args: [swap.refund(home), swap.index] }, from)
    if (!result.ok) throw new Error(`prepare refused: ${result.reason}`)
    const signed = signBtcPayload(result.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    return { request: result.request, answer: signed.signature }
  }
  const withSignature = (answer: Uint8Array, signature: Uint8Array): Uint8Array => edited(answer, (tx) => {
    tx.updateInput(0, { finalScriptWitness: [signature, ...(tx.getInput(0).finalScriptWitness ?? []).slice(1)] }, true)
  })

  it('is asked for the refund path the request names, and the payload type is the refund\'s', async () => {
    const { request } = await ready()
    expect(request.path).toBe(swapRefundPath('mainnet', 4))
    expect(request.payloadType).toBe(BTC_SWAP_REFUND)
    expect([BTC_PSBT, BTC_BIP322]).not.toContain(request.payloadType)
  })

  it('gives back the request\'s own refund with the signature of the answer written in, and nothing else of the answer', async () => {
    const { request, answer } = await ready()
    const read = inspectSwapRefund(request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const signature = readPsbt(answer)?.getInput(0).finalScriptWitness?.[0] as Uint8Array
    const expected = hex.encode(finishRefund(read, signature))
    const padded = edited(answer, (tx) => tx.updateInput(0, { unknown: [[{ type: 0xf1, key: Uint8Array.of(1) }, Uint8Array.of(9)]] }, true))
    expect(hex.encode(await refundAnswer(request, readKey, answer) ?? new Uint8Array())).toBe(expected)
    expect(hex.encode(await refundAnswer(request, readKey, padded) ?? new Uint8Array())).toBe(expected)
  })

  it('refuses a signature that is not the leaf key\'s over the refund: wrong bytes, another key, another digest, another length', async () => {
    const { request, answer } = await ready()
    const read = inspectSwapRefund(request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const digest = refundDigest(read)
    const wrong: Uint8Array[] = [
      new Uint8Array(64),
      schnorr.sign(digest, keyAt(BIP84(0)), new Uint8Array(32)),
      schnorr.sign(new Uint8Array(32).fill(1), swap.refundKey, new Uint8Array(32)),
      schnorr.sign(digest, swap.refundKey, new Uint8Array(32)).slice(0, 63),
      Uint8Array.of(...schnorr.sign(digest, swap.refundKey, new Uint8Array(32)), 0x01),
      new Uint8Array()
    ]
    for (const [at, signature] of wrong.entries()) expect(await refundAnswer(request, readKey, withSignature(answer, signature)), String(at)).toBeNull()
    expect(await refundAnswer(request, readKey, withSignature(answer, schnorr.sign(digest, swap.refundKey, new Uint8Array(32))))).not.toBeNull()
  })

  it('refuses an answer that is no PSBT or holds no witness, and a request that is not the refund of the key the Account gives', async () => {
    const { request, answer } = await ready()
    expect(await refundAnswer(request, readKey, request.payload)).toBeNull()
    expect(await refundAnswer(request, readKey, new Uint8Array(30))).toBeNull()
    expect(await refundAnswer(request, readKey, undefined as never)).toBeNull()
    expect(await refundAnswer({ ...request, path: BIP84(0) }, readKey, answer)).toBeNull()
    expect(await refundAnswer({ ...request, path: swapRefundPath('mainnet', 5) }, readKey, answer)).toBeNull()
    expect(await refundAnswer({ ...request, payload: new Uint8Array(9) }, readKey, answer)).toBeNull()
    expect(await refundAnswer(request, async () => null, answer)).toBeNull()
    expect(await refundAnswer(request, async () => pubAt(BIP84(0)), answer)).toBeNull()
    expect(await refundAnswer(request, async () => pubAt(BIP86(0)).slice(1), answer)).toBeNull()
    expect(await refundAnswer(request, async () => { throw new Error('gone') }, answer)).toBeNull()
  })
})
