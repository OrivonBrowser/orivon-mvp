// What the new-tab page's update button shows: an update that is ready to install, else the release on offer while the
// person lets Orivon look and the automatic update is not at work on it. Nothing in a kiosk.
// Plain values in and out, so the rule runs without the notice, the settings file or a page.
import type { AutoUpdate } from './auto-update.js'
import { bareVersion } from './github-release-version.js'
import type { UpdateNotice, UpdateOffer } from './update-notice.js'

/** The two versions the button names, as the person reads them (no leading `v`). */
export interface UpdatePill {
  readonly latest: string
  readonly current: string
  /** Set when `latest` is downloaded and made ready: a press restarts into it. */
  readonly ready?: true
  /** Set when ready while another process of this install is open: the button then opens Settings. */
  readonly waiting?: true
  /** Set when `latest` could not be fetched and GitHub may not be used: a press asks about GitHub. */
  readonly notFetched?: true
}

/** The part of the automatic update the button follows. */
export type UpdatePillAuto = Pick<AutoUpdate, 'view' | 'holdsNow' | 'onChange' | 'restartNow' | 'othersOpen' | 'askGithubAgain' | 'current'>

/**
 * The button's content, or null for none. An update that is ready reads so whatever else is on offer, and so does one
 * that only GitHub can bring until the person allows it. Otherwise it follows
 * the offer, not whether the person was told of it: "Not now" leaves it, and only the running version catching up (the
 * offer is gone), the setting going off or the automatic update taking the release removes it. A kiosk is told through
 * Settings only. A private session and a Microsoft Store install have no offer to show.
 */
export function updatePillOf (offer: UpdateOffer | null, checkOn: boolean, kiosk: boolean, auto?: UpdatePillAuto): UpdatePill | null {
  if (kiosk) return null
  const view = auto?.view()
  if (auto !== undefined && view?.state === 'ready' && view.version !== undefined) return { latest: view.version, current: auto.current, ready: true, ...(view.waiting === true ? { waiting: true as const } : {}) }
  if (auto !== undefined && view?.notFetched === true && view.version !== undefined) return { latest: view.version, current: auto.current, notFetched: true }
  if (offer === null || !checkOn || auto?.holdsNow(offer.latest) === true) return null
  return { latest: bareVersion(offer.latest), current: bareVersion(offer.current) }
}

/** The settings the button follows. */
export interface UpdatePillSettings {
  readonly get: (key: 'updates.check') => boolean
  readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
}

/** What the new-tab IPC needs of the update: what to show, when that changes, and what a press does. */
export interface NewTabUpdate {
  readonly shown: () => UpdatePill | null
  /** Calls `listener` when what `shown` answers is not what it was; answers the removal. */
  readonly onChange: (listener: () => void) => () => void
  /**
   * The press: restarts into an update that is ready, or calls `openAbout` when another window of the install is open;
   * asks about GitHub again when that is what the version waits for; else asks about the release on offer again, in the
   * window in use. Never throws.
   */
  readonly ask: (openAbout: () => void) => void
}

const sameShown = (a: UpdatePill | null, b: UpdatePill | null): boolean => a?.latest === b?.latest && a?.current === b?.current && a?.ready === b?.ready && a?.waiting === b?.waiting && a?.notFetched === b?.notFetched

export function newTabUpdate (notice: Pick<UpdateNotice, 'offer' | 'onChange' | 'askAgain'>, settings: UpdatePillSettings, kiosk: boolean, auto?: UpdatePillAuto): NewTabUpdate {
  const shown = (): UpdatePill | null => updatePillOf(notice.offer(), settings.get('updates.check'), kiosk, auto)
  return {
    shown,
    onChange: (listener) => {
      // The notice also reports a release going from not told to told, which the button does not show.
      let last = shown()
      const changed = (): void => {
        const now = shown()
        if (sameShown(last, now)) return
        last = now
        listener()
      }
      const stopOffer = notice.onChange(changed)
      const stopAuto = auto?.onChange(changed)
      const stopSetting = settings.onChange(({ key }) => { if (key === 'updates.check' || key === 'updates.install') changed() })
      return () => { stopOffer(); stopAuto?.(); stopSetting() }
    },
    ask: (openAbout) => {
      if (shown()?.ready === true) {
        if (auto?.othersOpen() === true) openAbout()
        else auto?.restartNow()
        return
      }
      if (shown()?.notFetched === true) {
        auto?.askGithubAgain().catch((error: unknown) => { console.error('[self-update] the update button could not ask about GitHub:', error) })
        return
      }
      notice.askAgain().catch((error: unknown) => { console.error('[self-update] the update button could not ask:', error) })
    }
  }
}
