// What `window.ethereum`'s listeners hear (`accountsChanged`, `chainChanged`, `connect`, `disconnect`), kept per tab and handed over
// when the page's long poll asks (`compat.awaitEvent`). There is no push channel to a page, so a listener's existence starts the poll
// and main answers it when something happened or its own clock (EVENT_WAIT_MS) ran out.
//
// A tab's page keeps what it was last told (`told`, `toldChain`) and at most one pending event of each name. A change in the wallet only marks the
// page's origin as touched; the poll then reads the origin's accounts as the origin itself (the caller hands `seen`) and compares them
// with `told`. So an address that reaches a page is always one its own origin was given, an overflow cannot lose the latest state, and
// nothing a page has not been told is owed to it. A private window is a process of its own, with its own wallet and its own instance of
// this, so a change in the normal profile has no way to reach it.
//
// The chain is read apart from the accounts, by the wait itself: nothing tells main that the wallet moved to another network, so a wait that
// has a chain to read asks again every `chainRecheckMs`, and an account is never read again for it.
import { fail } from '../../broker/errors.js'
import { MAINNET, chainIdHex, sameAccounts } from '../../wallet/compat/eip1193.js'
import type { EthereumEvent, EthereumEventName } from '../../wallet/compat/eip1193.js'

/** Longer than this and a wait would outlive the page's own budget for it (`TIMEOUT_MS.compatEvents`). */
export const EVENT_WAIT_MS = 25_000
/** How often a wait reads the chain again while nothing else wakes it: the longest a page stays unaware that the wallet moved to another network. */
export const CHAIN_RECHECK_MS = 5_000

/** What one poll found of its own origin now. `provided` is whether an Account answers for the origin's wallet code in this window. */
export interface Seen {
  readonly accounts: readonly string[]
  readonly provided: boolean
}

export interface PollRequest {
  /** The tab's identity (its WebContents): what the page's state hangs on. */
  readonly tab: unknown
  /** The frame the wait came from; only the tab's top frame has a provider to wait for. */
  readonly frame: unknown
  /** The origin derived from the sending frame, never from anything the page said. */
  readonly origin: string
  readonly abandoned: AbortSignal
  /** The accounts of `origin` now and whether an Account answers, read live as the origin's own calls. Rejects when they cannot be read. */
  readonly seen: () => Promise<Seen>
  /** The chain the wallet is on now. Left out, the wait owes the page no `chainChanged`. Rejects when it cannot be read. */
  readonly chain?: () => Promise<number>
}

export interface CompatEvents {
  /** The shim just answered this tab's page with `accounts`: the state a later change is measured against, and an event already queued for an older state is stale. */
  told: (tab: unknown, origin: string, accounts: readonly string[]) => void
  /** Waits for events for one page: the events owed, or null when the wait ended with none. At most one wait per tab: a new one ends the old. */
  poll: (request: PollRequest) => Promise<readonly EthereumEvent[] | null>
  /** The connections or grants of `origin` (every origin when left out) may have changed: its pages read their accounts again. */
  touched: (origin?: string) => void
  /** The shim just answered this tab's page with `chain`: the chain a later change is measured against, and a `chainChanged` already queued is stale. */
  toldChain: (tab: unknown, origin: string, chain: number) => void
  /** Every page is owed `chainChanged` with this chain: for a source that knows the chain moved; a wait with a chain to read finds it by itself. */
  chainChanged: (chainId: number) => void
}

export interface CompatEventsOptions {
  readonly waitMs?: number
  readonly chainRecheckMs?: number
}

/** The tab as far as this reads it. A test double needs none of it. */
interface Tab {
  readonly mainFrame?: unknown
  on?: (event: 'did-start-navigation', listener: (details: { isMainFrame?: boolean, isSameDocument?: boolean }) => void) => unknown
  once?: (event: 'destroyed', listener: () => void) => unknown
  removeListener?: (event: 'did-start-navigation' | 'destroyed', listener: (...args: never[]) => void) => unknown
}

/** An event with the origin it was made for, in the order it was made. */
interface Stamped {
  readonly origin: string
  readonly seq: number
  readonly event: EthereumEvent
}

/** One document of a tab: what its provider was last told, what it is owed, and the wait in progress. */
interface Page {
  readonly origin: string
  told: readonly string[] | undefined
  /** The chain the page was last told, by an answer or by the wait's own read. */
  toldChain: number | undefined
  dirty: boolean
  released: boolean
  seq: number
  readonly owed: Map<EthereumEventName, Stamped>
  /** Ends the wait in progress, if any, as one that found nothing. */
  end: (() => void) | undefined
  /** Wakes the wait in progress to look again. */
  wake: (() => void) | undefined
  release: () => void
}

const DISCONNECTED = { code: 4900, message: 'The provider is disconnected.' }

