// Following an upload while its series is sent: its status is asked for until the series ends. A status that cannot be read is not
// the series ending, because the browser keeps sending it; so when asking fails too often the follower says that the progress is
// unknown, with the last state it read, and never that the upload failed. Pure: the asking and the waiting are injected.

/** How long between two questions, and how many failed questions in a row are put up with. */
export const POLL_MS = 2000
export const POLL_RETRIES = 4

/** The states in which the series is not over: it waits for the person's confirmation, it is being sent, or the person stopped it and a transaction it sent is still to be mined. */
const GOING = new Set(['sending', 'awaiting-confirmation', 'stopping'])

/** The states that show the person confirmed the series, or that it needed no confirmation: from them on the upload may be on the chain. */
const CONFIRMED = new Set(['sending', 'stopping', 'done', 'nothing-to-send'])

/**
 * Whether the upload has left its confirmation behind: a series the person turned down, or never signed, has put nothing on the chain and is not worth remembering.
 * A state read late can have missed `sending`, so a step with a hash shows it too.
 * @param {{ state: string, steps?: Array<{ hash?: string | null }> }} state
 */
export function confirmed (state) {
  return CONFIRMED.has(state.state) || (state.steps ?? []).some((step) => typeof step.hash === 'string')
}

/**
 * @typedef {{ id: string, state: string, [field: string]: any }} UploadState
 * @typedef {'ended' | 'stopped' | 'unknown'} Ending  `unknown`: the progress cannot be read now, and the series may still be sending
 */

/**
 * @param {{
 *   first: UploadState,
 *   status: (id: string) => Promise<UploadState>,
 *   wait: (ms: number) => Promise<void>,
 *   stopped: () => boolean,
 *   onState: (state: UploadState, troubled: boolean) => void,
 *   pollMs?: number,
 *   retries?: number
 * }} request  `onState` hears every state read, and a `troubled` repeat of the last one when a question failed
 * @returns {Promise<{ ending: Ending, state: UploadState }>}
 */
export async function followUpload ({ first, status, wait, stopped, onState, pollMs = POLL_MS, retries = POLL_RETRIES }) {
  let state = first
  let failures = 0
  onState(state, false)
  while (GOING.has(state.state) && !stopped()) {
    await wait(pollMs)
    if (stopped()) return { ending: 'stopped', state }
    try {
      state = await status(state.id)
    } catch {
      failures += 1
      if (failures > retries) return { ending: 'unknown', state }
      onState(state, true)
      continue
    }
    failures = 0
    onState(state, false)
  }
  return { ending: stopped() ? 'stopped' : 'ended', state }
}
