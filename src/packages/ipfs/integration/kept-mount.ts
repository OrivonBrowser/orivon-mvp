// What serves a kept copy at `ipfskept://<name>`: the copy the node page made of a folder a site keeps (`../node/kept-copies.ts`) is a space of the node of its own, and this reader shows the one root
// pinned there. Nothing here reads another site's space and nothing is asked of a gateway or a peer: a mount is made only for the row `node`, under the copy's own key, and every read first finds
// the copy's root still pinned, so a copy the node page let go of is never served again, though the node would fetch what it lacks. Every answer carries the narrowing policies below, which the
// browser enforces beside its own.
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import { readCapped } from '../../../protocols/gateways/gateways.js'
import { PARTITION_HEADER } from '../../../protocols/ipfs-node/protocol.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { addressSpelling, addressTarget } from '../reader/address-resolver.js'
import { isKeptName } from './kept-address.js'

/** The words a copy that was let go of, or that never was, is answered with. */
export const KEPT_GONE_WORDS = 'this copy is no longer kept'
/** The policy every answer of a kept copy carries: script may run and nothing it asks for leaves the copy's own files (`connect-src 'none'` stops fetch, XHR, WebSocket, EventSource and beacons; a form posts nowhere). */
export const KEPT_CSP = [
  'treat-as-public-address',
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'none'",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'self'"
].join('; ')
/** The device features a page of a kept copy may not ask for. */
export const KEPT_PERMISSIONS = ['accelerometer', 'autoplay', 'bluetooth', 'camera', 'clipboard-read', 'display-capture', 'geolocation', 'gyroscope', 'hid', 'magnetometer', 'microphone', 'midi', 'payment', 'serial', 'usb', 'xr-spatial-tracking'].map((feature) => `${feature}=()`).join(', ')
/** How long the node's list of a copy's pins is taken as it was: the page of a copy loads many files at once, and a copy let go of is found within this time. */
export const PINS_HELD_MS = 3000
const MAX_PINS_BYTES = 1024 * 1024

interface Named { readonly name: string, readonly value: string }

/** `headers` of an answer of a kept copy: its own, with the copy's policy added beside any the answer had, and the one permissions policy and the one referrer policy it carries replaced: a page that links out, or navigates, never tells the place it goes to the address of the copy. */
export function keptHeaders (headers: readonly Named[] | undefined): Named[] {
  return [
    ...(headers ?? []).filter((header) => header.name !== 'permissions-policy' && header.name !== 'referrer-policy'),
    { name: 'content-security-policy', value: KEPT_CSP },
    { name: 'permissions-policy', value: KEPT_PERMISSIONS },
    { name: 'referrer-policy', value: 'no-referrer' }
  ]
}

/** `answer` of a read as a kept copy sends it: the same, with the policies every answer of a copy carries. */
export function keptAnswer (answer: unknown): unknown {
  if (typeof answer !== 'object' || answer === null) return answer
  const { headers } = answer as { readonly headers?: unknown }
  return { ...answer, headers: keptHeaders(Array.isArray(headers) ? headers as Named[] : undefined) }
}

/** The words that refuse a name that is not the shape of a copy's, or undefined for one that is. */
export const keptRefusal = (name: string): string | undefined => isKeptName(name) ? undefined : 'an address of a kept copy is 26 lower-case letters and digits, as the site that kept the folder was told'

/** The node's list of what a space pins, as a copy's reader asks it. */
export interface KeptPins {
  /** The roots pinned in `space`, each as the CID spells it. Rejects `unavailable` when the node cannot say. */
  readonly rootsOf: (space: string, signal: AbortSignal) => Promise<readonly string[]>
  /** Whether `root` is still pinned in `space`, by an answer held at most `PINS_HELD_MS`. Rejects `unavailable` when the node cannot say. */
  readonly holds: (space: string, root: string) => Promise<boolean>
}

export interface KeptPinsOptions {
  /** The page's own `fetch`, which the browser holds to the node's loopback pattern. */
  readonly fetch: Fetch
  readonly endpoint: string
  readonly now?: () => number
}

/** The longest the node is given to list one copy's pins for the reads that share the answer. */
const PINS_ASK_MS = 10_000
const unavailable = (words: string): ResolutionError => new ResolutionError('unavailable', words)

export function createKeptPins (options: KeptPinsOptions): KeptPins {
  const now = options.now ?? Date.now
  const held = new Map<string, { readonly at: number, readonly roots: Promise<readonly string[]> }>()

  const ask = async (space: string, signal: AbortSignal): Promise<readonly string[]> => {
    let list: unknown
    try {
      const response = await options.fetch(`${options.endpoint}/orivon/pins`, { headers: { [PARTITION_HEADER]: space }, signal })
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable(`the node answered ${String(response.status)} to the list of what this copy keeps`)
      }
      const body = JSON.parse(new TextDecoder().decode(await readCapped(response, MAX_PINS_BYTES))) as unknown
      list = Array.isArray(body) ? body : (body as { pins?: unknown } | null)?.pins
    } catch (error) {
      if (error instanceof ResolutionError) throw error
      throw unavailable(signal.aborted ? 'the node was not asked in time' : "the node on this computer could not say what this copy keeps")
    }
    if (!Array.isArray(list)) throw unavailable('the node answered the list of what this copy keeps with something unexpected')
    return list.map((pin) => {
      const cid = typeof pin === 'object' && pin !== null ? (pin as { cid?: unknown }).cid : undefined
      try {
        return addressSpelling(addressTarget('ipfs', String(cid)))
      } catch {
        throw unavailable('the node named a pin that is not a content id')
      }
    })
  }

  return {
    rootsOf: ask,
    holds: async (space, root) => {
      const at = now()
      let entry = held.get(space)
      if (entry === undefined || at - entry.at >= PINS_HELD_MS) {
        // The list is asked once for the reads that come while it is held, on a time of its own so one read's end does not end the others'; a failed answer is never held.
        for (const [key, each] of held) if (at - each.at >= PINS_HELD_MS) held.delete(key)
        const fresh = { at, roots: ask(space, AbortSignal.timeout(PINS_ASK_MS)) }
        entry = fresh
        held.set(space, fresh)
        fresh.roots.catch(() => { if (held.get(space) === fresh) held.delete(space) })
      }
      return (await entry.roots).includes(root)
    }
  }
}
