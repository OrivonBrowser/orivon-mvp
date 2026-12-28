// What the sender of `OrivonIntegrationHost.onForget` asks of the ids a Delete ended (`IntegrationCallContext.siteId`): they ride in the same message as the stamps the Delete retired, at most 64 of each, are owed to
// a host until its page's handler received them, and are told alone only when no stamp is there to carry them (`forget-sender.ts`). Who holds the ids and what each host is owed is `../verifier/site-ids.ts`.
// A message with ids is never one that clears, and a host's ids are never in flight twice. No Electron.
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'

/** The ids a Delete ended, as the sender sees them. */
export interface EndedIds {
  /** The ids `host` has still to be told, oldest first. */
  readonly owed: (host: string) => readonly string[]
  /** The hosts that have still to be told an id: the ones `owed` answers with something, for the count the report states (never what they are owed). */
  readonly hosts: () => readonly string[]
  /** `host`'s page received `ids`: they are owed to it no more. */
  readonly settled: (host: string, ids: readonly string[]) => void
  /** Sets who is asked, in the turn after a Delete, to tell the hosts that owe ids. */
  readonly onEnded: (listener: ((hosts: readonly string[]) => void) | undefined) => void
}

/** The ids the sender carries with the stamps of a message, and which of them are in flight to a host already. */
export function idsRider (ids: EndedIds | undefined): {
  /** The ids `host` is owed. */
  readonly owedTo: (host: string) => readonly string[]
  /** The ids `host` is owed that no message carries yet. */
  readonly unsent: (host: string) => readonly string[]
  /** `sent` leave for `host`; the call it returns says they arrived (`settled`) or did not. */
  readonly sending: (host: string, sent: readonly string[]) => (arrived: boolean) => void
  readonly onEnded: EndedIds['onEnded']
} {
  const inFlight = new Set<string>()
  const keyOf = (host: string, id: string): string => `${host}\0${id}`
  const owedTo = (host: string): readonly string[] => ids?.owed(host) ?? []
  return {
    owedTo,
    unsent: (host) => owedTo(host).filter((id) => !inFlight.has(keyOf(host, id))),
    sending: (host, sent) => {
      for (const id of sent) inFlight.add(keyOf(host, id))
      return (arrived) => {
        for (const id of sent) inFlight.delete(keyOf(host, id))
        if (arrived && sent.length > 0) ids?.settled(host, sent)
      }
    },
    onEnded: (listener) => { ids?.onEnded(listener) }
  }
}

/** How many messages `spaces` and `ids` need together: each carries at most `MAX_FORGET_PARTITIONS` of either. */
export const messagesFor = (spaces: number, ids: number): number => Math.ceil(Math.max(spaces, ids) / MAX_FORGET_PARTITIONS)
