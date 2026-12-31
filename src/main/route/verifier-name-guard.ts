// A name on the integration path (`.eth`, a namespace an installed resolver serves, every host a protocol serves) reaches the verifier through a front: a session
// that follows the computer is set to a script that sends it to the name front, the bridge or the name relay. This guard is the check that fails closed for a request
// whose session says otherwise: it asks the session's own setting where the request would go, and cancels it unless the answer is one of those listeners (or a developer
// name's resolver rule, which answers on this computer). A proxy that carried the request would learn the name, and `DIRECT` is a lookup on this computer. Always asked when
// the request is plain `http:` or `ws:`, whose proxy answer is given for the whole URL and cannot be trusted; only a plain `http:` request for the host of a name written with a sign is asked about like a secure one. Asking is itself a way out for the name: a session on
// the system's own config hands the URL to the system's script, which can resolve the host or send it anywhere, so such a session is not asked and the name is refused.
// Pure over the facts it is handed: no `electron` import.

import { ADDRESSES } from '../../protocols/address.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import { loadRefusals } from './load-refusals.js'
import { proxyAnswerFor, proxyEpoch, proxySetInFlight, proxySetOverran, proxySettled } from './proxy-answers.js'
import type { ProxyResolver } from './proxy-answers.js'
import { awaitFinding, wouldRunSystemCode } from './system-code.js'
import { mirrorStatus, nothingTold } from './proxy-mirror/mirror-status.js'
import type { LoadRefusal } from './load-refusals.js'

/** What the sheet over a tab and the error of a request made by Orivon itself say when the session's proxy would carry the name. */
export const PROXY_WOULD_SEE_NAME = 'Your system proxy would see this name, so Orivon did not open it.'
/** The same when the session did not say which proxy it would use in time. */
export const PROXY_NOT_KNOWN = 'Orivon could not tell whether your system proxy would see this name, so it did not open it.'
/** The same for a name asked for over plain `http:` or `ws:`. */
export const PLAIN_NAME_REFUSED = 'A name like this opens only over a secure connection, so Orivon did not open it over plain http.'
/** The same when the computer's proxy asks for a sign-in that Orivon cannot pass on, which is why the bridge that would carry the name was given up. */
export const PROXY_NEEDS_SIGN_IN = 'This network\'s proxy needs a sign-in Orivon cannot pass on, so names your integrations serve cannot open on it.'
/** What the sheet adds for the first two: when the name opens. */
export const PROXY_REFUSAL_ADVICE = 'Names like this open when your system has no proxy, when the proxy\'s exceptions list names like *.eth, or with a tunnel turned on.'

/** Why a request for a name on the integration path was cancelled. `unasked`: the session is on the system's own config and the system's settings may run a script, so the session was not asked and the name was not put to it. `later`: nothing could be told of the settings yet, so the load is worth making again. */
export type NameRefusal =
  | { readonly kind: 'would-see', readonly answer: string }
  | { readonly kind: 'unsure' }
  | { readonly kind: 'unasked', readonly later?: boolean }
  | { readonly kind: 'plain' }
  | { readonly kind: 'sign-in' }

/** The words of an error Orivon's own request fails with, and of the sheet: a name not put to the system's script says what a name it could not tell about says. */
function refusalWords (refusal: NameRefusal): string {
  return refusal.kind === 'would-see' ? PROXY_WOULD_SEE_NAME : refusal.kind === 'plain' ? PLAIN_NAME_REFUSED : refusal.kind === 'sign-in' ? PROXY_NEEDS_SIGN_IN : PROXY_NOT_KNOWN
}

/** What the sheet over a tab is told about a refused load. */
function loadRefusalOf (refusal: NameRefusal): LoadRefusal {
  if (refusal.kind !== 'unasked') return refusal.kind
  return refusal.later === true ? 'untold' : 'unasked'
}

/** Where the guard for names the verifier serves runs among a session's `onBeforeRequest` handlers: after the hold on a session not yet pointed (-1) and the found-domain fence (`FENCE_ORDER` in `found-domain-fence.ts`), ahead of the verifier's listening gate (0), so a refused request wakes nothing. */
export const VERIFIER_NAME_GUARD_ORDER = -0.5

