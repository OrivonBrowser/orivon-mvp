// app.requestGrant's policy (contracts/capability-api.ts's own doc: "Resolves
// false if declined or not declared."). This file is the "not declared" half
// AND the half that keeps a grant from ever exceeding the manifest, the
// first of the three properties ../../main/consent/request-grant.ts lists.
// Pure, no I/O -- see ../README.md's "policy/ decides" convention. The
// consent question ("did a person actually accept?") is deliberately NOT
// this file's job; see ../../main/consent/request-grant.ts for where that
// and the resulting broker.grant() call happen.

import { widensAuthority } from './update.js'
import { patternSetFromCapabilities } from './manifest-patterns.js'
import { parseResourcePattern, RESOURCE_MEMBERS } from './resource-pattern.js'
import { MAX_PATTERNS } from './connect-preflight.js'
import { isDeclarableConnectPattern, type ConnectPatternKind } from './connect-patterns.js'
import { lanPortRejection } from './lan-send.js'
import { parsePrincipal } from './principal.js'
import type { CapabilityKind, Manifest, Pattern } from '../../contracts/index.js'

const CAPABILITY_KINDS: readonly CapabilityKind[] = [
  'tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'tcp.router', 'udp.bind.local', 'udp.bind.network',
  'udp.send', 'udp.send.lan', 'udp.discovery', 'https.connect', 'fs', 'id', 'web.context', 'web.embed', 'secrets', 'trust.score',
  'fetch', 'integrations.list', 'install.id', 'media.camera', 'media.microphone', 'media.screen', 'devices.hid', 'resources', 'native.run'
  // clipboard.read (ADR-0032) has no app door, so it is not one of these.
]

/** The three `host:port` capability kinds -- the only ones
 * `isDeclarableConnectPattern` (`./connect-patterns.js`) knows how to judge.
 * `tcp.listen.*`/`udp.bind.*` are bare port ranges with a different grammar
 * (no host, `"*"` rejected outright) and carry no equivalent gap: nothing
 * about R2-01 concerns a port-range pattern shape a manifest could not have
 * declared. */
const CONNECT_SHAPED_CAPABILITIES: ReadonlySet<CapabilityKind> = new Set(['tcp.connect', 'https.connect', 'udp.send'])

function isConnectShaped (capability: CapabilityKind): capability is ConnectPatternKind {
  return CONNECT_SHAPED_CAPABILITIES.has(capability)
}

/**
 * True for exactly the `CapabilityKind` literals that have an app door -- the guard an
 * UNTRUSTED string needs before it may be treated as one. Two independent
 * callers need it: `../../main/consent/request-grant.ts`'s `request.capability`
 * (an app's raw IPC payload) and `../grants/grant-persistence.ts`'s hydration
 * path (a JSON property name read off disk). It lives here, in neither
 * caller, because both need the same check (code-guidelines.md Rule 3).
 */
export function isCapabilityKind (value: string): value is CapabilityKind {
  return (CAPABILITY_KINDS as readonly string[]).includes(value)
}

/**
 * The kinds only an integration's own principal may hold. `tcp.router` names the ports its holder may ask the person's router to open: an integration's host has the
 * `router` door that opens them, and a site has none, so a site granted it would gain nothing under a question that promises a port on the router. `native.run` starts a program that acts as the person, which no site may.
 */
const INTEGRATION_ONLY: ReadonlySet<CapabilityKind> = new Set(['tcp.router', 'native.run'])

/** A `resources` request names at least one member, each once, above its safe value and in the order a manifest writes them. */
function areCanonicalResources (patterns: readonly Pattern[]): boolean {
  let last = -1
  for (const pattern of patterns) {
    const parsed = parseResourcePattern(pattern)
    const at = parsed === null ? -1 : RESOURCE_MEMBERS.indexOf(parsed.member)
    if (at <= last) return false
    last = at
  }
  return patterns.length > 0
}

export interface GrantRequestDecision {
  readonly allowed: boolean
  /**
   * What to actually grant if the user accepts. EMPTY, never
   * `requestedPatterns`, when `allowed` is false -- a caller that ignores
   * `allowed` and grants `patterns` anyway still creates nothing.
   */
  readonly patterns: readonly Pattern[]
}

function covers (capability: CapabilityKind, held: readonly Pattern[], wanted: readonly Pattern[]): boolean {
  return !widensAuthority({ [capability]: held }, { [capability]: wanted })
}

/** True when what an origin holds of `capability` already reaches everything in `wanted`: there is nothing to ask. */
export const grantCovers = covers

/**
 * What an origin holds after a yes to `wanted`: what it held that the manifest still covers, and `wanted`. A grant of
 * a kind replaces the one before it, so leaving the held patterns out would take them away. The oldest held ones go
 * when the list would pass MAX_PATTERNS: a grant longer than that reaches nothing at all.
 */
export function mergedGrantPatterns (
  manifest: Manifest,
  capability: CapabilityKind,
  held: readonly Pattern[],
  wanted: readonly Pattern[]
): readonly Pattern[] {
  const kept = held.filter((pattern) => decideGrantRequest(manifest, capability, [pattern]).allowed)
  if (capability !== 'resources') {
    const asked = new Set(wanted)
    const before = kept.filter((pattern) => !asked.has(pattern))
    return [...before.slice(Math.max(0, before.length + asked.size - MAX_PATTERNS)), ...asked]
  }
  const byMember = new Map([...kept, ...wanted].map((pattern) => [parseResourcePattern(pattern)?.member, pattern]))
  return RESOURCE_MEMBERS.flatMap((member) => byMember.get(member) ?? [])
}

