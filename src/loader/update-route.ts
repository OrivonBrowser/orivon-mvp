// The update decision once a bundle is in hand: what the pinned manifest declared, what the new one asks
// for, and which of the outcomes in ./load-result.ts follows. `index.ts` calls it from `load()`,
// `reconsider` and a moved name's `applyUpdate`, so a fetched bundle is never decided twice by two copies of it.

import { isDeepStrictEqual } from 'node:util'
import { writtenExamples } from './manifest/name-forms.js'
import { providesOf } from '../integrations/dependency-graph.js'
import type { AccountDescriptor, Integration, Manifest, NameForm } from '../contracts/index.js'
import type { BundleTree } from '../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../broker/policy/canonical-path.js'
import { parsePinRecord } from '../broker/policy/pin.js'
import type { ContentAddress, PinRecord } from '../broker/policy/pin.js'
import { namesBesideWildcard } from '../broker/policy/connect-secure.js'
import { covers, decideUpdate } from '../broker/policy/update.js'
import { patternSetFromCapabilities, widenedKinds, widensAskedLimits, withoutSwitchedOffCapabilities } from '../broker/policy/manifest-patterns.js'
import { installAndNotify, repairsPinned } from './cache/install.js'
import type { LoaderStorage } from './cache/storage.js'
import type { StagedAsset } from './fetch/bundle.js'
import type { DdocDeclaration } from './ddoc-declaration.js'
import type { CreateLoaderOptions, LoadContext } from './index.js'
import { leafOf } from './leaf-hash.js'
import type { IntegrationsChanged, IntegrationWidening, LoadResult, LoadingChange } from './load-result.js'
import { declarationHashOf, effectiveHosting } from './manifest/integrations.js'
import { parseManifest } from './manifest/manifest.js'

/**
 * The pinned manifest itself -- decideUpdate's `previouslyDeclaredPatterns`
 * comes from its `capabilities` (`patternSetFromCapabilities`), and so does
 * the `widensInvisibleLimits` check below, which needs the raw
 * `id.curves`/`fs.quotaBytes`/`net.concurrentSockets` fields that
 * conversion cannot represent as a `Pattern`. Read back only if its bytes
 * still hash to the pin's own manifest leaf; undefined otherwise (never
 * installed, or the leaf no longer matches). Read leniently, because an
 * earlier build pinned it and ignored fields this one refuses at install.
 */
export async function pinnedManifest (storage: LoaderStorage, origin: string, pin: PinRecord | null): Promise<Manifest | undefined> {
  const leaf = pin?.assets.find((asset) => asset.path === MANIFEST_PATH)?.leaf
  if (leaf === undefined) return undefined
  const bytes = await storage.readAsset(origin, MANIFEST_PATH)
  if (bytes === undefined || await leafOf(MANIFEST_PATH, bytes.length, [bytes]) !== leaf) return undefined
  const parsed = parseManifest(new TextDecoder().decode(bytes), { pinned: true })
  return parsed.ok ? parsed.manifest : undefined
}

/**
 * Everything `load()` does once a bundle is IN HAND -- read the existing
 * pin, run `decideUpdate()`, and route to one of the five outcomes.
 * Factored out of `load()` so `Loader.reconsider` (below) can run this
 * SAME decision again, against the SAME already-fetched `tree`/`entries`,
 * with no second network fetch (S4-5, `LoadNeedsRollbackChoice`'s own doc
 * on why an accepted rollback must re-run this rather than skip straight
 * to installing).
 */
