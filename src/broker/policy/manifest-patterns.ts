// Manifest.capabilities -> update.ts's PatternSet -- the declared-authority
// half of the conversion patternSetFromGrants (./update.ts) already performs
// for the GRANTED half. Lives here because ./request-grant.ts's subset check
// needs the exact same conversion decideUpdate() does, and src/broker/ may
// never import src/loader/ (../README.md) -- only the reverse.
// src/loader/index.ts imports this directly.

import { LIMITS } from '../../contracts/index.js'
import type { Capabilities, CapabilityKind, FsCapability, IdCapability, NetCapability, Pattern, NativeCapability } from '../../contracts/index.js'
import { hidFilterToPattern } from './hid-pattern.js'
import { resourcesToPatterns } from './resource-pattern.js'
import { widensAuthority } from './update.js'
import type { PatternSet } from './update.js'

/** The kinds whose declaration is the key alone: `"fetch": {}` declares `fetch`, where `trust: {}` declares nothing. */
const PRESENCE_ONLY_KINDS = ['fs', 'id', 'secrets', 'fetch'] as const

/**
 * update.ts's own convention (its PatternSet doc comment): a capability KIND
 * present in the result, with an EMPTY array, means "requested, and this
 * capability carries no patterns of its own" -- `fs` and `id` are declared
 * that way. A kind ABSENT means "not requested at all". Getting the two
 * confused is exactly what would make `widensAuthority` (update.ts) treat a
 * brand-new `fs` request as nothing new.
 */
export function patternSetFromCapabilities (capabilities: Capabilities): PatternSet {
  const set: Partial<Record<CapabilityKind, readonly Pattern[]>> = {}

  // First, because this order is the order of the rows in every question, and
  // the first-visit panel shows two or three before it scrolls: "Grant all" is
  // pressed over what is in sight, and this row is about the person's home.
  const sendLan = capabilities.net?.udp?.sendLan
  if (sendLan !== undefined) set['udp.send.lan'] = sendLan

  const connect = capabilities.net?.tcp?.connect
  if (connect !== undefined) set['tcp.connect'] = connect
  // BindScopes (ADR-0034): a `local` list and a `network` list, one
  // CapabilityKind each -- mapped only when the app actually declared that
  // scope, same as every other field in this function.
  const listenLocal = capabilities.net?.tcp?.listen?.local
  if (listenLocal !== undefined) set['tcp.listen.local'] = listenLocal
  const listenNetwork = capabilities.net?.tcp?.listen?.network
  if (listenNetwork !== undefined) set['tcp.listen.network'] = listenNetwork
  // `tcp.router`: the ports the holder may have opened on the router, one pattern list as `listen`'s are.
  const router = capabilities.net?.tcp?.router
  if (router !== undefined) set['tcp.router'] = router
  const bindLocal = capabilities.net?.udp?.bind?.local
  if (bindLocal !== undefined) set['udp.bind.local'] = bindLocal
  const bindNetwork = capabilities.net?.udp?.bind?.network
  if (bindNetwork !== undefined) set['udp.bind.network'] = bindNetwork
  const send = capabilities.net?.udp?.send
  if (send !== undefined) set['udp.send'] = send
  if (capabilities.net?.udp?.discovery === true) set['udp.discovery'] = []
  // ADR-0017's TLS-terminated capability -- a SEPARATE grant from
  // tcp.connect (manifest.ts's own HttpsCapability doc), and until this fix
  // (2026-09-10, P4-1) it had no mapping here at all: a manifest update that
  // ADDED https.connect went undetected by decideUpdate()'s subset check
  // and installed silently, and request-grant.ts's "or not declared" check
  // would have refused every https.connect request as undeclared even when
  // the manifest named one. Found while wiring app.requestGrant, which is
  // the first caller that actually exercises this capability through this
  // function.
  // `native.run`: one pattern for each program the declaration names.
  const native = capabilities.native
  if (native !== undefined) set['native.run'] = native.programs.map((program) => program.name)
  const secureConnect = capabilities.net?.https?.connect
  if (secureConnect !== undefined) set['https.connect'] = secureConnect

  // Presence alone is the signal for fs/id/secrets/fetch -- none carries a pattern
  // of its own (manifest.ts's FsCapability/IdCapability/SecretsCapability),
  // so an empty array is the correct "requested" value, not a placeholder
  // for a missing field. `secrets` (ADR-0033) follows `id`'s own precedent:
  // requireGrantedCurve (../capabilities/id.js) re-checks the live manifest
  // for what an empty-patterns `id` grant actually authorises, and
  // capabilities/secrets.ts needs nothing narrower than presence either.
  for (const kind of PRESENCE_ONLY_KINDS) if (capabilities[kind] !== undefined) set[kind] = []
  // `trust.score` (ADR-0058) is presence-only too, and `trust: {}` declares nothing.
  if (capabilities.trust?.score === true) set['trust.score'] = []
  // `integrations.list` and `install.id` are presence-only the same way.
  if (capabilities.integrations?.list === true) set['integrations.list'] = []
  if (capabilities.install?.id === true) set['install.id'] = []

  // ADR-0032, ADR-0055: each declared flag is its own kind with no patterns
  // ("which camera" is not an app's to choose). Mapped so that a manifest
  // update that newly declares one reads as widening in `widensAuthority`.
  if (capabilities.media?.camera === true) set['media.camera'] = []
  if (capabilities.media?.microphone === true) set['media.microphone'] = []
  if (capabilities.media?.screen === true) set['media.screen'] = []

  // ADR-0068: each hid filter is one canonical pattern string.
  const hid = capabilities.devices?.hid
  if (hid !== undefined) set['devices.hid'] = hid.map(hidFilterToPattern)

  // `capabilities.bare.worker` (provisional) is left out on purpose. No prompt and no switch grants `bare.worker`: the
  // origin decides it (`src/main/consent/bare-worker-consent.ts`), so a kind in this set would be offered by the
  // first-visit question, asked about in an update and requestable by the page.

  // Only the members above their safe value; a declaration at or below them asks for nothing.
  const resources = resourcesToPatterns(capabilities.resources ?? {})
  if (resources.length > 0) set.resources = resources

  // ADR-0019: web.contexts IS the pattern list for 'web.context' -- each
  // declared origin is compared exactly against a grant's own patterns
  // (manifest.ts's WebCapability.contexts doc), the same "presence carries
  // the patterns" shape tcp.connect/https.connect already have, unlike
  // fs/id's presence-only rows above.
  const contexts = capabilities.web?.contexts
  if (contexts !== undefined) set['web.context'] = contexts
  // ADR-0039: web.embed.origins is the pattern list for 'web.embed', the
  // same shape as web.contexts above.
  const embedOrigins = capabilities.web?.embed?.origins
  if (embedOrigins !== undefined) set['web.embed'] = embedOrigins

  // capabilities.protocols is deliberately not mapped: it is not a
  // CapabilityKind (contracts/manifest.ts's Capabilities.protocols is
  // routing, not a grant) and update.ts's PatternSet has no slot for it.

  return set
}

