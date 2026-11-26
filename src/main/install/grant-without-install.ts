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
import type { InstallConsentPrompt } from '../consent/install-consent.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { Broker } from '../../broker/broker-contracts.js'
import { patternSetFromGrants, widensAuthority } from '../../broker/policy/update.js'
import type { PatternSet } from '../../broker/policy/update.js'
import { patternSetFromCapabilities, widensInvisibleLimits } from '../../broker/policy/manifest-patterns.js'
import type { InvisibleLimitFields } from '../../broker/policy/manifest-patterns.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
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
}

/** Why a local page's manifest was refused: the closed set of reasons `grantWithoutInstall` gives, each worded for a report in `./local-manifest-note.ts`. */
export type LocalManifestRefusal = 'fetch-failed' | 'http-status' | 'too-large' | 'not-json' | 'invalid-manifest' | 'widens-held-grants'

export type GrantWithoutInstallOutcome =
  | GrantedWithoutInstall
  | { readonly outcome: 'rejected', readonly reason: string }

/** What `grantWithoutInstall` answers: a `GrantWithoutInstallOutcome` whose refusal also says which of the closed set of reasons it was. */
export type LocalGrantOutcome =
  | GrantedWithoutInstall
  | { readonly outcome: 'rejected', readonly reason: string, readonly kind: LocalManifestRefusal }

const WIDENED = 'the manifest now asks for more than this session granted; restart Orivon to be asked again'

/**
 * Whether `declared` asks for more than `held` on a capability kind the origin
 * ALREADY holds. Kinds not yet held are left out on purpose: a new capability
 * is what the consent prompt exists to ask about. A widened HELD one is not --
 * an all-or-nothing accept re-grants it at the new patterns under a row the
 * prompt labels as already allowed. Same `widensAuthority` the installed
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
 */
export async function grantWithoutInstall (deps: GrantWithoutInstallDeps, origin: string, caller?: DialogCaller): Promise<LocalGrantOutcome> {
  let response: { ok: boolean, status: number, text: string }
  try {
    response = await deps.fetchManifest(`${origin}/.well-known/orivon.json`)
  } catch (error) {
    return { outcome: 'rejected', kind: 'fetch-failed', reason: `manifest fetch failed: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!response.ok) return { outcome: 'rejected', kind: 'http-status', reason: `manifest fetch returned HTTP ${String(response.status)}` }
  if (new TextEncoder().encode(response.text).length > MAX_MANIFEST_BYTES) {
    return { outcome: 'rejected', kind: 'too-large', reason: `manifest exceeds ${String(MAX_MANIFEST_BYTES)} bytes` }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(response.text)
  } catch {
    return { outcome: 'rejected', kind: 'not-json', reason: 'manifest is not valid JSON' }
  }
  const result = parseManifest(parsed)
  if (!result.ok) return { outcome: 'rejected', kind: 'invalid-manifest', reason: `manifest rejected: ${result.reason}` }

  const alreadyRegistered = deps.broker.app.isRegisteredSync(origin)
  // Checked BEFORE registerApp, so a refused manifest never replaces the one
  // the person actually consented to. Grants here are session-only (T13c),
  // so a restart is the route to being asked again.
  if (alreadyRegistered) {
    const held = patternSetFromGrants(await deps.broker.app.grants(origin))
    if (widensHeldGrants(held, patternSetFromCapabilities(result.manifest.capabilities))) {
      return { outcome: 'rejected', kind: 'widens-held-grants', reason: WIDENED }
    }
    // widensHeldGrants above is built on widensAuthority/covers(), which
    // cannot see id.curves/fs.quotaBytes/net.concurrentSockets widen
    // (manifest-patterns.ts's own doc on widensInvisibleLimits) -- so a
    // held `id`/`fs`/net capability's INVISIBLE limit could otherwise widen
    // on this same "restart to be asked again" path with no dialog at all.
    // Restricted to a kind actually HELD, same reason widensHeldGrants
    // itself is: a kind not yet granted is asked about fresh regardless, so
    // its own baseline (no curves / unlimited quota / the default socket
    // count) must never be substituted in and compared -- that would read
    // as "widened" for a kind this origin was never asked about at all.
    const NET_KINDS: readonly CapabilityKind[] = ['tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'udp.send', 'https.connect']
    const heldId = Object.hasOwn(held, 'id')
    const heldFs = Object.hasOwn(held, 'fs')
    const heldNet = NET_KINDS.some((kind) => Object.hasOwn(held, kind))
    if (heldId || heldFs || heldNet) {
      // Best-effort: an origin `isRegisteredSync` just confirmed registered
      // always has a manifest in practice, but this reads it a second time
      // regardless, so a failure here degrades to "nothing gated" rather
      // than throwing out of a consent flow.
      let previousManifest
      try {
        previousManifest = await deps.broker.app.manifest(origin)
      } catch {
        previousManifest = undefined
      }
      const previousCapabilities = previousManifest?.capabilities ?? {}
      // A field left OUT of `gated` entirely (never set to an explicit
      // `undefined`, which `exactOptionalPropertyTypes` refuses here) reads
      // in widensInvisibleLimits as "absent, use the next manifest's own
      // value" only because both sides then hold that SAME value below --
      // see the `result.manifest.capabilities` fallback on each field.
      const gated: InvisibleLimitFields = {
        id: heldId ? previousCapabilities.id : result.manifest.capabilities.id,
        fs: heldFs ? previousCapabilities.fs : result.manifest.capabilities.fs,
        net: heldNet ? previousCapabilities.net : result.manifest.capabilities.net
      }
      if (widensInvisibleLimits(gated, result.manifest.capabilities)) {
        return { outcome: 'rejected', kind: 'widens-held-grants', reason: WIDENED }
      }
    }
  }
  // From the moment the origin is registered the tab counts as the app's, so a
  // page that moved on while the question was open would be rebuilt as the
  // app before the person had answered, and the answer would go nowhere.
  const release = caller?.hold?.()
  try {
    await deps.broker.registerApp(origin, result.manifest)
    await requestInstallConsent(deps.broker, deps.consent, origin, result.manifest, caller)
  } finally {
    release?.()
  }
  return { outcome: 'granted-without-install', canonicalOrigin: origin, newlyRegistered: !alreadyRegistered }
}
