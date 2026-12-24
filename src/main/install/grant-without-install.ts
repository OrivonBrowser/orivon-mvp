// An origin gets its capabilities GRANTED without being INSTALLED: its
// manifest is read, the origin registered against it, and the person asked,
// while the page keeps being served by whatever server hosts it. NO BUNDLE IS
// FETCHED, HASHED, PINNED OR SERVED FROM CACHE, so that host stays a plain
// static file server. Registration alone is what an app tab needs:
// `tab-view.ts`'s `appTabArgsFor` reads `broker.app.isRegisteredSync(origin)`,
// never a pin.
//
// It serves the origins `app-install.ts` structurally cannot, since
// `install-origin.ts` refuses them before consent (not https, not public
// unicast): a loopback origin, in every build, and in developer mode an
// orivon-ports `.eth` name. The manifest is read only from the origin the
// page was itself loaded from, never one the page names, and nothing proves
// the address was typed: a link to a loopback URL leads to the same prompt,
// which the person still answers. Grants here are session-only (T13c).

import { MAX_MANIFEST_BYTES, parseManifest } from '../../loader/manifest/manifest.js'
import { requestInstallConsent } from '../consent/install-consent.js'
import type { InstallConsentOutcome, InstallConsentPrompt } from '../consent/install-consent.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { patternSetFromGrants, widensAuthority } from '../../broker/policy/update.js'
import type { PatternSet } from '../../broker/policy/update.js'
import { patternSetFromCapabilities, widensInvisibleLimits } from '../../broker/policy/manifest-patterns.js'
import type { InvisibleLimitFields } from '../../broker/policy/manifest-patterns.js'
import type { Capabilities, CapabilityKind, Manifest, Pattern } from '../../contracts/index.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import { NET_CAPABILITY_KINDS } from '../../broker/policy/net-kinds.js'
import { DEV_ETH_NAME } from '../dev/eth-resolver.js'

/**
 * orivon-ports names each plain loopback server it runs after the app's ENS
 * name (`thelounge.orivonstack.eth`); this file never resolves it through ENS
 * and grants it no more trust than it already grants a bare port number.
 * Unlike a loopback host, a `.eth` name is a STRING this function does not
 * resolve, so it is NOT
 * guaranteed to reach loopback; that is what the `--host-resolver-rules`
 * clauses from orivon-ports' names file are for. What makes it acceptable
 * anyway, all three required together: the `.eth` half is developer-mode
 * only (../dev/dev-mode.ts); `grantWithoutInstall` still requires a real,
 * parseable manifest fetched from the exact origin; and a person still
 * answers the same consent prompt. `.eth` is not a name a real DNS root could
 * ever hand back a different registrant for -- there is no registrant -- so
 * the one new risk this adds is a developer's OWN machine having a resolver
 * override that misdirects an `.eth` name, and https:// is refused for it
 * outright, since no `.eth` name is ever going to present a certificate that
 * could make that attempt indistinguishable from a real one.
 *
 * Whether `origin` may take this path: a loopback host over http or https,
 * always, or a plain-http `.eth` name when `devMode` is on. The accepted
 * shape, one or more labels before `.eth`, is `DEV_ETH_NAME`. `devMode` is
 * ../dev/dev-mode.ts's answer, kept as a parameter so this stays a pure
 * function with no Electron import.
 */
export function grantableWithoutInstall (origin: string, devMode: boolean): boolean {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (isLoopbackHost(url.hostname)) return true
  return devMode && url.protocol === 'http:' && DEV_ETH_NAME.test(url.hostname)
}

export interface GrantWithoutInstallDeps {
  readonly broker: Broker
  readonly fetchManifest: (url: string) => Promise<{ ok: boolean, status: number, text: string }>
  readonly consent?: InstallConsentPrompt
  /** What each origin was refused this run, so a manifest that has not changed since is not asked about at every reload. */
  readonly answers: LocalAnswers
}

/** What a capability looked like when the person last said no to it, by capability: another declaration of it is another question. */
type Refusals = Map<CapabilityKind, string>

/** The refusals of every local origin, for as long as the browser runs, as its grants are (T13c). */
export class LocalAnswers {
  private readonly origins = new Map<string, Refusals>()

  of (origin: string): Refusals {
    const said = this.origins.get(origin) ?? new Map<CapabilityKind, string>()
    this.origins.set(origin, said)
    return said
  }
}

/**
 * A fourth `installApp` outcome, deliberately NOT one of `LoadResult`'s own
 * (`../../loader/index.ts`): nothing was fetched, hashed or pinned, so there is
 * no `PinRecord` to report and calling this 'installed' would be a lie in the
 * one field that proves an install happened.
 */
