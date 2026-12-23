import { hex } from '@scure/base'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { RawWitness, SigHash } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../../wallet/account.js'
import type { Verdict } from '../../../../wallet/answer-verdict.js'
import { BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND, signBtcPayload } from '../../sign-payloads/btc.js'
import { messageAnswer, psbtAnswer, refundAnswer } from '../answer-checks.js'
import { lowSimple, signSimple, verifySimple } from '../bip322.js'
import { swapRefundPath } from '../btc-format.js'
import { createSwapRefundCrypto } from '../swap-refund-call.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../btc-paths.js'
import { messagePayload } from '../message-frame.js'
import type { PinnedKey } from '../own-scripts.js'
import { checkPsbtAnswer } from '../psbt-answer.js'
import { readPsbt } from '../psbt-inspect.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../swap-refund.js'
import { OWNED, OWNED_TAPROOT, digestV0, ecdsaOver, edited, honest, keyAt, pubAt, signer, withPartial } from './answer-fixtures.js'
import { BIP84, BIP86, buildPsbt, ownAddress, ownScript, publicKeyAt } from './psbt-fixtures.js'
import { swapFixture } from './swap-fixtures.js'

/** The keys of the Account as the wallet pinned them: the published test phrase's, at every path the wallet asked for. */
const pinned: PinnedKey = (_scheme, path) => publicKeyAt(path)
/** The pinned keys of an Account that gave none for what it was asked, and of a wallet that asked for none. */
const gaveNone: PinnedKey = () => null
const neverAsked: PinnedKey = () => undefined

/** What an answer became, as the bytes the Crypto is handed, or null. */
const valueOf = (verdict: Verdict<Uint8Array>): Uint8Array | null => verdict.ok ? verdict.value : null
/** Whose a refusal is, with its reason; `accepted` for an answer that held. */
const blamed = (verdict: Verdict<Uint8Array>): string => verdict.ok ? 'accepted' : `${verdict.side}:${verdict.reason}`

