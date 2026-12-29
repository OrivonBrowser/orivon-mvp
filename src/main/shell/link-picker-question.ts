// What the question for a link of a scheme some app declares is made of, with nothing that draws or asks: the link as the
// person reads it, and the list the person picks from when more than two apps may take the link.
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { AppLinkOption, ExternalLinkQuestion } from '../sessions/external-links.js'
import { MAX_OPTIONS, type QuestionSpec } from './question/question-spec.js'

/** Long enough for any real mailto: or payment link to read whole; past
 * it, the dialog would grow taller than the window. */
const MAX_DISPLAYED_URL = 200
const ELISION_MARKER = '...'

/** The URL as the person reads it: anything but printable ASCII escaped, so
 * a line break or a bidi override cannot rewrite the lines around it, then
 * cut to a length the dialog can hold. */
export function displayableUrl (url: string): string {
  const escaped = url.replace(/[^\x20-\x7e]/gu, (char) => encodeURIComponent(char))
  if (escaped.length <= MAX_DISPLAYED_URL) return escaped
  return escaped.slice(0, MAX_DISPLAYED_URL - ELISION_MARKER.length) + ELISION_MARKER
}

/** Who the question says is asking: an embedded page is never passed off as the site in the address bar. */
export function linkAsker (question: ExternalLinkQuestion): string {
  const origin = formatOriginForDisplay(question.origin)
  if (question.frame === 'embedded') return `An embedded page on ${origin}`
  return question.frame === 'either' ? `${origin}, or a page embedded in it,` : origin
}

/** More would not fit in a row of the panel's buttons beside the system's app and Cancel; past it the apps are a list to pick from. */
export const MAX_APPS_OFFERED = 2

/** The apps a list holds: its rows, less the one for the system's app. */
export const MAX_APPS_LISTED = MAX_OPTIONS - 1
export const SYSTEM_OPTION = 'system'
export const appOption = (index: number): string => `app-${String(index)}`

/**
 * The list the person picks from when more than two apps may take the link: each app by the name it gives itself with its
 * own address beneath, then the system's app, which is selected so that Open with nothing picked asks nothing of any app.
 * Ticking Always makes the app picked the default for the scheme; it never applies to the system's app.
 */
export function linkPickerQuestion (question: ExternalLinkQuestion, apps: readonly AppLinkOption[]): QuestionSpec {
  const offered = apps.slice(0, MAX_APPS_LISTED)
  return {
    kind: 'consent',
    origin: formatOriginForDisplay(question.origin),
    title: `Open ${question.scheme}: link with`,
    message: displayableUrl(question.url),
    // The header names the origin alone, so a page embedded in the tab is said here.
    ...(question.frame === undefined ? {} : { detail: `${linkAsker(question)} wants to open this link.` }),
    options: [
      ...offered.map((app, index) => ({ id: appOption(index), message: app.name, detail: formatOriginForDisplay(app.origin) })),
      { id: SYSTEM_OPTION, message: 'Your system\'s app', detail: 'Asked about every time.', selected: true }
    ],
    checkboxLabel: `Always use the one I pick for ${question.scheme}: links`,
    buttons: ['Cancel', 'Open'],
    cancelId: 0,
    guarded: [1],
    focus: 'dialog'
  }
}
