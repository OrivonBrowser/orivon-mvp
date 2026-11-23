// How the connections that a tunnel integration is asked to open are going, kept as the strikes of its other calls are
// (../../integrations/strikes.ts): three connections its code would not open, with none carried between them, inside ten minutes make
// the tunnel failing, and one connection carried clears them. A tunnel that fails says why on the pages that list it, and the log
// holds one line for each connection refused: the code's own words are on the pages, and in the log only for a folder loaded for testing.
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
import { createHostConsoleLimit } from './host-console.js'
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
}

/**
 * Why a connection did not open, as the person's pages say it (`words`, which quote the code's own text, one line cut short), as the log says it for any tunnel
 * (`hostWords`, the browser's own and never the code's text), and what else of the code's own text a log line may keep for a folder loaded for testing (`said`:
 * cleaned as the page's is, one line, no bidi override, with the room of a log line).
 */
function causeOf (refusedKind: DestinationKind | undefined, said: DocumentRefusal | undefined): { readonly words: string, readonly hostWords: string, readonly said: string | undefined } {
  const logged = lineOf(said?.detail, MAX_FAILURE_DETAIL)
  if (refusedKind !== undefined) {
    const words = `the tunnel's code tried to connect to ${refusedKind}, and a tunnel reaches public addresses only`
    return { words, hostWords: words, said: logged }
  }
  if (said === undefined) {
    const words = 'the tunnel\'s code did not answer in time'
    return { words, hostWords: words, said: undefined }
  }
  if (said.failure === undefined) {
    const words = 'the tunnel\'s code failed'
    return { words, hostWords: words, said: logged }
  }
  const shown = lineOf(said.detail, SHOWN_WORDS)
  const refusal = `the tunnel's code refused a connection (${said.failure})`
  return { words: `${refusal}${shown === undefined ? '' : `: "${shown}"`}`, hostWords: refusal, said: shown === logged ? undefined : logged }
}

export function createTunnelConditions (deps: TunnelConditionsDeps = {}): TunnelConditions {
  const now = deps.now ?? Date.now
  const strikes = createStrikes({ now })
  /** What each tunnel's latest refusal said, which is what the person reads while it is failing. */
  const causes = new Map<Principal, string>()
  /** The last connection each host's `net` refused as one no integration may make, and when. A note older than the open that failed is not its reason. */
  const notes = new Map<Principal, { readonly kind: DestinationKind, readonly at: number }>()
  const lines = new Map<Principal, (line: string) => void>()
  const listeners = new Set<() => void>()
  const announce = (): void => { for (const listener of [...listeners]) listener() }

  const say = (principal: Principal, line: string): void => {
    let write = lines.get(principal)
    if (write === undefined) {
      write = createHostConsoleLimit((text) => { deps.log?.(text) }, now, { messageLimit: MAX_FAILURE_DETAIL + 512, leftOut: `more lines about the connections of ${principal} are left out until the minute ends` })
      lines.set(principal, write)
    }
    write(line)
  }

  function refused (principal: Principal, requested: string, began: number, said: DocumentRefusal | undefined, code: unknown): void {
    const note = notes.get(principal)
    notes.delete(principal)
    const refusedKind = note !== undefined && note.at >= began ? note.kind : undefined
    const cause = causeOf(refusedKind, said)
    const wasFailing = strikes.failing(principal) !== undefined
    const before = causes.get(principal)
    causes.set(principal, cause.words)
    strikes.record(principal, said === undefined ? 'deadline' : 'refused')
    // Starting to fail is the strikes' to tell; a tunnel that already fails and now says another reason is told here, so a page that shows the reason does not keep the old one.
    if (wasFailing && before !== cause.words) announce()
    // The code's own text is the integration's: a relay that refuses a name may quote it, so only a folder the developer loaded for testing has it in the log.
    const ownText = isLoadedForTesting(principal)
    const detail = ownText && cause.said !== undefined ? `; the code said: "${cause.said}"` : ''
    say(principal, `[integration-host] ${principal} tunnel connection to ${destinationKindOf(requested)} failed (${typeof code === 'string' ? code : 'unreachable'}): ${ownText ? cause.words : cause.hostWords}${detail}`)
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
      lines.delete(principal)
      strikes.forget(principal)
    },
    onChange: (listener) => {
      listeners.add(listener)
      const stop = strikes.onChange(() => { listener() })
      return () => { listeners.delete(listener); stop() }
    }
  }
}
