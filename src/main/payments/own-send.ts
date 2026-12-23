// The payments' side of the wallet page's send form: a send is the browser's own payment, handed to the gate (`pay-request.ts`) as main builds it, with the
// sheet's rows and a right to ask that ends only when the form says so. The offer is read as a page's would be, so nothing the sheet shows or a route pays was
// a string nobody read. Provided to the wallet through `send-door.ts`. Tied to Electron through what it is given.
import { fail } from '../../broker/errors.js'
import type { PayStatusAnswer } from '../../broker/transport/pay-host.js'
import type { PaymentStatus } from '../../contracts/index.js'
import { isOwnSendEnd } from '../wallet/send-door.js'
import type { OwnSendBegan, OwnSendCall, OwnSendEnd, OwnSends, OwnSendStatus } from '../wallet/send-door.js'
import { OWN_SEND_ORIGIN } from '../wallet/send-book.js'
import type { PayeeJudge } from '../../payments/types.js'
import { readOffer } from './pay-offer.js'
import type { UnitTable } from './pay-offer.js'
import type { PaymentPorts } from './executors/ports.js'
import type { PayRequests } from './pay-request.js'

export interface OwnSendsDeps {
  readonly requests: Pick<PayRequests, 'beginInternal' | 'read' | 'wait' | 'takeInput'>
  /** Who says, for the site at `origin`, whether an address can be paid. */
  readonly payee: (origin: string) => PayeeJudge
  readonly now: () => number
  /** Whether the tab's top frame still shows the wallet page. */
  readonly stillOn: (tab: unknown) => boolean
  readonly log?: (message: string) => void
  /** The chain id the browser's Ethereum answers on, or null; the one read the direct transfer makes for a send. */
  readonly ethereumChain: (signal: AbortSignal) => Promise<number | null>
  /** How long a state that cannot be read is waited out before it is read again, and how many reads in a row may fail before the wait ends `unknown`. */
  readonly unread?: { readonly pauseMs: number, readonly reads: number }
}

const UNREAD = { pauseMs: 1_000, reads: 30 }

/** How long the chain is waited for before the form is told it is not read: the form offers Bitcoin alone meanwhile. */
const CHAIN_READ_MS = 5_000

/** The read of the chain the browser's Ethereum is on, over the ports of the wallet page's own sends: the one the direct transfer makes for them, null for a read that fails. */
export const chainReadOf = (portsFor: (origin: string) => Pick<PaymentPorts, 'eth'>): OwnSendsDeps['ethereumChain'] => async (signal) => {
  try {
    return await portsFor(OWN_SEND_ORIGIN).eth.chainId(signal)
  } catch {
    return null
  }
}

/** Never ends: the wait of a send lasts as long as its payment does. */
const FOREVER = new AbortController().signal

const statusOf = (answer: PayStatusAnswer): OwnSendStatus =>
  answer.status === 'paid' ? answer.receipt?.txid === undefined ? { status: 'failed' } : { status: 'paid', txid: answer.receipt.txid } : { status: answer.status }

const pause = async (ms: number): Promise<void> => await new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() })

/** The codes a gate refuses with, in the form's words. */
function refusalOf (error: unknown): Extract<OwnSendBegan, { ok: false }>['reason'] {
  const code = (error as { code?: unknown }).code
  if (code === 'limit') return 'busy'
  if (code === 'closed') return 'closed'
  if (code === 'denied') return 'denied'
  return 'unavailable'
}

/** The request a send is, in the shape a page's `orivon.pay` takes: one accept, to the account, on the asset's coin and chain. */
function requestOf (call: OwnSendCall): Parameters<typeof readOffer>[0] {
  const { ref } = call.asset
  const [symbol, network] = ref.asset.split('@')
  return {
    amount: { value: call.amount, unit: call.asset.unit },
    accepts: [{ code: ref.code, ...(call.asset.kind === 'bitcoin' ? {} : { asset: symbol as string, ...(network === undefined ? {} : { chain: network }) }), to: call.account }]
  }
}

