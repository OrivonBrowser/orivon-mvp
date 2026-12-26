// Which way the system sends each connection of an integration, and whether it has a proxy at all. The answer for a connection
// is Chromium's own, from the session that only follows the system, or the proxy the start names (`system-proxy.ts`), read as the
// name relay reads it. A name of the verifier's own, a name under a domain found for a carrier, and any name before the router
// holds a table are refused before anything is asked: neither the proxy nor the system's script ever hears one. The mirror's
// passes say when the system's proxy came, went or moved. Pure over the calls it is handed.

import { isIP } from 'node:net'
import type { SystemWay } from '../../broker/system-proxy/way.js'
import { isIntegrationHost } from '../../protocols/integration-path-host.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { isFoundName } from './found-names.js'
import { connectUrls } from './front.js'
import { answerForConnection, onAnonymityPort } from './name-relay/proxy-answer.js'
import { BASE_CANARIES } from './proxy-mirror/canaries.js'
import { pathAnswer } from './path-answer.js'
import { mirrorStatus } from './proxy-mirror/mirror-status.js'
import type { MirrorStatus } from './proxy-mirror/mirror-status.js'
import type { MirrorPass } from './proxy-mirror/proxy-mirror.js'
import { settingsMayRunCode } from './system-code.js'
import { systemProxyFor } from './system-proxy.js'
import { within } from './within.js'

/** How long the system may take to name the way of one connection: a script may be slow. */
export const WAY_ASK_MS = 12_000
/** How long a datagram socket or a listener waits to hear whether there is a proxy; not hearing counts as one. */
export const PROXY_ASK_MS = 2_000

const HOST = /^[A-Za-z0-9._-]{1,253}$/
const REFUSED: SystemWay = { kind: 'refused' }

type Ask = (url: string) => Promise<string>

/** Whether `host` is a name that is never put to the system: a proxy or a tunnel was found to be the one that resolves it, or nobody has said yet which names are Orivon's. */
const isNeverPut = (host: string): boolean => isIP(host) === 0 && (!NAME_ROUTER.hasTable() || isFoundName(host))

/**
 * The way the system sends a connection to `host` and `port`. Never rejects: whatever cannot be told is `refused`. A name of the verifier's own is never put to the system. An
 * internet name a resolver above the engine answers is put to it only where the name chain leaves it to the engine; where the chain gave addresses, the system is asked about
 * one of those, and only a direct way serves, since a proxy would look the name up past the resolver. `asker` is the integration the connection is for (`pathAnswer`).
 */
