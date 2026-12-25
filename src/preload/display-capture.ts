// Screen sharing for a page in a tab (ADR-0055, ADR-0061). The page's `getDisplayMedia` is wrapped in its own world:
// the wrapper asks, and after the person picked this world arms the ticket and runs the real call that the wrapper
// prepared in the page's world, so the page's `CaptureController` binds to it and the permission gate can tell that
// call from every other `media` request. The wrapper is not a boundary: a call that goes around it meets no ticket in
// main and is refused there. The wrapper reads the options Electron never passes to main, and the stream is kept
// here so that Stop reaches its tracks, clones included.
import { contextBridge, ipcRenderer } from 'electron'
import { DISPLAY_CAPTURE_CHANNEL, DISPLAY_CAPTURE_PICK_CHANNEL, DISPLAY_CAPTURE_STOP_CHANNEL } from '../main/channels.js'
import { askCanary } from './display-canary.js'
import { wrapInMainWorld, type CallNow, type ShareOptions, type ShareResult } from './display-capture-page.js'

/** The tracks one share handed to the page, originals and clones: a share has ended when all of them have. */
interface ShareRecord {
  readonly nonce: string
  readonly id: string
  readonly tracks: Set<MediaStreamTrack>
  /** A clone held on the source, outside `tracks`: it never keeps a share alive. */
  anchor?: MediaStreamTrack
}

const POLL_MS = 1000
const REPORTED_NAMES: readonly string[] = ['NotAllowedError', 'AbortError', 'NotReadableError', 'NotFoundError']
const records = new Map<string, ShareRecord>()
const recordsById = new Map<string, ShareRecord>()
let poll: ReturnType<typeof setInterval> | undefined

const refusal = (name: string, message: string): ShareResult => ({ ok: false, name, message })

function ended (record: ShareRecord): boolean {
  for (const track of record.tracks) if (track.readyState !== 'ended') return false
  return true
}

/** Tells main once that every track of a share has ended: by the page, by the source, or by Stop. */
function settle (record: ShareRecord): void {
  if (!records.has(record.nonce) || !ended(record)) return
  records.delete(record.nonce)
  recordsById.delete(record.id)
  record.anchor?.stop()
  if (records.size === 0 && poll !== undefined) { clearInterval(poll); poll = undefined }
  ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'tracks-ended', nonce: record.nonce })
}

function keep (record: ShareRecord, track: MediaStreamTrack): void {
  if (record.tracks.has(track)) return
  record.tracks.add(track)
  track.addEventListener('ended', () => { settle(record) })
  // A page's own `stop()` raises no event: the state is read.
  poll ??= setInterval(() => { for (const each of [...records.values()]) settle(each) }, POLL_MS)
}

/** Whether the document's permissions policy lets this frame capture the display; true when the browser does not say. */
function policyAllows (): boolean {
  const policy = (document as unknown as { permissionsPolicy?: { allowsFeature?: (name: string) => boolean }, featurePolicy?: { allowsFeature?: (name: string) => boolean } })
  const source = policy.permissionsPolicy ?? policy.featurePolicy
  return typeof source?.allowsFeature !== 'function' || source.allowsFeature('display-capture')
}

/** Whether the main world's call came back with a stream held by an element: anything else is a refusal. */
function isStream (outcome: unknown): boolean {
  if (typeof outcome !== 'object' || outcome === null || (outcome as { ok?: unknown }).ok !== true) return false
  const holder = (outcome as { holder?: unknown }).holder
  return typeof holder === 'object' && holder !== null && (holder as { srcObject?: unknown }).srcObject instanceof MediaStream
}

function failureOf (outcome: unknown): ShareResult {
  const read = (key: string): unknown => typeof outcome === 'object' && outcome !== null ? (outcome as Record<string, unknown>)[key] : undefined
  const name = read('name')
  const message = read('message')
  return refusal(typeof name === 'string' ? name : 'AbortError', typeof message === 'string' ? message : 'Failed to start capture')
}

/** The failure name main reads: one of the few it knows, and `AbortError` for any other. */
function reportedName (failure: ShareResult): string {
  return !failure.ok && REPORTED_NAMES.includes(failure.name) ? failure.name : 'AbortError'
}

/** A random name for a share that the page may see, so that what the page can read says nothing of the ticket. */
function randomName (prefix: string): string {
  const words = crypto.getRandomValues(new Uint32Array(4))
  return `${prefix}-${Array.from(words, (word) => word.toString(36)).join('')}`
}

