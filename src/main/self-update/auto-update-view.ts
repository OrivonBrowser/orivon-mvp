// What the automatic update says of itself: the state the pages and a report show, and its words.
import { LATEST_RELEASE_NAME } from './release-url.js'

export type AutoState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'downloading', readonly version: string, readonly percent: number }
  | { readonly kind: 'ready', readonly version: string }
  | { readonly kind: 'asking', readonly version: string }
  /** `notFetched`: GitHub has it and may not be used, so the person can be asked again. */
  | { readonly kind: 'failed', readonly version: string, readonly words: string, readonly notFetched?: true }

/** What a page is told. `unavailable` says why this copy cannot replace itself; it is absent when it can, or when that is not known yet. */
export interface AutoView {
  readonly state: AutoState['kind']
  readonly version?: string
  readonly words: string
  readonly unavailable?: string
  /** Set when ready while another process of this install is open: a restart would install nothing, so none is offered. */
  readonly waiting?: true
  /** Set on a failure that only the person's yes to GitHub ends. */
  readonly notFetched?: true
}

export const readyWords = (version: string): string => `Orivon ${version} is ready. It is installed when you close the browser.`

export const readyLaterWords = (version: string): string =>
  `Orivon ${version} is ready. It is installed when every Orivon window is closed, those of other profiles and private windows too.`

export const notFetchedWords = (version: string): string =>
  `Orivon ${version} is out, but could not be fetched from ${LATEST_RELEASE_NAME}. Turn on getting updates from GitHub to have it now.`

/** Why a version is the person's to install, where their question says so. */
export type HandedReason =
  /** Orivon's own key never signed it, so nothing says who published it. */
  | { readonly kind: 'unsigned' }
  | { readonly kind: 'space', readonly words: string }

export const spaceWords = (version: string, needed: number): string =>
  `Orivon ${version} needs about ${(Math.ceil(needed / 1e8) / 10).toFixed(1)} GB of free disk space to update, and this disk has less.`

export const downloadFailedWords = (version: string): string => `Orivon ${version} could not be downloaded. Orivon tries again.`

export const notReadyWords = (version: string, why: string): string => `Orivon ${version} could not be made ready: ${why}`

export function viewOf (state: AutoState, unavailable?: string, othersOpen = false): AutoView {
  const waiting = state.kind === 'ready' && othersOpen
  const words = state.kind === 'downloading'
    ? `Downloading Orivon ${state.version} (${String(state.percent)}%)`
    : state.kind === 'ready'
      ? (waiting ? readyLaterWords(state.version) : readyWords(state.version))
      : state.kind === 'asking'
        ? `Orivon ${state.version} is out, but ${LATEST_RELEASE_NAME} did not answer.`
        : state.kind === 'failed' ? state.words : ''
  return {
    state: state.kind,
    words,
    ...(state.kind === 'idle' ? {} : { version: state.version }),
    ...(unavailable === undefined ? {} : { unavailable }),
    ...(waiting ? { waiting: true as const } : {}),
    ...(state.kind === 'failed' && state.notFetched === true ? { notFetched: true as const } : {})
  }
}
