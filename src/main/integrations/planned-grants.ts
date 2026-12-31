// The grants the install question lists for an integration, each with its risk from the one table: the grant of the type, and beside it the
// ones an Account, a protocol, a network node, a name resolver and a background run ask for, and one for each capability kind the declaration
// lists. Plain TypeScript over the declaration and the standards read.
import { namesBesideWildcard } from '../../broker/policy/connect-secure.js'
import { patternSetFromCapabilities } from '../../broker/policy/manifest-patterns.js'
import type { CapabilityKind, Integration, Pattern } from '../../contracts/index.js'
import { describeDeclaredLeg, readDeclaredLegs } from '../../payments/declared-legs.js'
import { isWalletDeclaration } from '../../integrations/dependency-graph.js'
import { SHARE_GROUP } from '../../standards/floors.js'
import { BACKGROUND_EXECUTION, BACKGROUND_GRANT_ID, BROAD_RISK, BROWSER_CALLS_GRANT_ID, RESOURCE_SHARING_WORDS, SHARE_GRANT_ID, capabilityRisk, codeGroupRisk, integrationGrantRow, paymentLinksRow, paymentRoutesRow, protocolSchemesRow } from '../../standards/risk-table.js'
import { offerCapability } from '../consent/capability-row.js'
import { joinCapped } from '../consent/grant-prompt-connect.js'
import { browserCallsOf } from './browser-calls.js'
import { CAPABILITY_GRANT_PREFIX, capabilityGrantId } from './capability-grant-id.js'
import { accountKindWords } from './capability-words.js'
import { CRYPTO_SEES, doorLines } from './door-words.js'
import { sendsDetail } from './crypto-nodes.js'
import { GATEWAYS_GRANT_ID, gatewaysRow } from './gateway-words.js'
import { resolverRow } from './name-form-words.js'
import { NAME_CALLS_GRANT_ID, nameCallsRow } from './name-call-words.js'
import { nativeWords } from './program-words.js'
import type { StandardsRead } from './planned-uses.js'
import { principalManifest } from './principal-manifest.js'

/** What the install prompt adds under an Account's grant: the browser cannot see what an Account does with a key it holds. */
export const ACCOUNT_DETAIL = 'Orivon cannot stop an Account from signing without asking.'

/** The line under a search engine's grant when it declares a keyword: what to type to use it, and that another engine holding the word keeps it. */
export const keywordDetail = (name: string, keyword: string): string => `Type "${keyword}" before a search to use ${name}, while no other engine holds that word. A keyword you gave an engine of your own is never taken.`

/** The row of a Crypto's grant: what it decides for every site the person uses the coin on. */
export const CRYPTO_WORDS = (coins: string): string => `Answers ${coins} for every site: builds what your account signs, and writes what you read about it`

/** A grant the install prompt lists for the integration itself, with its risk from the one table. */
export interface PlannedGrant {
  readonly id: string
  readonly risk: number
  readonly words: string
  readonly optional: boolean
  /** A second line under the words, for a grant that needs one the table's words cannot hold. */
  readonly detail?: string
  /** The words are a sentence of their own, shown without the type before them. */
  readonly own?: boolean
  /** An optional grant the question draws off: accepting the install never turns it on. Absent, an optional grant starts on. */
  readonly startsOff?: true
  /** The codes the grant is for, when asking again depends on them: an update that adds one the person did not accept asks the grant again. */
  readonly covers?: readonly string[]
  /** The capability kind the row asks for, when it is one the declaration lists in `capabilities`: the ledger holds it, never the integration's record. */
  readonly capability?: CapabilityKind
}

export { capabilityGrantId }

/** The id of the one row an update of an integration that holds keys asks, whatever it changes. It is a question only: nothing records it. */
export const UPDATE_KEYS_GRANT_ID = 'update-keys'

/**
 * The rows of an answer that the integration's record keeps. A capability kind is held by the ledger as a site's is, and the row that asks again
 * for an update of an integration that holds keys is answered by the update itself, so neither is written into the record.
 */
export function keptInRecord<Row extends { readonly id: string }> (rows: readonly Row[]): readonly Row[] {
  return rows.filter((row) => !row.id.startsWith(CAPABILITY_GRANT_PREFIX) && row.id !== UPDATE_KEYS_GRANT_ID)
}

/** The version a row is worded under: the words and the risk of a kind do not depend on it. */
const ROW_VERSION = '0.0.0'

/** What a row for connecting to any website adds when it also writes names out: a system proxy is given those by name (broker/system-proxy/README.md). */
function proxyNames (patterns: readonly Pattern[]): string | undefined {
  const names = [...new Set(namesBesideWildcard(patterns).map(({ host }) => host))]
  return names.length === 0 ? undefined : `Behind a proxy, the proxy looks these names up itself, so it can reach a server of its own network by them: ${joinCapped(names)}.`
}

/**
 * One required row for each kind the declaration lists in `capabilities`, in the words a site's prompt uses for the same kind (an Account's
 * USB devices and camera in the words of an Account, and the programs it runs by their titles and command lines, each with lines under them) with the site's sentence under it and the one risk table's risk
 * for the patterns the declaration names. A kind the declaration's own limits would not let be granted draws no row.
 */
