// Where a signature is asked, and in whose name. A call that a site's page started, directly or through integrations
// working for it, is asked on that page's own tab, found from the web contents the transport saw, and only while the
// tab's top frame is still on the site: never on "a tab of that origin". When the tab has gone, left the site, or the
// page was no tab, nothing is asked. Only a chain with no site at its root, a background integration's own work, has no
// tab to ask on, and is asked on the wallet's page instead.
import { AGENT_ORIGIN } from '../../builtin-agent/declaration.js'
import { NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL, WALLET_SERVED_INTERNALS, parsePrincipal } from '../../broker/policy/principal.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { ProviderLook } from '../../trust/provider-look.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import { AGENT_SHOWN } from '../builtin-agent/shown-origin.js'
import type { ConfirmAsker } from '../shell/confirm-sheet/confirm-spec.js'
import type { ServedParties } from '../standards/standard-router.js'

export interface PlaceDeps {
  /** The web contents with this id, as the router recorded it for a chain, or undefined when there are none now. */
  readonly contentsById: (id: number) => unknown
  /** Whether the top frame of `contents` is on `key` (a site's origin key) and the contents are alive. */
  readonly stillOnContents: (contents: unknown, key: string) => boolean
}

export type Place =
  | { readonly kind: 'tab', readonly contents: unknown, readonly stillOn: () => boolean, readonly root: string }
  | { readonly kind: 'anchored', readonly principal: string, /** A payment leg that runs with no tab: asked as the browser's own work, naming the site it pays. */ readonly payment?: true }
  | { readonly kind: 'none' }

const NONE: Place = { kind: 'none' }

/** The principal whose request the whole chain serves: the page's site, or the integration that started it. */
export const rootOf = (parties: ServedParties): string => parties.onBehalfOf ?? parties.caller

export function placeOf (parties: ServedParties, deps: PlaceDeps): Place {
  const root = rootOf(parties)
  const parsed = parsePrincipal(root)
  if (parsed === null) return NONE
  if (parsed.kind === 'integration') return { kind: 'anchored', principal: root }
  if (parsed.kind === 'internal') return NONE
  // Only main's own payments caller, told by main that no tab caused this leg: a page's call is never anchored, and a tab that left is not a reason to open one.
  if (parties.caller === PAYMENTS_PRINCIPAL && parties.internal === true && parties.background === true && parties.sender === undefined && parsed.kind === 'site') return { kind: 'anchored', principal: root, payment: true }
  const { page } = parties
  const contents = page !== undefined ? page.contents() : parties.sender === undefined ? undefined : deps.contentsById(parties.sender)
  if (typeof contents !== 'object' || contents === null) return NONE
  return {
    kind: 'tab',
    contents,
    root,
    stillOn: page !== undefined ? () => page.stillOn(root) : () => deps.stillOnContents(contents, root)
  }
}

/** What the person's Web3 Score says of a site: its level, or null when none is known in time. */
export interface SiteScore {
  readonly level: ScoreLevel | null
  readonly provider?: string
  /** How the provider that judged the site draws its verdict, when it draws anything of its own. */
  readonly look?: ProviderLook
}

export interface Asking {
  readonly asker: ConfirmAsker
  /** The site a nested call is for, when the asker is an integration working for it. */
  readonly onBehalfOf?: string
}

/** The origin of a principal that is a site, an integration's own origin, or undefined for one that has none. */
export function originOf (principal: string): string | undefined {
  const parsed = parsePrincipal(principal)
  return parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
}

/** The site as a person reads it in a line: the origin without its scheme. */
const siteWords = (origin: string): string => origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')

/** A site as the address bar spells it (`ipfs://name` for a name served from an IPFS record). The sheet only names the site: the place, the grants and every decision keep the origin. */
const shown = (origin: string): string => BUILTIN_ADDRESSES.displayOrigin(origin)

function integrationLabel (principal: string): string {
  const origin = originOf(principal)
  if (origin === undefined) return 'An integration'
  return origin === AGENT_ORIGIN ? AGENT_SHOWN : `The integration from ${shown(origin)}`
}

/**
 * Who the sheet names. A site that asks for itself is named with its score. An integration working for a site is named as
 * the integration, with the site it works for beside it; the site's score is not put on the integration's word.
 */
export async function askingFor (place: Place, parties: ServedParties, scoreOf: (contents: unknown, origin: string) => Promise<SiteScore>): Promise<Asking> {
  if (place.kind === 'anchored' && place.payment === true) return { asker: { kind: 'internal', label: `A payment in progress (${siteWords(place.principal)})` } }
  if (place.kind === 'anchored') return { asker: { kind: 'internal', label: integrationLabel(WALLET_SERVED_INTERNALS.includes(parties.caller) || parties.caller === NAMES_PRINCIPAL ? place.principal : parties.caller) } }
  if (place.kind === 'none') return { asker: { kind: 'internal', label: 'Unknown' } }
  // A payment signs in the name of the site it pays, a series of file transactions in the name of the site that stores the files, and a name change in the name of the site that asked for it: the sheet names that site, never the browser's own caller.
  if (parties.caller === place.root || WALLET_SERVED_INTERNALS.includes(parties.caller) || parties.caller === NAMES_PRINCIPAL) {
    const score = await scoreOf(place.contents, place.root).catch((): SiteScore => ({ level: null }))
    return { asker: { kind: 'site', origin: shown(place.root), scoreLevel: score.level, ...(score.provider === undefined ? {} : { provider: score.provider }), ...(score.look === undefined ? {} : { look: score.look }) } }
  }
  return { asker: { kind: 'internal', label: integrationLabel(parties.caller) }, onBehalfOf: shown(place.root) }
}