export interface GrantedWithoutInstall {
  readonly outcome: 'granted-without-install'
  readonly canonicalOrigin: string
  /** False when this origin was already registered, so a caller can skip a reload it does not need. */
  readonly newlyRegistered: boolean
  /** The person allowed an origin registered earlier more than it held: its page's policy was made from the grants of its load, so the page loads again to use them. Absent when nothing was added. */
  readonly allowedMore?: true
}

export type GrantWithoutInstallOutcome =
  | GrantedWithoutInstall
  | { readonly outcome: 'rejected', readonly reason: string }

/**
 * Whether `declared` asks for more than `held` on a capability kind the origin
 * ALREADY holds. Kinds not yet held are left out on purpose: a new capability
 * is asked about whatever this says. Same `widensAuthority` the installed
 * path's update decision uses, restricted to held kinds.
 */
export function widensHeldGrants (held: PatternSet, declared: PatternSet): boolean {
  const heldKindsOnly: Partial<Record<CapabilityKind, readonly Pattern[]>> = {}
  for (const kind of Object.keys(held) as CapabilityKind[]) {
    const wanted = declared[kind]
    if (wanted !== undefined) heldKindsOnly[kind] = wanted
  }
  return widensAuthority(held, heldKindsOnly)
}

/** The parts of `manifest` that say what `kind` reaches, as one text: its patterns and the limit no pattern shows. */
function declarationOf (manifest: Manifest, kind: CapabilityKind): string {
  const { capabilities } = manifest
  const limit = kind === 'id' ? capabilities.id?.curves : kind === 'fs' ? capabilities.fs?.quotaBytes : NET_CAPABILITY_KINDS.includes(kind) ? capabilities.net?.concurrentSockets : undefined
  return JSON.stringify([[...patternSetFromCapabilities(capabilities)[kind] ?? []].sort(), limit ?? null])
}

/** `manifest` with the limits of `previous` for `kinds`: what the origin may do of them stays as it was. */
function keepingLimits (manifest: Manifest, previous: Capabilities, kinds: readonly CapabilityKind[]): Manifest {
  const { id, fs, net: network, ...rest } = manifest.capabilities
  const keptId = kinds.includes('id') ? previous.id : id
  const keptFs = kinds.includes('fs') ? previous.fs : fs
  const { concurrentSockets, ...reach } = network ?? {}
  const sockets = kinds.some((kind) => NET_CAPABILITY_KINDS.includes(kind)) ? previous.net?.concurrentSockets : concurrentSockets
  return {
    ...manifest,
    capabilities: {
      ...rest,
      ...(keptId === undefined ? {} : { id: keptId }),
      ...(keptFs === undefined ? {} : { fs: keptFs }),
      ...(network === undefined ? {} : { net: { ...reach, ...(sockets === undefined ? {} : { concurrentSockets: sockets }) } })
    }
  }
}

interface Reread {
  /** What the origin was registered with until now. */
  readonly previous: Capabilities
  /** The capabilities it holds that the manifest now asks more of, and the person has not said no to as they are declared now. */
  readonly widened: readonly CapabilityKind[]
  /** The ones the person has said no to as they are declared now: not asked about, and left as they were. */
  readonly refused: readonly CapabilityKind[]
}

/**
 * What a manifest read again asks beyond what `origin` holds. A capability refused earlier is taken off the broker's record when the
 * manifest now declares it differently, so the question about it is asked again; one declared as it was stays refused.
 */
async function rereadOf (broker: Broker, origin: string, manifest: Manifest, said: Refusals): Promise<Reread> {
  const declared = patternSetFromCapabilities(manifest.capabilities)
  const held = patternSetFromGrants(await broker.app.grants(origin))
  const previous = await broker.app.manifest(origin).then((registered): Capabilities => registered.capabilities, (): Capabilities => ({}))
  const differs = (kind: CapabilityKind): boolean => said.get(kind) !== declarationOf(manifest, kind)

  const refused = await broker.declinedCapabilitiesFor(origin) ?? []
  const still = refused.filter((kind) => !Object.hasOwn(declared, kind) || !said.has(kind) || !differs(kind))
  if (still.length < refused.length) {
    for (const kind of refused) if (!still.includes(kind)) said.delete(kind)
    await broker.clearDeclinedConsent(origin)
    if (still.length > 0) await broker.recordDeclinedConsent(origin, still)
  }

  const heldKinds = (Object.keys(held) as CapabilityKind[]).filter((kind) => Object.hasOwn(declared, kind))
  // `covers()` sees no curve, quota or socket count, so a rise of one is looked for apart, in the kinds it belongs to.
  const raises = (kind: CapabilityKind): boolean => {
    const from = (field: boolean): Capabilities => field ? previous : manifest.capabilities
    const earlier: InvisibleLimitFields = { id: from(kind === 'id').id, fs: from(kind === 'fs').fs, net: from(NET_CAPABILITY_KINDS.includes(kind)).net }
    return widensInvisibleLimits(earlier, manifest.capabilities)
  }
  const widened = heldKinds.filter((kind) => widensHeldGrants(held, { [kind]: declared[kind] }) || raises(kind))
  // A grant that covers what is declared leaves no refusal standing: one the person switches off later is a new no.
  for (const kind of heldKinds) if (!widened.includes(kind)) said.delete(kind)
  return { previous, widened: widened.filter(differs), refused: widened.filter((kind) => !differs(kind)) }
}

