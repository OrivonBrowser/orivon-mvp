// Which inputs of a page's PSBT the wallet is asked to sign for it. The signer signs every input that lists one of the person's keys,
// and a page writes the PSBT, so a page that names one input can add another that spends a coin of the person's with the key listed.
// This reads the PSBT before it is signed and leaves the signer exactly the inputs the page named and the origin was given the address
// of: it takes the key origins off every other input, and writes them onto the named ones, which a page rarely lists. The PSBT it
// returns is the one the signer is handed; `restore` gives the other inputs' fields back to the PSBT the page is answered.
import { hex } from '@scure/base'
import type { Transaction } from '@scure/btc-signer'
import { scriptKind, xOnlyOf } from './btc-address.js'
import { isMessageProof, pathSegments, readPsbt, signsHashType, viewInputs } from './psbt-inspect.js'

/** An address the origin was given, with where the wallet's key for it is. */
export interface GivenScript {
  readonly address: string
  readonly script: Uint8Array
  /** The compressed public key at `path`. */
  readonly publicKey: Uint8Array
  readonly path: string
  /** Whether the signer in hand can sign for this address now (it signs for one list at a time). */
  readonly signs: boolean
}

/**
 * `unreadable`: not a PSBT the wallet reads, or a named input that is not in it. `unchecked`: an input the page names has no output
 * to read its script from. `not-given`: a named address or input is not one the origin was given. `unsupported`: given, but not
 * one the signer signs for now. `nothing-to-sign`: no input pays to an address the origin was given. `unsendable`: to send it, an
 * input the wallet does not sign would have to be finished already. `sighash`: an input to sign names a hash type the wallet signs
 * none of (SegWit is signed with ALL, a Taproot key-path input with DEFAULT or ALL), so every signature it could give would be refused;
 * the hash type of an input the page did not ask the wallet to sign is the page's own. `message-proof`: the shape of a signed message, not a payment.
 */
export type ScreenRefusal = 'unreadable' | 'unchecked' | 'not-given' | 'unsupported' | 'nothing-to-sign' | 'unsendable' | 'sighash' | 'message-proof'

export type Screened =
  | { readonly ok: true, readonly psbt: Uint8Array, readonly inputs: readonly number[], readonly restore: (signed: Uint8Array) => Uint8Array }
  | { readonly ok: false, readonly reason: ScreenRefusal }

type Fields = { bip32Derivation?: unknown, tapBip32Derivation?: unknown }
type InputUpdate = Parameters<Transaction['updateInput']>[1]

/** An update that removes the key origins of an input: the library deletes a field set to `undefined`, which its types do not say. */
const WITHOUT_ORIGINS = { bip32Derivation: undefined, tapBip32Derivation: undefined } as unknown as InputUpdate

const refuse = (reason: ScreenRefusal): Screened => ({ ok: false, reason })

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean => hex.encode(left) === hex.encode(right)

function derivationFor (given: GivenScript): Record<string, unknown> | null {
  const segments = pathSegments(given.path)
  if (segments === null) return null
  const kind = scriptKind(given.script)
  if (kind === 'p2wpkh') return { bip32Derivation: [[given.publicKey, { fingerprint: 0, path: segments }]] }
  const internal = xOnlyOf(given.publicKey)
  if (kind !== 'p2tr' || internal === null) return null
  return { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint: 0, path: segments } }]] }
}

/** The inputs the signer is to sign: those the page named, or when it named none, those that pay to an address it was given. */
function targetsOf (tx: Transaction, signInputs: ReadonlyMap<string, readonly number[]> | undefined, given: readonly GivenScript[]): { inputs: Map<number, GivenScript> } | ScreenRefusal {
  const views = viewInputs(tx)
  const inputs = new Map<number, GivenScript>()
  if (views.some((view) => view.contradictory)) return 'unchecked'
  if (signInputs === undefined) {
    for (const view of views) {
      const found = view.script === null ? undefined : given.find((entry) => entry.signs && sameBytes(entry.script, view.script as Uint8Array))
      if (found !== undefined) inputs.set(view.index, found)
    }
    return inputs.size === 0 ? 'nothing-to-sign' : { inputs }
  }
  for (const [address, indexes] of signInputs) {
    const found = given.find((entry) => entry.address.toLowerCase() === address.toLowerCase())
    if (found === undefined) return 'not-given'
    for (const index of indexes) {
      const view = views[index]
      if (view === undefined) return 'unreadable'
      if (view.script === null) return 'unchecked'
      if (!sameBytes(view.script, found.script)) return 'not-given'
      if (!found.signs) return 'unsupported'
      inputs.set(index, found)
    }
  }
  return { inputs }
}

const finished = (tx: Transaction, index: number): boolean => {
  const input = tx.getInput(index)
  return (input.finalScriptWitness !== undefined && input.finalScriptWitness.length > 0) || (input.finalScriptSig !== undefined && input.finalScriptSig.length > 0)
}

export function screenPsbt (psbt: Uint8Array, signInputs: ReadonlyMap<string, readonly number[]> | undefined, given: readonly GivenScript[], broadcast: boolean): Screened {
  const tx = readPsbt(psbt)
  if (tx === null) return refuse('unreadable')
  if (isMessageProof(tx)) return refuse('message-proof')
  const found = targetsOf(tx, signInputs, given)
  if (typeof found === 'string') return refuse(found)
  const { inputs } = found
  for (const [index, entry] of inputs) {
    const kind = scriptKind(entry.script)
    if ((kind === 'p2wpkh' || kind === 'p2tr') && !signsHashType(kind, tx.getInput(index).sighashType)) return refuse('sighash')
  }
  const others = Array.from({ length: tx.inputsLength }, (_, index) => index).filter((index) => !inputs.has(index))
  if (broadcast && others.some((index) => !finished(tx, index))) return refuse('unsendable')

  const original = new Map<number, Fields>()
  try {
    for (const index of others) {
      const input = tx.getInput(index) as Fields
      if (input.bip32Derivation === undefined && input.tapBip32Derivation === undefined) continue
      original.set(index, { bip32Derivation: input.bip32Derivation, tapBip32Derivation: input.tapBip32Derivation })
      tx.updateInput(index, WITHOUT_ORIGINS, true)
    }
    for (const [index, entry] of inputs) {
      const derivation = derivationFor(entry)
      if (derivation === null) return refuse('unsupported')
      // The page's own entries for this input are replaced: the signer must find the wallet's key at the wallet's path, and nothing else.
      tx.updateInput(index, WITHOUT_ORIGINS, true)
      tx.updateInput(index, derivation, true)
    }
    const screened = tx.toPSBT(0)
    return {
      ok: true,
      psbt: screened,
      inputs: [...inputs.keys()].sort((a, b) => a - b),
      restore: (signed) => {
        const back = readPsbt(signed)
        if (back === null || original.size === 0) return signed
        for (const [index, fields] of original) {
          if (index >= back.inputsLength) continue
          back.updateInput(index, {
            ...(fields.bip32Derivation === undefined ? {} : { bip32Derivation: fields.bip32Derivation }),
            ...(fields.tapBip32Derivation === undefined ? {} : { tapBip32Derivation: fields.tapBip32Derivation })
          } as InputUpdate, true)
        }
        return back.toPSBT(0)
      }
    }
  } catch {
    return refuse('unreadable')
  }
}
