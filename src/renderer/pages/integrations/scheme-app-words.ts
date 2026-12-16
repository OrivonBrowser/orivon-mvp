// What the page says of the computer's app for a scheme's links. The facts are main's (`scheme-app-part.ts`); the words are the page's.
import type { SchemeAppView, SchemeAppWhy } from './scheme-app-part.js'

export const SCHEME_APP_TITLE = 'Links from other apps'

/** Said before the press, so the person knows what it changes and what it leaves. */
export const BEFORE_THE_PRESS = 'Nothing changes until you press. Pressing replaces the app your computer opens these links with now: to change it back, choose another app for them in your computer\'s settings. Removing or turning off this integration leaves what your computer opens as it is, and Orivon then ignores these links.'

const WHY: Readonly<Record<SchemeAppWhy, string | undefined>> = {
  source: 'A run from source does not change what your computer opens.',
  appimage: 'An AppImage can move, so it does not change what your computer opens.',
  platform: 'This system cannot be asked to open these links with Orivon.',
  kept: 'Your computer keeps its own app for these links.',
  unread: 'Your computer could not be asked.',
  private: undefined,
  'not-served': undefined,
  'not-offered': undefined
}

/** The label of the control: it names the scheme, since one integration may serve several. */
export const pressLabel = (scheme: string): string => `Make Orivon the app for ${scheme}: links`

/** What a row says now, in a line; undefined for a row the page shows nothing for. */
export function schemeAppWords (scheme: string, view: SchemeAppView): string | undefined {
  if (view.pressed === 'taken' && view.state === 'default') return 'Links from other apps now open here.'
  if (view.state === 'default') return 'Links from other apps open here.'
  if (view.state === 'unavailable') return view.reason === undefined ? undefined : WHY[view.reason]
  const holding = view.holder === undefined ? `Your computer does not open ${scheme}: links in Orivon.` : `Your computer opens ${scheme}: links in ${view.holder}.`
  return view.pressed === 'declined' ? `Your computer did not take it. ${holding}` : holding
}
