// The sheet that asks the person for their yes before a folder a site keeps is uploaded to Swarm, and the notice that says why nothing was. The
// sheet names the site (the panel's header), the folder by its short form, what the upload takes of which batch and how long the batch lasts (the
// words of the `swarm-publish` decoder), and that what is uploaded stays fetchable and cannot be taken back. Pure over what it is given.

import { decodeSwarmPublish, feedUpdatePayload, uploadPayload } from '../../../../standards/decoders/swarm-publish.js'
import { shortCid } from '../../../../main/preview/preview-rules.js'
import type { QuestionSpec } from '../../../../main/shell/question/question-spec.js'

/** The button numbers. The panel draws the way out first, and the main answer is the one that is not. */
export const NOT_NOW = 0
export const PUBLISH = 1

export const TITLE = 'Publish this site to Swarm?'
export const NOTICE_TITLE = 'Publishing to Swarm is not ready'
export const PREVIEW_LINK = 'Open a preview of what will be published'
export const TARGET_TITLE = 'Point this feed at something not uploaded here?'

export interface UploadSheet {
  readonly cid: string
  readonly origin: string | undefined
  readonly files: number
  readonly batchId: string
  /** Bytes of the batch the upload takes. */
  readonly bytes: number
  readonly roomBytes: number
  /** Seconds the batch lasts, -1 for no end. */
  readonly secondsLeft: number
  /** The address of the node the person named, as it may be shown, when the upload goes through it. */
  readonly ownNode?: string
}

/** The sheet for the folder `cid`, asked on behalf of the page at `origin` (the panel names it in its header). */
export function swarmYesSheet (sheet: UploadSheet): QuestionSpec {
  const upload = decodeSwarmPublish(uploadPayload(sheet)) ?? 'Upload to Swarm'
  const own = sheet.ownNode !== undefined
  return {
    kind: 'consent',
    warning: true,
    title: TITLE,
    ...(sheet.origin === undefined ? {} : { origin: sheet.origin }),
    message: own
      ? `This site wants to upload a folder it keeps on this computer to the Swarm network through your own Swarm node at ${sheet.ownNode}, so anyone with its reference can fetch it. It is paid for with the storage on your node.`
      : 'This site wants to upload a folder it keeps on this computer to the Swarm network, so anyone with its reference can fetch it. It is paid for with the storage you bought.',
    facts: [
      `Folder: ${shortCid(sheet.cid)}, ${String(sheet.files)} ${sheet.files === 1 ? 'file' : 'files'}`,
      `Upload: ${upload.replace(/^Upload /, '')}`,
      'Stays: fetchable by anyone with the reference at least until the batch expires',
      'It cannot be taken back: copies other people fetch stay with them'
    ],
    link: PREVIEW_LINK,
    buttons: ['Not now', 'Publish'],
    cancelId: NOT_NOW,
    guarded: [PUBLISH],
    focus: NOT_NOW
  }
}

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

/** What the person is told when an upload could not start: `words` already say what to do. */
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