export async function decideAndRoute (
  options: CreateLoaderOptions,
  canonicalOrigin: string,
  manifest: Manifest,
  tree: BundleTree,
  entries: readonly StagedAsset[],
  declaration: DdocDeclaration | undefined,
  content: ContentAddress | undefined,
  context: LoadContext
): Promise<LoadResult> {
  const rawPin = await options.storage.readPin(canonicalOrigin)
  // A MISSING pin is not, by itself, proof this origin is new. The ledger
  // (context.versionFloor/grantedPatterns, from a PRIOR registerApp) survives
  // independently of apps/<hash>/pin.json on disk -- the two can fall out of
  // step (the pin directory removed while grants/<hash>/ is not, a partial
  // restore, disk corruption) -- so an origin the ledger already knows gets
  // no shortcut past the floor and widening checks below, exactly like a pin
  // that exists but fails to parse.
  // Any of three facts shows prior authority: a raised floor, a live grant,
  // or grants saved on disk. The floor alone misses an app whose every
  // version has been 0.0.0 (it only ever rises), and live grants alone miss
  // saved ones that registration would restore.
  const hasPriorAuthority = context.versionFloor !== '0.0.0' || Object.keys(context.grantedPatterns).length > 0 || context.hasPersistedGrants === true
  if (rawPin === undefined && !hasPriorAuthority) {
    // TOFU (ADR-0005): nothing was ever pinned for this origin, and the
    // ledger shows no grant or version floor for it either, so there is no
    // continuity to protect and nothing to prompt for.
    return await installAndNotify(options, canonicalOrigin, manifest, tree, entries, declaration, content, undefined)
  }

  // A pin record that is MISSING, or exists but fails to parse (corrupt
  // bytes, a schema this broker no longer recognises), is NOT the same as
  // never having existed once the ledger shows prior authority -- treating
  // it as fresh TOFU would let a missing or corrupt pin (or tampering)
  // silently re-install without a prompt, bypassing the version floor
  // entirely. An empty `pinnedHash` routes through decideUpdate's own
  // "blank counts as changed" rule (update.ts's isSameBundle), which can
  // never resolve weaker than `reconsent` -- it still goes through the
  // version-floor and pattern-widening checks first, exactly like a real
  // hash change would. `parsePinRecord` already treats `undefined` the same
  // as any other unparseable value (its own `typeof raw !== 'object'` guard).
  const existingPin = parsePinRecord(rawPin)
  const pinnedHash = existingPin?.bundleHash ?? ''

  // What is asked is the declared set without a kind the person switched off and holds nothing of: it narrows the
  // widening check, so that kind does not read as newly requested on every later visit, and it narrows the question
  // and the grant that follows, so an Allow for one new host cannot also give back what was refused.
  const declaredPatterns = patternSetFromCapabilities(manifest.capabilities)
  const askedPatterns = withoutSwitchedOffCapabilities(declaredPatterns, context.grantedPatterns, context.declinedCapabilities)
  const previousManifest = await pinnedManifest(options.storage, canonicalOrigin, existingPin)
  const repairs = await repairsPinned(options.storage, canonicalOrigin, existingPin, tree)
  // The pinned manifest is a leaf of the very bundle being put back, so it declares what this one does even where its damaged copy cannot be read.
  const facts = repairs ? undefined : integrationFactsAgainst(previousManifest, manifest)
  const decision = decideUpdate({
    pinnedHash,
    newHash: tree.root,
    grantedPatterns: context.grantedPatterns,
    newPatterns: askedPatterns,
    version: manifest.version,
    versionFloor: context.versionFloor,
    // The comparison LoadContext.acknowledgedRollbackVersion's own doc
    // promises: only NOW is the actual offered version known, so only
    // now can "was THIS version acknowledged" be answered.
    rollbackAcknowledged: context.acknowledgedRollbackVersion === manifest.version,
    previouslyDeclaredPatterns: previousManifest === undefined ? undefined : patternSetFromCapabilities(previousManifest.capabilities)
  })

  // decideUpdate()'s own widening check (update.ts's widensAuthority, built
  // on covers()'s host:port/port-range/exact-origin grammar) cannot see
  // id.curves/fs.quotaBytes/net.concurrentSockets widen -- patternSetFrom
  // Capabilities maps each to presence-only or drops it (manifest-
  // patterns.ts's own doc on widensInvisibleLimits). Folded in here, never
  // inside decideUpdate: a decision this function already computed as
  // 'silent', 'reconsent' or 'rollback-notice' is never WEAKER than what
  // widening one of these three actually calls for, matching the "ordered
  // by severity" rule decideUpdate's own doc states -- 'capability-prompt'
  // and 'rollback-choice' already outrank every case this can raise.
  // A pin whose manifest cannot be read back hides those limits altogether, so a changed bundle over it is
  // asked about too; an unchanged one ('silent', 'rollback-notice') is the manifest already pinned.
  const unreadablePin = previousManifest === undefined && existingPin?.assets.some((asset) => asset.path === MANIFEST_PATH) === true
  const decisionSeenLive = repairs
    ? 'silent'
    : (decision === 'silent' || decision === 'reconsent' || decision === 'rollback-notice') &&
      (widensAskedLimits(previousManifest?.capabilities, manifest.capabilities, askedPatterns) || (decision === 'reconsent' && unreadablePin))
        ? 'capability-prompt'
        : decision

  switch (decisionSeenLive) {
    case 'rollback-choice':
      return withFacts({ outcome: 'needs-rollback-choice', canonicalOrigin, manifest, tree, entries, declaration, content, versionFloor: context.versionFloor }, facts)
    case 'capability-prompt':
      // A limit grew (a quota, a curve, a socket count) on kinds nothing holds: no authority is at stake, only the changed code.
      if (Object.keys(askedPatterns).length === 0) return withFacts({ outcome: 'needs-reconsent', canonicalOrigin, manifest, tree, entries, declaration, content }, facts)
      return withFacts({
        outcome: 'needs-capability-prompt',
        canonicalOrigin,
        manifest,
        tree,
        entries,
        declaration,
        content,
        requestedPatterns: askedPatterns
      }, facts)
    case 'reconsent':
      return withFacts({ outcome: 'needs-reconsent', canonicalOrigin, manifest, tree, entries, declaration, content }, facts)
    case 'silent':
      return withFacts(await installAndNotify(options, canonicalOrigin, manifest, tree, entries, declaration, content, existingPin), facts)
    case 'rollback-notice': {
      const result = await installAndNotify(options, canonicalOrigin, manifest, tree, entries, declaration, content, existingPin)
      return withFacts(result.outcome === 'installed' ? { ...result, rollbackNotice: true } : result, facts)
    }
    default: {
      // Exhaustiveness guard: a compile error at `exhaustive` is how a new
      // UpdateDecision case added without a branch here gets caught, not a
      // runtime path reachable through the closed union above (same
      // pattern as src/telemetry/accounting.ts's applyEvent).
      const exhaustive: never = decisionSeenLive
      throw new Error(`loader: unhandled update decision ${JSON.stringify(exhaustive)}`)
    }
  }
}


