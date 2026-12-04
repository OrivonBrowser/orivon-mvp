// What the wallet makes of an answer to a Bitcoin request when an installed Crypto, not the build's own, is the one that finishes it: the wallet
// judges the answer by the payload type's own rules first, and hands the Crypto only what that check rebuilt from the request.
import { hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import { SigHash } from '@scure/btc-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnsweredKey, CryptoOperation, CryptoProvider, FinishResult, PlainValue, PreparedOperation } from '../../../wallet/crypto.js'
import { signSimple } from '../../../wallet/btc/bip322.js'
import { swapRefundPath } from '../../../wallet/btc/btc-format.js'
import { createBtcCrypto } from '../../../packages/wallet/btc/crypto.js'
import { createSwapRefundCrypto } from '../../../wallet/btc/swap-refund-call.js'
import { ECDSA_SCHEME } from '../../../wallet/btc/btc-paths.js'
import { checkPsbtAnswer } from '../../../wallet/btc/psbt-answer.js'
import { readPsbt } from '../../../wallet/btc/psbt-inspect.js'
import { refundDigest, inspectSwapRefund } from '../../../wallet/btc/swap-refund.js'
import { OWNED, digestV0, ecdsaOver, edited, honest, keyAt, pubAt, signer, withPartial } from '../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, buildPsbt, ownAddress, ownScript, publicKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { swapFixture } from '../../../wallet/btc/tests/swap-fixtures.js'
import { signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { finishing, finishingAsGiven, pinKeysFor } from '../answer-finish.js'
import { answered } from '../sign-flow.js'
import type { Session } from '../wallet-session.js'

const readKey = async (_scheme: string, path: string): Promise<Uint8Array | null> => publicKeyAt(path)
/** The keys the wallet pinned for the call, which are the Account's, the published test phrase's. */
const pinned = (_scheme: string, path: string): Uint8Array | null => publicKeyAt(path)
const key = { publicKey: publicKeyAt(BIP84(0)), text: ownAddress(BIP84(0), 'p2wpkh'), pinned }
const from = { accountId: 'main', path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }
const op = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })

/** The package's Bitcoin Crypto, which only makes the request here: an installed one would make the same. A refund is the wallet's own request, made by the wallet's refund call. */
const built = createBtcCrypto({ getTransaction: async () => null })
const refunds = createSwapRefundCrypto({ publicKey: readKey })

async function prepared (operation: CryptoOperation): Promise<PreparedOperation> {
  const result = await (operation.name === 'signSwapRefund' ? refunds : built).prepare(operation, from)
  if (!result.ok) throw new Error(`prepare refused: ${result.reason}`)
  return result
}

/** An installed Crypto that finishes anything it is given, and keeps what it was given. */
function acceptingCrypto (): { crypto: Pick<CryptoProvider, 'finish'>, seen: Uint8Array[] } {
  const seen: Uint8Array[] = []
  const finish = vi.fn(async (_operation: CryptoOperation, _carry: PlainValue | undefined, signature: Uint8Array): Promise<FinishResult> => {
    seen.push(signature)
    return { ok: true, result: signature }
  })
  return { crypto: { finish }, seen }
}

const pays = [{ script: ownScript(BIP84(30), 'p2wpkh'), amount: 90_000n }]
const spend = (index = 0) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(index), kind: 'p2wpkh' as const })
const foreign = () => ({ script: ownScript(BIP84(500), 'p2wpkh'), amount: 50_000n, proof: true })

