// What the panel says of a leg that holds a key of its own: the step that waits for the person, what the integration's page says of it,
// the integration a payment cannot go on without, and what dismissing loses.
import { shown } from '../wallet/wallet-popover-view.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'
import type { AwayIntegration } from './runner-types.js'

/** The longest of an integration's own names and words the panel shows. */
const NAME_SHOWN = 60
const WORDS_SHOWN = 160

export const STEP_NOW = 'Now: a step of this payment is waiting for your signature'

export const STEP_IF_IT_STOPS = 'If it stops: the coins stay where this payment put them until you sign the step'

/** Dismissing a payment whose facilitator left a note and a key forgets both: the payments file is their only record. */
export const KEPT_DISMISS_RISK = 'Dismissing this also forgets what Orivon kept for this payment: coins locked to its key can no longer be taken back.'

export const awayWords = (away: AwayIntegration): string =>
  `This payment needs the integration from ${shown(away.site, NAME_SHOWN)}. ${away.off ? 'Turn it on' : 'Add it back'} in Integrations and the payment goes on by itself.`

/** The words of the integration's page about what the leg waits for, under its name, so that they are never read as Orivon's own. */
export const saidWords = (stored: StoredLeg): string =>
  stored.held?.words === undefined || stored.state === 'done' ? '' : ` ${shown(stored.leg.provider, NAME_SHOWN)} says: ${shown(stored.held.words, WORDS_SHOWN)}`

export function stepAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, NAME_SHOWN)}, the Account`
  return `Now: a step waits for ${who} this payment's key was made with. Make it the main Account, then use Ask again.`
}

/** Whether a leg of the payment holds a note and a key that may still be needed. */
export const holdsKeptKey = (payment: StoredPayment): boolean =>
  payment.legs.some((stored) => stored.held?.keep !== undefined && stored.held.key !== undefined && stored.state !== 'done' && stored.state !== 'refunded')
