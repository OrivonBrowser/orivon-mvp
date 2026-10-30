// The session of one sealed host. It answers the integration's own pinned bundle itself, lets nothing else leave it, and
// points at a port nothing listens on, so what escapes both still reaches nowhere. See README.md's Design notes for the order
// these steps run in and why each is needed.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import type { Session } from 'electron'
import { markOwnProxy } from '../route/own-proxy.js'
import { CONFINED_BYPASS, UNREACHABLE_PROXY } from '../route/route-controller.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createHostHandler, sealVerdict } from './host-handler.js'
import type { HostSource } from './host-handler.js'
import { partitionOfKind } from './host-partition.js'
import type { HostKind } from './host-partition.js'

/** What `resolveProxy` says of a session pointed at the proxy that reaches nothing (the discard port on loopback), for any address, loopback included. */
const DISCARD_ANSWER = `PROXY ${new URL(UNREACHABLE_PROXY).host}`
const DICTIONARY_URL = `${UNREACHABLE_PROXY}/dictionaries/`
/** Below the route guard (-2): the seal judges a request before anything else on the session does. */
export const SEAL_ORDER = -10
const SCHEMES = ['https', 'http'] as const
const PROXY_ATTEMPTS = 5
const PROXY_RETRY_MS = 50
/** Addresses `resolveProxy` is asked about: a loopback one, which Chromium bypasses on its own unless the rule says otherwise, and a name. */
const PROXY_PROBES = ['http://127.0.0.1:65000/', 'https://integration.invalid/'] as const

/** Which route state a session reads as; the route controller's `tunnelOf`. */
export type TunnelOf = (session: Session) => string | undefined

export interface HostSessionSpec {
  readonly origin: string
  readonly declarationId: string
  readonly source: HostSource
  readonly tunnelOf: TunnelOf
  /** An integration its site brought for itself runs in a partition of its own, in memory; absent, the host of an installed one. */
  readonly kind?: HostKind
}

const sealedFor = new WeakMap<Session, string>()

/** Registers the seal on `target` once, through the owner: a raw `session.webRequest` call would replace the route guard's listener. */
function installSeal (target: Session, origin: string): void {
  const sealed = sealedFor.get(target)
  if (sealed !== undefined) {
    if (sealed !== origin) throw new Error('a host session is sealed to one origin')
    return
  }
  sealedFor.set(target, origin)
  webRequestOwnerFor(target).onBeforeRequest(SEAL_ORDER, { urls: ['<all_urls>'] }, () => true, (details, current) => {
    try {
      return sealVerdict(details.url, origin) === 'cancel' ? { cancel: true } : current
    } catch {
      return { cancel: true }
    }
  })
}

async function isConfined (target: Session, tunnelOf: TunnelOf): Promise<boolean> {
  if (tunnelOf(target) !== 'held') return false
  for (const probe of PROXY_PROBES) if ((await target.resolveProxy(probe)).trim() !== DISCARD_ANSWER) return false
  return true
}

/**
 * Points the session at the discard port with the loopback bypass taken away, and checks it took. A session made while the
 * whole browser is on a tunnel is stopped by the route controller on its own, and that stop can land after this call, so the
 * rule is set again until `resolveProxy` answers the discard port; the check also runs once more just before the first load.
 */
export async function confineHostSession (target: Session, tunnelOf: TunnelOf): Promise<void> {
  for (let attempt = 0; attempt < PROXY_ATTEMPTS; attempt += 1) {
    await target.setProxy({ mode: 'fixed_servers', proxyRules: UNREACHABLE_PROXY, proxyBypassRules: CONFINED_BYPASS })
    if (await isConfined(target, tunnelOf)) return
    await new Promise<void>((resolve) => { setTimeout(resolve, PROXY_RETRY_MS) })
  }
  throw new Error('a host session could not be confined to the discard port')
}

/** Throws unless the session is confined now. Called right before the host's first load. */
export async function assertHostConfined (target: Session, tunnelOf: TunnelOf): Promise<void> {
  if (!await isConfined(target, tunnelOf)) throw new Error('a host session is not confined to the discard port')
}

function denyEverything (target: Session): void {
  // The device handler too: the gate answers it from the origin alone, so the host would be given a device a tab was.
  target.setDevicePermissionHandler(() => false)
  target.setPermissionCheckHandler(() => false)
  target.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
  target.removeAllListeners('will-download')
  target.on('will-download', (event) => { event.preventDefault() })
}

/** The dictionary is fetched at a download address the session holds; with it off and the address on the discard port, typing into a field asks nobody. */
function silenceSpellcheck (target: Session): void {
  target.setSpellCheckerDictionaryDownloadURL(DICTIONARY_URL)
  target.setSpellCheckerLanguages([])
  target.setSpellCheckerEnabled(false)
}

/** Answers `https` and `http` with a handler built now, replacing whatever an earlier start of this session left. */
export async function serveHostBundle (target: Session, source: HostSource, origin: string): Promise<void> {
  const handler = await createHostHandler(source, origin)
  for (const scheme of SCHEMES) {
    if (target.protocol.isProtocolHandled(scheme)) target.protocol.unhandle(scheme)
    target.protocol.handle(scheme, handler)
  }
}

/**
 * The host's session, ready to load: made, marked as one that sets its own proxy before anything awaits, sealed, denied every
 * permission, confined, and answering the pinned bundle. Throws when the declaration is not valid or the session cannot be confined.
 */
export async function openHostSession (spec: HostSessionSpec): Promise<Session> {
  const partition = partitionOfKind(spec.kind ?? 'installed', spec.origin, spec.declarationId)
  if (partition === null) throw new Error('not a declaration an integration host can be made for')
  return await openSealedSession(partition, spec)
}

/** `openHostSession` for the session named `partition`, which the caller derived from the declaration: what a tab that shows an integration's own page is given. */
export async function openSealedSession (partition: string, spec: HostSessionSpec): Promise<Session> {
  const target = electronSession.fromPartition(partition, { cache: false })
  markOwnProxy(target)
  denyEverything(target)
  silenceSpellcheck(target)
  installSeal(target, spec.origin)
  await confineHostSession(target, spec.tunnelOf)
  await serveHostBundle(target, spec.source, spec.origin)
  return target
}

/** Takes everything the host's session holds, of every kind, so a later host at the same origin and declaration starts empty. */
export async function clearHostStorage (target: Session): Promise<void> {
  await target.closeAllConnections()
  await target.clearStorageData()
  await target.clearData()
}

/**
 * Clears the session of the partition `partition`, for an integration that is being removed. A persistent partition no host ever
 * made in `userData` has nothing to clear and none is made for it; an in-memory one is cleared whether or not it was made this run.
 */
export async function clearHostPartition (partition: string, userData: string): Promise<void> {
  if (partition.startsWith('persist:') && !existsSync(join(userData, 'Partitions', partition.slice('persist:'.length)))) return
  const target = electronSession.fromPartition(partition, { cache: false })
  markOwnProxy(target)
  await clearHostStorage(target)
}
