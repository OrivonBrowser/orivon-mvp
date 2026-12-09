// What stands between a listed folder and its upload while the browser's own code answers Swarm's publish group: the check before publishing and the person's
// yes on the sheet the browser draws, and the yes to pointing a feed at a reference that was not uploaded here. The publisher (`../../publisher/`) calls these through
// `ConfirmUpload` and `ConfirmTarget`. The core gate of `confirmEachCall` never runs for a group the browser answers itself, so this file is what asks and checks; the gate reads nothing of what a call publishes.
// Tied to Electron only through the question panel its caller hands in as `ask`.

import type { AnsweredByMode } from '../../../../standards/agent-modes.js'
import type { YesBook } from '../../../../main/announce/yes-book.js'
import type { PreviewOpener } from '../../../../main/preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../../../../main/publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../../../main/shell/question/question-spec.js'
import type { ConfirmTarget, ConfirmUpload, NodeTarget, NotUploaded, PublishCall } from '../../publisher/ports.js'
import type { SwarmPublishStats, SwarmVerdict } from '../../publisher/stats.js'
import { unavailable } from '../../publisher/words.js'
import { NOT_NOW, PUBLISH, swarmTargetSheet, swarmYesSheet } from './yes-sheet.js'

/** How long the preview a sheet's link opens may take to open. */
const PREVIEW_MS = 15_000
const MAX_VERDICT_PATHS = 100
const MAX_VERDICT_PATH = 1024

/** Puts a sheet to the person in the tab `sender` names; `onLink` is what its link does. An abort answers as a way out. */
export type Ask = (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal, onLink?: () => void) => Promise<QuestionResult>

export interface ConfirmDeps {
  /** The check before publishing (`../../../../main/publish-scan/`). */
  readonly check: (caller: string, cid: string, context: GateContext) => Promise<PublishVerdict>
  readonly ask: Ask
  readonly previews?: PreviewOpener | undefined
  /** The announcer's book of yes answers: one book, so a Delete of a site that retires its partitions retires every yes it gave. */
  readonly yes: YesBook
  readonly stats: SwarmPublishStats
  /** Whether the sheet is asked; true unless a test turns it off. */
  readonly askBeforeUpload?: boolean
  /**
   * Whether the person's mode answers a sheet with its yes, so it is not asked and nothing is kept of the answer: `swarm-publish` is the sheet that asks before
   * a folder is uploaded, `swarm-feed` the one that asks before a feed is pointed at a reference not uploaded here. Absent, none is answered.
   */
  readonly answeredByMode?: AnsweredByMode
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: a yes given before that is not one any more. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
}

const stopped = (): never => unavailable('the call ended before anything was uploaded')

function notUploaded (verdict: Exclude<PublishVerdict, { ok: true }>): NotUploaded {
  switch (verdict.answer) {
    case 'exclude': return { verdict: 'exclude', paths: verdict.exclude.filter((path) => path.length <= MAX_VERDICT_PATH).slice(0, MAX_VERDICT_PATHS) }
    case 'ask-agent': return { verdict: 'ask-agent', kinds: [...new Set(verdict.findings.map((finding) => finding.kind))] }
    case 'dismissed': return { verdict: 'dismissed' }
    case 'unscanned': return { verdict: 'unscanned', reason: verdict.reason }
  }
}

