// How the connections that a tunnel integration is asked to open are going, kept as the strikes of its other calls are
// (../../integrations/strikes.ts): three connections its code would not open, with none carried between them, inside ten minutes make
// the tunnel failing (a refusal that says `notFound` or `reset` is the far end's, and counts nothing), and one connection carried clears them. A tunnel that fails says why on the pages that list it, and the log
// says each reason once a minute, and when the minute ends how many more failed for it: the words a code refused with are on the pages, and in the log only for a folder loaded for testing, which also has the
// words of an error its code threw on the pages, as the log has them.
// Nothing here changes how the tunnel's host lives or is skipped: a failing tunnel is still
// tried at every connection, so one that recovered carries again without the person doing anything.
import { classifyAddress } from '../../broker/policy/address.js'
import { normalizeHost } from '../../broker/policy/canonical-host.js'
import { isLocalhostName } from '../../broker/policy/origin.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FAILURE_DETAIL } from '../../integrations/host-protocol.js'
import type { HostedCondition } from '../../integrations/lifetime.js'
import { createStrikes, failingWords } from '../../integrations/strikes.js'
import { lineOf } from '../../protocols/resolution/progress.js'
import { isLoadedForTesting } from './channel-failure-log.js'
import { documentRefusalOf } from './tunnel-bridge.js'
import type { DocumentRefusal } from './tunnel-bridge.js'

/** What an address is, in the words a person reads: the kinds an integration is refused, and the two that are not. */
export type DestinationKind = 'this computer' | 'a local network' | 'a reserved address' | 'a public address' | 'a name'

/** The kind of what a connection was asked to reach. A name is never resolved here: a name that resolves to a private address is refused as an unresolved name, so nothing says which names the person's own network answers. */
export function destinationKindOf (host: string): DestinationKind {
  const text = normalizeHost(host)
  if (isLocalhostName(text)) return 'this computer'
  switch (classifyAddress(text)) {
    case 'loopback':
    case 'unspecified':
      return 'this computer'
    case 'private':
    case 'link-local':
    case 'broadcast':
      return 'a local network'
    case 'multicast':
    case 'reserved':
      return 'a reserved address'
    case 'public':
      return 'a public address'
    default:
      return 'a name'
  }
}

/** The kinds a connection of a tunnel's code is refused for, whatever the tunnel says: it reaches public addresses only. */
const REFUSED_KINDS: ReadonlySet<DestinationKind> = new Set<DestinationKind>(['this computer', 'a local network', 'a reserved address'])

const MINUTE_MS = 60_000
/** The most refused connections of one tunnel the log says on their own in a minute, each for a reason that minute has not said; a node that dials dead peers through a tunnel would fill the log otherwise. */
const SAID_A_MINUTE = 5

/** The longest the tunnel's own words are shown to the person, in a line of a page. */
const SHOWN_WORDS = 120

export interface TunnelConditions {
  /**
   * Opens one connection through `principal`'s tunnel with `open` and counts how it went: a stream that opened is carried, a refusal by the tunnel's code (or its
   * silence past the browser's deadline) is a strike and a log line, and any other end (the client left, too many streams, the host gone) is neither.
   * `requested` is the host the browser's own client asked for, said in the log by its kind only.
   */
  readonly watch: <T>(principal: Principal, requested: string, open: () => Promise<T>) => Promise<T>
  /** The host's own `net` refused a connection to `host` as one no integration may make. Only what the tunnel's code asked for during an open that then failed is read as its reason. */
  readonly egressRefused: (principal: Principal, host: string) => void
  /** Why the tunnel is failing, or undefined while it is not. */
  readonly conditionOf: (principal: Principal) => HostedCondition | undefined
  /** The integration is gone: nothing about it is kept. */
  readonly forget: (principal: Principal) => void
  /** Called when a tunnel starts failing or stops. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
}

export interface TunnelConditionsDeps {
  readonly now?: () => number
  /** Where the lines about refused connections go. Left out, none is written. */
  readonly log?: (message: string) => void
  /** The conditions are those of a private session: a folder's tunnel is told as an installed one, its code's own text neither on the pages nor in the log. */
  readonly privateSession?: boolean
}

/** What a cause is said as: on the pages of a tunnel and in the log of a folder loaded for testing, and in the log of any other tunnel. */
interface Cause {
  /** What the pages read, and the log of a folder loaded for testing: a refusal's words quoted, one line cut short; for such a folder, the words of a thrown error too. */
  readonly page: string
  /** What the log says of any other tunnel: the browser's own words and never the code's text. */
  readonly hostWords: string
  /** What else of the code's own text a log line of a folder loaded for testing keeps (cleaned as the page's is, one line, no bidi override, with the room of a log line). */
  readonly said: string | undefined
}

/**
 * Why a connection did not open. `ownText` is whether the tunnel is a folder loaded for testing, whose developer reads the pages and the log and is the one place the text of
 * an error the code threw is wanted; the words a code refused with are on the pages of every tunnel.
 */
