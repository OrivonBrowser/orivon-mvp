// The spec the payment sheet is asked with, read from the offer by the browser and never by the page.
import { LIGHTNING } from '../../payments/facilitators/boltz.js'
import { sameAsset } from '../../payments/types.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { MAX_QUALIFIED_NAME, providerLine, providerNameShown } from '../../trust/provider-name.js'
import type { ProviderLook } from '../../trust/provider-look.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { ConfirmSpec } from '../shell/confirm-sheet/confirm-spec.js'
import type { PaymentFrame } from '../shell/confirm-sheet/payment-body.js'
import type { OwnSendFacts } from '../wallet/send-door.js'
import type { PayOffer } from './pay-offer.js'
import { OWN_SEND_ASKER, ownSendChips, ownSendRows } from './own-send-sheet.js'
import { priceWords } from './payment-routes.js'

const lightningOnly = (offer: PayOffer): boolean => offer.amount.unit === 'BTC' && offer.accepts.length > 0 && offer.accepts.every((accept) => sameAsset(accept.asset, LIGHTNING))

/** A BTC amount written as whole satoshis in groups of three: `0.00002100` is `2,100`. */
function groupedSats (value: string): string {
  const [whole = '0', fraction = ''] = value.split('.')
  const sats = BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, '0').slice(0, 8))
  return sats.toString().replace(/\B(?=(\d{3})+$)/g, ',')
}

/** The spec the sheet is asked with (a send made in the wallet is named as the person's own, with the rows main wrote for it): who asks (named as the address bar spells the site; the payment itself stays under `origin`) and for how much (read by the browser, not by the page), whether the page's files were checked, and the frame of the rows. */
export function specOf (origin: string, site: { readonly level: ScoreLevel | null, readonly provider?: string, readonly look?: ProviderLook }, offer: PayOffer, unprotected: boolean, frame: PaymentFrame, own?: OwnSendFacts): ConfirmSpec {
  const amount = priceWords(offer.amount.value, offer.amount.unit)
  // The amount of a link is the number its integration read out of it: the sheet says whose reading it is, in the name the integration gave itself, qualified when that would pass for the browser's.
  const readBy = offer.amountBy === undefined ? undefined : providerLine(providerNameShown(offer.amountBy, []), MAX_QUALIFIED_NAME)
  const amountRow = { label: 'Amount', value: readBy === undefined ? amount : `${amount}, as ${readBy} read it` }
  const rows = [
    amountRow,
    ...(offer.reference === undefined ? [] : [{ label: 'The page says', value: offer.reference, payload: true }]),
    ...(offer.deadlineAt === undefined ? [] : [{ label: 'Pay by', value: new Date(offer.deadlineAt).toISOString(), payload: true }])
  ]
  if (own !== undefined) {
    return {
      asker: { kind: 'internal', label: OWN_SEND_ASKER },
      verb: `send ${amount}`,
      code: 'PAY_0_1',
      facts: { headline: `Send ${amount}`, rows: [amountRow, ...ownSendRows(own)], chips: ownSendChips(own) },
      operationScore: frame.operationScore,
      risk: frame.risk,
      body: frame.body,
      confirmLabel: frame.confirmLabel
    }
  }
  return {
    asker: { kind: 'site', origin: BUILTIN_ADDRESSES.displayOrigin(origin), scoreLevel: site.level, ...(site.provider === undefined ? {} : { provider: site.provider }), ...(site.look === undefined ? {} : { look: site.look }) },
    verb: lightningOnly(offer) ? `pay ${groupedSats(offer.amount.value)} sats (Lightning)` : `pay ${amount}`,
    code: 'PAY_0_1',
    facts: { headline: `Pay ${amount}`, rows, chips: [] },
    operationScore: frame.operationScore,
    risk: frame.risk,
    body: frame.body,
    confirmLabel: frame.confirmLabel,
    ...(unprotected ? { unprotected: true as const } : {})
  }
}
