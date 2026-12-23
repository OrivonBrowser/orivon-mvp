// What a name that cannot be judged yet waits on: a failed read is made again soon, whoever waits is told once something can be
// told, and Chromium's own answer for ordinary addresses is kept only while it is fresh. Free of Electron, over the calls it is handed.

import { BASE_CANARIES } from './canaries.js'
import { nothingTold } from './mirror-status.js'
import type { MirrorProbe, MirrorStatus } from './mirror-status.js'
import type { MirrorPass } from './mirror-types.js'
import type { SettingsSourceName } from './settings-source.js'

/** How soon a failed read is made again, one wait after another; past the last, at `READ_EVERY_MS` as any read. */
export const RETRY_AFTER_MS = [1_000, 2_000, 4_000, 8_000, 16_000]
/** The failed reads in a row after which the settings count as unreadable for good: the log says so, and a name no longer starts a read of its own. */
export const FAILS_FOR_GOOD = 3

export interface ReadRetryDeps {
  readonly source: SettingsSourceName
  readonly log: (line: string) => void
  readonly refresh: () => Promise<void>
  readonly stopped: () => boolean
  readonly published: () => MirrorStatus
}

export function createMirrorWaits (deps: ReadRetryDeps): {
  count: (failed: boolean) => void
  forGood: () => boolean
  tell: () => void
  onTold: (listener: () => void) => () => void
  stop: () => void
} {
  const listeners = new Set<() => void>()
  /** Failed reads in a row, and the read waiting to be made again after the last. */
  let failed = 0
  let again: ReturnType<typeof setTimeout> | undefined
  return {
    /** Has a failed read made again soon, and says in the log when reads keep failing. */
    count: (failedNow) => {
      clearTimeout(again)
      failed = failedNow ? failed + 1 : 0
      if (failed === FAILS_FOR_GOOD) deps.log(`[route] proxy settings: cannot be read (${deps.source}), so a name Orivon serves opens through the bridge or a tunnel, or once a read works or the proxy is off`)
      const wait = failedNow ? RETRY_AFTER_MS[failed - 1] : undefined
      if (wait === undefined || deps.stopped()) return
      again = setTimeout(() => { void deps.refresh() }, wait) // orivon:floating-ok -- refresh never rejects
      again.unref()
    },
    forGood: () => failed >= FAILS_FOR_GOOD,
    tell: () => {
      if (deps.stopped() || nothingTold(deps.published())) return
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch (error) {
          console.error('[route] a listener of the system proxy mirror failed:', error instanceof Error ? error.message : 'unexpected error')
        }
      }
    },
    onTold: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    stop: () => { clearTimeout(again) }
  }
}

/** Chromium's own answer for the ordinary addresses, as the probe of a search for a script: nothing where no answer was taken after the last read, or the last is older than `freshMs`. */
export function createProbe (ask: (url: string) => Promise<string | undefined>, generation: () => number, freshMs: number): { sample: () => Promise<string>, now: () => MirrorProbe } {
  let probe: { readonly direct: boolean, readonly answered: boolean, readonly at: number, readonly generation: number } | undefined
  return {
    sample: async () => {
      const asked = generation()
      // An answer is as old as its question: a stall or a sleep between the two must not make it look fresh.
      const at = Date.now()
      const answers = await Promise.all(BASE_CANARIES.map(async (url) => await ask(url) ?? 'unanswered'))
      const direct = answers.every((answer) => answer === 'DIRECT')
      // A proxy in one answer is a finding; a question that got none tells nothing.
      const answered = direct || answers.some((answer) => answer !== 'DIRECT' && answer !== 'unanswered')
      if (asked === generation()) probe = { direct, answered, at, generation: asked }
      return answers.join('\n')
    },
    now: () => {
      if (probe === undefined || probe.generation !== generation() || Date.now() - probe.at > freshMs || !probe.answered) return 'unsure'
      return probe.direct ? 'direct' : 'not-direct'
    }
  }
}

/** Who follows the mirror instead of reading the settings again. A listener that throws is skipped. */
export function createPassListeners (): { onPass: (listener: (pass: MirrorPass) => void) => () => void, announce: (pass: MirrorPass) => void } {
  const listeners = new Set<(pass: MirrorPass) => void>()
  return {
    onPass: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    announce: (pass) => {
      for (const listener of listeners) {
        try {
          listener(pass)
        } catch (error) {
          console.error('[route] a listener of the system proxy mirror failed:', error instanceof Error ? error.message : 'unexpected error')
        }
      }
    }
  }
}
