// The session of one sealed host. It answers the integration's own pinned bundle itself, lets nothing else leave it, and
// points at a port nothing listens on, so what escapes both still reaches nowhere. See README.md's Design notes for the order
// these steps run in and why each is needed.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import type { Session } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { hostPrincipal, integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { markOwnProxy } from '../route/own-proxy.js'
import type { TunnelKind } from '../route/route-state.js'
import { CONFINED_BYPASS, UNREACHABLE_PROXY } from '../route/route-controller.js'
import { integrationHid, markIntegrationSession } from '../sessions/integration-hid.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createHostHandler, sealVerdict } from './host-handler.js'
import type { HostSource } from './host-handler.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { placedPanelOfFrame } from './hid-panel-route.js'
import { cameraCheckAllowed, cameraRequestAllowed } from './panel-camera.js'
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
  /** A host instance on the route of a tunnel runs in a session of its own, apart from the declaration's own host's; absent, the declaration's own host. */
  readonly route?: TunnelKind
  /** The session answers USB device questions for this integration, from the person's record of what it was granted. Every other session denies every device. */
  readonly devices?: boolean
  /** The session answers the camera for the panel of this integration, from the same record. Every other session denies every `media` question. */
  readonly camera?: boolean
  /**
   * Whether a row of the integration lets it run now (`integrationRuns`), read at every device and camera question: an integration that is switched off, or whose rows are gone,
   * is given neither, whatever the record says and whether or not its host has left. Absent, the session is given no say on that and answers no.
   */
  readonly runs?: () => boolean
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
  // The device handler too: the gate answers it from the origin alone, so the host would be given a device a tab was. A host that holds
  // a grant gets handlers of its own after this (`answerGrants`).
  target.setDevicePermissionHandler(() => false)
  target.setPermissionCheckHandler(() => false)
  target.setPermissionRequestHandler((_contents, _permission, callback) => { callback(false) })
  target.removeAllListeners('will-download')
  target.on('will-download', (event) => { event.preventDefault() })
}

/** A question the code behind a permission handler fails to answer is answered no, so a fault never grants and never leaves the call pending. */
function noOnFailure (decide: () => boolean): boolean {
  try {
    return decide()
  } catch (error) {
    console.error('[orivon][integration-host] a permission question failed and was refused:', error)
    return false
  }
}

/**
 * Hands the session's `hid` and `media` questions to the code that answers for the principal of this session alone and only for the
 * integration's own origin: the handlers close over the principal, so nothing the session's pages say can name another. The `hid` check
 * and the device handler go to the device feature, `media` to `panel-camera.ts`; every other permission is refused as before.
 */
function answerGrants (target: Session, origin: string, principal: string, answers: { readonly devices: boolean, readonly camera: boolean, readonly runs: () => boolean }): void {
  const runs = (): boolean => noOnFailure(answers.runs)
  if (answers.devices) {
    target.setDevicePermissionHandler((details) => runs() && details.deviceType === 'hid' && originFromUrl(details.origin) === origin && integrationHid()?.devicePermission(principal, details.device) === true)
  }
  target.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (permission === 'media') return answers.camera && runs() && noOnFailure(() => cameraCheckAllowed(principal, origin, contents, requestingOrigin, details))
    return answers.devices && permission === 'hid' && runs() && originFromUrl(requestingOrigin) === origin && (details.embeddingOrigin === undefined || originFromUrl(details.embeddingOrigin) === origin) && integrationHid()?.mayUse(principal) === true
  })
  if (answers.camera) {
    target.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(permission === 'media' && runs() && noOnFailure(() => cameraRequestAllowed(principal, origin, contents, details)))
    })
  }
}

/** Whether each session's latest start gave it device questions; its listeners read this when an event comes, so the latest start decides. */
const answersDevices = new WeakMap<Session, boolean>()
/** Whether the integration may run, as each session's latest start was given it. */
const runsOf = new WeakMap<Session, () => boolean>()

/**
 * `requestDevice()` in this session: served to a panel the confirmation sheet shows, cancelled for anyone else (the hidden host included),
 * and never left to Electron, whose own answer is the first device in the list. Registered once per session, however often a host starts.
 */
