// The gate S11-19 calls before it announces a CID: `checkBeforePublish(caller, cid)`. It reads the CID from the caller's own space (never from the
// network), scans every file in it, and answers whether the announce may go ahead. A CID with nothing that blocks passes at once; one with
// something shows the person the sheet, and what they answer is kept for that caller and that CID, so the same bytes are not asked about twice.
// The scan is the browser's: a caller learns what was found and cannot lower it.

import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import type { AnsweredByMode } from '../../standards/agent-modes.js'
import { MAX_SCAN_MS } from './limits.js'
import { AnswerBook } from './answers.js'
import type { GateAnswer } from './answers.js'
import { hostScanSource } from './host-source.js'
import type { ScanVerifier } from './host-source.js'
import { ASK_THE_AGENT, EXCLUDE_FILES, PUBLISH_ANYWAY, sheetOf } from './sheet.js'
import { ScanStats } from './stats.js'
import type { NotScanned } from './stats.js'
import type { Finding } from './types.js'
import { scanContent } from './walk.js'

export type PublishVerdict =
  /** The announce may go ahead. `clean`: nothing blocked. `answered`: the person chose Publish anyway. */
  | { readonly ok: true, readonly via: 'clean' | 'answered', readonly warnings: readonly Finding[] }
  /** The person chose Exclude: `exclude` are the paths to leave out when the site is imported again. */
  | { readonly ok: false, readonly answer: 'exclude', readonly findings: readonly Finding[], readonly exclude: readonly string[] }
  | { readonly ok: false, readonly answer: 'ask-agent', readonly findings: readonly Finding[] }
  /** The sheet was closed without an answer: nothing is published, nothing is remembered. */
  | { readonly ok: false, readonly answer: 'dismissed', readonly findings: readonly Finding[] }
  /** The CID could not be scanned, so it cannot be published: it is not kept by this caller, the node did not answer, or the caller left. */
  | { readonly ok: false, readonly answer: 'unscanned', readonly reason: NotScanned }

export interface GateContext {
  /** The tab the call came from, where the sheet is drawn; the tab in front when absent. */
  readonly sender?: number | undefined
  /** The page the call came from, for the route of the reads and the sheet's header. */
  readonly origin?: string | undefined
  readonly signal?: AbortSignal | undefined
}

export interface PublishGate {
  checkBeforePublish: (caller: string, cid: string, context?: GateContext) => Promise<PublishVerdict>
  /** The sheet's answers kept, for a test. */
  readonly answers: AnswerBook
  readonly stats: ScanStats
}

export interface PublishGateDeps {
  readonly verifier: ScanVerifier
  /** Whether `caller` keeps the root `cid`, asked of the store the folder was kept in; a store that cannot say rejects, which is the verdict `unscanned`, never "not kept". */
  readonly keeps: (ask: { readonly caller: string, readonly origin?: string | undefined, readonly sender?: number | undefined, readonly ms: number, readonly signal?: AbortSignal | undefined }, cid: string) => Promise<boolean>
  /** Puts the sheet to the person in the tab `sender` names (the tab in front when absent). An abort answers as a way out. */
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  readonly log?: (line: string) => void
  readonly now?: () => number
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: an answer given before that is asked for again. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
  /**
   * Whether the person's mode answers the sheet of what the scan found with Ask the agent, so it is not asked: the findings go back to the agent, nothing is
   * published and nothing is kept of the answer. Never answers Publish anyway. Asked only where the sheet would be drawn; absent, none is answered.
   */
  readonly answeredByMode?: AnsweredByMode
}

const EXCLUDE_LIMIT = 100

/** The paths of the files and folders that blocked, once each. */
function pathsToExclude (findings: readonly Finding[]): string[] {
  return [...new Set(findings.filter((finding) => finding.severity === 'block' && finding.path !== '').map((finding) => finding.path))].sort().slice(0, EXCLUDE_LIMIT)
}

export function createPublishGate (deps: PublishGateDeps): PublishGate {
  const answers = new AnswerBook()
  const stats = new ScanStats(deps.log ?? ((line) => { console.log(line) }))
  const asking = new Map<string, Promise<PublishVerdict>>()
  const retired = (caller: string): number => deps.retirementsOf?.(caller) ?? 0

  const unscanned = (reason: NotScanned): PublishVerdict => {
    stats.notScannedBecause(reason)
    return { ok: false, answer: 'unscanned', reason }
  }

  /** Whether `cid` is among the roots `caller` keeps. */
  async function kept (caller: string, cid: string, context: GateContext, signal: AbortSignal): Promise<boolean | 'unavailable'> {
    try {
      return await deps.keeps({ caller, origin: context.origin, sender: context.sender, ms: MAX_SCAN_MS, signal }, cid)
    } catch {
      return 'unavailable'
    }
  }

  async function decide (caller: string, cid: string, context: GateContext, signal: AbortSignal): Promise<PublishVerdict> {
    const holds = await kept(caller, cid, context, signal)
    if (signal.aborted) return unscanned('cancelled')
    if (holds === 'unavailable') return unscanned('unavailable')
    if (!holds) return unscanned('not-kept')
    const remembered = answers.recall(caller, cid, retired(caller))
    if (remembered !== undefined) {
      stats.answered('remembered')
      return remembered.verdict
    }
    let findings: readonly Finding[]
    try {
      const report = await scanContent(hostScanSource(deps.verifier, caller, cid, context), { signal, ...(deps.now === undefined ? {} : { now: deps.now }) })
      stats.scanned(report)
      findings = report.findings
    } catch {
      return unscanned(signal.aborted ? 'cancelled' : 'unavailable')
    }
    const warnings = findings.filter((finding) => finding.severity === 'warn')
    if (!findings.some((finding) => finding.severity === 'block')) return { ok: true, via: 'clean', warnings }
    // Publishing what the scan found cannot be taken back and nobody was asked, so the mode's answer is the one that publishes nothing. It is not kept: the same folder asks in Manual.
    if (deps.answeredByMode?.(caller, 'scan-to-agent') === true) return { ok: false, answer: 'ask-agent', findings }
    const reply = await deps.ask(context.sender, sheetOf(findings, context.origin), signal).catch((): QuestionResult => ({ response: ASK_THE_AGENT, checkboxChecked: false }))
    if (reply.clicked !== true) {
      stats.answered('dismissed')
      return { ok: false, answer: 'dismissed', findings }
    }
    const answer: GateAnswer = reply.response === PUBLISH_ANYWAY ? 'publish' : reply.response === EXCLUDE_FILES ? 'exclude' : 'ask-agent'
    const verdict: PublishVerdict = answer === 'publish'
      ? { ok: true, via: 'answered', warnings }
      : answer === 'exclude' ? { ok: false, answer: 'exclude', findings, exclude: pathsToExclude(findings) } : { ok: false, answer: 'ask-agent', findings }
    answers.remember(caller, cid, answer, verdict, retired(caller))
    stats.answered(answer)
    return verdict
  }

  return {
    answers,
    stats,
    async checkBeforePublish (caller, cid, context = {}) {
      const canonical = canonicalCid(cid)
      if (canonical === undefined) return unscanned('invalid')
      const key = `${caller}\n${canonical}`
      const running = asking.get(key)
      if (running !== undefined) return await running
      const signal = context.signal ?? new AbortController().signal
      const verdict = decide(caller, canonical, context, signal).finally(() => { asking.delete(key) })
      asking.set(key, verdict)
      return await verdict
    }
  }
}