function causeOf (refusedKind: DestinationKind | undefined, said: DocumentRefusal | undefined, ownText: boolean): Cause {
  const logged = lineOf(said?.detail, MAX_FAILURE_DETAIL)
  if (refusedKind !== undefined) {
    const words = `the tunnel's code tried to connect to ${refusedKind}, and a tunnel reaches public addresses only`
    return { page: words, hostWords: words, said: logged }
  }
  if (said === undefined) {
    const words = 'the tunnel\'s code did not answer in time'
    return { page: words, hostWords: words, said: undefined }
  }
  const shown = lineOf(said.detail, SHOWN_WORDS)
  if (said.failure === undefined) {
    const words = 'the tunnel\'s code failed'
    return ownText && shown !== undefined
      ? { page: `${words}; the code said: "${shown}"`, hostWords: words, said: shown === logged ? undefined : logged }
      : { page: words, hostWords: words, said: logged }
  }
  const refusal = `the tunnel's code refused a connection (${said.failure})`
  return { page: `${refusal}${shown === undefined ? '' : `: "${shown}"`}`, hostWords: refusal, said: shown === logged ? undefined : logged }
}

export function createTunnelConditions (deps: TunnelConditionsDeps = {}): TunnelConditions {
  const now = deps.now ?? Date.now
  const strikes = createStrikes({ now })
  /** What each tunnel's latest refusal said, which is what the person reads while it is failing. */
  const causes = new Map<Principal, string>()
  /** The last connection each host's `net` refused as one no integration may make, and when. A note older than the open that failed is not its reason. */
  const notes = new Map<Principal, { readonly kind: DestinationKind, readonly at: number }>()
  /** Each tunnel's running minute: the lines it wrote, and how many connections it did not write, by the browser's own words for them, which are few whatever the code says. */
  const minutes = new Map<Principal, { readonly said: Set<string>, readonly rest: Map<string, number>, readonly ends: ReturnType<typeof setTimeout> }>()
  const listeners = new Set<() => void>()
  const announce = (): void => { for (const listener of [...listeners]) listener() }

  const say = (principal: Principal, line: string, reason: string): void => {
    let minute = minutes.get(principal)
    if (minute === undefined) {
      const rest = new Map<string, number>()
      const ends = setTimeout(() => {
        minutes.delete(principal)
        if (rest.size > 0) deps.log?.(`[integration-host] ${principal} tunnel connections that failed as well in that minute: ${[...rest].map(([words, count]) => `${String(count)} ${words}`).join('; ')}`)
      }, MINUTE_MS)
      ends.unref()
      minute = { said: new Set(), rest, ends }
      minutes.set(principal, minute)
    }
    if (minute.said.size < SAID_A_MINUTE && !minute.said.has(line)) {
      minute.said.add(line)
      deps.log?.(line)
    } else {
      minute.rest.set(reason, (minute.rest.get(reason) ?? 0) + 1)
    }
  }

  /** The far end said no (the name does not exist, the destination refused or never answered): the tunnel carried the question, so it is neither a strike nor the reason the pages show. */
  const farEnd = (said: DocumentRefusal | undefined): boolean => said?.failure === 'notFound' || said?.failure === 'reset'

  function refused (principal: Principal, requested: string, began: number, said: DocumentRefusal | undefined, code: unknown): void {
    const note = notes.get(principal)
    notes.delete(principal)
    const refusedKind = note !== undefined && note.at >= began ? note.kind : undefined
    // The code's own text is the integration's: a relay that refuses a name may quote it, so only a folder the developer loaded for testing, outside a private session, has it in the log, and its thrown errors on the pages.
    const ownText = deps.privateSession !== true && isLoadedForTesting(principal)
    const cause = causeOf(refusedKind, said, ownText)
    const wasFailing = strikes.failing(principal) !== undefined
    const before = causes.get(principal)
    if (refusedKind !== undefined || !farEnd(said)) {
      causes.set(principal, cause.page)
      strikes.record(principal, said === undefined ? 'deadline' : 'refused')
      // Starting to fail is the strikes' to tell; a tunnel that already fails and now says another reason is told here, so a page that shows the reason does not keep the old one.
      if (wasFailing && before !== cause.page) announce()
    }
    const detail = ownText && cause.said !== undefined ? `; the code said: "${cause.said}"` : ''
    const kind = destinationKindOf(requested)
    const ended = typeof code === 'string' ? code : 'unreachable'
    say(principal, `[integration-host] ${principal} tunnel connection to ${kind} failed (${ended}): ${ownText ? cause.page : cause.hostWords}${detail}`, `to ${kind} (${ended}): ${cause.hostWords}`)
  }

  return {
    watch: async (principal, requested, open) => {
      const began = now()
      try {
        const stream = await open()
        causes.delete(principal)
        strikes.clean(principal)
        return stream
      } catch (error) {
        const said = documentRefusalOf(error)
        const { code } = (error ?? {}) as { code?: unknown }
        // Only the code's own refusal and its silence are the tunnel's: a client that left, a full tunnel and a host that went away say nothing of it.
        if (said !== undefined || code === 'timeout') refused(principal, requested, began, said, code)
        throw error
      }
    },
    egressRefused: (principal, host) => {
      const kind = destinationKindOf(host)
      if (REFUSED_KINDS.has(kind)) notes.set(principal, { kind, at: now() })
    },
    conditionOf: (principal) => {
      const failing = strikes.failing(principal)
      if (failing === undefined) return undefined
      return { status: 'failing', reason: causes.get(principal) ?? failingWords(failing), since: failing.since, strikes: failing.strikes }
    },
    forget: (principal) => {
      causes.delete(principal)
      notes.delete(principal)
      clearTimeout(minutes.get(principal)?.ends)
      minutes.delete(principal)
      strikes.forget(principal)
    },
    onChange: (listener) => {
      listeners.add(listener)
      const stop = strikes.onChange(() => { listener() })
      return () => { listeners.delete(listener); stop() }
    }
  }
}
