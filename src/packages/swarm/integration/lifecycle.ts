// When the node runs: it starts at the first call that needs it, stays while calls keep coming or an upload is under way, and stops once it has been idle for `idleMs`. A node that ends
// by itself (it failed, or was stopped) is started again by the next call; one start is in flight at a time.

/** Ten minutes: how long the node runs with nothing asking for it. */
export const IDLE_STOP_MS = 600_000

export interface RunningNode {
  /** Resolves once the node has ended, however it ended. */
  readonly finished: Promise<unknown>
  readonly stop: () => Promise<void> | void
}

export interface NodeLifecycleDeps {
  readonly start: () => Promise<RunningNode>
  /** Whether work that must not be cut off is under way (an upload). Asked when the idle time is up. */
  readonly busy?: () => boolean
  readonly idleMs?: number
}

export interface NodeLifecycle {
  /** Starts the node unless it runs, and counts as activity. Rejects with what the start rejected. */
  readonly ensure: () => Promise<RunningNode>
  /** A call is using the node: the idle time starts again. */
  readonly touch: () => void
  /** Stops the node now. */
  readonly stop: () => Promise<void>
  readonly running: () => boolean
}

export function createNodeLifecycle (deps: NodeLifecycleDeps): NodeLifecycle {
  const idleMs = deps.idleMs ?? IDLE_STOP_MS
  let current: RunningNode | undefined
  let starting: Promise<RunningNode> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = (): void => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const arm = (): void => {
    clear()
    timer = setTimeout(() => {
      timer = undefined
      if (deps.busy?.() === true) arm()
      else void stop()
    }, idleMs)
  }
  async function stop (): Promise<void> {
    clear()
    const node = current
    current = undefined
    if (node !== undefined) await node.stop()
  }

  return {
    ensure: async () => {
      if (current !== undefined) { arm(); return current }
      starting ??= deps.start().then((node) => {
        current = node
        void node.finished.then(() => { if (current === node) { current = undefined; clear() } }, () => { if (current === node) { current = undefined; clear() } })
        arm()
        return node
      }).finally(() => { starting = undefined })
      return await starting
    },
    touch: () => { if (current !== undefined) arm() },
    stop,
    running: () => current !== undefined
  }
}