/** The same BIP-322 witness with the S of its P2WPKH signature in the high half of the group: still the key's signature, though not the one a signer's library writes. */
function withHighS (witness: Uint8Array): Uint8Array {
  const [withType, key] = RawWitness.decode(witness)
  if (withType === undefined || key === undefined) throw new Error('not a P2WPKH witness')
  const parsed = secp256k1.Signature.fromDER(withType.subarray(0, -1))
  const high = new secp256k1.Signature(parsed.r, secp256k1.CURVE.n - parsed.s)
  return RawWitness.encode([Uint8Array.of(...high.toDERRawBytes(), withType[withType.length - 1] as number), key])
}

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
  it('gives back the PSBT it was asked to sign with the checked signatures in it, the one the Crypto\'s own check makes', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    const checked = valueOf(psbtAnswer(asked(sent), pinned, answer))
    const expected = checkPsbtAnswer(sent, OWNED, answer)
    if (checked === null || !expected.ok) throw new Error('refused')
    expect(hex.encode(checked)).toBe(hex.encode(expected.psbt))
  })

  it('does the same for a Taproot key-path spend', () => {
    const sent = buildPsbt([taproot(0)], pays).bytes
    const answer = honest(sent, BIP86(0))
    const checked = valueOf(psbtAnswer(asked(sent, BIP86(0)), pinned, answer))
    const expected = checkPsbtAnswer(sent, OWNED_TAPROOT, answer)
    expect(checked !== null && expected.ok && hex.encode(checked) === hex.encode(expected.psbt)).toBe(true)
  })

  it('gives back a PSBT that the Crypto\'s own check accepts again, with the transaction the signer made', () => {
    const sent = buildPsbt([spend(0), spend(0, { path: BIP84(0, 1), script: ownScript(BIP84(0, 1), 'p2wpkh') })], pays).bytes
    const checked = valueOf(psbtAnswer(asked(sent), pinned, honest(sent)))
    if (checked === null) throw new Error('refused')
    const again = checkPsbtAnswer(sent, OWNED, checked)
    expect(again.ok && again.txHex).toBe(hex.encode(readPsbt(honest(sent))?.extract() ?? new Uint8Array()))
  })

  it('gives back a Taproot PSBT that the Crypto\'s own check accepts again as well', () => {
    const sent = buildPsbt([taproot(0), foreign()], pays).bytes
    const checked = valueOf(psbtAnswer(asked(sent, BIP86(0)), pinned, honest(sent, BIP86(0))))
    if (checked === null) throw new Error('refused')
    const again = checkPsbtAnswer(sent, OWNED_TAPROOT, checked)
    expect(again.ok && hex.encode(again.psbt)).toBe(hex.encode(checked))
  })

  it('drops what the answer added beyond the checked signatures, an unknown field among it', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const padded = edited(honest(sent), (tx) => {
      tx.updateInput(0, { unknown: [[{ type: 0xf0, key: Uint8Array.of(1) }, Uint8Array.of(2, 3)]] }, true)
      tx.updateOutput(0, { unknown: [[{ type: 0xf1, key: Uint8Array.of(4) }, Uint8Array.of(5, 6)]] })
    })
    expect(readPsbt(padded)?.getInput(0).unknown).toBeDefined()
    const checked = valueOf(psbtAnswer(asked(sent), pinned, padded))
    if (checked === null) throw new Error('refused')
    expect(readPsbt(checked)?.getInput(0).unknown).toBeUndefined()
    expect(readPsbt(checked)?.getOutput(0).unknown).toBeUndefined()
    expect(hex.encode(checked)).toBe(hex.encode(valueOf(psbtAnswer(asked(sent), pinned, honest(sent))) ?? new Uint8Array()))
  })

  it('refuses bytes that are no PSBT as the answer\'s fault: arbitrary, empty, and large, and a PSBT that signs nothing', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    for (const answer of [Uint8Array.from({ length: 70 }, (_, at) => at), new Uint8Array(), new Uint8Array(256 * 1024)]) {
      expect(blamed(psbtAnswer(asked(sent), pinned, answer))).toBe('answer:unreadable')
    }
    expect(blamed(psbtAnswer(asked(sent), pinned, sent))).toBe('answer:nothing-new')
    expect(blamed(psbtAnswer(asked(sent), pinned, undefined as never))).toBe('answer:unreadable')
  })

  it('refuses a PSBT whose output was changed, as the answer\'s fault', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const changed = edited(honest(sent), (tx) => tx.updateOutput(0, { script: ownScript(BIP84(31), 'p2wpkh') }, true))
    expect(blamed(psbtAnswer(asked(sent), pinned, changed))).toBe('answer:altered')
  })

  it('refuses an extra signature on an input that is not the person\'s, though it verifies under another key', () => {
    const sent = buildPsbt([spend(0), foreign()], pays).bytes
    const tx = readPsbt(sent)
    if (tx === null) throw new Error('not a PSBT')
    const other = BIP84(500)
    const extra = ecdsaOver(digestV0(tx, 1, pubAt(other), SigHash.ALL), keyAt(other), SigHash.ALL)
    const answer = withPartial(honest(sent), 1, pubAt(other), extra)
    expect(psbtAnswer(asked(sent), pinned, honest(sent)).ok).toBe(true)
    expect(blamed(psbtAnswer(asked(sent), pinned, answer))).toBe('answer:not-own')
  })

  it('judges by the scripts the pinned keys give: the request\'s own index, and the receive key of each index it names', () => {
    const sent = buildPsbt([spend(5)], pays).bytes
    const answer = honest(sent, BIP84(0), { ownIndexes: [5] })
    expect(blamed(psbtAnswer(asked(sent), pinned, answer))).toBe('answer:not-own')
    expect(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [5] }), pinned, answer).ok).toBe(true)
    expect(blamed(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [6] }), pinned, answer))).toBe('answer:not-own')
  })

  it('is the answer\'s fault when the Account gave no key for the script an input is signed under, and the request\'s when the wallet never asked for it', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    // The Account was asked for the keys and gave none at the input's path: the person was shown no such script as theirs, and it signed an input at it.
    expect(blamed(psbtAnswer(asked(sent), (scheme, path) => path === BIP84(0) ? null : pinned(scheme, path), answer))).toBe('answer:not-own')
    expect(blamed(psbtAnswer(asked(sent), gaveNone, answer))).toBe('answer:not-own')
    // The wallet pinned nothing for the request, or not the change key: the set of the person's scripts is not the one the person was shown.
    expect(blamed(psbtAnswer(asked(sent), neverAsked, answer))).toBe('request:key-not-pinned')
    expect(blamed(psbtAnswer(asked(sent), (scheme, path) => path === BIP84(0, 1) ? undefined : pinned(scheme, path), answer))).toBe('request:key-not-pinned')
    expect(blamed(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [5] }), (scheme, path) => path === BIP84(5) ? undefined : pinned(scheme, path), answer))).toBe('request:key-not-pinned')
  })

  it('holds the answer to the keys as pinned: an input whose script is not one of the pinned keys\' is not the person\'s', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    expect(blamed(psbtAnswer(asked(sent), (scheme, path) => pinned(scheme, path === BIP84(0) ? BIP84(9) : path), honest(sent)))).toBe('answer:not-own')
  })

  it('refuses a request whose path is no Bitcoin path or whose indexes are no list of indexes, as the request\'s fault', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const answer = honest(sent)
    expect(blamed(psbtAnswer(asked(sent, 'm/44\'/60\'/0\'/0/0'), pinned, answer))).toBe('request:request-not-bitcoin')
    expect(blamed(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: [-1] }), pinned, answer))).toBe('request:request-not-bitcoin')
    expect(blamed(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: 'x' as never }), pinned, answer))).toBe('request:request-not-bitcoin')
    expect(blamed(psbtAnswer(asked(sent, BIP84(0), { ownIndexes: Array.from({ length: 101 }, (_, at) => at) }), pinned, answer))).toBe('request:request-not-bitcoin')
  })

  it('refuses a carried PSBT it cannot read as the request\'s fault, though the Account answered it honestly', () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    expect(blamed(psbtAnswer(asked(new Uint8Array(30)), pinned, honest(sent)))).toBe('request:request-unreadable')
  })

  it('refuses a request that names a hash type the wallet signs none of, and one whose input has no amount, as the request\'s fault', () => {
    const named = buildPsbt([spend(0, { sighashType: SigHash.SINGLE })], pays).bytes
    const tx = readPsbt(named)
    if (tx === null) throw new Error('not a PSBT')
    const single = withPartial(named, 0, pubAt(BIP84(0)), ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.SINGLE), keyAt(BIP84(0)), SigHash.SINGLE))
    expect(blamed(psbtAnswer(asked(named), pinned, single))).toBe('request:sighash-asked')
    const bare = buildPsbt([spend(0, { noWitnessUtxo: true, proof: false })], pays).bytes
    expect(blamed(psbtAnswer(asked(bare), pinned, edited(bare, (copy) => copy.updateInput(0, { partialSig: [[pubAt(BIP84(0)), Uint8Array.of(1)]] }, true))))).toBe('request:missing-prevout')
  })
})

