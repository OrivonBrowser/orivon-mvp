// The payments' side of the wallet page's send form: a send is the browser's own payment, handed to the gate (`pay-request.ts`) as main builds it, with the
// sheet's rows and a right to ask that ends only when the form says so. The offer is read as a page's would be, so nothing the sheet shows or a route pays was
// a string nobody read. Provided to the wallet through `send-door.ts`. Tied to Electron through what it is given.
import { fail } from '../../broker/errors.js'
import type { OwnSendBegan, OwnSendCall, OwnSendEnd, OwnSends, OwnSendStatus } from '../wallet/send-door.js'
import { OWN_SEND_ORIGIN } from '../wallet/send-book.js'
import { readOffer } from './pay-offer.js'
import type { UnitTable } from './pay-offer.js'
import type { PayRequests } from './pay-request.js'

export interface OwnSendsDeps {
  readonly requests: Pick<PayRequests, 'beginInternal' | 'status'>
  readonly now: () => number
  /** Whether the tab's top frame still shows the wallet page. */
  readonly stillOn: (tab: unknown) => boolean
  readonly log?: (message: string) => void
}

const isEnd = (status: OwnSendStatus): status is OwnSendEnd => status.status !== 'asking' && status.status !== 'paying'

/** The codes a gate refuses with, in the form's words. */
function refusalOf (error: unknown): Extract<OwnSendBegan, { ok: false }>['reason'] {
  const code = (error as { code?: unknown }).code
  if (code === 'limit') return 'busy'
  if (code === 'denied' || code === 'closed') return 'denied'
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
  const read = async (id: string, since?: 'asking' | 'paying', signal?: AbortSignal): Promise<OwnSendStatus> => {
    const answer = await deps.requests.status({ origin: OWN_SEND_ORIGIN, id, ...(since === undefined ? {} : { since }), abandoned: signal ?? new AbortController().signal })
    if (answer.status === 'paid') return answer.receipt?.txid === undefined ? { status: 'failed' } : { status: 'paid', txid: answer.receipt.txid }
    return { status: answer.status }
  }

  /** Waits for the payment to end, whatever way; a status that cannot be read ends the wait as a failure, never as a payment. */
  async function ended (id: string): Promise<OwnSendEnd> {
    try {
      let now = await read(id)
      while (!isEnd(now)) now = await read(id, now.status)
      return now
    } catch (error) {
      log(`[pay] a send's status could not be read: ${error instanceof Error ? error.message : String(error)}`)
      return { status: 'failed' }
    }
  }

  return {
    async begin (call) {
      const offer = readOffer(requestOf(call), deps.now(), unitsOf(call.asset))
      if (!offer.ok) {
        log(`[pay] a send was not read as a payment: ${offer.message}`)
        return { ok: false, reason: 'invalid' }
      }
      const gone = new AbortController().signal
      if (call.ends.aborted) return { ok: false, reason: 'denied' }
      try {
        const { id } = await deps.requests.beginInternal({
          origin: OWN_SEND_ORIGIN,
          sender: call.tab,
          offer: offer.offer,
          ask: offer.ask,
          own: call.facts,
          stillOn: () => deps.stillOn(call.tab),
          // The form's own right, ended by the form when the send must go (its lookup ran out, its page went).
          grant: async () => {
            if (call.ends.aborted) throw fail('closed', 'the send ended before it was asked')
            return { signal: call.ends, release: () => {} }
          },
          abandoned: gone
        })
        return { ok: true, id, ended: ended(id) }
      } catch (error) {
        return { ok: false, reason: refusalOf(error) }
      }
    },
    status: async (id) => await read(id).catch((): OwnSendStatus => ({ status: 'failed' }))
  }
}

