// The words of the four questions an offered update raises (ADR-0056): the verified offer, the
// notice for one that is not, the Trust & Force confirmation and a failed download. Pure, like
// ./grant-prompt-render.ts: ./update-outcomes-prompt.ts shows them. The address leads every text,
// as it does in every question of this family; the name the manifest claims is a claim on its own line.

import { reasonText } from '../../trust/app-update-trust.js'
import { homeLine, originHost } from '../../trust/home-line.js'
import { RECORD_KEYS } from '../../protocols/resolution/record-keys.js'
import type { UpdateOffer } from '../install/app-updates.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'

export interface UpdateContent {
  readonly title: string
  readonly message: string
  readonly detail: string
  readonly warning: boolean
}

/** The reasons a question's text lists: a warning is drawn as a red fact of the question instead. */
const listed = (offer: UpdateOffer): UpdateOffer['reasons'] => offer.reasons.filter((reason) => reason !== 'warned')

/** The name moved to other content that carries the version number already in use. */
const sameVersion = (offer: UpdateOffer): boolean => offer.fromVersion === offer.toVersion

function versionLine (offer: UpdateOffer): string {
  if (sameVersion(offer)) return `A new build of version ${offer.toVersion}.`
  return offer.fromVersion === undefined ? `Version ${offer.toVersion}.` : `Version ${offer.fromVersion} to ${offer.toVersion}.`
}

/** What the manifest says about its home: information, since the evaluation's names decide whether an update is verified. A reason that already says it is not repeated. */
function homeInfo (offer: UpdateOffer): string[] {
  if (offer.reasons.includes('other-home')) return []
  const line = homeLine(originHost(offer.origin), offer.newDomain)
  return line === undefined ? [] : [line]
}

function claimLine (offer: UpdateOffer): string {
  return `Claims to be "${offer.claimedName}".`
}

/** The versions, and which text record of the name the new one comes from: the owner's contenthash is the default and is not named. */
function versionLines (offer: UpdateOffer): string[] {
  return offer.record === undefined ? [versionLine(offer)] : [versionLine(offer), `This version comes from its ${RECORD_KEYS[offer.record]} record.`]
}

export function describeVerifiedUpdate (offer: UpdateOffer): UpdateContent {
  const origin = formatOriginForDisplay(offer.origin)
  const level = offer.level === undefined ? [] : [`The Web3 Score provider rates this exact version Level ${String(offer.level)}.`]
  return {
    title: origin,
    message: `${origin} has updated the Web3site to a new version. Do you want to switch to the new version?`,
    detail: [claimLine(offer), ...versionLines(offer), ...homeInfo(offer), ...level, 'Your grants and data stay with the Web3site.'].join('\n'),
    warning: false
  }
}

export function describeUnverifiedUpdate (offer: UpdateOffer): UpdateContent {
  const origin = formatOriginForDisplay(offer.origin)
  const what = sameVersion(offer) ? 'now points at another build of this version of the Web3site' : offer.reasons.includes('not-newer') ? 'now points at another version of the Web3site' : 'has updated the Web3site to a new version'
  return {
    title: origin,
    message: `${origin} ${what}. Its Web3 Score has not been verified yet. To switch, open the key icon and choose Trust & Force update.`,
    detail: [claimLine(offer), ...versionLines(offer), ...homeInfo(offer), ...listed(offer).map((reason) => reasonText(reason, offer)), 'The version you have keeps running until you switch.'].join('\n'),
    warning: false
  }
}

export function describeForceUpdate (offer: UpdateOffer, held: readonly string[]): UpdateContent {
  const origin = formatOriginForDisplay(offer.origin)
  const carried = held.length === 0
    ? ['It holds no grants today. Its data carries over to the new version.']
    : ['These grants and its data carry over to the new version, which can use them as soon as it loads:', ...held.map((line) => `- ${line}`)]
  return {
    title: origin,
    message: `Switch ${origin} to a version nobody has verified?`,
    detail: [claimLine(offer), ...versionLines(offer), ...homeInfo(offer), ...listed(offer).map((reason) => reasonText(reason, offer)), ...carried].join('\n'),
    warning: true
  }
}

export function describeFailedUpdate (offer: UpdateOffer, reason: string): UpdateContent {
  const origin = formatOriginForDisplay(offer.origin)
  return {
    title: origin,
    message: `Could not switch ${origin} to the new version: ${reason}. The version you have keeps running, and the update is still offered.`,
    detail: versionLine(offer),
    warning: false
  }
}