export function createCompatEvents (options: CompatEventsOptions = {}): CompatEvents {
  const waitMs = options.waitMs ?? EVENT_WAIT_MS
  const chainRecheckMs = options.chainRecheckMs ?? CHAIN_RECHECK_MS
  const pages = new Map<unknown, Page>()

  function create (tab: unknown, origin: string): Page {
    const contents = tab as Tab
    const page: Page = {
      origin, told: undefined, toldChain: undefined, dirty: false, released: false, seq: 0, owed: new Map(), end: undefined, wake: undefined,
      release: () => {
        if (page.released) return
        page.released = true
        contents.removeListener?.('did-start-navigation', leaves)
        contents.removeListener?.('destroyed', gone)
        if (pages.get(tab) === page) pages.delete(tab)
        page.owed.clear()
        page.end?.()
      }
    }
    // A new document owns nothing of the one before it: its first poll starts from what it is told.
    const leaves = (details: { isMainFrame?: boolean, isSameDocument?: boolean }): void => { if (details.isMainFrame === true && details.isSameDocument !== true) page.release() }
    const gone = (): void => { page.release() }
    contents.on?.('did-start-navigation', leaves)
    contents.once?.('destroyed', gone)
    pages.set(tab, page)
    return page
  }

  /** The page of this tab for this origin: the one held, or a new one when the tab is now on another origin (its old page is released). */
  function pageOf (tab: unknown, origin: string): Page {
    const held = pages.get(tab)
    if (held !== undefined && held.origin === origin && !held.released) return held
    held?.release()
    return create(tab, origin)
  }

  function push (page: Page, event: EthereumEvent): void {
    // Whether the provider is connected is one state: the newer of the two says which.
    if (event.name === 'connect') page.owed.delete('disconnect')
    if (event.name === 'disconnect') page.owed.delete('connect')
    page.seq += 1
    page.owed.set(event.name, { origin: page.origin, seq: page.seq, event })
  }

  /** Compares what the origin's accounts are now with what the page was told, and owes the page what changed. */
  function settle (page: Page, seen: Seen): void {
    const before = page.told
    page.told = [...seen.accounts]
    if (before === undefined || sameAccounts(before, seen.accounts)) return
    push(page, { name: 'accountsChanged', value: [...seen.accounts] })
    if (before.length === 0) push(page, { name: 'connect', value: { chainId: chainIdHex(page.toldChain ?? MAINNET) } })
    else if (seen.accounts.length === 0 && !seen.provided) push(page, { name: 'disconnect', value: { ...DISCONNECTED } })
  }

  /** Compares the chain the wallet is on now with the one the page was told, and owes the page the change. A chain that cannot be read owes nothing. */
  async function settleChain (page: Page, request: PollRequest): Promise<void> {
    if (request.chain === undefined) return
    let chain: number
    try {
      chain = await request.chain()
    } catch {
      return
    }
    if (page.released) return
    const before = page.toldChain
    page.toldChain = chain
    if (before !== undefined && before !== chain) push(page, { name: 'chainChanged', value: chainIdHex(chain) })
  }

  /** Takes what the page is owed, oldest first, and only what was made for the origin that is asking. */
  function take (page: Page): readonly EthereumEvent[] {
    const owed = [...page.owed.values()].filter((entry) => entry.origin === page.origin).sort((left, right) => left.seq - right.seq)
    page.owed.clear()
    return owed.map((entry) => entry.event)
  }

  function isTopFrame (tab: unknown, frame: unknown): boolean {
    const top = (tab as Tab).mainFrame
    return top === undefined || top === frame
  }

  async function poll (request: PollRequest): Promise<readonly EthereumEvent[] | null> {
    const { tab, frame, origin, abandoned } = request
    if (!isTopFrame(tab, frame)) throw fail('denied', 'only the top frame of a tab has a provider to wait for')
    const page = pageOf(tab, origin)
    page.end?.()
    const ended = new AbortController()
    const mine = (): void => { ended.abort() }
    page.end = mine
    const stop = (): void => { ended.abort() }
    abandoned.addEventListener('abort', stop)
    if (abandoned.aborted) stop()
    const deadline = Date.now() + waitMs
    try {
      for (;;) {
        if (ended.signal.aborted || page.released) return null
        await settleChain(page, request)
        if (ended.signal.aborted || page.released) return null
        if (page.dirty || page.told === undefined) {
          page.dirty = false
          let seen: Seen
          try {
            seen = await request.seen()
          } catch {
            // The accounts could not be read now (a provider that is starting, a call that ran out): the page is owed nothing it cannot be sure of, and the next wait reads again.
            page.dirty = true
            return null
          }
          if (ended.signal.aborted || page.released) return null
          settle(page, seen)
        }
        const owed = take(page)
        if (owed.length > 0) return owed
        if (page.dirty) continue
        const left = deadline - Date.now()
        if (left <= 0) return null
        const rechecks = request.chain !== undefined && left > chainRecheckMs
        const woken = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => { resolve(false) }, rechecks ? chainRecheckMs : left)
          const done = (value: boolean): void => { clearTimeout(timer); ended.signal.removeEventListener('abort', over); page.wake = undefined; resolve(value) }
          const over = (): void => { done(false) }
          ended.signal.addEventListener('abort', over, { once: true })
          page.wake = () => { done(true) }
        })
        // A wait that ran to its recheck reads the chain again; one that ran to its deadline, or was ended, is over.
        if (!woken && !(rechecks && !ended.signal.aborted)) return null
      }
    } finally {
      abandoned.removeEventListener('abort', stop)
      if (page.end === mine) page.end = undefined
    }
  }

  return {
    told (tab, origin, accounts) {
      const held = pages.get(tab)
      if (held !== undefined && !held.released && held.origin !== origin) return
      const page = pageOf(tab, origin)
      page.told = [...accounts]
      for (const name of ['accountsChanged', 'connect', 'disconnect'] as const) page.owed.delete(name)
    },
    toldChain (tab, origin, chain) {
      const held = pages.get(tab)
      if (held !== undefined && !held.released && held.origin !== origin) return
      const page = pageOf(tab, origin)
      page.toldChain = chain
      page.owed.delete('chainChanged')
    },
    poll,
    touched (origin) {
      for (const page of pages.values()) {
        if (origin !== undefined && page.origin !== origin) continue
        page.dirty = true
        page.wake?.()
      }
    },
    chainChanged (chainId) {
      for (const page of pages.values()) {
        push(page, { name: 'chainChanged', value: chainIdHex(chainId) })
        page.wake?.()
      }
    }
  }
}