describe('an installed Crypto that finishes a Bitcoin payment', () => {
  it('is handed the request\'s own PSBT with the checked signatures in it, and never the bytes the Account answered', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const ready = await prepared(op('signTransaction', sent))
    const { crypto, seen } = acceptingCrypto()
    const answer = edited(honest(ready.request.payload), (tx) => tx.updateInput(0, { unknown: [[{ type: 0xf0, key: Uint8Array.of(1) }, Uint8Array.of(2, 3)]] }, true))
    const judged = await finishing(crypto, op('signTransaction', sent), ready, key)(answer)
    const expected = checkPsbtAnswer(ready.request.payload, OWNED, answer)
    if (!expected.ok) throw new Error('the check refused an honest answer')
    expect(judged).toEqual({ ok: true, value: expected.psbt })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toEqual(expected.psbt)
    expect(hex.encode(seen[0] as Uint8Array)).not.toBe(hex.encode(answer))
    expect(readPsbt(seen[0] as Uint8Array)?.getInput(0).unknown).toBeUndefined()
  })

  it('is handed nothing when the Account answers bytes that are no PSBT: the Account is at fault', async () => {
    const ready = await prepared(op('signTransaction', buildPsbt([spend(0)], pays).bytes))
    const { crypto, seen } = acceptingCrypto()
    for (const answer of [Uint8Array.from({ length: 90 }, (_, at) => at), new Uint8Array(), new Uint8Array(256 * 1024)]) {
      expect(await finishing(crypto, op('signTransaction'), ready, key)(answer)).toEqual({ ok: false, fault: 'account', reason: 'unreadable' })
    }
    expect(seen).toEqual([])
  })

  it('is handed nothing when an output of the PSBT was changed', async () => {
    const ready = await prepared(op('signTransaction', buildPsbt([spend(0)], pays).bytes))
    const { crypto, seen } = acceptingCrypto()
    const changed = edited(honest(ready.request.payload), (tx) => tx.updateOutput(0, { script: ownScript(BIP84(31), 'p2wpkh') }, true))
    expect(await finishing(crypto, op('signTransaction'), ready, key)(changed)).toEqual({ ok: false, fault: 'account', reason: 'altered' })
    expect(seen).toEqual([])
  })

  it('is handed nothing when the answer adds a signature on an input that is not the person\'s, though it verifies under another key', async () => {
    const sent = buildPsbt([spend(0), foreign()], pays).bytes
    const ready = await prepared(op('signTransaction', sent))
    const { crypto, seen } = acceptingCrypto()
    const tx = readPsbt(ready.request.payload)
    if (tx === null) throw new Error('not a PSBT')
    const other = BIP84(500)
    const extra = ecdsaOver(digestV0(tx, 1, pubAt(other), SigHash.ALL), keyAt(other), SigHash.ALL)
    const padded = edited(withPartial(honest(ready.request.payload), 1, pubAt(other), extra), (copy) => copy.updateInput(0, { unknown: [[{ type: 0xf0, key: Uint8Array.of(1) }, Uint8Array.of(2)]] }, true))
    expect(await finishing(crypto, op('signTransaction'), ready, key)(padded)).toEqual({ ok: false, fault: 'account', reason: 'not-own' })
    expect(seen).toEqual([])
  })

  it('may still refuse a checked answer, and then it is the Crypto at fault', async () => {
    const ready = await prepared(op('signTransaction', buildPsbt([spend(0)], pays).bytes))
    const crypto: Pick<CryptoProvider, 'finish'> = { finish: async () => ({ ok: false, reason: 'failed' }) }
    expect(await finishing(crypto, op('signTransaction'), ready, key)(honest(ready.request.payload))).toEqual({ ok: false, fault: 'crypto' })
  })
})

describe('the keys an installed Crypto is handed to finish by', () => {
  it('are the key the call is signed under and the keys the wallet pinned from the Account, and the Crypto is asked only after the wallet\'s check cleared the answer', async () => {
    const sent = buildPsbt([spend(0)], pays).bytes
    const ready = await prepared(op('signTransaction', sent))
    const given: Array<readonly AnsweredKey[] | undefined> = []
    const crypto: Pick<CryptoProvider, 'finish'> = { finish: async (_operation, _carry, signature, keys) => { given.push(keys); return { ok: true, result: signature } } }
    await finishing(crypto, op('signTransaction', sent), ready, key)(honest(ready.request.payload))
    expect(given).toHaveLength(1)
    expect(given[0]?.[0]).toEqual({ scheme: ready.request.scheme, path: ready.request.path, publicKey: key.publicKey })
    expect((given[0] ?? []).every((held) => Buffer.from(held.publicKey).equals(Buffer.from(publicKeyAt(held.path))))).toBe(true)
    given.length = 0
    expect(await finishing(crypto, op('signTransaction', sent), ready, key)(new Uint8Array(80))).toMatchObject({ ok: false, fault: 'account' })
    expect(given).toEqual([])
  })

  it('never put a signature the Crypto judged bad on the Account: the answer cleared the wallet\'s check, so the Crypto refusing it is the Crypto\'s own', async () => {
    const ready = await prepared(op('signTransaction', buildPsbt([spend(0)], pays).bytes))
    const crypto: Pick<CryptoProvider, 'finish'> = { finish: async () => ({ ok: false, reason: 'bad-signature' }) }
    expect(await finishing(crypto, op('signTransaction'), ready, key)(honest(ready.request.payload))).toEqual({ ok: false, fault: 'crypto' })
  })
})

