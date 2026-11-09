// "Open mailto link with your system's default app?", asked each time a
// page opens a link another app on the computer handles. Drawn in the panel
// of the tab it is about, and asynchronous: the main process keeps serving
// every other tab while it is open.
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { AppLinkOption, ExternalLinkQuestion, LinkAnswer } from '../sessions/external-links.js'
import { appOption, displayableUrl, linkPickerQuestion, MAX_APPS_LISTED, MAX_APPS_OFFERED, SYSTEM_OPTION } from './link-picker-question.js'
import { askQuestion, type QuestionTarget } from './question/ask-question.js'

export { displayableUrl, linkPickerQuestion, MAX_APPS_OFFERED }

const ALLOW = 0
const CANCEL = 1

/** True only when the person chose Allow. Escape, a closed tab and a new page in the tab all cancel. */
export async function confirmExternalLink (where: QuestionTarget, question: ExternalLinkQuestion): Promise<boolean> {
  const { response } = await askQuestion(where, {
    kind: 'consent',
    buttons: ['Allow', 'Cancel'],
    cancelId: CANCEL,
    guarded: [ALLOW],
    focus: 'dialog',
    message: question.initiator === 'person' ? 'Open your mail program with this page\'s link?' : `Open ${question.scheme} link with your system's default app?`,
    detail: question.initiator === 'person'
      ? displayableUrl(question.url)
      : `${formatOriginForDisplay(question.origin)} wants to open:\n${displayableUrl(question.url)}`
  }, { endOnNavigation: true })
  return response === ALLOW
}

/**
 * The question when apps that declare the scheme are among the choices (d-0596). With one or two, one button per app,
 * named by its origin (the app's own name is only claimed, so it is a line of detail), the system's app, and Cancel; with
 * more, a list to pick from (`linkPickerQuestion`). Ticking Always makes the app picked the default for the scheme; it
 * never applies to the system's app, which is asked about every time.
 */
export async function chooseLinkApp (where: QuestionTarget, question: ExternalLinkQuestion, apps: readonly AppLinkOption[]): Promise<LinkAnswer> {
  if (apps.length > MAX_APPS_OFFERED) {
    const { response, checkboxChecked, option } = await askQuestion(where, linkPickerQuestion(question, apps), { endOnNavigation: true })
    if (response !== 1 || option === undefined) return { kind: 'cancel' }
    if (option === SYSTEM_OPTION) return { kind: 'system' }
    const app = apps.slice(0, MAX_APPS_LISTED).find((_app, index) => appOption(index) === option)
    return app === undefined ? { kind: 'cancel' } : { kind: 'app', origin: app.origin, remember: checkboxChecked }
  }
  const offered = apps.slice(0, MAX_APPS_OFFERED)
  const system = offered.length
  const cancel = system + 1
  const named = offered.map((app) => `${formatOriginForDisplay(app.origin)} calls itself "${app.name}".`)
  const { response, checkboxChecked } = await askQuestion(where, {
    kind: 'consent',
    buttons: [...offered.map((app) => `Open in ${formatOriginForDisplay(app.origin)}`), 'Open with your system\'s app', 'Cancel'],
    cancelId: cancel,
    guarded: [...offered.keys(), system],
    focus: 'dialog',
    message: `Open this ${question.scheme} link?`,
    detail: `${formatOriginForDisplay(question.origin)} wants to open:\n${displayableUrl(question.url)}\n\n${named.join('\n')}\nYour system's app is asked about every time.`,
    checkboxLabel: `Always use the site I pick for ${question.scheme} links`
  }, { endOnNavigation: true })
  if (response === system) return { kind: 'system' }
  const app = offered[response]
  return app === undefined ? { kind: 'cancel' } : { kind: 'app', origin: app.origin, remember: checkboxChecked }
}

export interface SchemeDefaultQuestion {
  readonly scheme: string
  readonly origin: string
  /** The app that is the default now, which this would replace. */
  readonly replaces?: string | undefined
}

/** "Open magnet links in this site from now on?", asked in the site's own tab when its page asks for it. True only when the person agreed. */
export async function confirmSchemeDefault (where: QuestionTarget, question: SchemeDefaultQuestion): Promise<boolean> {
  const replaces = question.replaces === undefined ? '' : `\nIt replaces ${formatOriginForDisplay(question.replaces)}.`
  const { response } = await askQuestion(where, {
    kind: 'consent',
    buttons: ['Make default', 'Cancel'],
    cancelId: 1,
    guarded: [0],
    focus: 'dialog',
    origin: question.origin,
    message: `Open ${question.scheme} links in this site from now on?`,
    detail: `${question.scheme} links open here without asking each time.${replaces}\nYou can change this in Settings, under Web3sites.`
  }, { endOnNavigation: true })
  return response === 0
}

/** "Orivon could not keep that app as the one for these links", with the reason, drawn in the tab the question was asked in. */
export async function tellLinkChoice (where: QuestionTarget, words: string): Promise<void> {
  await askQuestion(where, { kind: 'notice', title: 'Not kept', message: words, buttons: ['OK'], cancelId: 0 }, { endOnNavigation: true })
}