function withFacts<R extends LoadResult> (result: R, facts: IntegrationsChanged | undefined): R {
  return facts === undefined || result.outcome === 'rejected' ? result : { ...result, integrationsChanged: facts }
}

/** Stands for a score provider that omits `outputs`, which the format reads as every kind it defines. */
const EVERY = 'every'

/** What a declaration lists that it supplies: its codes (read with their defaults, `providesOf`), namespaces, schemes, tunnel kinds, payment legs, record types or score outputs, and the code a standard defines. */
function supplied (declaration: Integration): readonly string[] | typeof EVERY {
  switch (declaration.type) {
    case 'crypto': case 'address-list': case 'network-node': return declaration.codes
    case 'name-resolution': return [...declaration.namespaces, ...providesOf(declaration)]
    case 'link-scheme': return [...declaration.schemes, ...providesOf(declaration)]
    case 'protocol': return declaration.schemes
    case 'tunnel': return declaration.kinds
    case 'payment': return declaration.legs
    case 'data-gathering': return declaration.records
    case 'web3-score': return declaration.outputs ?? EVERY
    case 'standard': return [declaration.code]
    default: return []
  }
}

/**
 * Whether a resolver newly lists a contract it may read calls to, or more calls of one it lists. It is no widening by itself (a contract is read only once the score providers list it,
 * and an update of contracts alone moves nothing unasked); an update that asks anyway says it.
 */
export function newCalls (installed: Integration, next: Integration): boolean {
  if (next.type !== 'name-resolution') return false
  const was = installed.type === 'name-resolution' ? installed.contracts ?? [] : []
  return (next.contracts ?? []).some(({ functions, ...call }) => !was.some(({ functions: held, ...prior }) =>
    isDeepStrictEqual(prior, call) && functions.every((read) => held.some((each) => isDeepStrictEqual(each, read)))))
}

/** What a declaration newly says that gives it more say in how sites load: a new row of the load order, another identity to judge its pages under, others' servers to read, names it left to the browser. */
function newLoading (installed: Integration, next: Integration): readonly LoadingChange[] {
  if (next.type !== 'protocol' && next.type !== 'data-gathering') return []
  const was = installed.type === next.type ? installed : undefined
  const changes: LoadingChange[] = []
  if ((next.loadRows ?? []).some((row) => !(was?.loadRows ?? []).some((prior) => prior.record === row.record && prior.id === row.id))) changes.push('rows')
  if (next.type !== 'protocol') return changes
  const held = was?.type === 'protocol' ? was : undefined
  if (next.identity !== undefined && next.identity !== held?.identity) changes.push('identity')
  if ((next.readsEndpoints ?? []).some((type) => !(held?.readsEndpoints ?? []).includes(type))) changes.push('endpoints')
  if (held?.followsNames === true && next.followsNames !== true) changes.push('names')
  return changes
}

/** A standard whose module hash differs, whether or not its code moved: under the same code, a grant on one of its groups takes on whatever the new module puts there. */
function definitionChanged (installed: Integration, next: Integration): boolean {
  return installed.type === 'standard' && next.type === 'standard' && installed.hash !== next.hash
}