/**
 * Decides whether a `requestGrant(capability, patterns)` call may proceed to
 * a person at all.
 *
 * `requestedPatterns` undefined means "whatever the manifest already
 * declares for this capability" -- the natural default for a capability like
 * `fs`/`id` that carries none, and for a caller that just wants everything
 * its own manifest already promised.
 *
 * `holder` is the principal the grant would be made to, for the kinds only an
 * integration may hold (`INTEGRATION_ONLY`). A caller that makes a grant
 * passes it; a caller that only shows what a manifest offers has none to name.
 *
 * THE SUBSET CHECK IS `widensAuthority` (./update.ts), REUSED, NOT
 * REIMPLEMENTED -- one capability's declared patterns stand in for
 * `granted`, the request's patterns for `requested`. Same direction, same
 * reasoning, same file: a second copy of "is this pattern set contained in
 * that one" is exactly the kind of duplicate docs/development/code-
 * guidelines.md Rule 3 exists to prevent, and this is security-critical
 * enough that reuse also means it inherits update.ts's own mutation-tested
 * coverage rather than starting from zero.
 *
 * THE SUBSET CHECK IS NOT ENOUGH ON ITS OWN (R2-01). `widensAuthority`
 * judges one pattern set against another, never whether a requested pattern
 * is a shape a manifest could declare at all. `udp.send` accepts a wildcard
 * host only as the exact literal `"*:*"`
 * (`declarableConnectHostRejection`, `./connect-patterns.js`), yet a
 * manifest declaring `"*:*"` "covers" a requested `"*:53"` under the
 * subset relation. Without the check below, `app.requestGrant` could hand a
 * person a consent prompt for a pattern shape the manifest grammar refuses
 * for that kind. Checked BEFORE the subset check, not after: a shape the
 * grammar itself rejects should never reach `widensAuthority` at all.
 */
export function decideGrantRequest (
  manifest: Manifest,
  capability: CapabilityKind,
  requestedPatterns: readonly Pattern[] | undefined,
  holder?: string
): GrantRequestDecision {
  // NOT where ADR-0019's "web.context is declared-in-the-manifest-only"
  // rule lives, despite this being the obvious-looking place for it: this
  // function is reused by grant-persistence.ts's hydrateGrants (does a
  // RESTORED grant still fit the current manifest) and by main/grant-
  // changed-capabilities.ts's grantChangedCapabilities (install-consent's
  // OWN grant call, the only door web.context is meant to have) -- neither
  // of those is app.requestGrant, and a blanket refusal here silently
  // broke both: a persisted web.context grant would never survive a
  // restart, and install consent could never grant one at all. The refusal
  // belongs in main/request-grant.ts's own requestGrant, the one caller
  // that actually is app.requestGrant, checked before this function is
  // ever reached from there.
  // A kind only an integration may hold is refused to any other holder the caller names, whatever the manifest declares (a caller that names none gets the manifest's word alone,
  // as before): the loader already refuses such a declaration in a site's manifest, and this is the second place that says so, where a grant is made.
  if (holder !== undefined && INTEGRATION_ONLY.has(capability) && parsePrincipal(holder)?.kind !== 'integration') return { allowed: false, patterns: [] }
  const declared = patternSetFromCapabilities(manifest.capabilities)
  const declaredForKind = declared[capability]
  // Absent means "not declared" -- capability-api.ts's own wording, and the
  // one branch that must never fall through to a prompt.
  if (declaredForKind === undefined) return { allowed: false, patterns: [] }

  // requestedPatterns === undefined means "whatever the manifest already
  // declares" (this function's own doc above) -- already manifest-grammar-
  // legal by construction, so only an EXPLICIT request needs re-checking
  // against that grammar here.
  if (
    requestedPatterns !== undefined &&
    isConnectShaped(capability) &&
    requestedPatterns.some((pattern) => !isDeclarableConnectPattern(pattern, capability))
  ) {
    return { allowed: false, patterns: [] }
  }

  // The same rule for `udp.send.lan`: a declared "*" covers "5351" as a port range, yet that port alone is a request the grammar refuses.
  if (capability === 'udp.send.lan' && requestedPatterns?.some((pattern) => lanPortRejection(pattern) !== null) === true) {
    return { allowed: false, patterns: [] }
  }

  if (requestedPatterns !== undefined && capability === 'resources' && !areCanonicalResources(requestedPatterns)) {
    return { allowed: false, patterns: [] }
  }

  const wanted = requestedPatterns ?? declaredForKind
  const declaredSet = { [capability]: declaredForKind } as Partial<Record<CapabilityKind, readonly Pattern[]>>
  const requestedSet = { [capability]: wanted } as Partial<Record<CapabilityKind, readonly Pattern[]>>
  if (widensAuthority(declaredSet, requestedSet)) return { allowed: false, patterns: [] }

  return { allowed: true, patterns: wanted }
}