describe('a Bitcoin request the wallet cannot judge', () => {
  it('is the request\'s fault, and no Crypto sees the answer, when the input names a hash type the wallet signs none of and the Account signs it all the same', async () => {
    // The build's own Crypto refuses such an input before any sheet when it lists the key origin to sign by; one with no origin is let through, and an answer that signs it is judged against the request first.
    const sent = buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, sighashType: SigHash.NONE }], pays).bytes
    const ready = await prepared(op('signTransaction', sent))
    const { crypto, seen } = acceptingCrypto()
    const tx = readPsbt(ready.request.payload)
    if (tx === null) throw new Error('not a PSBT')
    const answer = withPartial(ready.request.payload, 0, pubAt(BIP84(0)), ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), SigHash.NONE), keyAt(BIP84(0)), SigHash.NONE))
    expect(await finishing(crypto, op('signTransaction'), ready, key)(answer)).toEqual({ ok: false, fault: 'request', reason: 'sighash-asked' })
    expect(seen).toEqual([])
  })

  it('is the request\'s fault when a key the check reads was never pinned, though the Account answered honestly', async () => {
    const ready = await prepared(op('signMessage', 'sign in'))
    const { crypto, seen } = acceptingCrypto()
    const mine = signSimple(new TextEncoder().encode('sign in'), keyAt(BIP84(0)), ownScript(BIP84(0), 'p2wpkh')) as Uint8Array
    expect(await finishing(crypto, op('signMessage', 'sign in'), ready, { ...key, pinned: () => undefined })(mine)).toEqual({ ok: false, fault: 'request', reason: 'key-not-pinned' })
    expect(seen).toEqual([])
  })

  it('shows the generic words, leaves a note naming the reason, and strikes no Account', () => {
    const notes: NewProblem[] = []
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const said: string[] = []
    const strike = vi.fn()
    const session = { address: { accountEntryId: 'installed-account' } } as unknown as Pick<Session, 'address'>
    const entryOf = (): IntegrationEntry => ({ builtIn: false }) as IntegrationEntry
    const result = answered({ say: (line) => said.push(line), strike, entryOf }, session, { ok: false, fault: 'request', reason: 'missing-prevout' })
    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(strike).not.toHaveBeenCalled()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ area: 'wallet', code: 'request-not-judged', summary: 'The account could not complete this request (failed).' })
    expect(notes[0]?.detail).toContain('missing-prevout')
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('missing-prevout')
  })

  it('is the Account\'s strike only when the answer was judged: the same call with the answer\'s fault strikes an installed Account once, and names the reason for the log', () => {
    const strike = vi.fn()
    const session = { address: { accountEntryId: 'installed-account' } } as unknown as Pick<Session, 'address'>
    const entryOf = (): IntegrationEntry => ({ builtIn: false }) as IntegrationEntry
    expect(answered({ say: () => {}, strike, entryOf }, session, { ok: false, fault: 'account', reason: 'altered' })).toEqual({ ok: false, reason: 'bad-signature', why: 'altered' })
    expect(strike).toHaveBeenCalledTimes(1)
  })
})

describe('the keys a Bitcoin request is judged by', () => {
  it('are asked of the Account once, before the person is asked, and are the keys the check reads', async () => {
    const asks: string[] = []
    const session = { readKey: async (scheme: string, path: string) => { asks.push(`${scheme} ${path}`); return publicKeyAt(path) } }
    const ready = await prepared(op('signTransaction', buildPsbt([spend(0)], pays).bytes))
    await pinKeysFor(session, ready.request)
    expect(asks).toEqual([`${ECDSA_SCHEME} ${BIP84(0)}`, `${ECDSA_SCHEME} ${BIP84(0, 1)}`])
  })

  it('are none for a request whose check reads no other key: nothing is asked', async () => {
    const asks: string[] = []
    const session = { readKey: async (scheme: string, path: string) => { asks.push(`${scheme} ${path}`); return null } }
    await pinKeysFor(session, { scheme: ECDSA_SCHEME, path: 'm/44\'/60\'/0\'/0/0', payloadType: 'eth-personal-message', payload: new Uint8Array(3) })
    expect(asks).toEqual([])
  })
})

