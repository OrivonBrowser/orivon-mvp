// What a send made in the wallet page is to the payment sheet: the browser's own payment, planned over the facilitators that only transfer and drawn as the person's own.
// Every other facilitator is left out before the planner sees it, so none is asked to quote a send and none can carry it (a swap would pay through a third party the person never
// named; a transfer is sent by the browser to the account the person confirmed). With no such facilitator on, nothing carries a send. Tied to the payments' types and nothing else,
// so it runs under plain vitest.
import type { Facilitator } from '../../payments/facilitator.js'
import type { ConfirmChip, ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { OwnSendFacts } from '../wallet/send-door.js'
import type { PlanServices } from './payment-plan.js'

/** The label the sheet names as the asker of a send: the person's own wallet. */
export const OWN_SEND_ASKER = 'Your wallet'

/** Whether every route a facilitator offers is a transfer. */
const onlyTransfers = (facilitator: Facilitator): boolean => facilitator.mechanisms.length > 0 && facilitator.mechanisms.every((mechanism) => mechanism === 'transfer')

/** The services a sheet plans over: a site's as they are, and for an own send the transfers alone. */
export function ownSendServices (services: PlanServices, own: OwnSendFacts | undefined): PlanServices {
  if (own === undefined) return services
  const only = (facilitators: readonly Facilitator[]): readonly Facilitator[] => facilitators.filter(onlyTransfers)
  return { ...services, facilitators: (origin) => only(services.facilitators(origin)) }
}

/** The rows an own send adds under Amount, in the order main wrote them, and its caution chips. */
export const ownSendRows = (own: OwnSendFacts): readonly ConfirmRow[] => own.rows.map((row) => ({ ...row, shell: true as const }))

export const ownSendChips = (own: OwnSendFacts): readonly ConfirmChip[] => own.cautions.map((text) => ({ kind: 'caution' as const, text }))