/** The hosts a name resolver now lists as gateways that the accepted declaration did not list for the same namespace: a host's names are what the person said yes to. */
function newGateways (installed: Integration, next: Integration): readonly string[] {
  if (next.type !== 'name-resolution') return []
  const was = installed.type === 'name-resolution' ? installed.gateways ?? [] : []
  return (next.gateways ?? []).filter((gateway) => !was.some((prior) => prior.host === gateway.host && prior.namespace === gateway.namespace)).map((gateway) => gateway.host)
}

/** What the forms of a name resolver look like that the accepted declaration did not list as they are now: another sign, namespace or set of places. */
function newForms (installed: Integration, next: Integration): readonly string[] {
  if (next.type !== 'name-resolution') return []
  const was = installed.type === 'name-resolution' ? installed.writtenAs ?? [] : []
  const same = (a: NameForm, b: NameForm): boolean => a.namespace === b.namespace && a.sign === b.sign && a.places.length === b.places.length && a.places.every((place) => b.places.includes(place))
  return writtenExamples((next.writtenAs ?? []).filter((form) => !was.some((prior) => same(prior, form))))
}

/** Each address a declaration names beyond its own bundle, labelled by the member that holds it. */
function reaches (declaration: Integration): readonly string[] {
  switch (declaration.type) {
    case 'data-gathering': return declaration.endpoint === undefined ? [] : [`endpoint ${declaration.endpoint}`]
    case 'search': return [`url ${declaration.url}`, ...(declaration.suggest === undefined ? [] : [`suggest ${declaration.suggest}`])]
    case 'web3-score': return [`address ${declaration.address}`]
    case 'catalogue': return [`feed ${declaration.feed}`]
    default: return []
  }
}

/** True when `descriptor` asks for no key path, capability, holder, transport, algorithm or chain that `prior` did not have. */
function coveredBy (prior: AccountDescriptor, descriptor: AccountDescriptor): boolean {
  return descriptor.key.keyList.every((path) => prior.key.keyList.includes(path)) &&
    descriptor.algorithm.capabilities.every((capability) => prior.algorithm.capabilities.includes(capability)) &&
    descriptor.key.held === prior.key.held &&
    descriptor.key.transport === prior.key.transport &&
    descriptor.algorithm.mode === prior.algorithm.mode &&
    descriptor.algorithm.scheme === prior.algorithm.scheme &&
    descriptor.context.chain === prior.context.chain &&
    descriptor.context.network === prior.context.network
}

/**
 * Whether `next` names a server beside a `*` that `installed` did not write out: a wildcard covers it, so it widens no pattern, but a system proxy
 * is given a written-out name to look up itself (../broker/system-proxy/README.md), which it is not for a name only the wildcard covers.
 */
function namesNewProxyHost (installed: Integration, next: Integration): boolean {
  const patternsOf = (declaration: Integration): readonly string[] => declaration.capabilities === undefined ? [] : patternSetFromCapabilities(declaration.capabilities)['https.connect'] ?? []
  const written = patternsOf(installed).filter((pattern) => !pattern.startsWith('*:'))
  return namesBesideWildcard(patternsOf(next)).some(({ pattern }) => !written.some((held) => covers(held, pattern)))
}

/** An account with a descriptor that no descriptor of the old declaration covers. */
function newKeys (old: Integration, declaration: Integration): boolean {
  if (declaration.type !== 'account') return false
  const was = old.type === 'account' ? old.descriptors : []
  return declaration.descriptors.some((descriptor) => !was.some((prior) => coveredBy(prior, descriptor)))
}

/**
 * Whether `next` runs another way than the person was asked about. A move that only takes away asks for nothing more: an Address list that
 * becomes `data` runs no code, and a page that becomes a Worker loses its document and its storage and may hold no grant.
 */
function runsAnotherWay (installed: Integration, next: Integration): boolean {
  const from = effectiveHosting(installed)
  const to = effectiveHosting(next)
  if (next.type === 'address-list' && to === 'data') return false
  return to !== from && !(from === 'page' && to === 'worker')
}

/**
 * What `next` asks for that `installed`, the declaration the person was asked about, did not: a background
 * run, another way of running, a code newly used or made mandatory, a capability kind or a pattern, quota, socket count or curve of one that the accepted
 * declaration did not cover, a web host a name resolver newly lists as a gateway, a way of writing its names added or changed, a new say in how sites load, a server newly named by an integration that opens connections or one that drops its list of servers, a code, namespace,
 * scheme, tunnel kind, leg, record type or output newly supplied, a new address to reach, new keys, a panel,
 * a standard whose definition changed.
 * `null` when it asks for nothing more, a rename or a narrowing included. `'removed'` and `'type-changed'`
 * are named, never compared: an entry that is gone has nothing to ask, and one under another type is a new
 * integration. Compare against the declaration that was installed, not against an earlier manifest of the
 * site: the site's pin moves with every version it accepts, the installed declaration only when the person
 * says yes to it.
 */
