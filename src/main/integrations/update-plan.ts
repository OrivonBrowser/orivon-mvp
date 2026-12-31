// What moving the installed integrations of a site to the version its name leads to would do, and what refuses it. Compared with
// the declaration the person accepted for each integration (the snapshot its rows hold), never with the site's pin, which moves
// with every update of the site itself. Pure over the plan the loader read; it asks and writes nothing.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { NETWORK_FREE_TYPES } from '../../contracts/index.js'
import type { Integration } from '../../contracts/index.js'
import { contentCid } from '../../broker/policy/pin.js'
import type { Principal } from '../../broker/policy/principal.js'
import { declarationIdOf } from '../../integrations/load-rows.js'
import { keysOf } from '../../integrations/registry-model.js'
import { integrationWideningFrom, newCalls } from '../../loader/update-route.js'
import type { IntegrationWidening, LoadingChange } from '../../loader/load-result.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { BACKGROUND_GRANT_ID, BROWSER_CALLS_GRANT_ID } from '../../standards/risk-table.js'
import { browserCallsGrew } from './browser-calls.js'
import { GATEWAYS_GRANT_ID } from './gateway-words.js'
import { newFormsFact, resolverRow } from './name-form-words.js'
import type { UnreadHold } from './entry-codec.js'
import type { IntegrationsService } from './integrations-service.js'
import { runFilesOf, runnableRefusal } from './install-plan.js'
import { NAME_CALLS_GRANT_ID } from './name-call-words.js'
import { addedDoorLines } from './door-words.js'
import { keyUpdateRow } from './planned-grants.js'
import { programChanges } from './program-words.js'
import type { InstallPlan, InstallPlanDeps, PlanItem, PlannedGrant, PlannedUse, Refusal } from './install-plan.js'
import type { StandardsRead } from './planned-uses.js'
import { droppedIntegration, heldUpdateRefusal, keptBundle, typeWords, updateTooManyRows } from './install-refusals.js'
import type { KeptBundleKind } from './kept-words.js'

/**
 * `widened` and `type-changed` ask the person again; so does an integration that holds keys when its code is replaced, whether or not its declaration moved.
 * `moved`: the declaration differs and asks for nothing more. `same`: it is the declaration that was accepted, and, for one that holds keys, the files it was accepted
 * with. `removed`: the site no longer declares it. Nothing declares what to test it by, so an update
 * that would move the files it runs from is refused until the person removes it; a library is not, since it is kept by its declared
 * hash and runs the same whichever bundle the site serves.
 */
export type UpdateKind = 'widened' | 'type-changed' | 'moved' | 'same' | 'removed'

export interface UpdateItem {
  /** The registry id: the site's origin, then the declaration's id. */
  readonly id: string
  readonly principal: Principal
  readonly kind: UpdateKind
  /** The declaration the person accepted, and its hash. */
  readonly installed: Integration
  readonly installedHash: string
  /** What the site offers for it now; undefined for `removed`. */
  readonly next: PlanItem | undefined
  readonly widening: IntegrationWidening | undefined
  /** The grants and codes the person is asked about: only what is new, or everything for a type that changed. */
  readonly grants: readonly PlannedGrant[]
  readonly uses: readonly PlannedUse[]
  /** What else changed, in words, for the lines under the question. */
  readonly facts: readonly string[]
}

/**
 * The files the offered version carries, read against the integrations that hold keys and run from them, since a page declares no hash of its code: a declaration
 * that is the one accepted says nothing of whether the code behind it is.
 */
export interface OfferedFiles {
  /** The tree root of the offered files, which the update applies only if the files it fetches to pin are these. */
  readonly root: string
  /** The ids of the integrations that hold keys and run from the files, whose records hold the root of other files or none. */
  readonly moved: ReadonlySet<string>
}