/**
 * True when `next` asks for MORE than `previous` on one of the three fields
 * `patternSetFromCapabilities` above cannot turn into a `Pattern`: `id.curves`
 * (a list, not a host:port grammar `covers()` understands), `fs.quotaBytes`
 * and `net.concurrentSockets` (bare numbers). Each is presence-only in the
 * `PatternSet` it maps to (`set.id = []`, and `fs`/`net.*` carry no row of
 * their own for a scalar limit at all), so `decideUpdate`'s
 * `widensAuthority` -- built entirely on `covers()`'s host:port/port-range
 * grammar -- never sees a widening here and calls it `'reconsent'`: a real
 * "what it is allowed to do has not changed" the reconsent dialog then
 * states outright, while `id.ts`'s `requireGrantedCurve` and the fs/net
 * limit checks all re-read the CURRENT manifest live regardless of what a
 * grant's own `patterns` say. Called from `loader/index.ts`'s
 * `decideAndRoute`, alongside `decideUpdate`, never inside it: `update.ts`'s
 * `covers()` is deliberately narrow to the host:port/port-range/exact-origin
 * shapes `contracts/manifest.ts` actually declares (that file's own header),
 * and teaching it a fourth, unrelated grammar is not this fix.
 *
 * Absent means each field's own documented default (`manifest.ts`'s own
 * doc on each): no curves, `LIMITS.defaultConcurrentSockets`, and unlimited
 * for `quotaBytes` (`fs.ts`'s "undeclared quota means unlimited") -- so a
 * manifest that DROPS a declared limit back to that default is never read
 * as widening, and one that raises `quotaBytes` off of "unlimited" cannot
 * either, since nothing is bigger than unlimited.
 */
/**
 * Only the three fields `widensInvisibleLimits` reads, each allowed an
 * explicit `undefined` -- a caller comparing against a manifest it only
 * partly trusts for one of these fields (`grant-without-install.ts`'s own
 * "restricted to a kind actually held" gating) needs to say "treat this
 * field as absent" without that failing `Capabilities`' own stricter
 * optionality under `exactOptionalPropertyTypes`.
 */
export interface InvisibleLimitFields {
  readonly id?: IdCapability | undefined
  readonly fs?: FsCapability | undefined
  readonly net?: NetCapability | undefined
}