describe('the check of a BIP-322 answer', () => {
  const text = new TextEncoder().encode('Hello World')
  const frame = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', network: 'mainnet' | 'regtest' = 'mainnet') => messagePayload(ownAddress(path, kind, network), text)
  const signedBy = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', message = text) => signSimple(message, keyAt(path), ownScript(path, kind)) as Uint8Array

  it('gives back the signature when it proves control of the address of the key at the request\'s path, for native segwit and Taproot', () => {
    const mine = signedBy(BIP84(4))
    expect(valueOf(messageAnswer(asked(frame(BIP84(4)), BIP84(4)), pinned, mine))).toEqual(mine)
    const taprootMine = signedBy(BIP86(2), 'p2tr')
    expect(valueOf(messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP86(2)), pinned, taprootMine))).toEqual(taprootMine)
  })

  it('refuses a signature of another key, of another message, or of another address as the answer\'s fault', () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    expect(blamed(messageAnswer(ask, pinned, signedBy(BIP84(5))))).toBe('answer:signature')
    expect(blamed(messageAnswer(ask, pinned, signedBy(BIP84(4), 'p2wpkh', new TextEncoder().encode('Hello Worle'))))).toBe('answer:signature')
    expect(blamed(messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP86(2)), pinned, signedBy(BIP86(3), 'p2tr')))).toBe('answer:signature')
  })

  it('refuses a request for an address that is not the one of the key pinned at its path as the request\'s fault, though the answer verifies for that address', () => {
    const elsewhere = frame(BIP84(5))
    const theirs = signedBy(BIP84(5))
    expect(valueOf(messageAnswer(asked(elsewhere, BIP84(5)), pinned, theirs))).toEqual(theirs)
    expect(blamed(messageAnswer(asked(elsewhere, BIP84(4)), pinned, theirs))).toBe('request:address-not-key')
  })

  it('refuses a request whose address is of another kind or network than its path, or is no address, or whose path is no Bitcoin path, as the request\'s fault', () => {
    const mine = signedBy(BIP84(4))
    expect(blamed(messageAnswer(asked(frame(BIP84(4), 'p2wpkh', 'regtest'), BIP84(4)), pinned, mine))).toBe('request:request-mismatch')
    expect(blamed(messageAnswer(asked(frame(BIP86(2), 'p2tr'), BIP84(4)), pinned, mine))).toBe('request:request-mismatch')
    expect(blamed(messageAnswer(asked(new TextEncoder().encode('not an address\nHello'), BIP84(4)), pinned, mine))).toBe('request:request-unreadable')
    expect(blamed(messageAnswer(asked(frame(BIP84(4)), 'm/44\'/0\'/0\'/0/0'), pinned, mine))).toBe('request:request-unreadable')
  })

  it('refuses bytes that are no witness, and an answer that is too large, as the answer\'s fault', () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    for (const answer of [new Uint8Array(3).fill(7), new Uint8Array(5000).fill(1), new Uint8Array(), undefined as never]) {
      expect(blamed(messageAnswer(ask, pinned, answer))).toBe('answer:signature')
    }
  })

  it('refuses as the request\'s fault when the key at the path was never pinned or the Account gave none, whatever it answered', () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    const mine = signedBy(BIP84(4))
    expect(blamed(messageAnswer(ask, neverAsked, mine))).toBe('request:key-not-pinned')
    expect(blamed(messageAnswer(ask, gaveNone, mine))).toBe('request:key-not-given')
  })

  it('hands on the witness with the low S when the signature has a high one, and the same bytes when it already has a low one', () => {
    const ask = asked(frame(BIP84(4)), BIP84(4))
    const mine = signedBy(BIP84(4))
    const high = withHighS(mine)
    expect(high).not.toEqual(mine)
    expect(verifySimple(ownAddress(BIP84(4), 'p2wpkh'), new TextEncoder().encode('Hello World'), high)).toBe(true)
    const handed = valueOf(messageAnswer(ask, pinned, high))
    expect(handed).toEqual(mine)
    expect(valueOf(messageAnswer(ask, pinned, mine))).toEqual(mine)
    expect(lowSimple(high)).toEqual(mine)
    expect(lowSimple(Uint8Array.of(1, 2, 3)), 'bytes that are no witness have no low half').toBeNull()
  })

  it('hands on a Taproot signature as it is: it has no S to choose', () => {
    const taprootMine = signedBy(BIP86(2), 'p2tr')
    expect(lowSimple(taprootMine)).toEqual(taprootMine)
  })
})