export function capabilityRowsOf (declaration: Integration): readonly PlannedGrant[] {
  if (declaration.capabilities === undefined) return []
  const manifest = principalManifest(declaration, ROW_VERSION)
  return (Object.keys(patternSetFromCapabilities(declaration.capabilities)) as CapabilityKind[]).flatMap((kind): PlannedGrant[] => {
    const offer = offerCapability(manifest, kind)
    if (offer === undefined) return []
    const own = kind === 'native.run' ? nativeWords(declaration.capabilities?.native?.programs ?? []) : declaration.type === 'account' ? accountKindWords(kind, offer.patterns) : undefined
    // The sentence under a site's row names what the headline leaves out, such as a home-network address beside every website.
    const said = own === undefined ? offer.explanation?.replace(/\b(This|this|The) Web3site\b/g, '$1 integration') : own.detail
    const detail = [said, kind === 'https.connect' ? proxyNames(offer.patterns) : undefined].filter((line) => line !== undefined).join(' ') || undefined
    return [{ id: capabilityGrantId(kind), risk: capabilityRisk(kind, offer.patterns), words: own?.words ?? offer.message, optional: false, own: true, capability: kind, ...(detail === undefined ? {} : { detail }) }]
  })
}

/** The row an update of `declaration` asks when the integration holds keys, even if it asks for nothing more: the code that holds them is replaced. Under it, each name sites find it under, which the update may have added to. */
export function keyUpdateRow (declaration: Integration, risk: number = BROAD_RISK): PlannedGrant {
  const what = declaration.type === 'account' ? 'the code that holds your keys' : 'the code that builds what your account signs'
  const doors = doorLines(declaration)
  return { id: UPDATE_KEYS_GRANT_ID, risk, words: `Replaces ${what}`, optional: false, own: true, ...(doors.length === 0 ? {} : { detail: doors.join('\n') }) }
}

/** The risk of the grant to share resources: the highest of the `share` groups the codes a network node answers define, or undefined when none does. */
function sharingRisk (declaration: Integration, standards: StandardsRead): number | undefined {
  if (declaration.type !== 'network-node') return undefined
  const risks = declaration.codes.flatMap((code) => {
    const group = standards.view.groupsFor(code).includes(SHARE_GROUP) ? standards.view.lookup(code)?.groups[SHARE_GROUP] : undefined
    return group === undefined ? [] : [codeGroupRisk(group.risk, group.section)]
  })
  return risks.length === 0 ? undefined : Math.max(...risks)
}

/** The routes of a payment integration in the words the prompt shows; none when one of them cannot be read, and then the install is refused anyway. */
function routeWords (legs: readonly string[]): readonly string[] {
  const read = readDeclaredLegs(legs)
  return read.ok ? read.legs.map(describeDeclaredLeg) : []
}

/** The line under a protocol's row when it brings rows of the load order: it then supplies the files of websites that are not its own. */
const loadsSitesDetail = (rows: readonly { readonly record: string }[]): string =>
  `It is also added to "Load sites from": it can supply the files of any website whose name leads to a record of the type ${[...new Set(rows.map((row) => row.record))].join(', ')}.`

export function grantsOf (declaration: Integration, standards: StandardsRead): readonly PlannedGrant[] {
  // A library has no grants of its own: it runs with its caller's.
  if (declaration.type === 'library') return []
  const own = declaration.type === 'payment'
    ? paymentRoutesRow(routeWords(declaration.legs))
    : declaration.type === 'name-resolution' ? resolverRow(declaration)
    : declaration.type === 'protocol' ? protocolSchemesRow(declaration.schemes)
    : declaration.type === 'link-scheme' && declaration.opens === 'payment' ? paymentLinksRow(declaration.schemes) : integrationGrantRow(declaration.type)
  // A Crypto answers its coins for every site, so its row names them: that is what the person decides on.
  const coins = declaration.type === 'crypto' && isWalletDeclaration(declaration) ? declaration.codes.join(' and ') : undefined
  const doors = doorLines(declaration)
  const sends = declaration.type === 'crypto' ? sendsDetail(declaration.sends, standards.view) : undefined
  const sharing = sharingRisk(declaration, standards)
  // A network node that provides a code only the browser calls is asked for a grant of its own: what it answers is what a payment carries.
  const browserCalls = browserCallsOf(declaration, standards.view)
  return [
    coins === undefined
      ? { id: declaration.type, risk: own.risk, words: own.words, optional: false, ...(declaration.type === 'account' ? { detail: ACCOUNT_DETAIL } : declaration.type === 'search' && declaration.keyword !== undefined ? { detail: keywordDetail(declaration.name, declaration.keyword) } : declaration.type === 'protocol' && (declaration.loadRows ?? []).length > 0 ? { detail: loadsSitesDetail(declaration.loadRows ?? []) } : {}) }
      : { id: declaration.type, risk: own.risk, words: CRYPTO_WORDS(coins), optional: false, own: true, detail: [...(sends === undefined ? [] : [sends]), ...doors, CRYPTO_SEES].join('\n') },
    ...capabilityRowsOf(declaration),
    ...(declaration.background === true ? [{ id: BACKGROUND_GRANT_ID, risk: BACKGROUND_EXECUTION.risk, words: BACKGROUND_EXECUTION.words, optional: true }] : []),
    ...(sharing === undefined ? [] : [{ id: SHARE_GRANT_ID, risk: sharing, words: RESOURCE_SHARING_WORDS, optional: false }]),
    ...(browserCalls === undefined ? [] : [{ id: BROWSER_CALLS_GRANT_ID, risk: browserCalls.risk, words: browserCalls.words, optional: false, own: true, detail: browserCalls.detail, covers: browserCalls.codes }]),
    ...(declaration.type === 'name-resolution' && declaration.contracts !== undefined && declaration.contracts.length > 0 ? [{ id: NAME_CALLS_GRANT_ID, ...nameCallsRow(declaration.contracts), optional: false, own: true }] : []),
    ...(declaration.type === 'name-resolution' && declaration.gateways !== undefined && declaration.gateways.length > 0 ? [{ id: GATEWAYS_GRANT_ID, ...gatewaysRow(declaration.gateways), optional: false, own: true }] : [])
  ]
}

