// What a payment is called in the panel of payments in progress: a site's payment by the amount and the site, a send made in the wallet page by who sent it.
import { isOwnSendRoot } from '../wallet/own-send-origin.js'
import type { StoredPayment } from './in-progress-model.js'

/** The name of a send made in the wallet page, which no site's name can read as: a site whose host is `wallet` is named by its host, never by this. */
const OWN_SEND_TITLE = 'Sent from your wallet'

const siteWords = (origin: string): string => origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')

export const titleOf = (payment: StoredPayment): string => isOwnSendRoot(payment.payer)
  ? `${OWN_SEND_TITLE}: ${payment.amount} ${payment.unit.symbol}`
  : `${payment.amount} ${payment.unit.symbol} to ${siteWords(payment.payer)}`
