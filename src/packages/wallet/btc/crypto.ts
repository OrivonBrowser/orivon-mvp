// The Bitcoin Crypto: it holds no key. It turns a public key into an address, a site's call into the payload an Account signs (a PSBT with the proofs of its inputs read from the network, or the
// BIP-322 frame of a message), and the Account's answer back into what the site asked for. It never reads the facts of a request: those come from the decoder over the payload it hands back.
// What needs the Account's own keys or the wallet's own indexes (the refund of a swap, the payments' transaction builder, the receive indexes a payment spends) is the wallet's, in `src/packages/coin-lib/btc/`.
import { base64, hex } from '@scure/base'
import type { CryptoOperation, CoreCrypto, CryptoRefusal, FinishResult, PlainValue, PrepareResult, SigningSource } from '../../../wallet/crypto.js'
import { BTC_PSBT, BTC_BIP322 } from '../../coin-lib/sign-payloads/btc.js'
import { lowSimple, verifySimple } from '../../coin-lib/btc/bip322.js'
import { MAX_PROOF_READS } from '../../coin-lib/btc/btc-build.js'
import { BTC_CODE, BTC_REQUIRES, btcAddressFromKey, contextFor, networkOfSource, schemeFor } from '../../coin-lib/btc/btc-code.js'
import { messagePayload, readMessagePayload } from '../../coin-lib/btc/message-frame.js'
import { checkPsbtAnswer } from '../../coin-lib/btc/psbt-answer.js'
import { attachProof, isMessageProof, MAX_PSBT_BYTES, readPsbt, viewInputsForFee } from '../../coin-lib/btc/psbt-inspect.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import type { AnsweredKey } from '../../../wallet/crypto.js'
import { ownedScripts } from './own.js'

export interface BtcCryptoDeps {
  /** The bytes of a transaction by id, from the Bitcoin network read; null when unknown. */
  readonly getTransaction: (txid: string) => Promise<Uint8Array | null>
}

const MAX_MESSAGE_BYTES = 65_536

const refuse = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const isRecord = (value: unknown): value is { readonly [key: string]: PlainValue } => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** What `finish` of a transaction needs of `prepare`: the PSBT the Account was asked to sign. */
function transactionCarry (carry: PlainValue | undefined): Uint8Array | null {
  return isRecord(carry) && carry.psbt instanceof Uint8Array ? carry.psbt : null
}

function finishTransaction (carry: PlainValue | undefined, answer: Uint8Array, keys: readonly AnsweredKey[]): FinishResult {
  const asked = transactionCarry(carry)
  if (asked === null) return refuse('failed')
  const owned = [...ownedScripts(keys)].map((script) => hex.decode(script))
  // With no key of the person's there is nothing to hold the answer to, so it is not judged and nothing is said against the Account.
  if (owned.length === 0) return refuse('failed')
  const judged = checkPsbtAnswer(asked, owned, answer)
  if (!judged.ok) return refuse(judged.side === 'answer' ? 'bad-signature' : 'failed')
  return { ok: true, result: { psbt: judged.psbt, txHex: judged.txHex } }
}

/** The proof of control of the address the request named, which is the answer when it verifies for that address and message. */
function finishMessage (carry: PlainValue | undefined, signature: Uint8Array): FinishResult {
  const frame = carry instanceof Uint8Array ? readMessagePayload(carry) : null
  if (frame === null) return refuse('failed')
  if (!verifySimple(frame.address, frame.message, signature)) return refuse('bad-signature')
  // A high S is still the key's signature and is rewritten, so that the signer's choice of half is not a bit it can hand on.
  const low = lowSimple(signature)
  return low !== null && verifySimple(frame.address, frame.message, low) ? { ok: true, result: base64.encode(low) } : refuse('failed')
}

export function createBtcCrypto (deps: BtcCryptoDeps): CoreCrypto {
  const fillProofs = async (tx: NonNullable<ReturnType<typeof readPsbt>>): Promise<void> => {
    const reads = new Map<string, Uint8Array | null>()
    for (const view of viewInputsForFee(tx)) {
      if (view.proof !== 'none' || view.contradictory || view.kind === null) continue
      const txid = tx.getInput(view.index).txid
      if (txid === undefined) continue
      const id = hex.encode(txid)
      if (!reads.has(id)) {
        if (reads.size >= MAX_PROOF_READS) continue
        reads.set(id, await deps.getTransaction(id).catch(() => null))
      }
      const raw = reads.get(id)
      if (raw !== undefined && raw !== null) attachProof(tx, view.index, raw)
    }
  }

  const prepareTransaction = async (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): Promise<PrepareResult> => {
    const psbt = args[0]
    if (args.length !== 1 || !(psbt instanceof Uint8Array) || psbt.length > MAX_PSBT_BYTES) return refuse('bad-arguments')
    const tx = readPsbt(psbt)
    if (tx === null) return refuse('bad-arguments')
    await fillProofs(tx)
    if (isMessageProof(tx)) return refuse('unsupported-operation')
    const payload = tx.toPSBT(0)
    return { ok: true, request: { scheme: schemeFor(from), path: from.path, payloadType: BTC_PSBT, payload, context: contextFor(network) }, carry: { psbt: payload } }
  }

  const prepareMessage = (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): PrepareResult => {
    const message = args[0]
    if (args.length !== 1 || typeof message !== 'string') return refuse('bad-arguments')
    const bytes = new TextEncoder().encode(message)
    if (bytes.length > MAX_MESSAGE_BYTES) return refuse('bad-arguments')
    const payload = messagePayload(from.address, bytes)
    return { ok: true, request: { scheme: schemeFor(from), path: from.path, payloadType: BTC_BIP322, payload, context: contextFor(network) }, carry: payload }
  }

  return {
    code: BTC_CODE,
    requires: BTC_REQUIRES,

    addressFromKey: async (publicKey, request) => btcAddressFromKey(publicKey, request),

    async prepare (operation: CryptoOperation, from: SigningSource): Promise<PrepareResult> {
      const network = networkOfSource(from)
      if (network === null) return refuse('bad-arguments')
      switch (operation.name) {
        case 'signTransaction': return await prepareTransaction(operation.args, from, network)
        case 'signMessage': return prepareMessage(operation.args, from, network)
        default: return refuse('unsupported-operation')
      }
    },

    async finish (operation, carry, signature, keys = []): Promise<FinishResult> {
      if (!(signature instanceof Uint8Array) || signature.length === 0) return refuse('failed')
      switch (operation.name) {
        case 'signTransaction': return finishTransaction(carry, signature, keys)
        case 'signMessage': return finishMessage(carry, signature)
        default: return refuse('unsupported-operation')
      }
    }
  }
}