export function createConfirm (deps: ConfirmDeps): { readonly confirmUpload: ConfirmUpload, readonly confirmTarget: ConfirmTarget } {
  const askBefore = (): boolean => deps.askBeforeUpload ?? true
  const retired = (caller: string): number => deps.retirementsOf?.(caller) ?? 0
  /** The target sheets under way, so a caller that asks twice at once for one reference is asked once. */
  const asking = new Map<string, Promise<boolean>>()

  /** The person's yes, asked once at a time for one caller and one folder through the flow of the call. */
  async function asked (call: PublishCall, plan: Parameters<typeof swarmYesSheet>[0], target: NodeTarget): Promise<boolean> {
    deps.stats.sheetAnswer('asked')
    const onLink = deps.previews === undefined
      ? undefined
      : (): void => {
          void deps.previews?.({ caller: call.caller, cid: plan.cid, origin: call.origin, sender: call.sender, ms: PREVIEW_MS, signal: call.signal })
            .then((outcome) => { if (outcome.ok) deps.stats.sheetAnswer('previewed') }, () => {})
        }
    const reply = await deps.ask(call.sender, swarmYesSheet(plan), call.signal, onLink).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
    // A call that ended while the sheet was up is not an answer.
    if (call.signal.aborted) return stopped()
    if (reply.clicked === true && reply.response === PUBLISH) {
      deps.yes.remember(call.caller, plan.cid, retired(call.caller), target.network)
      deps.stats.sheetAnswer('publish')
      return true
    }
    deps.stats.sheetAnswer('not-now')
    return false
  }

  /** The person's yes for this caller and folder: kept from before, switched off, or asked now. Publish anyway on the check's sheet is not it: that sheet names neither Swarm, the node nor the batch. */
  async function said (call: PublishCall, plan: Parameters<typeof swarmYesSheet>[0], target: NodeTarget): Promise<boolean> {
    if (deps.yes.has(call.caller, plan.cid, retired(call.caller), target.network)) {
      deps.stats.sheetAnswer('remembered')
      return true
    }
    if (!askBefore()) {
      deps.stats.sheetAnswer('switched-off')
      return true
    }
    // The mode's Publish is for this upload alone: nothing goes in the book, so Manual asks about the same folder.
    if (deps.answeredByMode?.(call.caller, 'swarm-publish') === true) return true
    return await asked(call, plan, target)
  }

  /** The check's verdict. A check that throws has not scanned the folder, which is the verdict `unscanned`, never a way past it. */
  async function checked (call: PublishCall, cid: string): Promise<PublishVerdict> {
    try {
      return await deps.check(call.caller, cid, { sender: call.sender, origin: call.origin, signal: call.signal })
    } catch {
      if (call.signal.aborted) return stopped()
      return { ok: false, answer: 'unscanned', reason: 'unavailable' }
    }
  }

  /** The check and then the person's yes: undefined when both say go ahead, else what the caller is told. */
  const confirmUpload: ConfirmUpload = async (call, plan, target) => {
    const verdict = await checked(call, plan.cid)
    const kind: SwarmVerdict = verdict.ok ? 'ok' : verdict.answer
    deps.stats.verdict(kind)
    if (!verdict.ok) return notUploaded(verdict)
    if (call.signal.aborted) return stopped()
    if (!await said(call, plan, target)) return { verdict: 'declined' }
    if (call.signal.aborted) return stopped()
    return undefined
  }

  async function askedTarget (call: PublishCall, owner: string, reference: string, node: NodeTarget): Promise<boolean> {
    deps.stats.sheetAnswer('target-asked')
    const spec = swarmTargetSheet({ origin: call.origin, owner, reference, ...(node.shown === undefined ? {} : { ownNode: node.shown }) })
    const reply = await deps.ask(call.sender, spec, call.signal).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
    // A call that ended while the sheet was up is not an answer.
    if (call.signal.aborted) return unavailable('the call ended before anything was sent')
    if (reply.clicked !== true || reply.response !== PUBLISH) return false
    deps.yes.remember(call.caller, reference, retired(call.caller), node.network)
    return true
  }

  const confirmTarget: ConfirmTarget = async (call, owner, reference, node) => {
    if (deps.yes.has(call.caller, reference, retired(call.caller), node.network)) return true
    // The mode's yes is for this update alone: nothing goes in the book, so Manual asks about the same reference.
    if (deps.answeredByMode?.(call.caller, 'swarm-feed') === true) return true
    const key = `${call.caller}\n${reference}\n${node.network}`
    const running = asking.get(key)
    if (running !== undefined) return await running
    const sheet = askedTarget(call, owner, reference, node).finally(() => { asking.delete(key) })
    asking.set(key, sheet)
    return await sheet
  }

  return { confirmUpload, confirmTarget }
}
