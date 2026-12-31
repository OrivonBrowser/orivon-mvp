// What the page's update button says, out of what main answered. Pure, so the shapes it refuses run under plain vitest.

/** A version as main sends it, without a leading `v`: three numbers, then whatever a pre-release or build adds. */
const VERSION = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,40}$/

export interface PageUpdate {
  readonly latest: string
  readonly current: string
  /** Downloaded and made ready: the button restarts into it. */
  readonly ready?: true
  /** Another window of this install is open: the button opens Settings. */
  readonly waiting?: true
  /** It could not be fetched and only GitHub has it: the button asks about GitHub. */
  readonly notFetched?: true
}

/** The release the button names, or null when main says there is none or answers anything that is not two versions: the button stays away. */
export function readUpdate (answer: unknown): PageUpdate | null {
  if (typeof answer !== 'object' || answer === null) return null
  const { latest, current, ready, waiting, notFetched } = answer as { latest?: unknown, current?: unknown, ready?: unknown, waiting?: unknown, notFetched?: unknown }
  if (typeof latest !== 'string' || typeof current !== 'string' || !VERSION.test(latest) || !VERSION.test(current)) return null
  if (ready !== true) return notFetched === true ? { latest, current, notFetched } : { latest, current }
  return waiting === true ? { latest, current, ready, waiting } : { latest, current, ready }
}

/** The button's visible words. */
export const updateWords = (update: PageUpdate): string => (update.ready === true ? 'Restart to update' : 'Update Orivon')

/** The button's tooltip and accessible name. */
export const updateLabel = (update: PageUpdate): string => {
  if (update.notFetched === true) return `Orivon ${update.latest} is out, but could not be fetched from latest.orivonstack.eth.`
  if (update.ready !== true) return `Orivon ${update.latest} is available. You have ${update.current}.`
  return update.waiting === true
    ? `Orivon ${update.latest} is ready. It is installed when every Orivon window is closed, those of other profiles and private windows too.`
    : `Orivon ${update.latest} is ready. It is installed when you close the browser, or now if you restart.`
}
