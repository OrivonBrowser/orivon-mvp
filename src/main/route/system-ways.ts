// Which way the system sends each connection of a local node, and whether it has a proxy at all. The answer for a connection
// is Chromium's own, from the session that only follows the system (`system-proxy.ts`), read as the name relay reads it. A
// host the verifier serves and an onion host are refused before anything is asked: neither the proxy nor the system's script
// ever hears one. The mirror's passes say when the system's proxy came, went or moved. Pure over the calls it is handed.

import { isIP } from 'node:net'
import { isOnionHost } from '../../broker/route/onion.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { SystemWay } from '../../protocols/local-node/protocol.js'
import { connectUrls } from './front.js'
import { answerForConnection, onAnonymityPort } from './name-relay/proxy-answer.js'
import { BASE_CANARIES } from './proxy-mirror/canaries.js'
import { mirrorStatus } from './proxy-mirror/mirror-status.js'
import type { MirrorPass } from './proxy-mirror/proxy-mirror.js'
import { systemProxyFor } from './system-proxy.js'
import { within } from './within.js'

/** How long the system may take to name the way of one connection: a script may be slow, and the node gives up a little later. */
export const WAY_ASK_MS = 12_000
/** How long a node's start waits to hear whether there is a proxy; not hearing counts as one, and each connection is then asked about. */
export const PROXY_ASK_MS = 2_000

const HOST = /^[A-Za-z0-9._-]{1,253}$/
const REFUSED: SystemWay = { kind: 'refused' }

type Ask = (url: string) => Promise<string>

/** The way the system sends a connection to `host` and `port`. Never rejects: whatever cannot be told is `refused`. */
export async function systemWayTo (host: string, port: number, ask: Ask = systemProxyFor): Promise<SystemWay> {
  if (isIP(host) === 0 && !HOST.test(host)) return REFUSED
  if (isOnionHost(host) || BUILTIN_ADDRESSES.namesServedHost(host)) return REFUSED
  const urls = connectUrls(host, port)
  if (urls === undefined) return REFUSED
  try {
    const answer = await within(answerForConnection(urls, ask), WAY_ASK_MS, 'the system did not say which way it sends a connection')
    if (answer.kind === 'direct') return { kind: 'direct' }
    if (answer.kind !== 'proxies') return REFUSED
    return { kind: 'proxies', proxies: answer.entries, ...(answer.entries.some(onAnonymityPort) ? { isolate: true as const } : {}) }
  } catch {
    return REFUSED
  }
}

/** What the system's proxy came to when it was last known: no proxy, or a word that moves when the proxy does. Undefined before that. */
let known: string | undefined
const NONE = 'none'
const SCRIPT = 'script'
const listeners = new Set<() => void>()

type Mode = MirrorPass['status']['mode']
/** Settings that may send one address one way and the next another, so ordinary addresses going direct says nothing of a peer's. */
const BY_ADDRESS: ReadonlySet<Mode> = new Set<Mode>(['manual', 'script', 'unsupported'])

/** What the answers for ordinary addresses and the settings as last read come to. */
function note (answers: readonly string[], mode: Mode): void {
  const before = known ?? NONE
  // A read that failed says nothing against the script the last one found.
  if (before === SCRIPT && (mode === 'unreadable' || mode === 'unknown')) return
  const direct = answers.every((answer) => answer === 'DIRECT')
  known = mode === 'script' ? SCRIPT : direct && !BY_ADDRESS.has(mode) ? NONE : answers.join('\n')
  if (known === before) return
  for (const listener of [...listeners]) listener()
}

/** Whether the system may send a connection through a proxy. What cannot be told in time counts as one, and so do settings nobody has read yet: ordinary addresses going direct says nothing of a script. */
export async function systemUsesProxy (ask: Ask = systemProxyFor): Promise<boolean> {
  const { mode, reason } = mirrorStatus()
  if (mode === 'unknown' && reason === 'starting') return true
  try {
    const answers = await within(Promise.all(BASE_CANARIES.map(async (url) => (await ask(url)).trim())), PROXY_ASK_MS, 'the system did not say whether it has a proxy')
    note(answers, mirrorStatus().mode)
    return known !== NONE
  } catch {
    return true
  }
}

/** Whether the system is known to have a proxy, for what a card says; false until something said so. */
export function systemProxyKnown (): boolean {
  return known !== undefined && known !== NONE
}

/** What a pass of the mirror saw. A question it got no answer to says nothing, so a busy moment ends no node's connections. */
export function noteSystemPass (pass: MirrorPass): void {
  if (!pass.answers.includes('unanswered')) note(pass.answers, pass.status.mode)
}

/** Forgets what was known, for a test. */
export function forgetSystemProxy (): void {
  known = undefined
}

/** Called when the system's proxy came, went or moved. Returns the unsubscribe. */
export function onSystemProxyMoved (listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
