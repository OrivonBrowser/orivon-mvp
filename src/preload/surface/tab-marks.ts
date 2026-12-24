// `orivon.app.setProgress` and `openDevTools`, and a registered app's `navigator.setAppBadge`. The main process
// checks every call again; what is here is the page-facing behaviour. Runs in the isolated world.
import { toOrivonError } from '../orivon-error.js'
import { call, TIMEOUT_MS } from './control-call.js'

/** Between two sends, so a page that reports often spends little of its call budget: what the strip draws anyway. */
export const SEND_GAP_MS = 250

/** Sends at once, then at most once per `gapMs` with the newest value; every caller hears the send that carried it or a newer one. */
export function newestOnly<T> (send: (value: T) => Promise<unknown>, gapMs: number = SEND_GAP_MS): (value: T) => Promise<void> {
  let waiting: { value: T, promise: Promise<void> } | undefined
  let quiet: Promise<void> = Promise.resolve()

  return async (value) => {
    if (waiting !== undefined) {
      waiting.value = value
      return await waiting.promise
    }
    const next = { value, promise: Promise.resolve() }
    waiting = next
    const after = quiet
    next.promise = after.then(async () => {
      waiting = undefined
      quiet = new Promise((resolve) => { setTimeout(resolve, gapMs) })
      await send(next.value)
    })
    return await next.promise
  }
}

const sendProgress = newestOnly<number | 'busy' | null>(async (value) => await call<undefined>('app.setProgress', { value }, TIMEOUT_MS.metadata))
const sendBadge = newestOnly<number | 'dot' | null>(async (value) => await call<undefined>('app.setBadge', { value }, TIMEOUT_MS.metadata))

export async function appSetProgress (value: number | 'busy' | null): Promise<void> {
  if (value !== null && value !== 'busy' && !(typeof value === 'number' && value >= 0 && value <= 1)) {
    throw toOrivonError('invalid', { message: "orivon.app.setProgress takes a number from 0 to 1, 'busy' or null" })
  }
  await sendProgress(value)
}

export async function appOpenDevTools (): Promise<boolean> {
  if (navigator.userActivation?.isActive !== true) return false
  return await call<boolean>('app.openDevTools', undefined, TIMEOUT_MS.grant)
}

/** The page's badge calls. A refusal is not the page's to hear: the standard's promise resolves whether or not a mark is shown. */
export async function appSetBadge (value: number | 'dot' | null): Promise<void> {
  try {
    await sendBadge(value)
  } catch (error) {
    console.error('[orivon] the app badge was not set:', error)
  }
}