/** Every scheme a request that can go to a proxy can use. */
const SCHEMES = ['http', 'https', 'ws', 'wss']

/** Electron's own `{ urls }` filter: every scheme a proxy can carry, under every host, and `namesVerifierHost` selects. A pattern per suffix would rest on how Electron's matcher treats trailing dots (measured in Electron 44: it ignores any number of them), and this guard must depend neither on that nor on another handler's filter. */
export function verifierNameFilter (): { readonly urls: string[] } {
  return { urls: SCHEMES.map((scheme) => `${scheme}://*/*`) }
}

/** Whether `url` names a host on the integration path, in any spelling the name router reads (the root dot, an empty label, another case): read at each request, since a resolver installed, moved or switched off changes it while the browser runs. */
export function namesVerifierHost (url: string): boolean {
  try {
    return ADDRESSES.onIntegrationPath(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Whether `url` asks over plain `http:` or `ws:` for a host `allowsPlain` does not name: the verifier answers TLS only, and a PAC script is shown the whole URL of such a request, which the question asked beforehand cannot repeat. */
export function refusesPlain (url: string, allowsPlain: (host: string) => boolean = isDevEthName): boolean {
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'http:' || parsed.protocol === 'ws:') && !allowsPlain(parsed.hostname.replace(/\.$/, ''))
  } catch {
    return false
  }
}

/** Whether `url` is a plain `http:` request for the host of a name written with a sign, which opens that way: it is put to the same question an https one is. `ws:` stays refused. */
function isWrittenNameRequest (url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'http:' && NAME_FORMS.holds(hostname)
  } catch {
    return false
  }
}

let frontAnswer: (() => string | undefined) | undefined

let bridgeAnswer: (() => string | undefined) | undefined

let relayAnswer: (() => string | undefined) | undefined

let ownFrontAnswer: ((answer: string) => boolean) | undefined

/** Called once at start: `isOwn` says whether a session's proxy answer is one of Orivon's own fronts (a tunnel's, an app's, a website's), which opens a host on the integration path through the name router or refuses it, and so never hands the name to a proxy. */
export function setOwnFrontAnswer (isOwn: ((answer: string) => boolean) | undefined): void {
  ownFrontAnswer = isOwn
}

/** Called once at start by whoever runs the name relay: `answer` is what a session's proxy question gives while the session is set to the relay's listener, which opens a host on the integration path through the integration opener. Undefined while there is no listener. */
export function setRelayAnswer (answer: (() => string | undefined) | undefined): void {
  relayAnswer = answer
}

/** Called once at start by whoever runs the bridge: `answer` is what a session's proxy question gives while the session is set to the bridge, Orivon's own listener, which hands a name on the integration path to the name chain. Undefined while there is no bridge. */
export function setBridgeAnswer (answer: (() => string | undefined) | undefined): void {
  bridgeAnswer = answer
}

/** Called once at start by whoever runs the name front: `answer` is what a session's proxy question gives for a name that goes to the name front, which is Orivon's own listener on this computer and sees nothing a proxy would. Undefined while there is no front. */
export function setNameFrontAnswer (answer: (() => string | undefined) | undefined): void {
  frontAnswer = answer
}

/**
 * What a session's answer for a name on the integration path comes to, or undefined when it is right: exactly the name front's, the bridge's or the relay's own listener (no list follows
 * them, so a fallback to `DIRECT` after one is any other answer), each of which opens the name through the router. `DIRECT` is a lookup on this computer, so it is `unsure` and is right
 * only for `allowsDirect` hosts, the developer names a resolver rule answers on this computer. Any other answer is a proxy that would carry the request, and see the name.
 */
export function refusalOfAnswer (answer: string, host: string, allowsDirect: (host: string) => boolean = isDevEthName): NameRefusal | undefined {
  const trimmed = answer.trim()
  if (trimmed === frontAnswer?.() || trimmed === bridgeAnswer?.() || trimmed === relayAnswer?.() || ownFrontAnswer?.(trimmed) === true) return undefined
  if (trimmed === 'DIRECT') return allowsDirect(host.replace(/\.$/, '')) ? undefined : UNSURE
  return { kind: 'would-see', answer }
}

/** The part of a request's answer the guard reads and sets; Electron's `CallbackResponse` has the same two fields. */
export interface GuardResponse {
  readonly cancel?: boolean
  readonly redirectURL?: string
}