describe('an installed Crypto that finishes a Bitcoin message or a swap refund', () => {
  it('is handed a signature of the message only when it proves control of the address of the key at the request\'s path', async () => {
    const ready = await prepared(op('signMessage', 'sign in'))
    const text = new TextEncoder().encode('sign in')
    const { crypto, seen } = acceptingCrypto()
    const finish = finishing(crypto, op('signMessage', 'sign in'), ready, key)
    const other = signSimple(text, keyAt(BIP84(5)), ownScript(BIP84(5), 'p2wpkh')) as Uint8Array
    expect(await finish(other)).toEqual({ ok: false, fault: 'account', reason: 'signature' })
    expect(await finish(new Uint8Array(40).fill(9))).toEqual({ ok: false, fault: 'account', reason: 'signature' })
    expect(seen).toEqual([])
    const mine = signSimple(text, keyAt(BIP84(0)), ownScript(BIP84(0), 'p2wpkh')) as Uint8Array
    expect(await finish(mine)).toEqual({ ok: true, value: mine })
    expect(seen).toEqual([mine])
  })

  it('is handed a swap refund only when the leaf\'s key signed it: another key\'s signature never reaches it', async () => {
    const swap = swapFixture(4)
    const ready = await prepared(op('signSwapRefund', swap.refund(ownScript(BIP84(0), 'p2wpkh')), swap.index))
    expect(ready.request.path).toBe(swapRefundPath('mainnet', 4))
    const { crypto, seen } = acceptingCrypto()
    const finish = finishing(crypto, op('signSwapRefund'), ready, key)
    const read = inspectSwapRefund(ready.request.payload, swap.refundPublic)
    if (!read.ok) throw new Error('not a refund')
    const answer = signBtcPayload(ready.request, signer)
    if (!answer.ok) throw new Error('signing failed')
    const byOther = edited(answer.signature, (tx) => tx.updateInput(0, { finalScriptWitness: [schnorr.sign(refundDigest(read), keyAt(BIP84(0)), new Uint8Array(32)), ...(tx.getInput(0).finalScriptWitness ?? []).slice(1)] }, true))
    expect(await finish(byOther)).toEqual({ ok: false, fault: 'account', reason: 'signature' })
    expect(seen).toEqual([])
    expect(await finish(answer.signature)).toMatchObject({ ok: true })
    expect(seen).toHaveLength(1)
  })
})

describe('a payload type the wallet has no check for', () => {
  it('is refused before any Crypto sees the answer, and is neither Account\'s nor Crypto\'s fault', async () => {
    const ready = await prepared(op('signMessage', 'x'))
    const unknown: PreparedOperation = { ...ready, request: { ...ready.request, payloadType: 'made-up-type' } }
    const { crypto, seen } = acceptingCrypto()
    expect(await finishing(crypto, op('signMessage', 'x'), unknown, key)(new Uint8Array(65).fill(2))).toEqual({ ok: false, fault: 'unchecked' })
    expect(seen).toEqual([])
  })

  it('is refused for a request no Crypto made as well, and gives nothing back', async () => {
    const request = { scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: 'made-up-type', payload: new Uint8Array(32) }
    expect(await finishingAsGiven(request, key)(new Uint8Array(65).fill(2))).toEqual({ ok: false, fault: 'unchecked' })
  })

  it('shows the generic words, leaves a note for a report, and strikes no Account', () => {
    const notes: NewProblem[] = []
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const said: string[] = []
    const strike = vi.fn()
    const session = { address: { accountEntryId: 'installed-account' } } as unknown as Pick<Session, 'address'>
    const entryOf = (): IntegrationEntry => ({ builtIn: false }) as IntegrationEntry
    const result = answered({ say: (line) => said.push(line), strike, entryOf }, session, { ok: false, fault: 'unchecked' })
    expect(result).toEqual({ ok: false, reason: 'failed' })
    expect(strike).not.toHaveBeenCalled()
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ area: 'wallet', code: 'unchecked-payload-type' })
    expect(said).toHaveLength(1)
  })
})

afterEach(() => { setProblemNoter(() => undefined) })