export interface UpdatePlan {
  readonly origin: string
  /** Stands for the version offered: the content root, or, for a site not served from content, a digest of what it declares and of the files read for the integrations that hold keys. */
  readonly offeredKey: string
  readonly offered: InstallPlan
  /** The standards the offered uses were read against, when the version defines a code the browser does not hold yet; the browser's own otherwise. */
  readonly standards?: StandardsRead
  /** Set once the person was told, or pressed for the move: an Address list may then give the connected sites other addresses. */
  readonly listsAccepted?: boolean
  /** What a Keep is remembered as, when `offeredKey` does not tell the files offered apart from later ones under the same declarations. */
  readonly keptAs?: string
  /** Every integration of the site that is installed. */
  readonly items: readonly UpdateItem[]
  /** The offered files, read only when an integration that holds keys runs from files; undefined otherwise. */
  readonly files: OfferedFiles | undefined
  /** Some integration asks for more, is another type now, or holds keys and runs other code: the person is asked. */
  readonly asks: boolean
  /** Some declaration differs in more than what it takes away and asks for nothing more: the person is shown what changed. */
  readonly changes: boolean
  /** Why the update is never offered, when it is not: a check an offered declaration fails. */
  readonly refusals: readonly Refusal[]
}

export interface InstalledRow {
  readonly id: string
  readonly principal: Principal
  readonly declaration: Integration
  readonly declarationHash: string
}

const MOST_LISTED = 4
const MAX_LINE = 200