/** What a handler on one session needs. */
export interface VerifierNameGuard {
  /** Whether the session follows the system's proxy: one pointed at a tunnel's front or held shut is not the system's to answer for. */
  readonly followsSystem: () => boolean
  /** Whether a name put to the session would reach code of the system's (a script its settings name, or one detection finds): such a session is not asked, and the name is refused. Nothing runs when left out. */
  readonly runsSystemCode?: () => boolean
  /** Whether the computer's proxy asked the bridge for a sign-in and `url` is a name on the integration path: the session is on the system's own config for it, which would hand the name to the proxy, so the name is refused and the sheet says why. Nothing when left out. */
  readonly signedIn?: (url: string) => boolean
  /** Waits for the next finding about the settings, where nothing can be told yet. */
  readonly finding?: () => Promise<void>
  /** Whether nothing can be told of the settings yet. */
  readonly untold?: () => boolean
  readonly ask: (url: string) => Promise<string>
  /** Resolves when no change of the session's proxy is under way, and rejects when one still is after the time allowed. Nothing to wait for when left out. */
  readonly settled?: () => Promise<void>
  /** Moves whenever the session's proxy begins or ends being set; an answer asked across a move is asked again. */
  readonly epoch?: () => number
  /** The hosts that may be asked for over plain `http:` or `ws:`, and may be answered `DIRECT`, a lookup on this computer that a developer name's resolver rule carries: this run's developer names when left out. */
  readonly allowsPlain?: (host: string) => boolean
  readonly note?: (url: string, refusal: NameRefusal) => void
}

const UNSURE: NameRefusal = { kind: 'unsure' }

/** The host of `url`, or empty when it does not parse. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** Times a question is asked again because the session's proxy was set meanwhile, before the request counts as one that cannot be told. */
const MOST_ASKS = 3

/** Why `url` must not be sent in this session, or undefined when it may. Anything that cannot be found out counts as a refusal. */
async function refusalFor (guard: VerifierNameGuard, url: string): Promise<NameRefusal | undefined> {
  let waited = false
  for (let asked = 0; asked < MOST_ASKS; asked += 1) {
    await guard.settled?.()
    const epoch = guard.epoch?.()
    if (!guard.followsSystem()) return undefined
    if (refusesPlain(url, guard.allowsPlain) && !isWrittenNameRequest(url)) return { kind: 'plain' }
    if (guard.signedIn?.(url) === true) return SIGN_IN
    if (guard.runsSystemCode?.() === true) {
      if (guard.untold?.() !== true) return UNASKED
      if (waited) return { kind: 'unasked', later: true }
      // Neither sent nor refused yet: the wait is not one of the asks, and everything above is looked at again after it.
      waited = true
      asked -= 1
      await guard.finding?.()
      continue
    }
    const answer = await guard.ask(url)
    if (guard.epoch?.() === epoch) return refusalOfAnswer(answer, hostOf(url), guard.allowsPlain)
  }
  return { kind: 'unsure' }
}

const UNASKED: NameRefusal = { kind: 'unasked' }
const SIGN_IN: NameRefusal = { kind: 'sign-in' }

/** At most one line a minute of each kind for the log, counting the ones it left out, so a page with many subresources cannot fill the ring. */
export function createRefusalNotes (options: { now?: () => number, everyMs?: number } = {}): (url: string, refusal: NameRefusal) => string | undefined {
  const now = options.now ?? Date.now
  const everyMs = options.everyMs ?? 60_000
  const said = new Map<NameRefusal['kind'], { lastAt: number, unsaid: number }>()
  return (url, refusal) => {
    const at = now()
    const earlier = said.get(refusal.kind) ?? { lastAt: Number.NEGATIVE_INFINITY, unsaid: 0 }
    said.set(refusal.kind, earlier)
    if (at - earlier.lastAt < everyMs) {
      earlier.unsaid += 1
      return undefined
    }
    earlier.lastAt = at
    const more = earlier.unsaid
    earlier.unsaid = 0
    let suffix = ''
    try {
      suffix = new URL(url).hostname.replace(/\.$/, '').split('.').pop() ?? ''
    } catch {
      // A URL that does not parse names no suffix; the line says so by leaving it out.
    }
    // The name itself stays out of the line: a report carries the log, and the proxy's own address is the person's.
    const what = refusal.kind === 'plain' ? 'plain request' : 'request'
    const why = whyRefused(refusal)
    return `[route] refused a ${what} for a .${suffix} name: ${why}${more > 0 ? `; ${String(more)} more since the last line` : ''}`
  }
}

