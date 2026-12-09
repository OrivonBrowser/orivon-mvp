// The sheet that asks the person for their yes before a feed is pointed at a reference this site did not upload from this computer, and the notice that says why a feed could
// not be written. The sheet names the site (the panel's header), the feed's owner and the reference (the words of the `swarm-publish` decoder). Pure over what it is given.

import { decodeSwarmPublish, feedUpdatePayload } from '../../../../standards/decoders/swarm-publish.js'
import type { QuestionSpec } from '../../../../main/shell/question/question-spec.js'

/** The button numbers. The panel draws the way out first, and the main answer is the one that is not. */
export const NOT_NOW = 0
export const PUBLISH = 1

export const NOTICE_TITLE = 'Publishing to Swarm is not ready'
export const TARGET_TITLE = 'Point this feed at something not uploaded here?'

export interface TargetSheet {
  readonly origin: string | undefined
  /** The feed's owner and the reference it will show: lowercase hexadecimal. */
  readonly owner: string
  readonly reference: string
  /** The address of the node the person named, as it may be shown, when the update goes through it. */
  readonly ownNode?: string
}

/** The sheet that asks before a feed is pointed at a reference this site did not upload from this computer, which Orivon has not checked. */
export function swarmTargetSheet (sheet: TargetSheet): QuestionSpec {
  const update = decodeSwarmPublish(feedUpdatePayload(sheet.owner, sheet.reference)) ?? 'Point the feed at a reference on Swarm'
  return {
    kind: 'consent',
    warning: true,
    title: TARGET_TITLE,
    ...(sheet.origin === undefined ? {} : { origin: sheet.origin }),
    message: sheet.ownNode === undefined
      ? 'This site wants its Swarm feed, the lasting address it publishes under, to show a reference it did not upload from this computer.'
      : `This site wants its Swarm feed, the lasting address it publishes under, to show a reference it did not upload from this computer, through your own Swarm node at ${sheet.ownNode}.`,
    facts: [
      update,
      'Not uploaded from this computer, so not checked before publishing',
      'Whoever opens the feed\'s address would see what it holds'
    ],
    buttons: ['Not now', 'Point the feed'],
    cancelId: NOT_NOW,
    guarded: [PUBLISH],
    focus: NOT_NOW
  }
}

/** What the person is told when a feed could not be written: `words` already say what to do. */
export function noticeSheet (words: string, origin: string | undefined): QuestionSpec {
  return {
    kind: 'notice',
    title: NOTICE_TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: words,
    buttons: ['OK'],
    cancelId: 0,
    focus: 0
  }
}