const clipped = (line: string): string => line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`

/** The schemes a protocol update newly serves, named in full: a scheme left to "and more" would be served unseen. */
function addedSchemes (installed: Integration, next: Integration): readonly string[] {
  return installed.type === 'protocol' && next.type === 'protocol' ? next.schemes.filter((scheme) => !installed.schemes.includes(scheme)) : []
}

/** The protocol rows an update added for schemes the installed integration did not serve, each as an item that lists only those, so the replace offer asks about them and no row the person had already answered for. */
export function protocolRowsAddedBy (items: readonly UpdateItem[]): readonly PlanItem[] {
  return items.flatMap((item) => {
    const next = item.next
    if (next === undefined || next.declaration.type !== 'protocol') return []
    const held = item.installed.type === 'protocol' ? item.installed.schemes : []
    const entries = next.entries.filter((entry) => !held.includes(entry.key))
    return entries.length === 0 ? [] : [{ ...next, entries }]
  })
}

const LOADING_WORDS: Readonly<Record<LoadingChange, string>> = {
  rows: 'It now adds a source to "Load sites from"',
  identity: 'The pages it serves are now judged under a content identity it reports',
  endpoints: 'It now reads servers that other integrations bring',
  names: 'It is now asked for names that opened in the browser before'
}

/**
 * Whether `next` differs from the accepted declaration only by permissions it no longer lists (capabilities, never wider here, uses and the
 * background run) and by its icon, which is judged whenever it is drawn.
 */
export function movesUnasked (installed: Integration, next: Integration): boolean {
  const rest = ({ capabilities: _capabilities, uses: _uses, background: _background, icon: _icon, ...others }: Integration & { readonly background?: boolean, readonly icon?: string }): object => others
  return isDeepStrictEqual(rest(installed), rest(next)) && (next.uses ?? []).every((use) => installed.uses?.some((was) => was.code === use.code && was.why === use.why) === true)
}

const NEW_CALLS_FACT = 'It now reads contract calls it did not read before'

/** The lines for a declaration that changed and asks for nothing more. */
function changeFacts (installed: Integration, next: Integration): readonly string[] {
  if (movesUnasked(installed, next)) return []
  const renamed = installed.name !== next.name
  const others = !movesUnasked({ ...installed, name: next.name }, next)
  return [...(renamed ? [`Its name changes from ${installed.name} to ${next.name}`] : []), ...(others ? ['What it declares about itself changes'] : [])].map(clipped)
}

function factsOf (installed: Integration, next: Integration, widening: IntegrationWidening | undefined, kind: UpdateKind): readonly string[] {
  if (kind === 'type-changed') return [`Its type changes from ${typeWords(installed.type)} to ${typeWords(next.type)}`]
  if (widening === undefined) return []
  const schemes = addedSchemes(installed, next)
  const provides = (widening.provides ?? []).filter((item) => !schemes.includes(item))
  const lines = [
    ...(widening.hosting === true ? ['It now runs another way'] : []),
    ...(provides.length === 0 ? [] : [`It now supplies ${provides.slice(0, MOST_LISTED).join(', ')}${provides.length > MOST_LISTED ? ' and more' : ''}`]),
    ...(widening.reach === true ? ['It now reaches an address it did not reach before'] : []),
    ...(newCalls(installed, next) ? [NEW_CALLS_FACT] : []),
    ...(widening.writtenAs === undefined ? [] : [newFormsFact(widening.writtenAs)]),
    ...(widening.loading ?? []).map((change) => LOADING_WORDS[change]),
    ...(widening.keys === true ? ['It now holds keys it did not hold before'] : []),
    ...(widening.capabilities?.includes('devices.hid') === true ? ['It now lists a device filter it did not list before'] : []),
    ...(widening.capabilities?.includes('media.camera') === true ? ['It now asks for the camera'] : []),
    ...(widening.capabilities?.includes('native.run') === true ? programChanges(installed.capabilities?.native?.programs ?? [], next.capabilities?.native?.programs ?? []) : []),
    ...(widening.panel === true ? ['It now draws a panel inside confirmations'] : []),
    ...(widening.definition === true && next.type === 'standard' ? [`It now defines ${next.code} another way, so sites that hold it will be asked again`] : [])
  ].map(clipped)
  return schemes.length === 0 ? lines : [`It now serves the pages of ${schemes.map((scheme) => `${scheme}://`).join(', ')} addresses in your browser`, ...lines]
}

/** The installed integrations of `origin`, one for each declaration, from the snapshot their rows hold. A row a declaration brings under an id of its own (`declaredRowsOf`) is no integration beside it: the site declares it as part of that one. */
export function installedOf (rows: readonly { readonly id: string, readonly principal?: Principal, readonly origin?: string, readonly builtIn: boolean, readonly declaration?: Integration, readonly declarationHash?: string }[], origin: string): readonly InstalledRow[] {
  const seen = new Map<string, InstalledRow>()
  for (const row of rows) {
    if (row.builtIn || row.origin !== origin || row.principal === undefined || row.declaration === undefined || row.declarationHash === undefined) continue
    const id = declarationIdOf({ id: row.id, builtIn: false, origin, declaration: row.declaration })
    if (!seen.has(id)) seen.set(id, { id, principal: row.principal, declaration: row.declaration, declarationHash: row.declarationHash })
  }
  return [...seen.values()]
}

/** Whether the integration is of a type that holds the person's keys: its update asks the person first, whatever it changes. */
export const holdsKeys = (declaration: Integration): boolean => (NETWORK_FREE_TYPES as readonly string[]).includes(declaration.type)

/** Whether the offered declaration's own row now says more than the accepted one's did: a resolver's codes add to its words, and a link scheme that opens payments is another row. */
function ownRowGrew (installed: Integration, next: Integration): boolean {
  if (installed.type === 'name-resolution' && next.type === 'name-resolution') return resolverRow(installed).words !== resolverRow(next).words
  return installed.type === 'link-scheme' && next.type === 'link-scheme' && next.opens === 'payment' && installed.opens !== 'payment'
}

/** Whether a row of the offered declaration asks about something the update widened: a capability kind, the hosts a name resolver newly lists or the contract calls it newly reads, or what its own row now says. */
function widenedRow (grant: PlannedGrant, widening: IntegrationWidening, installed: Integration, next: Integration): boolean {
  return (grant.id === next.type && (ownRowGrew(installed, next) || (widening.writtenAs ?? []).length > 0)) || (grant.id === NAME_CALLS_GRANT_ID && newCalls(installed, next)) || (grant.capability !== undefined && widening.capabilities?.includes(grant.capability) === true) || (grant.id === GATEWAYS_GRANT_ID && (widening.gateways ?? []).length > 0)
}

/** What an update is planned against: the registry, with the records, when they are held, that say what each integration was allowed. */
export interface UpdatePlanDeps { readonly integrations: InstallPlanDeps['integrations'] & Partial<Pick<IntegrationsService, 'grants'>> }

/** The uses of `next` whose held groups no longer mean what they did, so the person is asked about them again. */
function usesAnew (deps: UpdatePlanDeps, held: InstalledRow, next: PlanItem, redefined: ReadonlySet<string>): readonly PlannedUse[] {
  if (redefined.size === 0) return []
  const has = deps.integrations.grants?.get(held.principal)?.uses ?? []
  return next.uses.filter((use) => redefined.has(use.code) && has.some((granted) => granted.code === use.code))
}

/** A line for the standard that changes a code other sites' integrations were allowed to use: they lose it. */
function lossFacts (deps: UpdatePlanDeps, held: readonly InstalledRow[], codes: ReadonlySet<string>): readonly string[] {
  const ours = new Set(held.map((row) => row.principal))
  return [...codes].flatMap((code) => {
    const names = [...new Set(deps.integrations.entries().flatMap((entry) => {
      const uses = entry.principal === undefined || ours.has(entry.principal) ? undefined : deps.integrations.grants?.get(entry.principal)?.uses
      return uses?.some((use) => use.code === code) === true ? [entry.declaration?.name ?? entry.id] : []
    }))]
    return names.length === 0 ? [] : [clipped(`${names.slice(0, MOST_LISTED).join(', ')}${names.length > MOST_LISTED ? ' and more' : ''} will no longer be allowed to use ${code}`)]
  })
}

function itemOf (held: InstalledRow, offered: InstallPlan, files: OfferedFiles | undefined): UpdateItem {
  const next = offered.items.find((candidate) => candidate.id === held.id)
  const base = { id: held.id, principal: held.principal, installed: held.declaration, installedHash: held.declarationHash, next }
  if (next === undefined) return { ...base, kind: 'removed', widening: undefined, grants: [], uses: [], facts: [] }
  const widening = integrationWideningFrom(held.declaration, next.declaration)
  if (widening === 'type-changed') return { ...base, kind: 'type-changed', widening: undefined, grants: next.grants, uses: next.uses, facts: factsOf(held.declaration, next.declaration, undefined, 'type-changed') }
  const same = next.declarationHash === held.declarationHash
  // Code that holds keys is replaced only once the person says so, whatever else the version asks for, and even when the declaration is the one accepted: a page declares no
  // hash of its code, so the files themselves are what moved.
  const replaced = holdsKeys(next.declaration) && (!same || files?.moved.has(held.id) === true)
    ? [keyUpdateRow(next.declaration, next.grants.find((grant) => grant.id === next.declaration.type)?.risk)]
    : []
  if (widening === null || widening === 'removed') {
    if (replaced.length > 0) return { ...base, kind: 'widened', widening: undefined, grants: replaced, uses: [], facts: [] }
    // Calls it newly reads are no widening, so they ask nothing by themselves, but a version that moves with them names them: they are words on the signing sheet.
    const reads = newCalls(held.declaration, next.declaration)
    return { ...base, kind: same ? 'same' : 'moved', widening: undefined, grants: reads ? next.grants.filter((grant) => grant.id === NAME_CALLS_GRANT_ID) : [], uses: [], facts: same ? [] : [...changeFacts(held.declaration, next.declaration), ...(reads ? [NEW_CALLS_FACT] : [])] }
  }
  return {
    ...base,
    kind: 'widened',
    widening,
    grants: [...replaced, ...next.grants.filter((grant) => (widening.background === true && grant.id === BACKGROUND_GRANT_ID) || (grant.id === BROWSER_CALLS_GRANT_ID && browserCallsGrew(held.declaration, grant.covers)) || widenedRow(grant, widening, held.declaration, next.declaration))],
    uses: next.uses.filter((use) => widening.uses?.includes(use.code) === true),
    facts: [...factsOf(held.declaration, next.declaration, widening, 'widened'), ...addedDoorLines(held.declaration, next.declaration)]
  }
}

function offeredKeyOf (offered: InstallPlan, files: OfferedFiles | undefined): string {
  if (offered.root !== undefined) return contentCid(offered.root)
  const digest = createHash('sha256')
  for (const hash of offered.items.map((item) => item.declarationHash).sort()) digest.update(hash)
  if (files !== undefined) digest.update(files.root)
  return digest.digest('hex')
}

/**
 * The refusals that stop an update: every check of an install, on each declaration that would be installed. The gate on what this
 * build can run applies only where the type or the way of running changed, since what is installed passed it already. An update replaces
 * the rows an integration holds and needs no room for them: installed.json's room is asked only for the rows it adds, when the new declaration
 * lists more keys than the one accepted, which are refused together once the room is used. It adds no record, so grants.json's room is not asked.
 * An integration that a row or a record kept as the file has it also holds (one this build cannot read, or an older one past the cap) is not
 * updated: the change would leave that row or record at the declaration it had.
 */
function refusalsOf (deps: Pick<InstallPlanDeps, 'skipRunnableGate' | 'integrations'>, items: readonly UpdateItem[]): readonly Refusal[] {
  let room = deps.integrations.roomForRows()
  return items.flatMap((item) => {
    if (item.next === undefined) return item.installed.type !== 'library' && runFilesOf(item.installed).length > 0 ? [droppedIntegration(item.installed.name)] : []
    const moved = item.kind === 'type-changed' || effectiveHosting(item.next.declaration) !== effectiveHosting(item.installed)
    const gate = moved && deps.skipRunnableGate !== true ? runnableRefusal(item.next.declaration) : null
    const added = Math.max(0, item.next.entries.length - keysOf(item.installed).length)
    const full = added > room
    if (!full) room -= added
    const kept = item.kind !== 'same' && deps.integrations.holdsUnreadableId(item.id) ? [heldUpdateRefusal(deps.integrations, item.id, item.next.declaration.name)] : []
    return [...item.next.refusals.filter((refusal) => refusal.code !== 'too-many-rows'), ...kept, ...(full ? [updateTooManyRows(item.next.declaration.name)] : []), ...(gate === null ? [] : [gate])]
  })
}

/** The files of the site the moving integrations run from: what an update fetches and pins. */
export function filesNeededBy (items: readonly UpdateItem[]): readonly string[] {
  return [...new Set(items.flatMap((item) => item.next === undefined ? runFilesOf(item.installed) : item.next.files))]
}

/**
 * What the update of the integrations installed from the site `offered` was read from would be. `held` are those installed. `keptFiles`: a record this
 * build cannot read runs from the site's files, and it says how (`kept-bundle.ts`), so an update that moves them is refused before anything is asked. `files`: what
 * `keyFilesOf` read of the offered files, for the integrations that hold keys.
 */
export function planUpdate (deps: UpdatePlanDeps & Pick<InstallPlanDeps, 'skipRunnableGate'>, held: readonly InstalledRow[], offered: InstallPlan, keptFiles?: KeptBundleKind, files?: OfferedFiles, redefined: ReadonlySet<string> = new Set()): UpdatePlan {
  // A code a standard of the site stops defining is lost as one it redefines is.
  const lost = new Set(redefined)
  for (const row of held) {
    const next = offered.items.find((candidate) => candidate.id === row.id)?.declaration
    if (row.declaration.type === 'standard' && next !== undefined && (next.type !== 'standard' || next.code !== row.declaration.code)) lost.add(row.declaration.code)
  }
  const losses = lossFacts(deps, held, lost)
  const items = held.map((row): UpdateItem => {
    const made = itemOf(row, offered, files)
    if (made.next === undefined) return made
    const anew = usesAnew(deps, row, made.next, redefined).filter((use) => !made.uses.some((each) => each.code === use.code))
    const facts = made.installed.type === 'standard' ? [...made.facts, ...losses] : made.facts
    return anew.length === 0 ? { ...made, facts } : { ...made, facts, kind: made.kind === 'type-changed' ? made.kind : 'widened', uses: [...made.uses, ...anew] }
  })
  return {
    origin: offered.origin,
    offeredKey: offeredKeyOf(offered, files),
    offered,
    items,
    files,
    asks: items.some((item) => item.kind === 'widened' || item.kind === 'type-changed'),
    changes: items.some((item) => item.kind === 'moved' && item.next !== undefined && !movesUnasked(item.installed, item.next.declaration)),
    refusals: [...refusalsOf(deps, items), ...(keptFiles !== undefined && filesNeededBy(items).length > 0 ? [keptBundle(offered.origin, keptFiles)] : [])]
  }
}