function answerSelections (target: Session, principal: string, devices: boolean, runs: () => boolean): void {
  const listening = answersDevices.has(target)
  answersDevices.set(target, devices)
  runsOf.set(target, runs)
  if (listening) return
  target.on('select-hid-device', (event, details, callback) => {
    event.preventDefault()
    const hid = integrationHid()
    const strip = answersDevices.get(target) === true && noOnFailure(runsOf.get(target) ?? (() => false)) ? placedPanelOfFrame(details.frame)?.strip : undefined
    if (hid === undefined || strip === undefined) { callback(''); return }
    hid.select(principal, details.deviceList, strip).then((deviceId) => { callback(deviceId) }, (error: unknown) => {
      console.error('[orivon][integration-host] the device question failed:', error)
      callback('')
    })
  })
  // `HIDDevice.forget()`: the integration gives the device back, so the person's approval goes with it.
  target.on('hid-device-revoked', (_event, details) => { if (answersDevices.get(target) === true) integrationHid()?.forget(principal, details.device) })
}

/** The dictionary is fetched at a download address the session holds; with it off and the address on the discard port, typing into a field asks nobody. */
function silenceSpellcheck (target: Session): void {
  target.setSpellCheckerDictionaryDownloadURL(DICTIONARY_URL)
  target.setSpellCheckerLanguages([])
  target.setSpellCheckerEnabled(false)
}

/** Answers `https` and `http` with a handler built now, replacing whatever an earlier start of this session left. */
export async function serveHostBundle (target: Session, source: HostSource, origin: string): Promise<void> {
  serveThrough(target, await createHostHandler({ ...source, flush: () => { target.flushStorageData() } }, origin))
}

/** Answers both schemes of the session with `handler`. */
export function serveThrough (target: Session, handler: AppRequestHandler): void {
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
  const partition = partitionOfKind(spec.kind ?? 'installed', spec.origin, spec.declarationId, spec.route)
  // The one caller that may name the host that tests an install or an update (an install check's `declarationId` ends in `TEST_HOST_MARK`): `partitionOfKind` gave it a session only for that kind.
  const principal = hostPrincipal(spec.origin, spec.declarationId)
  if (partition === null || principal === null) throw new Error('not a declaration an integration host can be made for')
  const installed = (spec.kind ?? 'installed') === 'installed'
  return await sealSession(partition, principal, { ...spec, devices: installed, camera: installed })
}

/** `openHostSession` for the session named `partition`, which the caller derived from the declaration: what a tab that shows an integration's own page is given. It names no host that tests an install or an update. */
export async function openSealedSession (partition: string, spec: HostSessionSpec): Promise<Session> {
  const principal = integrationPrincipal(spec.origin, spec.declarationId)
  if (principal === null) throw new Error('not a declaration an integration host can be made for')
  return await sealSession(partition, principal, spec)
}

/** The session named `partition` for `principal`, which the caller validated: the same seal for every host. */
async function sealSession (partition: string, principal: Principal, spec: HostSessionSpec): Promise<Session> {
  const target = await sealPartition(partition, principal, spec)
  await serveHostBundle(target, spec.source, spec.origin)
  return target
}

/** The seal itself, with nothing served yet: what a page of Workers is given too (`shared-page.ts`), under a name of its own for `principal`. */
export async function sealPartition (partition: string, principal: string, spec: Pick<HostSessionSpec, 'origin' | 'tunnelOf' | 'devices' | 'camera' | 'runs'>): Promise<Session> {
  const target = electronSession.fromPartition(partition, { cache: false })
  markOwnProxy(target)
  installSeal(target, spec.origin)
  markIntegrationSession(target, principal)
  denyEverything(target)
  const runs = spec.runs ?? (() => false)
  if (spec.devices === true || spec.camera === true) answerGrants(target, spec.origin, principal, { devices: spec.devices === true, camera: spec.camera === true, runs })
  answerSelections(target, principal, spec.devices === true, runs)
  silenceSpellcheck(target)
  await confineHostSession(target, spec.tunnelOf)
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