export async function systemWayTo (host: string, port: number, ask: Ask = systemProxyFor, asker?: string): Promise<SystemWay> {
  if (isIP(host) === 0 && !HOST.test(host)) return REFUSED
  if (isNeverPut(host)) return REFUSED
  if (isIP(host) === 0 && isIntegrationHost(host)) {
    let answered: readonly string[] | undefined
    try {
      answered = await pathAnswer(host, asker)
    } catch {
      return REFUSED
    }
    if (answered !== undefined) {
      const first = answered[0]
      const way = first === undefined || isIP(first) === 0 ? REFUSED : await systemWayTo(first, port, ask)
      return way.kind === 'direct' ? way : REFUSED
    }
  }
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

/** What the system's proxy came to when it was last known: no proxy, or a word that moves when the proxy or its settings do. Undefined before that. */
let known: string | undefined
const NONE = 'none'
const SCRIPT = 'script'
/** The mirror's own count of the changes of the settings, as of its last pass. */
let revision = 0
let refresh: (() => Promise<void>) | undefined
/** How a window held to a tunnel, whose mirror keeps no reading, has the settings read for one question. */
let look: (() => Promise<MirrorStatus | undefined>) | undefined
/** The way of the ordinary addresses when a move was told with the settings still to be read. */
let unread: string | undefined
/** `settled`: the read after a move that was told before it has come in, and ordinary addresses go as they were told to then. */
type Moved = (settled: boolean) => void
const listeners = new Set<Moved>()

type Mode = MirrorStatus['mode']
/** Settings that may send one address one way and the next another, so ordinary addresses going direct says nothing of a peer's. */
const BY_ADDRESS: ReadonlySet<Mode> = new Set<Mode>(['manual', 'script', 'unsupported'])

/** What the answers for ordinary addresses and the settings as last read come to. */
function note (answers: readonly string[], mode: Mode): void {
  const before = known ?? NONE
  const said = answers.join('\n')
  const notRead = mode === 'unreadable' || mode === 'unknown'
  // A read that failed, or is still to come, says nothing against the script the last one found, whatever it answers now, nor against other settings while ordinary addresses go the same way.
  if (notRead && [SCRIPT, said].some((way) => before.startsWith(`${way} `))) return
  const direct = answers.every((answer) => answer === 'DIRECT')
  // A script may answer an ordinary address otherwise each time, so its own answers are no part of the word.
  known = direct && !BY_ADDRESS.has(mode) ? NONE : [mode === 'script' ? SCRIPT : said, String(BY_ADDRESS.has(mode) ? revision : 0)].join(' ')
  const settled = !notRead && unread === said
  unread = notRead ? said : undefined
  if (known === before) return
  for (const listener of [...listeners]) listener(settled)
}

/** Whether the settings could be a script nobody has seen: not read yet, a read that failed, a script in the environment a desktop leaves to Chromium. Detection is judged by its answers. */
function mayHideScript (status: MirrorStatus): boolean {
  return !BY_ADDRESS.has(status.mode) && status.mode !== 'detect' && settingsMayRunCode(status, process.env)
}

/** Whether the system may send a connection through a proxy. What cannot be told, or not in time, counts as one. */
export async function systemUsesProxy (ask: Ask = systemProxyFor): Promise<boolean> {
  const held = mirrorStatus().reason === 'held'
  let settings = mirrorStatus()
  try {
    if (held && look !== undefined) settings = await within(look(), PROXY_ASK_MS, 'the system\'s proxy settings took too long to read') ?? settings
    if (mayHideScript(settings)) return true
    const answers = await within(Promise.all(BASE_CANARIES.map(async (url) => (await ask(url)).trim())), PROXY_ASK_MS, 'the system did not say whether it has a proxy')
    note(answers, held ? settings.mode : mirrorStatus().mode)
  } catch {
    return true
  }
  if (known !== NONE) return true
  // The settings are read every thirty seconds, and a script that leaves ordinary addresses alone shows nowhere else: they are read now, and whoever hears of a move acts on it. A held window reads them at each question, and applies none.
  if (!held) refresh?.().catch(() => {})
  return false
}

/** Whether the system is known to have a proxy, for what a card says; false until something said so. */
export function systemProxyKnown (): boolean {
  return known !== undefined && known !== NONE
}

/** What a pass of the mirror saw. A question it got no answer to says nothing, so a busy moment ends no node's connections; a script counts whatever was answered. */
export function noteSystemPass (pass: MirrorPass): void {
  revision = pass.revision
  if (pass.status.mode === 'script' || !pass.answers.includes('unanswered')) note(pass.answers, pass.status.mode)
}

/** How the mirror is asked to read the settings now. Called once at start by whoever runs it. */
export function setSystemRefresh (next: (() => Promise<void>) | undefined): void {
  refresh = next
}

/** How a held window's mirror is asked what the settings are. Called once at start by whoever runs it. */
export function setSystemLook (next: (() => Promise<MirrorStatus | undefined>) | undefined): void {
  look = next
}

/** Forgets what was known, for a test. */
export function forgetSystemProxy (): void {
  known = undefined
  unread = undefined
  revision = 0
  refresh = undefined
  look = undefined
}

/** Called when the system's proxy came, went or moved. Returns the unsubscribe. */
export function onSystemProxyMoved (listener: Moved): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