/** A send is priced in the asset it sends, so the gate reads its amount to the asset's own decimals and states it in that very asset, whichever chain the asset is on. */
const unitsOf = (asset: OwnSendCall['asset']): UnitTable => ({ [asset.unit]: { decimals: asset.decimals, asset: asset.ref } })

export function createOwnSends (deps: OwnSendsDeps): OwnSends {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  const limit = deps.unread ?? UNREAD

  /**
   * Waits for the payment to end, whatever way, on the payment's own changes: a page's long polls are not spent, and a payment whose state cannot be read is never taken for one that
   * failed (it may be paying). A read that fails is read again after a pause; past the most in a row the wait ends `unknown`, which says nothing of whether the payment went.
   */
  async function ended (id: string): Promise<OwnSendEnd> {
    let since: PaymentStatus | undefined
    let unread = 0
    for (;;) {
      let answer: PayStatusAnswer
      try {
        answer = await deps.requests.wait(OWN_SEND_ORIGIN, id, since, FOREVER)
      } catch (error) {
        unread += 1
        log(`[pay] the state of a send's payment could not be read (${String(unread)} of ${String(limit.reads)}), so it is waited on as still going: ${error instanceof Error ? error.message : String(error)}`)
        if (unread >= limit.reads) return { status: 'unknown' }
        await pause(limit.pauseMs)
        continue
      }
      unread = 0
      const now = statusOf(answer)
      if (isOwnSendEnd(now)) return now
      since = now.status
    }
  }

  return {
    takeClick: (tab) => deps.requests.takeInput(tab),
    async begin (call) {
      // Before the first wait: the Crypto that judges the address may take longer to answer than a click lasts.
      const click = call.click ?? deps.requests.takeInput(call.tab)
      const offer = await readOffer(requestOf(call), deps.now(), deps.payee(OWN_SEND_ORIGIN), unitsOf(call.asset))
      if (!offer.ok) {
        log(`[pay] a send was not read as a payment: ${offer.message}`)
        click.giveBack()
        return { ok: false, reason: offer.why === 'unjudged' ? 'unavailable' : 'invalid' }
      }
      const gone = new AbortController().signal
      if (call.ends.aborted) {
        click.giveBack()
        return { ok: false, reason: 'denied' }
      }
      // The send is taken down by its form (its page went) or by `expire`, which gives words: the grant ends with either, and carries the reason of the first.
      const expiry = new AbortController()
      const asking = AbortSignal.any([call.ends, expiry.signal])
      // The gate's record moves to paying only once the sheet has returned, which is after the network was asked to prepare the payment: the sheet says when the person confirmed.
      let confirmed = false
      // A reload of the wallet page, or a move to one of its subpages, closes the sheet and still shows the wallet page: the gate says it saw the tab commit another document.
      let navigated = false
      try {
        const { id } = await deps.requests.beginInternal({
          origin: OWN_SEND_ORIGIN,
          sender: call.tab,
          offer: offer.offer,
          ask: offer.ask,
          input: click,
          own: call.facts,
          onConfirm: () => { confirmed = true },
          onNavigate: () => { navigated = true },
          stillOn: () => deps.stillOn(call.tab),
          // The form's own right, ended by the form when the send must go (its lookup ran out, its page went).
          grant: async () => {
            if (call.ends.aborted) throw fail('closed', 'the send ended before it was asked')
            return { signal: asking, release: () => {} }
          },
          abandoned: gone
        })
        const expire = (words: string): boolean => {
          if (confirmed || asking.aborted || deps.requests.read(OWN_SEND_ORIGIN, id).status !== 'asking') return false
          expiry.abort(words)
          return true
        }
        return { ok: true, id, ended: ended(id), expire, left: () => navigated || !deps.stillOn(call.tab) }
      } catch (error) {
        return { ok: false, reason: refusalOf(error) }
      }
    },
    ethereumChain: async () => await deps.ethereumChain(AbortSignal.timeout(CHAIN_READ_MS)).catch((): null => null),
    status: async (id) => {
      try {
        return statusOf(deps.requests.read(OWN_SEND_ORIGIN, id))
      } catch (error) {
        log(`[pay] the state of a send's payment could not be read: ${error instanceof Error ? error.message : String(error)}`)
        return { status: 'unknown' }
      }
    }
  }
}

