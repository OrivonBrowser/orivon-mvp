// Where the pre-install and the launch part ways. The shell's first window waits for none of it: the packets' first pass begins when that window is shown, or after
// `PACKETS_WINDOW_WAIT_MS` when none is, and web pages wait for it (`../startup/web-ready.ts`), never longer than `PACKETS_WEB_WAIT_MS`. A site a pass
// left refused for a passing reason is tried again in the background, after the pass and the vendored sites, each time after one of `RETRY_WAITS_MS`; what is still refused
// then is tried at the next start, since such a refusal never counts as a try. A quit (`QuitNotice`) ends the tries under way and begins none. No Electron.

/** The longest web pages wait for the packets' first pass, in a start whose pass never ends; the pass goes on in the background. Provisional. */
export const PACKETS_WEB_WAIT_MS = 20_000

/** The longest the packets' first pass waits for the first window to be shown: a start that shows none still adds them. Provisional. */
export const PACKETS_WINDOW_WAIT_MS = 5_000

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Test builds only: holds the packets' first pass back by `ORIVON_TEST_PACKETS_HOLD_MS`, so a spec looks at the browser before any packet is added. Nothing in an ordinary build. */
export async function packetsHeldForTest (env: Readonly<Record<string, string | undefined>> = process.env): Promise<void> {
  if (!SEAM_ENABLED) return
  const held = Number(env['ORIVON_TEST_PACKETS_HOLD_MS'])
  if (Number.isFinite(held) && held > 0) await sleep(held)
}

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