export function integrationWideningFrom (installed: Integration, next: Integration | undefined): IntegrationWidening | 'removed' | 'type-changed' | null {
  if (next === undefined) return 'removed'
  if (installed.type !== next.type) return 'type-changed'
  const newCodes = (next.uses ?? []).filter((use) => {
    const was = installed.uses?.find((prior) => prior.code === use.code)
    return was === undefined || (was.optional === true && use.optional !== true)
  }).map((use) => use.code)
  const suppliedBefore = supplied(installed)
  const suppliedNow = supplied(next)
  const was = new Set(suppliedBefore === EVERY ? [] : suppliedBefore)
  const provides = suppliedNow === EVERY ? (suppliedBefore === EVERY ? [] : ['every output']) : suppliedBefore === EVERY ? [] : suppliedNow.filter((item) => !was.has(item))
  const reachedBefore = new Set(reaches(installed))
  const widened = widenedKinds(installed.capabilities, next.capabilities)
  const kinds = widened.includes('https.connect') || !namesNewProxyHost(installed, next) ? widened : [...widened, 'https.connect' as const]
  const hosts = newGateways(installed, next)
  const loading = newLoading(installed, next)
  const forms = newForms(installed, next)
  const widening: IntegrationWidening = {
    id: next.id,
    ...(next.background === true && installed.background !== true && { background: true as const }),
    ...(runsAnotherWay(installed, next) && { hosting: true as const }),
    ...(newCodes.length > 0 && { uses: newCodes }),
    ...(kinds.length > 0 && { capabilities: kinds }),
    ...(hosts.length > 0 && { gateways: hosts }),
    ...(forms.length > 0 && { writtenAs: forms }),
    ...(loading.length > 0 && { loading }),
    ...(provides.length > 0 && { provides }),
    ...(reaches(next).some((address) => !reachedBefore.has(address)) && { reach: true as const }),
    ...(newKeys(installed, next) && { keys: true as const }),
    ...(next.panel !== undefined && next.panel !== installed.panel && { panel: true as const }),
    ...(definitionChanged(installed, next) && { definition: true as const })
  }
  return Object.keys(widening).length > 1 ? widening : null
}

/** The facts of an update against the pinned manifest, or `unreadable` when there was none to compare with: a pin whose manifest cannot be read back is never the same as one that changed nothing. */
export function integrationFactsAgainst (previous: Manifest | undefined, next: Manifest): IntegrationsChanged | undefined {
  return previous === undefined ? { added: [], widened: [], hashChanged: [], unreadable: true } : integrationsChangedBetween(previous, next)
}

/**
 * What the new manifest declares that the pinned one did not: an integration under a new id, one now under
 * another type, and any declaration whose hash differs, with what each asks for beyond the pinned
 * declaration (`integrationWideningFrom`), or undefined when nothing differs. This offers new ids and says
 * what moved since the site's last version; what the person has installed is measured by
 * `integrationWideningFrom` against the installed declaration, not by this. Declaring grants nothing, so none
 * of this stops an update; it tells the install step what to ask again.
 */
export function integrationsChangedBetween (previous: Manifest, next: Manifest): IntegrationsChanged | undefined {
  const before = new Map((previous.integrations ?? []).map((declaration) => [declaration.id, declaration]))
  const added: { id: string, type: Integration['type'] }[] = []
  const widened: IntegrationWidening[] = []
  const hashChanged: string[] = []
  for (const declaration of next.integrations ?? []) {
    const old = before.get(declaration.id)
    if (old === undefined) {
      added.push({ id: declaration.id, type: declaration.type })
      continue
    }
    const widening = integrationWideningFrom(old, declaration)
    if (widening === 'type-changed') {
      added.push({ id: declaration.id, type: declaration.type })
      hashChanged.push(declaration.id)
      continue
    }
    if (declarationHashOf(old) === declarationHashOf(declaration)) continue
    hashChanged.push(declaration.id)
    if (widening !== null && typeof widening === 'object') widened.push(widening)
  }
  return added.length === 0 && widened.length === 0 && hashChanged.length === 0 ? undefined : { added, widened, hashChanged }
}
