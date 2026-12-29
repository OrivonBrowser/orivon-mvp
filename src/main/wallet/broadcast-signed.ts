// How the browser sends a payment the person signed: exactly the bytes the signature was finished into (`signed-bytes.ts`), through the person's active nodes of the code the coin's
// Crypto names for it (`sends` of its declaration), as the browser's own call. The Crypto takes no part in it and holds no code that can send. The nodes are asked in the person's
// order, the next one only when one could not be reached, and nothing is sent again here: when to send again is the payment's to say.
import type { SignedSend } from '../../contracts/index.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { SubsystemContext } from '../registry.js'
import { isUnreadableAnswer } from '../standards/error-marks.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { installedCryptosOf } from './installed-cryptos.js'
import { bytesOfHex, signedBytesOf } from './signed-bytes.js'
import type { SignedBytes } from './signed-bytes.js'

/**
 * What a send came to. `refused`: a node read the bytes and said no to them, which does not say they never left. `unknown`: a node had them and said nothing that can be relied on, so they
 * may be in a pool. `unsent`: they were handed to nobody, because no node was there to ask, no way was declared, or they are not bytes the browser may send.
 */
export type SendAnswer = 'sent' | 'refused' | 'unknown' | 'unsent'

export interface SignedTransaction {
  /** The code of the coin: `BTC_0_1`. */
  readonly code: string
  /** The transaction in lower-case hex with nothing in front, as a payment keeps it and as `look` is asked of it. */
  readonly raw: string
  /** The asset the payment moves, by the name the Crypto's declaration gives it; left out for a payment that is of none, which goes the way every other payment of the coin goes. */
  readonly asset?: string
  /** The site the payment is for. */
  readonly origin: string
  readonly signal: AbortSignal
}

/** Never throws. */
export type BroadcastSigned = (transaction: SignedTransaction) => Promise<SendAnswer>

export interface BroadcastSignedDeps {
  readonly callInternal: StandardRouter['callInternal']
  /** What the active Crypto of `code` names in `sends`; empty while there is none. */
  readonly sends: (code: string) => readonly SignedSend[]
  readonly signed: Pick<SignedBytes, 'has'>
}

/** The one entry a payment of `asset` goes through: the one that names it, else the one that names none. */
function wayOf (sends: readonly SignedSend[], asset: string | undefined): SignedSend | undefined {
  const named = asset === undefined ? undefined : sends.find((each) => each.assets?.includes(asset) === true)
  return named ?? sends.find((each) => each.assets === undefined)
}

const written = (transaction: Uint8Array, raw: string, takes: SignedSend['takes']): Uint8Array | string => takes === 'bytes' ? transaction : takes === 'hex' ? raw : `0x${raw}`

export function createBroadcastSigned (deps: BroadcastSignedDeps): BroadcastSigned {
  return async ({ code, raw, asset, origin, signal }) => {
    const transaction = bytesOfHex(raw)
    if (transaction === undefined || !deps.signed.has(code, transaction)) {
      console.warn('[wallet] a transaction no signature of this browser made was not sent')
      noteProblem({ area: 'wallet', summary: 'A payment was not sent: its transaction is not one you signed here.', code: 'send-not-signed-here', detail: code })
      return 'unsent'
    }
    const way = wayOf(deps.sends(code), asset)
    if (way === undefined) {
      console.warn(`[wallet] nothing installed says where a transaction of ${code} is sent`)
      return 'unsent'
    }
    let asked = false
    try {
      await deps.callInternal(PAYMENTS_PRINCIPAL, way.node, way.fn, [written(transaction, raw, way.takes)], { onBehalfOf: origin, signal, onWork: () => { asked = true } })
      return 'sent'
    } catch (error) {
      if (!asked) return 'unsent'
      // `invalid` is the node's refusal of the bytes. The router's own `invalid`, an answer it could not read, says nothing of them.
      return (error as { readonly code?: unknown } | null)?.code === 'invalid' && !isUnreadableAnswer(error) ? 'refused' : 'unknown'
    }
  }
}

/** `broadcastSigned` of this process. Throws when the standards have not started. */
export function broadcastSignedOf (ctx: SubsystemContext): BroadcastSigned {
  const { standards } = ctx
  if (standards === undefined) throw new Error('the standards have not started')
  return createBroadcastSigned({ callInternal: standards.router.callInternal, sends: (code) => installedCryptosOf(ctx).sends(code), signed: signedBytesOf(ctx) })
}
