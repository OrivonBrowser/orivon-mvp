// The types the sender of `OrivonIntegrationHost.onForget` and the ledger it writes down in share (`forget-sender.ts`, `forget-ledger.ts`). No Electron.
import type { TunnelKind } from '../route/route-state.js'

/**
 * Sends one message of at most `MAX_FORGET_PARTITIONS` stamps and as many site ids a Delete ended to a live host, or with `cleared` the one message that says every stamp is retired and names none and
 * no id. It returns true, or a promise that settles true, only once the host's page has handled them; false, or a promise that settles false, when it could not be sent, the host exited first, or no handler was
 * there to receive them.
 */
export type ForgetSend = (spaces: readonly string[], cleared?: true, siteIds?: readonly string[]) => boolean | Promise<boolean>

/**
 * What a ledger holds: for each host, the stamps it was handed and which of them it may hold data under (an integration's own host by its principal, and an instance on a tunnel's route, which has
 * its own page and storage and so its own stamps, by `hostIdOf`); the hosts of each integration that may run; and for each host the stamps it still has to be told are retired.
 */
export interface LedgerState {
  /** The stamps each host was handed, by `hostIdOf`. */
  readonly handed: Readonly<Record<string, readonly string[]>>
  /** The stamps of `handed` the host may hold data under, by `hostIdOf`; none when the ledger has no such stamp. */
  readonly kept?: Readonly<Record<string, readonly string[]>>
  /** For a stamp of `kept`, the tag of the top-level site it was handed for; a stamp with none was handed for no site this ledger knows. Tags are made with `salt`, so the file names a site only by a keyed hash. */
  readonly sites?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** What the tags of `sites` are made with; held for as long as the ledger holds a tag. */
  readonly salt?: string
  /** The stamps each host still has to be told, by `hostIdOf`: an integration's own host by its principal. */
  readonly owed: Readonly<Record<string, readonly string[]>>
  /** The hosts that still have to be told every stamp is retired (the person cleared cached data), by `hostIdOf`; none when the ledger has no such record. */
  readonly owedAll?: readonly string[]
  /** The instances on a tunnel's route each integration has had, by `hostIdOf`, besides its own host; none when the ledger has no such record. */
  readonly instances?: Readonly<Record<string, readonly string[]>>
  /**
   * The hosts a mark names (`ForgetLedger.markClear`), none or more, when a clear was marked and the state has not been written since the hosts were owed it: every host the state holds is then owed it, and
   * these as well, as the state read may be the one from before the clear. A state to save that names them is written while the clear is not over, and the ledger keeps the mark with them.
   */
  readonly clearMarked?: readonly string[]
}

/** A stamp handed to a host, as one line a ledger can append. */
export interface LedgerNote {
  /** The host, by `hostIdOf`: the integration's principal for its own host. */
  readonly principal: string
  readonly space: string
  readonly keeping: boolean
  /** The tag of the site a keep was handed for. */
  readonly site?: string
}

/** Where a sender writes down what it would otherwise lose when the browser quits. `load` never throws; `save` and `note` may, and a failure of either is never the caller's. */
export interface ForgetLedger {
  readonly load: () => LedgerState
  /** Writes the whole state. */
  readonly save: (state: LedgerState) => void
  /** Writes down one stamp handed, in time proportional to that one stamp; without it every stamp handed writes the whole state. */
  readonly note?: (note: LedgerNote) => void
  /**
   * Writes down, apart from the whole state, that a clear is owed to `hosts` (every host the sender knows, running ones included) and to every host the state holds: a `load` then says `clearMarked` until a
   * `save` that does not name `clearMarked` has succeeded; one that does keeps the mark, with the hosts it names. A clear whose whole write failed, or that a quit cut short (the state is large, the disk refused it, or
   * the browser left before it ended), leaves the state from before it, whose hosts are held as told; the mark is small enough to be written when the state is not, and the next start owes the clear to every host.
   */
  readonly markClear?: (hosts: readonly string[]) => void
}

/** What a space was handed for: `keeping` when the host may hold data under it, the top-level `site` whose space it is (the sender keeps a tag of it, never the text), and the `route` of the instance it was handed to, none for the integration's own host. */
export interface HandedFor {
  readonly keeping?: boolean
  readonly site?: string
  readonly route?: TunnelKind
}
