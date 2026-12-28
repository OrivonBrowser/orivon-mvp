// Moves a profile's copy of a site the build carries to the files this build holds, at the start and with no network: the update an installed site takes, with the build's files served as the site.
// Each build's copy is considered once for each site; why it is so is in DESIGN.md.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { widenedKinds } from '../../broker/policy/manifest-patterns.js'
import { compareVersions } from '../../broker/policy/version-order.js'
import type { Integration } from '../../contracts/index.js'
import { judgePublisher } from '../../integrations/publisher.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { runsPrograms } from '../integrations/declared-sockets.js'
import { originOf } from '../integrations/install-entry-points.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import { createIntegrationUpdates } from '../integrations/integration-updates.js'
import type { UpdateExtras, UpdateOutcome } from '../integrations/integration-updates.js'
import { plannedUses } from '../integrations/planned-uses.js'
import { reachGrew } from '../integrations/reach-checks.js'
import { INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import type { Turns } from '../integrations/turns.js'
import { createUpdateKept } from '../integrations/update-kept.js'
import { UPDATE } from '../integrations/update-prompt.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { AddressesAfter } from '../wallet/carried-addresses.js'
import { listedFiles, manifestOf } from '../shipped-bundle/listed-files.js'
import { answerAsDrawn } from './as-drawn.js'
import { answeredFromRecord, requiredUseLeftOff } from './carried-answers.js'
import type { ListedSite } from './listed.js'
import { overFiles } from './over-files.js'
import { checkSnapshot } from './snapshot.js'

/** The builds' copies this profile has been through: for each site, the hash of the last one. */
export const CARRIED_MOVES_FILE = 'preinstalled-moves.json'

/** What a move needs beyond the install's own parts. */
export interface MoveExtras extends Pick<UpdateExtras, 'hosts' | 'relaunch'> {
  /** Reads the address of each site connected to the coin of `row` before its files move; what it answers says, of the row after the move, which site meets another address and which could not be compared. */
  readonly addressesKept?: (row: IntegrationEntry) => Promise<(moved: IntegrationEntry) => Promise<AddressesAfter>>
}

export interface CarriedMoveDeps {
  readonly install: InstallRunDeps
  readonly turns: Turns
  readonly userData: string
  readonly privateSession: boolean
  readonly sites: readonly ListedSite[]
  readonly moves: MoveExtras
  /** What the build vouches for about the files of `listed`, given to the update as the first start gives it to the install. */
  readonly vouched: (listed: ListedSite, origin: string, files: Files) => Partial<InstallRunDeps>
  readonly quit?: { readonly quitting: () => boolean }
}

type Files = ReadonlyMap<string, Uint8Array>

/** The update question answered as the first start answers the install question: every switch and number as drawn. */
const answerUpdate = (spec: QuestionSpec): QuestionResult => spec.kind === 'consent' && spec.buttons[UPDATE] === 'Update'
  ? answerAsDrawn({ ...spec, buttons: spec.buttons.map((button, index) => index === UPDATE ? 'Add to browser' : button) })
  : { response: spec.cancelId, checkboxChecked: false }

function readSettled (path: string): Map<string, string> {
  try {
    const read = JSON.parse(readFileSync(path, 'utf8')) as { settled?: Record<string, unknown> }
    return new Map(Object.entries(read.settled ?? {}).flatMap(([origin, hash]) => typeof hash === 'string' ? [[origin, hash] as const] : []))
  } catch {
    // Absent, or not ours to read: every site is considered again, which moves only what differs from the build.
    return new Map()
  }
}

function note (origin: string, why: string): void {
  noteProblem({ area: 'integration', code: 'carried-copy-kept', summary: 'A package this browser carries stays at the version your profile held, because it could not be moved to this version\'s copy. It keeps working, and it is tried again at the next start.', detail: `${origin}: ${why}` })
}

/** Says which sites moved with a copy whose addresses could not be compared: a copy this browser cannot use is not kept for them. */
function noteUncompared (origin: string, sites: readonly string[]): void {
  console.warn(`[preinstalled] ${origin} moved to this version's copy, and the addresses of ${sites.join(', ')} could not be compared with the ones they had`)
  noteProblem({ area: 'integration', code: 'carried-copy-uncompared', summary: 'A package this browser carries moved to this version\'s copy, and the addresses some connected sites had could not be compared with the ones it gives. Look at the address a site shows you before you are paid to it.', detail: `${origin}: ${sites.join(', ')}` })
}

/** The pinned files of `origin`, as `filesFetch` serves a site; undefined unless they are the whole bundle the pin records. */
async function pinnedFiles (install: InstallRunDeps, origin: string): Promise<Files | undefined> {
  const files = new Map<string, Uint8Array>()
  const manifest = await install.bundles.readFile(origin, MANIFEST_PATH)
  if (manifest === undefined) return undefined
  files.set(MANIFEST_PATH, manifest)
  const read = manifestOf(files)
  if (!read.ok) return undefined
  for (const path of [read.manifest.entry, ...read.manifest.assets ?? []]) {
    const canonical = entryCanonicalPath(origin, path)
    const bytes = canonical === null ? undefined : await install.bundles.readFile(origin, path)
    if (canonical === null || bytes === undefined) return undefined
    files.set(canonical, bytes)
  }
  const listed = await listedFiles(origin, files)
  return listed.ok && listed.bundleHash === await install.bundles.pinnedHash(origin) ? files : undefined
}

/** The update of what is installed from `origin` to `files`, through the path an installed site's update takes. */
async function moveTo (deps: CarriedMoveDeps, listed: ListedSite, origin: string, files: Files): Promise<UpdateOutcome> {
  const { updates: _updates, replaceOffer: _replaceOffer, agentSwitch: _agentSwitch, connectionOf: _connectionOf, siteExtensions: _siteExtensions, ...base } = deps.install
  const updates = createIntegrationUpdates({
    ...base,
    ...overFiles(base, deps.userData, origin, files, true),
    ...deps.vouched(listed, origin, files),
    ask: async (_caller, spec) => answerUpdate(spec),
    answered: (update, answers) => answeredFromRecord(update, answers, (principal) => base.integrations.grants.get(principal), base.use, base.standards),
    publisher: async () => ({ ok: true, publisher: listed.site.publisher }),
    hosts: deps.moves.hosts,
    relaunch: deps.moves.relaunch,
    kept: createUpdateKept({ userData: undefined }),
    paused: () => false
  }, deps.turns)
  return await updates.reload(origin)
}

/** Whether what is held is not what the build lists: other files, or, for an integration that runs from none, another declaration. Reads no file. */
function differs (deps: CarriedMoveDeps, listed: ListedSite, origin: string, held: ReturnType<InstallRunDeps['integrations']['grants']['list']>): boolean {
  if (held.some((grant) => grant.bundleHash !== undefined && grant.bundleHash !== listed.site.bundleHash)) return true
  const offered = new Map((listed.declarations ?? []).map((declaration) => [declaration.id, declarationHashOf(declaration)]))
  return deps.install.integrations.entries().some((row) => !row.builtIn && row.origin === origin && row.declaration !== undefined && offered.has(row.declaration.id) && offered.get(row.declaration.id) !== row.declarationHash)
}

/**
 * What `offered` asks of an integration held from `origin` that only the person may answer, or undefined when it asks for nothing of the kind: a program they did not allow as it is described
 * now, which runs as them, a reach into the wallet it did not have (`reachGrew`), or a use it now cannot do without that their record does not hold (`requiredUseLeftOff`). The update question is answered here with nobody there, so such a copy waits for them: the update
 * of the site itself asks.
 */
function onlyThePersonMayAllow (install: Pick<InstallRunDeps, 'integrations' | 'standards'>, origin: string, offered: readonly Integration[]): string | undefined {
  for (const { builtIn, origin: from, declaration: held, principal } of install.integrations.entries()) {
    const next = builtIn || from !== origin || held === undefined ? undefined : offered.find((declaration) => declaration.id === held.id)
    if (held === undefined || next === undefined) continue
    if (runsPrograms(next) && widenedKinds(held.capabilities, next.capabilities).includes('native.run')) return 'it asks to run a program on this computer that only the person may allow'
    if (reachGrew(next.type, plannedUses(held, install.standards), plannedUses(next, install.standards))) return 'it asks for a use of the wallet it did not have, which only the person may allow'
    const off = principal === undefined ? undefined : requiredUseLeftOff(held, next, install.integrations.grants.get(principal), install.standards)
    if (off !== undefined) return `it now cannot do without ${off}, which is off or partly off, and only the person may turn it on`
  }
  return undefined
}

/** Why the build's copy did not take the place of the one held, or undefined once it did (or there is nothing for it to replace). */
async function move (deps: CarriedMoveDeps, listed: ListedSite, origin: string): Promise<string | undefined> {
  const { integrations } = deps.install
  const held = integrations.grants.list().filter((grant) => grant.origin === origin)
  if (held.length === 0 || !differs(deps, listed, origin, held)) return undefined
  if (held.some((grant) => grant.stopped !== undefined || integrations.grants.stopped().has(grant.principal))) return 'an integration of it is stopped'
  // A publisher other than the one the build records would stop the integration at the update; the copy stays as it is instead.
  if (held.some((grant) => judgePublisher(grant.publisher, { ok: true, publisher: listed.site.publisher }) !== 'same')) return 'it was added from a publisher other than the one this version records'
  if (listed.read === undefined) return 'this version carries none of its files'
  const files = await checkSnapshot(listed.site, await listed.read())
  const read = manifestOf(files)
  if (!read.ok) return read.reason
  // The site itself may have published a newer version than the build carries: that one is not taken back.
  if (held.some((grant) => grant.version !== undefined && (compareVersions(grant.version, read.manifest.version) ?? 0) > 0)) return undefined
  const theirs = onlyThePersonMayAllow(deps.install, origin, read.manifest.integrations ?? [])
  if (theirs !== undefined) return theirs
  const cryptos = integrations.entries().filter((row) => !row.builtIn && row.origin === origin && row.type === 'crypto' && row.state === 'on')
  const { addressesKept } = deps.moves
  const earlier = cryptos.length === 0 || addressesKept === undefined ? undefined : await pinnedFiles(deps.install, origin)
  // Spelled by the copy in place: after the move nothing is left to ask what a site's address was.
  const checks = addressesKept === undefined ? [] : await Promise.all(cryptos.map(async (row) => ({ row, kept: await addressesKept(row) })))
  const outcome = await moveTo(deps, listed, origin, files)
  if (outcome.outcome === 'none') return undefined
  if (outcome.outcome !== 'updated') return outcome.outcome === 'refused' ? outcome.words.join(' ') : `the update ended as ${outcome.outcome}`
  const uncompared = new Set<string>()
  for (const { row: before, kept } of checks) {
    const row = integrations.entries().find((entry) => entry.id === before.id && entry.key === before.key)
    const after = row === undefined ? undefined : await kept(row)
    if (after?.moved !== undefined) {
      const back = earlier === undefined ? undefined : await moveTo(deps, listed, origin, earlier)
      return `the address of ${after.moved} would change under this version's copy${back?.outcome === 'updated' ? '' : ', and the earlier copy could not be put back'}`
    }
    for (const site of after?.unchecked ?? []) uncompared.add(site)
  }
  if (uncompared.size > 0) noteUncompared(origin, [...uncompared])
  return undefined
}

const hashes = (deps: CarriedMoveDeps, origin: string): string => deps.install.integrations.entries().flatMap((row) => !row.builtIn && row.origin === origin ? [`${row.id}=${row.declarationHash ?? ''}`] : []).join()

/** Moves each listed site's copy that differs from this build's, once for each build. Never rejects: what could not be moved is noted and tried at the next start. */
export async function moveCarriedCopies (deps: CarriedMoveDeps): Promise<readonly string[]> {
  if (deps.privateSession) return []
  const path = join(deps.userData, INTEGRATIONS_DIR, CARRIED_MOVES_FILE)
  const settled = readSettled(path)
  const moved: string[] = []
  let changed = false
  for (const listed of deps.sites) {
    if (deps.quit?.quitting() === true) break
    let origin: string
    try {
      origin = originOf(listed.site)
    } catch {
      continue
    }
    const hash = listed.site.bundleHash
    if (hash === '' || settled.get(origin) === hash) continue
    try {
      const before = await deps.install.bundles.pinnedHash(origin)
      const declared = hashes(deps, origin)
      const why = await move(deps, listed, origin)
      if (why !== undefined) {
        note(origin, why)
        continue
      }
      if (before !== await deps.install.bundles.pinnedHash(origin) || hashes(deps, origin) !== declared) moved.push(origin)
    } catch (error) {
      note(origin, String(error))
      continue
    }
    settled.set(origin, hash)
    changed = true
  }
  if (changed) {
    try {
      writeFileAtomic(path, `${JSON.stringify({ version: 1, settled: Object.fromEntries(settled) })}\n`)
    } catch (error) {
      console.warn(`[preinstalled] which copies were moved could not be written, so they are looked at again: ${String(error)}`)
    }
  }
  return moved
}
