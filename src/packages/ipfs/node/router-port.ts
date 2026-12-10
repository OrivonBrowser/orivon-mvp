// The page's way to the person's router: the `router` member of its host behind the small state the publishing decision (`publish-port.ts`) reads. A port is asked for under the
// `tcp.router` grant the person made; a grant that does not cover it, or no `router` on the host, is the answer `off`, which leaves the node with no port to listen on or dial from.
// A router that has not answered within the host's own wait is asked again, so a late answer reaches the decision. Nothing here is asked for until the decision asks.
// A grant the person takes back is read the way the contract says: by asking. A `'denied'` rejection is remembered as `denied()` until an ask is answered, and `check` is the ask that shows a listener nothing but a change that happened.
import type { OrivonRouterPort } from '../../../contracts/index.js'
import type { MappingState } from '../../../protocols/ipfs-node/reach.js'
import type { PortMapper } from './publish-port.js'

/** How long after a `searching` answer the router is asked again, and how many times: a search ends by itself within twelve seconds. */
export const REASK_MS = 5_000
export const REASKS = 6

export interface RouterPortDeps {
  readonly router: OrivonRouterPort | undefined
  readonly log?: (line: string) => void
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
}

/** The router as a `PortMapper`: one port at a time, the last one asked for. */
export function routerMapper (deps: RouterPortDeps): Required<PortMapper> {
  const log = deps.log ?? (() => {})
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => { clearTimeout(timer as ReturnType<typeof setTimeout>) })
  const listeners = new Set<() => void>()
  let current: MappingState = { state: 'off' }
  /** Whether the router's last word was that no grant covers the port: the person took the grant back. Any answered ask clears it. */
  let denied = false
  let port: number | undefined
  let timer: unknown
  /** Counts the asks, so an answer that arrives after a later ask or a close is dropped. */
  let turn = 0

  function set (state: MappingState): void {
    const same = state.state === current.state && (state.state !== 'mapped' || (current.state === 'mapped' && current.port === state.port))
    current = state
    if (!same) for (const listener of [...listeners]) listener()
  }

  function stopTimer (): void {
    if (timer !== undefined) { clearTimer(timer); timer = undefined }
  }

  async function ask (open: number, mine: number, left: number): Promise<MappingState> {
    let answer: MappingState
    let refused = false
    let answered = false
    try {
      answer = deps.router === undefined ? { state: 'off' } : await deps.router.open(open)
      answered = deps.router !== undefined
    } catch (error) {
      refused = (error as { code?: unknown } | null)?.code === 'denied'
      log(`[ipfs-node] the router was not asked for the port: ${refused ? 'no grant covers it' : 'it failed'}`)
      answer = { state: 'off' }
    }
    if (mine !== turn) return current
    if (refused) denied = true
    else if (answered) denied = false
    set(answer)
    if (answer.state === 'searching' && left > 0) {
      stopTimer()
      timer = setTimer(() => { timer = undefined; void ask(open, mine, left - 1) }, REASK_MS)
    }
    return answer
  }

  return {
    open: async (open) => {
      stopTimer()
      port = open
      turn += 1
      set({ state: 'searching' })
      return await ask(open, turn, REASKS)
    },
    close: async () => {
      stopTimer()
      turn += 1
      const closing = port
      port = undefined
      set({ state: 'off' })
      if (closing !== undefined) await deps.router?.close(closing).catch(() => {})
    },
    check: async (open) => {
      // The same ask, with no `searching` before it: a grant still held answers what it held, so a listener sees a change only when the answer is one. It takes a turn of its own, so an ask still on its way
      // when the grant went cannot land after this answer and clear the denial.
      stopTimer()
      port = open
      turn += 1
      return await ask(open, turn, REASKS)
    },
    denied: () => denied,
    state: () => current,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}
