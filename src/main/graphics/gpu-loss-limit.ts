// How many times the graphics process may be lost before Chromium gives up on it. After three losses Chromium draws
// without the graphics card and takes WebGL and WebGPU from every page until the browser starts again, so one site's
// faulty program would cost every other site its pictures. Its limit is lifted once the first window has painted, and
// given back when losses come so fast, or so many, that the card or its driver is what fails. README.md says what a
// site could do with it. Pure.

/** Chromium reads it each time the graphics process is lost, so it can be set and taken away while the browser runs. */
export const NO_LIMIT_SWITCH = 'disable-gpu-process-crash-limit'

/** Losses within `withinMs` that give Chromium its limit back. */
const LIMITS = [{ losses: 5, withinMs: 60_000 }, { losses: 20, withinMs: 60 * 60_000 }] as const

export interface SwitchList {
  readonly appendSwitch: (name: string) => void
  readonly removeSwitch: (name: string) => void
}

export interface GpuLossLimit {
  /** The first window painted: the graphics process works on this computer. */
  readonly painted: () => void
  /** A process of the browser ended, as Electron's `child-process-gone` tells it. */
  readonly ended: (type: string, reason: string) => void
}

export function createGpuLossLimit (switches: SwitchList, now: () => number = Date.now, log: (line: string) => void = console.warn): GpuLossLimit {
  let losses: number[] = []
  let givenBack = false
  return {
    painted: () => { if (!givenBack) switches.appendSwitch(NO_LIMIT_SWITCH) },
    ended: (type, reason) => {
      if (givenBack || type !== 'GPU' || reason === 'clean-exit') return
      const at = now()
      losses = [...losses.filter((time) => at - time < LIMITS[1].withinMs), at]
      if (!LIMITS.some((limit) => losses.filter((time) => at - time < limit.withinMs).length >= limit.losses)) return
      givenBack = true
      switches.removeSwitch(NO_LIMIT_SWITCH)
      log(`[graphics] the graphics process was lost ${losses.length} times: at the next loss pages are drawn without the graphics card until Orivon starts again`)
    }
  }
}