describe('the check of a swap refund answer', () => {
  const swap = swapFixture(4)
  const home = ownScript(BIP84(0), 'p2wpkh')
  const crypto = createSwapRefundCrypto({ publicKey: async (_scheme, path) => publicKeyAt(path) })

  async function ready () {
    const from = { accountId: 'main', path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
    const result = await crypto.prepare({ name: 'signLeafSpend', args: [swap.refund(home), swap.index] }, from)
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
    expect(hex.encode(valueOf(refundAnswer(request, pinned, answer)) ?? new Uint8Array())).toBe(expected)
    expect(hex.encode(valueOf(refundAnswer(request, pinned, padded)) ?? new Uint8Array())).toBe(expected)
  })

  it('refuses a signature that is not the leaf key\'s over the refund as the answer\'s fault: wrong bytes, another key, another digest, another length', async () => {
    const { request, answer } = await ready()
    const read = inspectSwapRefund(request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const digest = refundDigest(read)
    const wrong: Uint8Array[] = [
      new Uint8Array(64),
      schnorr.sign(digest, keyAt(BIP84(0)), new Uint8Array(32)),
      schnorr.sign(new Uint8Array(32).fill(1), swap.refundKey, new Uint8Array(32)),
      schnorr.sign(digest, swap.refundKey, new Uint8Array(32)).slice(0, 63),
      Uint8Array.of(...schnorr.sign(digest, swap.refundKey, new Uint8Array(32)), 0x01)
    ]
    for (const [at, signature] of wrong.entries()) expect(blamed(refundAnswer(request, pinned, withSignature(answer, signature))), String(at)).toBe('answer:signature')
    expect(blamed(refundAnswer(request, pinned, withSignature(answer, new Uint8Array())))).toBe('answer:signature')
    expect(blamed(refundAnswer(request, pinned, withSignature(answer, schnorr.sign(digest, swap.refundKey, new Uint8Array(32)))))).toBe('accepted')
  })

  it('refuses an answer that is no PSBT or holds no witness as the answer\'s fault', async () => {
    const { request } = await ready()
    expect(blamed(refundAnswer(request, pinned, request.payload))).toBe('answer:unreadable')
    expect(blamed(refundAnswer(request, pinned, new Uint8Array(30)))).toBe('answer:unreadable')
    expect(blamed(refundAnswer(request, pinned, undefined as never))).toBe('answer:unreadable')
  })

  it('refuses a request that is not the refund of the key pinned for it as the request\'s fault, and one whose key was never pinned or given', async () => {
    const { request, answer } = await ready()
    expect(blamed(refundAnswer({ ...request, path: BIP84(0) }, pinned, answer))).toBe('request:request-not-refund')
    expect(blamed(refundAnswer({ ...request, path: swapRefundPath('mainnet', 5) }, pinned, answer))).toBe('request:request-unreadable')
    expect(blamed(refundAnswer({ ...request, payload: new Uint8Array(9) }, pinned, answer))).toBe('request:request-unreadable')
    expect(blamed(refundAnswer(request, neverAsked, answer))).toBe('request:key-not-pinned')
    expect(blamed(refundAnswer(request, gaveNone, answer))).toBe('request:key-not-given')
    expect(blamed(refundAnswer(request, () => pubAt(BIP86(0)).slice(1), answer))).toBe('request:key-not-given')
    expect(blamed(refundAnswer(request, () => pubAt(BIP84(0)), answer))).toBe('request:request-unreadable')
  })
})
