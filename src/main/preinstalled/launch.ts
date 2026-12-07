// Where the pre-install and the launch part ways. The shell's first window waits for the packets' first pass, so their rows are in the registry when it is
// drawn, but never longer than `PACKETS_LAUNCH_WAIT_MS` from the moment the start begins the pass (`heldPass`): a pass that has not finished by then goes on in the background and the launch does not wait for it. A site a pass
// left refused for a passing reason is tried again in the background, after the pass and the vendored sites, each time after one of `RETRY_WAITS_MS`; what is still refused
// then is tried at the next start, since such a refusal never counts as a try. A quit (`QuitNotice`) ends the tries under way and begins none. No Electron.

/** The longest the first window waits for the packets' first pass, in a start whose host never answers. A pass that answers, whatever it says, is waited for in full. */
export const PACKETS_LAUNCH_WAIT_MS = 60_000

/** How long the background waits before each new round over the sites a pass left refused for a passing reason; there is one round for each. */
export const RETRY_WAITS_MS: readonly number[] = [15_000, 60_000, 300_000]

/** What a quit tells the pre-install: the tries under way are ended by the browser, so they are not tries the browser cut short, and nothing new is begun. */
export interface QuitNotice {
  /** Registers `end`, the call that puts a try under way back as it stood before it began; returns the call that takes it back once the try has ended by itself. */
  readonly whileTrying: (end: () => void) => () => void
  /** The browser is quitting: ends every try under way, once. */
  readonly quit: () => void
  readonly quitting: () => boolean
}

export function createQuitNotice (): QuitNotice {
  const trying = new Set<() => void>()
  let quitting = false
  return {
    whileTrying: (end) => {
      trying.add(end)
      return () => { trying.delete(end) }
    },
    quit: () => {
      quitting = true
      for (const end of [...trying]) {
        trying.delete(end)
        try { end() } catch (error) { console.warn(`[preinstalled] a try under way was not ended at the quit: ${String(error)}`) }
      }
    },
    quitting: () => quitting
  }
}

/**
 * The first pass over the packets, held until the start begins it: `begin` opens the hold and answers once the pass has settled or `waitMs` (from that moment) ran out, true when it settled.
 * The start begins it once the standards are installed and the verifier is configured, so every packet is checked as a runtime install is, and a packet whose check reads through another
 * packet's provider is checked after that packet is added. `pass` is the pass itself, which `run` must never let reject; it goes on past a wait that ran out.
 */
export function heldPass<T> (run: () => Promise<T>, waitMs: number = PACKETS_LAUNCH_WAIT_MS): { readonly pass: Promise<T>, readonly begin: () => Promise<boolean> } {
  let open: () => void = () => {}
  const held = new Promise<void>((resolve) => { open = resolve })
  const pass = held.then(run)
  return { pass, begin: async () => { open(); return await settledWithin(pass, waitMs) } }
}

/** Resolves after `ms` milliseconds without keeping the process alive. */
export async function sleep (ms: number): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, ms).unref() })
}

/** Resolves once `pass` has settled, or after `ms` milliseconds, whichever comes first: true when it settled. Never rejects, and a pass that fails settles it. */
export async function settledWithin (pass: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => { resolve(false) }, ms) })
  try {
    return await Promise.race([pass.then(() => true, () => true), late])
  } finally {
    clearTimeout(timer)
  }
}