export function widensInvisibleLimits (previous: InvisibleLimitFields | undefined, next: Capabilities): boolean {
  const previousCurves = previous?.id?.curves ?? []
  const nextCurves = next.id?.curves ?? []
  if (nextCurves.some((curve) => !previousCurves.includes(curve))) return true

  const previousQuota = previous?.fs?.quotaBytes ?? Number.POSITIVE_INFINITY
  const nextQuota = next.fs?.quotaBytes ?? Number.POSITIVE_INFINITY
  if (nextQuota > previousQuota) return true

  const previousSockets = previous?.net?.concurrentSockets ?? LIMITS.defaultConcurrentSockets
  const nextSockets = next.net?.concurrentSockets ?? LIMITS.defaultConcurrentSockets
  return nextSockets > previousSockets
}

/**
 * `widensInvisibleLimits` for the kinds an update asks about (`asked`): a limit of a kind nothing asks about (a refused
 * `fs`, `id` or network kind the person holds nothing of) is left out of both sides, since no question or grant follows
 * it and it must not turn a question into one about rows the person already allows.
 */
export function widensAskedLimits (previous: InvisibleLimitFields | undefined, next: Capabilities, asked: PatternSet): boolean {
  const kinds = Object.keys(asked)
  const keepFs = kinds.includes('fs')
  const keepId = kinds.includes('id')
  const keepNet = kinds.some((kind) => kind.startsWith('tcp.') || kind.startsWith('udp.') || kind.startsWith('https.'))
  const { id, fs, net, ...rest } = next
  return widensInvisibleLimits(
    { id: keepId ? previous?.id : undefined, fs: keepFs ? previous?.fs : undefined, net: keepNet ? previous?.net : undefined },
    { ...rest, ...(keepId && id !== undefined ? { id } : {}), ...(keepFs && fs !== undefined ? { fs } : {}), ...(keepNet && net !== undefined ? { net } : {}) }
  )
}

/**
 * The site-info popover's "off" switch (../../main/permissions/site-
 * switches.js) must stick across the origin's next visit: `decideUpdate`'s
 * widening check (./update.ts) sees only what a manifest DECLARES, with no
 * notion of a capability the person has since turned back off, so a
 * still-declared kind reads as newly requested again on every load. Called
 * from loader/index.ts's decideAndRoute BEFORE decideUpdate, this drops
 * exactly the kinds that are both declined and not currently held from the
 * set decideUpdate compares against.
 *
 * NOT currently held is the load-bearing condition: a kind the origin
 * already holds a grant for is real authority already in force, and
 * dropping it here would make decideUpdate blind to that grant being
 * silently widened or narrowed by a manifest change it should still catch.
 * Declining once must suppress a re-ASK, never suppress the check on
 * authority already granted.
 */
export function withoutSwitchedOffCapabilities (declared: PatternSet, granted: PatternSet, declined: readonly CapabilityKind[] | undefined): PatternSet {
  if (declined === undefined || declined.length === 0) return declared
  const result: Partial<Record<CapabilityKind, readonly Pattern[]>> = { ...declared }
  for (const capability of declined) {
    if (!Object.hasOwn(granted, capability)) delete result[capability]
  }
  return result
}

/**
 * Whether a program of `next` is described as no program of `previous` was. A pattern holds the name alone, and the file, the command lines and the rest
 * are what the name runs, so a description that changed in any of them is asked about again. Both sides are read by one reader, which orders their members alike.
 */
function describesProgramsAnew (previous: NativeCapability | undefined, next: NativeCapability | undefined): boolean {
  const known = new Set((previous?.programs ?? []).map((program) => JSON.stringify(program)))
  return (next?.programs ?? []).some((program) => !known.has(JSON.stringify(program)))
}

/**
 * The kinds `next` declares that reach further than `previous` did, by T19's subset rule: a kind `previous` did not declare, a pattern no pattern
 * of the same kind in `previous` covers, or a limit the kind is bounded by (a quota, a socket count, a curve) that grew. A narrower declaration, or one
 * that drops a kind, widens nothing. Either side may declare no capabilities at all.
 */
export function widenedKinds (previous: Capabilities | undefined, next: Capabilities | undefined): readonly CapabilityKind[] {
  const was = patternSetFromCapabilities(previous ?? {})
  const now = patternSetFromCapabilities(next ?? {})
  return (Object.keys(now) as CapabilityKind[]).filter((kind) => {
    const asked: PatternSet = { [kind]: now[kind] }
    return widensAuthority(was, asked) || widensAskedLimits(previous, next ?? {}, asked) || (kind === 'native.run' && describesProgramsAnew(previous?.native, next?.native))
  })
}
