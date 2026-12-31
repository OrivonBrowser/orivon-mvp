// What the browser asks the person when a newer release is found, and how to read the answer. Pure: the wording and
// the button order live here, the window and the asking are ./update-window.ts, the rules ./update-notice.ts.
import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { HandedReason } from './auto-update-view.js'
import { LATEST_RELEASE_NAME, SITE_NAME } from './release-url.js'

export type UpdateChoice = 'github' | 'ens' | 'site' | 'later'

// Every button but the way out opens a page, so each is guarded.
const GUARDED_DOWNLOADS = [0, 1]
const FROM_GITHUB = 'Download from GitHub'
const FROM_NAME = `Download from ${LATEST_RELEASE_NAME}`

/**
 * `version` and `current` are shown as written, so the caller passes them without a leading `v`. `handed` says why the
 * version is the person's to install, when there is something to say.
 */
export function updateQuestion (version: string, current: string, handed?: HandedReason): QuestionSpec {
  // A stolen GitHub token can publish a release but cannot sign it: no button leads to the files.
  if (handed?.kind === 'unsigned') {
    return {
      kind: 'notice',
      title: `Orivon ${version} is available`,
      message: `Orivon's own key has not signed this release, so Orivon does not install it by itself. Check ${SITE_NAME} before you download it.`,
      focus: 'dialog',
      guarded: [0],
      buttons: [`Open ${SITE_NAME}`, 'Not now'],
      cancelId: 1
    }
  }
  return {
    kind: 'notice',
    title: `Orivon ${version} is available`,
    message: `You have ${current}.`,
    // The question appears while the person may be typing: a key meant for the page must land on no button.
    focus: 'dialog',
    guarded: GUARDED_DOWNLOADS,
    ...(handed === undefined ? {} : { detail: handed.words }),
    buttons: [FROM_GITHUB, FROM_NAME, 'Not now'],
    cancelId: 2
  }
}

/** Asked when `latest.orivonstack.eth` did not answer and GitHub has `version`: whether updates may come from GitHub. */
export function githubQuestion (version: string): QuestionSpec {
  return {
    kind: 'notice',
    title: `Orivon ${version} is out, but could not be fetched`,
    message: `Orivon gets its updates from ${LATEST_RELEASE_NAME}, which did not answer. It can get them from GitHub instead, now and whenever that happens. Either way an update is installed only when Orivon's own key signed it.`,
    buttons: ['Update from GitHub', 'Not now'],
    cancelId: 1,
    guarded: [0],
    // The question appears while the person may be typing: a key meant for the page must land on no button.
    focus: 'dialog'
  }
}

/** The index of the button the question answered with, as a choice; a way out is `later`. */
export function readUpdateChoice (response: number, handed?: HandedReason): UpdateChoice {
  const downloads: readonly UpdateChoice[] = handed?.kind === 'unsigned' ? ['site'] : ['github', 'ens']
  return downloads[response] ?? 'later'
}
