// The reach-class refusals: an integration that can carry data out of the browser gets no code that reaches the person's keys or payments, a type
// that holds keys or addresses gets no code that can carry data out, and no type but an AI agent and those that act as a site does uses a code that reaches keys
// beside another that can carry data out.
// What can carry data out of the browser is what the declaration asks for: a member of `NETWORK_CAPABILITIES`, whose `net` holds the socket kinds of a type's own
// connections, so a type that declares none opens no connection of its own. A declaration also passes data on without one: a tab loads what it puts out
// (the pages of a type of `TAB_PAGE_TYPES` and the answers it provides to a group for which `answerReachesTab` holds), and any principal but the browser may call
// a group it provides (`answersOthers`), so it can put what it knows into an answer. What a code can carry out through the browser's own codes is the list of `CHANNEL_WORDS`.
// A declaration that opens no connection of its own may use the wallet's codes, each use confirmed on a sheet as a site's is; one that passes data on is also refused the
// uses that give it knowledge it holds with no sheet per call, and the signing groups (`standingKnowledge`). A code the browser holds no definition of fails closed: what it reaches is not known.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { NETWORK_CAPABILITIES } from '../../contracts/index.js'
import type { Integration, StandardCode } from '../../contracts/index.js'
import { providesOf } from '../../integrations/dependency-graph.js'
import { nodeKindOf } from '../../standards/module-format.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { runsPrograms } from './declared-sockets.js'
import { transportOf } from './account-checks.js'
import { egressKeys, notOrivonsCode, programNotForAModel, sendsOut, sendsOutBesideKeys, unknownReach } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { PlannedUse } from './planned-uses.js'
import { HOLDS_WALLET_AND_WEB, REACH_CLASS_BY_TYPE, SECRET_HOLDERS, TAB_PAGE_TYPES, answerReachesTab, isOfficialModule, listedChannels } from './reach-tables.js'

/** What the reach checks read of the browser's standards: the codes' definitions, the groups a code covers and who may call each group. */
export type ReachView = Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'isBrowserOnly' | 'isCoreAnswered'>

/** A refusal and the code of the use it is about. */
export interface UseRefusal {
  readonly code: StandardCode
  readonly refusal: Refusal
}

/** Whether the declaration asks for a way to carry data out: a network capability, the socket kinds of `net` among them. */
export function asksForNetwork (declaration: Integration): boolean {
  return NETWORK_CAPABILITIES.some((kind) => declaration.capabilities?.[kind] !== undefined)
}

/**
 * Whether a tab loads what the declaration puts out: its type serves pages (`TAB_PAGE_TYPES`), or it provides a group whose answer a tab loads
 * (`answerReachesTab`), read from the groups the code covers, so a profile that leaves the group out does not count. The pages and records of one that does
 * are the ones a site's page can carry out, so no capability it declares or leaves out changes it.
 */
export function reachesTab (declaration: Integration, view: Pick<StandardRegistryView, 'lookup' | 'groupsFor'>): boolean {
  if (TAB_PAGE_TYPES.has(declaration.type)) return true
  return providesOf(declaration).some((code) => {
    const module = view.lookup(code)
    return module !== null && view.groupsFor(code).some((group) => answerReachesTab(module, group))
  })
}

/**
 * Whether a principal other than the browser may call a group the declaration provides: a group of a provided code that is neither the browser's alone nor one the
 * browser answers itself. A site or an integration that calls it names itself to the provider, which can answer it with whatever it knows, so the answer is a way to pass
 * data on whatever the declaration declares. A provided code the browser holds no definition of counts: who may call it is not known.
 */
export function answersOthers (declaration: Integration, view: Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'isBrowserOnly' | 'isCoreAnswered'>): boolean {
  return providesOf(declaration).some((code) =>
    view.lookup(code) === null || view.groupsFor(code).some((group) => !view.isBrowserOnly(code, group) && !view.isCoreAnswered(code, group)))
}

/**
 * The uses refused to a declaration that passes data on and declares no network of its own: those that give it knowledge it could put into an answer, or that the person
 * could confirm only without seeing the sites an answer reaches. A group of the `addresses` section of a code Orivon ships (the person's address), any group of a Crypto a third
 * party defines, any group of the `account` section (what a signature or a decryption reveals, such as the address, reaches every site the integration answers later, and
 * the sheet names the integration or the one site that called, never those), and a code the browser holds no definition of. The `payments` section stays allowed, each
 * payment confirmed on a sheet, and so does a group the browser answers itself that pays from the calling site's address (the plan of storage transactions, which the browser
 * pays only for a call a site started). A group of the `write` section that signs from the caller's own address (`ETH_0_1`'s `series`) passes this verdict with no site rule: no profile
 * of the code lists it alone, so a profile of its own for it must also give its call the site rule (`SessionOptions.forSite`). A declaration that declares a network is refused every
 * code that reaches keys instead.
 */
function standingKnowledge (type: Integration['type'], uses: readonly PlannedUse[], view: Pick<StandardRegistryView, 'lookup'>): readonly UseRefusal[] {
  return uses.flatMap((use): UseRefusal[] => {
    if (!use.defined) return [{ code: use.code, refusal: unknownReach(type, use.code) }]
    const holdsAddress = use.official ? use.groups.some((group) => group.section === 'addresses') : view.lookup(use.code)?.kind === 'crypto'
    const signs = use.groups.some((group) => group.section === 'account')
    return holdsAddress || signs ? [{ code: use.code, refusal: egressKeys(type, use.code) }] : []
  })
}