/** The reason a refusal gives in the log, with no name, address or script in it. */
function whyRefused (refusal: NameRefusal): string {
  switch (refusal.kind) {
    case 'would-see': return `its proxy (${refusal.answer.trim().split(/[\s;]/)[0] ?? ''}) would have carried it, and so seen the name`
    case 'unsure': return 'it could not be told whether its proxy would carry it'
    case 'unasked': return 'the system\'s proxy settings may run a script, and the session holds no copy of them, so the name was not put to them'
    case 'plain': return 'these names open over https only'
    case 'sign-in': return 'the computer\'s proxy needs a sign-in that Orivon cannot pass on, so the bridge that would carry it was given up'
  }
}

const noteInTheLog = createRefusalNotes()

/** Writes the refusal where a bug report reads it. */
export function noteRefusal (url: string, refusal: NameRefusal): void {
  const line = noteInTheLog(url, refusal)
  if (line !== undefined) console.warn(line)
}

/** The `onBeforeRequest` handler of a session: cancels a request for a name the verifier serves when it asks over plain `http:` or `ws:` (but the plain `http:` of a written name) or the session's proxy would carry it or cannot be told, and remembers a main-frame load it cancelled so the sheet can say why. Whatever goes wrong while deciding cancels. */
export function verifierNameGuard (guard: VerifierNameGuard): (details: { readonly url: string, readonly resourceType: string, readonly webContentsId?: number | undefined }, current: GuardResponse) => Promise<GuardResponse> {
  const note = guard.note ?? noteRefusal
  return async (details, current) => {
    const refusal = await refusalFor(guard, details.url).catch((): NameRefusal => UNSURE)
    if (refusal === undefined) return current
    try {
      if (details.resourceType === 'mainFrame') loadRefusals.note(details.webContentsId, details.url, loadRefusalOf(refusal))
      note(details.url, refusal)
    } catch {
      // Saying why must not let the request out.
    }
    return { cancel: true }
  }
}

/** What the guard of the session `target` needs, over how the controller says a session leaves (`RouteController.tunnelOf`). */
export function guardOfSession (target: ProxyResolver, tunnelOf: (session: object) => unknown, allowsPlain?: (host: string) => boolean, signedIn?: (url: string) => boolean): VerifierNameGuard {
  return {
    // A session whose proxy is being set, or was set by a call that outlasted the wait for it, is not the controller's to describe: the tunnel it records for it may not be the one the session has.
    followsSystem: () => proxySetInFlight(target) || proxySetOverran(target) || tunnelOf(target) === undefined,
    settled: async () => { await proxySettled(target) },
    epoch: () => proxyEpoch(target),
    runsSystemCode: () => wouldRunSystemCode(target),
    untold: () => nothingTold(mirrorStatus()),
    finding: awaitFinding,
    ask: async (url) => await proxyAnswerFor(target, url),
    ...(signedIn === undefined ? {} : { signedIn }),
    ...(allowsPlain === undefined ? {} : { allowsPlain })
  }
}

/** Throws when a request Orivon itself makes in `target` for a name the verifier serves would go to a proxy, cannot be told to, or asks for plain `http:`. */
export async function refuseWhenProxySees (target: ProxyResolver, url: string, allowsPlain?: (host: string) => boolean): Promise<void> {
  if (!namesVerifierHost(url)) return
  const refusal = await refusalFor(guardOfSession(target, () => undefined, allowsPlain), url).catch((): NameRefusal => UNSURE)
  if (refusal === undefined) return
  noteRefusal(url, refusal)
  throw new Error(refusalWords(refusal))
}

/** `send`, refused first when the request names a host the verifier serves and `target`'s proxy would carry it. */
export function refusingProxiedNames (target: ProxyResolver, send: (url: string, init?: RequestInit) => Promise<Response>): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    await refuseWhenProxySees(target, url)
    return await send(url, init)
  }
}
