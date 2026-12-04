// The grants the install question lists for an integration, each with its risk from the one table: the grant of the type, and beside it the
// ones an Account, a protocol, a network node and a background run ask for. Plain TypeScript over the declaration and the standards read.
import type { Integration } from '../../contracts/index.js'
import { describeDeclaredLeg, readDeclaredLegs } from '../../payments/declared-legs.js'
import { isWalletDeclaration } from '../../integrations/dependency-graph.js'
import { SHARE_GROUP } from '../../standards/floors.js'
import { declaredNet, netGrantId, reachOf } from '../../standards/net-need.js'
import { BACKGROUND_EXECUTION, BACKGROUND_GRANT_ID, BROWSER_CALLS_GRANT_ID, CAMERA_GRANT_ID, HID_GRANT_ID, RESOURCE_SHARING_WORDS, SHARE_GRANT_ID, cameraAccessRow, codeGroupRisk, egressTypeRow, hidAccessRow, nameResolutionRow, netServerRow, paymentLinksRow, paymentRoutesRow, protocolSchemesRow } from '../../standards/risk-table.js'
import { browserCallsOf } from './browser-calls.js'
import { NAME_CALLS_GRANT_ID, nameCallsRow } from './name-call-words.js'
import { integrationSays } from './planned-uses.js'
import type { StandardsRead } from './planned-uses.js'

/** What the install prompt adds under an Account's grant: the browser cannot see what an Account does with a key it holds. */
export const ACCOUNT_DETAIL = 'Orivon cannot stop an Account from signing without asking.'

/** The line under a search engine's grant when it declares a keyword: what to type to use it, and that another engine holding the word keeps it. */
export const keywordDetail = (name: string, keyword: string): string => `Type "${keyword}" before a search to use ${name}, while no other engine holds that word. A keyword you gave an engine of your own is never taken.`

/** The row of a Crypto's grant: what it decides for every site the person uses the coin on. */
export const CRYPTO_WORDS = (coins: string): string => `Answers ${coins} for every site: builds what your account signs`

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
}

/** The second line of the row of a server an integration declares: an optional one says it is off, and both give the integration's own reason, led by its name as a use's is. */
const netDetail = (optional: boolean, name: string, why: string): string => [...(optional ? ['Off until you turn it on.'] : []), integrationSays(name, why)].filter((part) => part !== '').join(' ')

/** The grant of each server an integration declares in `net`: one row each, in the declaration's order, an optional one starting off. */
function netGrantsOf (declaration: Integration): readonly PlannedGrant[] {
  return (declaredNet(declaration) ?? []).map((need): PlannedGrant => {
    const optional = need.optional === true
    const row = netServerRow(need.server)
    return { id: netGrantId(need.server), risk: row.risk, words: row.words, optional, ...(optional ? { startsOff: true as const } : {}), own: true, detail: netDetail(optional, declaration.name, need.why) }
  })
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

export function grantsOf (declaration: Integration, standards: StandardsRead): readonly PlannedGrant[] {
  // A library has no grants of its own: it runs with its caller's.
  if (declaration.type === 'library') return []
  const own = declaration.type === 'payment'
    ? paymentRoutesRow(routeWords(declaration.legs))
    : declaration.type === 'name-resolution' ? nameResolutionRow(declaration.codes)
    : declaration.type === 'protocol' ? protocolSchemesRow(declaration.schemes, reachOf(declaration.net))
    : declaration.type === 'link-scheme' && declaration.opens === 'payment' ? paymentLinksRow(declaration.schemes) : egressTypeRow(declaration.type, reachOf(declaredNet(declaration)))
  // A Crypto answers its coins for every site, so its row names them: that is what the person decides on.
  const coins = declaration.type === 'crypto' && isWalletDeclaration(declaration) ? declaration.codes.join(' and ') : undefined
  const sharing = sharingRisk(declaration, standards)
  // A network node that provides a code only the browser calls is asked for a grant of its own: what it answers is what a payment carries.
  const browserCalls = browserCallsOf(declaration, standards.view)
  // An Account that lists device filters is offered them as a grant of their own, which the person can switch off and keep the Account.
  const devices = declaration.type === 'account' && declaration.hid !== undefined && declaration.hid.length > 0 ? hidAccessRow(declaration.hid) : undefined
  // The camera is offered the same way: a grant of its own, which the person can switch off and keep the Account.
  const camera = declaration.type === 'account' && declaration.camera === true ? cameraAccessRow() : undefined
  return [
    coins === undefined
      ? { id: declaration.type, risk: own.risk, words: own.words, optional: false, ...(declaration.type === 'account' ? { detail: ACCOUNT_DETAIL } : declaration.type === 'search' && declaration.keyword !== undefined ? { detail: keywordDetail(declaration.name, declaration.keyword) } : {}) }
      : { id: declaration.type, risk: own.risk, words: CRYPTO_WORDS(coins), optional: false, own: true },
    ...netGrantsOf(declaration),
    ...(devices === undefined ? [] : [{ id: HID_GRANT_ID, risk: devices.risk, words: devices.words, optional: true }]),
    ...(camera === undefined ? [] : [{ id: CAMERA_GRANT_ID, risk: camera.risk, words: camera.words, optional: true }]),
    ...(declaration.background === true ? [{ id: BACKGROUND_GRANT_ID, risk: BACKGROUND_EXECUTION.risk, words: BACKGROUND_EXECUTION.words, optional: true }] : []),
    ...(sharing === undefined ? [] : [{ id: SHARE_GRANT_ID, risk: sharing, words: RESOURCE_SHARING_WORDS, optional: false }]),
    ...(browserCalls === undefined ? [] : [{ id: BROWSER_CALLS_GRANT_ID, risk: browserCalls.risk, words: browserCalls.words, optional: false, own: true, detail: browserCalls.detail, covers: browserCalls.codes }]),
    ...(declaration.type === 'name-resolution' && declaration.contracts !== undefined && declaration.contracts.length > 0 ? [{ id: NAME_CALLS_GRANT_ID, ...nameCallsRow(declaration.contracts), optional: false, own: true }] : [])
  ]
}