/**
 * The codes that can send data out, used beside a different code that reaches keys, addresses or payments. A use that is both (a storage plan's group of the
 * wallet's own code) is not beside itself: the person confirms each thing it signs. Read from `CHANNEL_WORDS`, so no code is named here: what one use shows an
 * integration, another may place on a network through the browser. Refused to every type the person is not asked about as they are about a site, but an AI agent's
 * (`HOLDS_WALLET_AND_WEB`). A declaration that asks for a network has no key use at all (`network`).
 */
function keysBesideDataOut (type: Integration['type'], uses: readonly PlannedUse[]): readonly UseRefusal[] {
  return uses.flatMap((use): UseRefusal[] => {
    const key = uses.find((other) => other.reachesKeys && other.code !== use.code)
    if (key === undefined) return []
    return listedChannels(moduleCodeOf(use.code) ?? use.code, use.groups).map((channel) => ({ code: use.code, refusal: sendsOutBesideKeys(type, use.code, channel, key.code) }))
  })
}

/** Whether an AI agent holds what reaches the person's keys or payments beside what can send data out: the pair its install question names (`HOLDS_WALLET_AND_WEB`). */
export const holdsWalletAndWeb = (type: Integration['type'], uses: readonly PlannedUse[]): boolean => HOLDS_WALLET_AND_WEB.has(type) && keysBesideDataOut(type, uses).length > 0

/**
 * Whether `next` reaches what `held`, the uses the person accepted before, did not: the person's keys, addresses or payments through a code it did not use (one the browser holds
 * no definition of counts, since what it reaches is not known), or those beside what can send data out. A question that adds either is the person's to answer.
 */
export function reachGrew (type: Integration['type'], held: readonly PlannedUse[], next: readonly PlannedUse[]): boolean {
  const added = next.filter((use) => !held.some((before) => before.code === use.code))
  return added.some((use) => use.reachesKeys || !use.defined) || (keysBesideDataOut(type, next).length > 0 && keysBesideDataOut(type, held).length === 0)
}

/**
 * A program runs for an AI model only: a declaration that names one is refused unless every code it provides is a model node's and Orivon's own. What a code of a third
 * party is for is its definer's word, so an integration could define one of its own and call it a model's. A code this build holds no definition of is no model's.
 */
export function programRefusals (declaration: Integration, view: Pick<StandardRegistryView, 'lookup'>): readonly UseRefusal[] {
  if (!runsPrograms(declaration)) return []
  return providesOf(declaration).filter((code) => {
    const module = view.lookup(code)
    return module === null || !isOfficialModule(module) || nodeKindOf(module) !== 'model'
  }).slice(0, 1).map((code) => ({ code, refusal: programNotForAModel(declaration.name) }))
}

/** Every refusal of the reach checks with the code of the use it is about, in the order `reachRefusals` gives them. */
function reachVerdicts (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): readonly UseRefusal[] {
  const { type } = declaration
  const declared = asksForNetwork(declaration)
  const tab = reachesTab(declaration, view)
  const keyUses = (): readonly UseRefusal[] => uses.filter((use) => use.reachesKeys || !use.defined).map((use) => ({ code: use.code, refusal: use.defined ? egressKeys(type, use.code) : unknownReach(type, use.code) }))
  if (!SECRET_HOLDERS.has(type)) {
    const network = declared ? keyUses() : tab || answersOthers(declaration, view) ? standingKnowledge(type, uses, view) : []
    return [...programRefusals(declaration, view), ...network, ...(declared || REACH_CLASS_BY_TYPE[type] === 'open' || HOLDS_WALLET_AND_WEB.has(type) ? [] : keysBesideDataOut(type, uses))]
  }
  return [...(declared || tab ? keyUses() : []), ...uses.flatMap((use): UseRefusal[] => {
    if (!use.official) return [{ code: use.code, refusal: notOrivonsCode(type, use.code) }]
    return use.flags.map((flag) => ({ code: use.code, refusal: sendsOut(type, use.code, flag) }))
  })]
}

export function reachRefusals (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): readonly Refusal[] {
  return reachVerdicts(declaration, uses, view).map((verdict) => verdict.refusal)
}

/** An Account's transport, the one network code its keys are reached through, is left out of the uses an install holds it to. */
const heldUses = (declaration: Integration, uses: readonly PlannedUse[]): readonly PlannedUse[] =>
  declaration.type === 'account' ? uses.filter((use) => use.code !== transportOf(declaration)) : uses

/** `reachRefusals` as an install asks it. */
export function installReachRefusals (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): readonly Refusal[] {
  return reachRefusals(declaration, heldUses(declaration, uses), view)
}

/** `installReachRefusals`, each with the code of the use it is about: what an installed integration is held to again when a rule has changed. */
export function installReachVerdicts (declaration: Integration, uses: readonly PlannedUse[], view: ReachView): readonly UseRefusal[] {
  return reachVerdicts(declaration, heldUses(declaration, uses), view)
}