async function share (options: ShareOptions, callNow: CallNow): Promise<ShareResult> {
  if (!window.isSecureContext) return refusal('NotAllowedError', 'Permission denied')
  if (!policyAllows()) return refusal('NotAllowedError', 'Access to the feature "display-capture" is disallowed by permissions policy.')
  let reply: unknown
  try {
    reply = await ipcRenderer.invoke(DISPLAY_CAPTURE_PICK_CHANNEL, {
      type: 'pick', audio: options.audio, hints: options.hints, activation: (navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive === true
    })
  } catch {
    return refusal('NotAllowedError', 'Permission denied')
  }
  const go = typeof reply === 'object' && reply !== null ? reply as { type?: unknown, nonce?: unknown, portal?: unknown } : {}
  if (go.type !== 'go' || typeof go.nonce !== 'string') return refusal('NotAllowedError', 'Permission denied')
  const nonce = go.nonce
  const portal = go.portal === true

  // One synchronous step makes two calls, the canary and then the real one. Blink hands a frame's display requests to the
  // browser one at a time and in order, so main refuses the first request it sees, and once the canary is reported
  // refused every request the page queued before this step has been answered and the next request is the real call.
  // The second message waits a turn of the event loop: a call that fails at once has failed before it and says so.
  let rejectedEarly = false
  ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'arm', nonce })
  if (!askCanary(nonce)) {
    ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'called', nonce, rejectedEarly: true })
    return refusal('NotAllowedError', 'Permission denied')
  }
  let concluded: ShareResult | undefined
  const conclude = (outcome: unknown): ShareResult => {
    concluded ??= receive(nonce, outcome, portal)
    if (!concluded.ok) rejectedEarly = true
    return concluded
  }
  const verdict = new Promise<ShareResult>((resolve) => {
    try {
      callNow((outcome) => {
        let result: ShareResult = refusal('AbortError', 'Failed to start capture')
        try { result = conclude(outcome) } finally { resolve(result) }
        return result
      })
    } catch {
      resolve(conclude(undefined))
    }
  })
  setTimeout(() => { ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'called', nonce, rejectedEarly }) }, 0)
  return await verdict
}

/** What the real call came to, told to main and kept: the share's id for a stream, the refusal otherwise. */
function receive (nonce: string, outcome: unknown, portal: boolean): ShareResult {
  const stream = isStream(outcome) ? (outcome as { holder: { srcObject: unknown } }).holder.srcObject : undefined
  if (!(stream instanceof MediaStream)) {
    // Main starts the share when it answers the request, before this call knows its outcome, and keeps it unconfirmed.
    // Chromium can still fail to start the capture (a tab it cannot capture), and a refusal here means the request main
    // served was another one's: either way main is told this call failed and why, and decides what ends.
    const failure = failureOf(outcome)
    ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'failed', nonce, name: reportedName(failure) })
    return failure
  }
  ipcRenderer.send(DISPLAY_CAPTURE_CHANNEL, { type: 'received', nonce })
  const record: ShareRecord = { nonce, id: randomName('orivon-id'), tracks: new Set() }
  records.set(nonce, record)
  recordsById.set(record.id, record)
  for (const track of stream.getTracks()) keep(record, track)
  if (!portal) return { ok: true, share: record.id }
  // A second track on the source keeps a page's `applyConstraints` from restarting the capture into a new portal session.
  try { const anchor = stream.getVideoTracks()[0]?.clone(); if (anchor !== undefined) record.anchor = anchor } catch { /* the share goes on without it */ }
  return { ok: true, share: record.id, firstFrame: true }
}

/**
 * Tracks the main world found on a share this world handed out (a clone, a video element's copy), carried by a detached
 * element as the stream was. False when the share is not running: nothing would ever stop them, so they are stopped now.
 */
function keepTracks (holder: unknown, share: unknown): boolean {
  const stream = typeof holder === 'object' && holder !== null ? (holder as { srcObject?: unknown }).srcObject : undefined
  if (!(stream instanceof MediaStream)) return false
  const record = typeof share === 'string' ? recordsById.get(share) : undefined
  for (const track of stream.getTracks()) {
    if (record === undefined) track.stop()
    else keep(record, track)
  }
  return record !== undefined
}

/** Stop: every track of the share is stopped, and the page is told they ended, since a stop from here raises no event of its own. */
function onStop (_event: unknown, payload: unknown): void {
  const nonce = typeof payload === 'object' && payload !== null ? (payload as { nonce?: unknown }).nonce : undefined
  const record = typeof nonce === 'string' ? records.get(nonce) : undefined
  if (record === undefined) return
  for (const track of record.tracks) {
    track.stop()
    track.dispatchEvent(new Event('ended'))
  }
  settle(record)
}

/** Fail-open like the other main-world installers: without the wrapper the page's call reaches the gate with no ticket and is refused. */
export function installDisplayCapture (): void {
  try {
    ipcRenderer.on(DISPLAY_CAPTURE_STOP_CHANNEL, onStop)
    contextBridge.executeInMainWorld({ func: wrapInMainWorld, args: [(options: ShareOptions, callNow: CallNow) => share(options, callNow), (holder: unknown, id: string) => keepTracks(holder, id)] })
  } catch (error) {
    console.error('[orivon] screen sharing not wrapped', error)
  }
}
