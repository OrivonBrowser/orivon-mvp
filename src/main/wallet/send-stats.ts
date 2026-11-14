// How the send form's lookups, typed addresses and rechecks ended, counted for the report: one key for each ending and nothing else kept, never a name, an account or an answerer.
import { SEND_ENDINGS } from '../diagnostics/send-lookup-hook.js'
import type { SendCounts, SendEnding } from '../diagnostics/send-lookup-hook.js'

export type { SendEnding }

/** Notes how something ended; it never throws. */
export type NoteSend = (ending: SendEnding) => void

export interface SendStats {
  readonly note: NoteSend
  readonly read: () => SendCounts
}

export function createSendStats (): SendStats {
  const counts = Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, 0])) as Record<SendEnding, number>
  return {
    note: (ending) => {
      if (SEND_ENDINGS.includes(ending)) counts[ending] += 1
    },
    read: () => ({ ...counts })
  }
}