/**
 * Fetches `origin`'s well-known manifest, registers the origin against it,
 * and asks for consent -- the same `registerApp` + `requestInstallConsent`
 * pair `update-outcomes.ts`'s `finaliseInstall` runs, minus everything to do
 * with a bundle.
 *
 * Registration happens BEFORE consent, matching `finaliseInstall`'s own
 * order: `requestInstallConsent` reads `broker.app.grants(origin)` and grants
 * against the registered manifest, so an unregistered origin has nothing for
 * it to grant against.
 *
 * The manifest is read again at every load, since a page a developer serves
 * from their own machine changes under them: what was granted stays granted,
 * and whatever the manifest asks beyond it, a new capability or more of a held
 * one, is asked about then. A refusal keeps the earlier grant, and holds until
 * the manifest declares that capability differently.
 */
export async function grantWithoutInstall (deps: GrantWithoutInstallDeps, origin: string, caller?: DialogCaller): Promise<GrantWithoutInstallOutcome> {
  let response: { ok: boolean, status: number, text: string }
  try {
    response = await deps.fetchManifest(`${origin}/.well-known/orivon.json`)
  } catch (error) {
    return { outcome: 'rejected', reason: `manifest fetch failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!response.ok) return { outcome: 'rejected', reason: `manifest fetch returned HTTP ${String(response.status)}` }
  if (new TextEncoder().encode(response.text).length > MAX_MANIFEST_BYTES) {
    return { outcome: 'rejected', reason: `manifest exceeds ${String(MAX_MANIFEST_BYTES)} bytes` }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(response.text)
  } catch {
    return { outcome: 'rejected', reason: 'manifest is not valid JSON' }
  }
  const result = parseManifest(parsed)
  if (!result.ok) return { outcome: 'rejected', reason: `manifest rejected: ${result.reason}` }

  const { manifest } = result
  const alreadyRegistered = deps.broker.app.isRegisteredSync(origin)
  const said = deps.answers.of(origin)
  if (!alreadyRegistered) said.clear()
  const reread: Reread = alreadyRegistered ? await rereadOf(deps.broker, origin, manifest, said) : { previous: {}, widened: [], refused: [] }
  // From the moment the origin is registered the tab counts as the app's, so a
  // page that moved on while the question was open would be rebuilt as the
  // app before the person had answered, and the answer would go nowhere.
  const release = caller?.hold?.()
  let outcome: InstallConsentOutcome
  try {
    // A limit the broker reads from the manifest and no grant shows (`widensInvisibleLimits`) stays as it was until the person has said yes to more.
    await deps.broker.registerApp(origin, keepingLimits(manifest, reread.previous, [...reread.widened, ...reread.refused]))
    outcome = await requestInstallConsent(deps.broker, deps.consent, origin, manifest, caller, {
      widened: reread.widened,
      answered: async (accepted) => {
        const refused = reread.widened.filter((kind) => !accepted.includes(kind))
        for (const kind of refused) said.set(kind, declarationOf(manifest, kind))
        if (refused.length < reread.widened.length) await deps.broker.registerApp(origin, keepingLimits(manifest, reread.previous, [...refused, ...reread.refused]))
      }
    })
    for (const kind of await deps.broker.declinedCapabilitiesFor(origin) ?? []) if (!said.has(kind)) said.set(kind, declarationOf(manifest, kind))
  } finally {
    release?.()
  }
  return { outcome: 'granted-without-install', canonicalOrigin: origin, newlyRegistered: !alreadyRegistered, ...(alreadyRegistered && outcome === 'granted' ? { allowedMore: true as const } : {}) }
}
