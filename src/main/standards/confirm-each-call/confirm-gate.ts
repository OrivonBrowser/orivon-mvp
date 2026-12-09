// What becomes of a call of a function its group marks `confirmEachCall`: the content the call publishes is checked first when the mark asks for it (read through the integration
// that will answer the call when the mark says where, else as the calling site keeps it), then the person is asked
// on a sheet in the tab the call came from, and only a yes lets it go on to the integration that answers it. The router waits on `ask`; this is the whole of the
// decision, with the check, the question panel and the book of yes answers handed in, so a unit test drives it with hand-written ones.
//
// A yes is kept for the site (the root of the chain: an integration's call made for a site is the site's), the module's group and the address the call names, for the
// run of the browser and until a Delete of the site retires its partitions; a call that names no address is asked every time. Only a yes is kept: a Not now, a closed
// sheet and a check that held the content back leave the next call free to ask. Calls made together share one answer only when the same caller made them for the same
// party: another caller, or an AI agent the person's mode answers for, is never handed it, and a call that ended while it was asked answers nothing for a call that waited on it.
import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import type { YesBook, YesNetwork } from '../../announce/yes-book.js'
import type { GateContext, PublishedSource, PublishVerdict } from '../../publish-scan/gate.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { ConfirmedCall } from '../../../standards/registry.js'
import type { AskConfirmEachCall, ConfirmEachCallAsk, ConfirmVerdict } from '../router-types.js'
import { ALLOW, NOT_NOW, confirmSheet, type Asker } from './confirm-sheet.js'
import { refusalAnswer, type Refused } from './refusal-answer.js'

export interface ConfirmGateDeps {
  /** The book the yes answers are kept in, which a Delete of a site and a clear of cached data empty. */
  readonly yes: Pick<YesBook, 'has' | 'remember'>
  /** The check before publishing (`../../publish-scan/`): whether the content `address` names, which `caller` keeps, may be published. A check that throws has not scanned it. */
  readonly check: (caller: string, address: string, context: GateContext) => Promise<PublishVerdict>
  /** The check before publishing over what the integration that answers the call reads out (`ConfirmedCall.source`). A check that throws has not scanned it. */
  readonly checkSource: (caller: string, published: PublishedSource, context: GateContext) => Promise<PublishVerdict>
  /** Puts the sheet to the person in the tab `sender` names (the tab in front when absent). An abort answers as a way out. */
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>
  /** The origin a site principal stands for, which the sheet's header names; undefined for any other principal. */
  readonly originOf: (principal: string) => string | undefined
  /** The name an integration is installed under, for a call it makes for itself. */
  readonly integrationNamed?: (principal: string) => string | undefined
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: a yes given before that is asked for again. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
  /** Whether the person's mode answers the sheet for the AI agent the call serves (Auto does), so it is not asked and nothing is kept of the answer: the same sheet asks again in Manual. Asked only where the sheet would be drawn. */
  readonly answeredByMode?: AnsweredByMode
  /** Where a fixed line about how a call ended goes (Rule 19): the standard's code and group and the word, never a site or an address. */
  readonly say?: (line: string) => void
}

/** How a call that was put to the person ended, in the closed words the log says. */
type Ending = 'remembered' | 'allowed' | 'by-mode' | 'declined' | 'held-back' | 'unscanned'

export function createConfirmGate (deps: ConfirmGateDeps): AskConfirmEachCall {
  /** The calls being asked about now, by who made them: the answer of each, and the signal of the call that was asked. */
  const asking = new Map<string, { readonly answer: Promise<ConfirmVerdict>, readonly signal: AbortSignal }>()
  const retired = (site: string): number => deps.retirementsOf?.(site) ?? 0

  /**
   * The verdict of a call that was not let through: the refusal as the function's result says it when it can, else the plain refusal. The check's detail (the paths to leave out,
   * the kinds of finding, why nothing was read) goes only to the site whose content was checked; any other caller gets the bare verdict.
   */
  function refusedWith (request: ConfirmEachCallAsk, site: string, refused: Refused, plain: 'declined' | 'unscanned'): ConfirmVerdict {
    const answer = refusalAnswer(request.confirmed, refused, request.caller === site)
    return answer === undefined ? plain : { answer }
  }

  /** Whether the person's mode answers the sheet for an AI agent the call serves: the caller, or the party the chain serves. */
  const answeredBy = (request: ConfirmEachCallAsk): boolean => [request.caller, request.onBehalfOf].some((party) => party !== undefined && deps.answeredByMode?.(party, 'confirmed-call') === true)

  async function decide (request: ConfirmEachCallAsk, site: string, keyed: { readonly address: string, readonly network: YesNetwork } | undefined): Promise<readonly [ConfirmVerdict, Ending]> {
    const { confirmed, sender, signal } = request
    const origin = deps.originOf(site)
    // The content is checked before the person is asked: a sheet that said yes to what the check would have held back would be a way past it.
    const { source } = confirmed
    if (source !== undefined || (confirmed.scan && confirmed.address !== undefined)) {
      let verdict: PublishVerdict
      try {
        // A source the call names but nothing could read through is content nobody read: it is never let through.
        verdict = source !== undefined
          ? request.reads === undefined ? { ok: false, answer: 'unscanned', reason: 'unavailable' } : await deps.checkSource(site, { name: `${confirmed.moduleCode}\n${source.group}\n${source.by}`, source: request.reads }, { sender, origin, signal })
          : await deps.check(site, confirmed.address as string, { sender, origin, signal })
      } catch {
        verdict = { ok: false, answer: 'unscanned', reason: 'unavailable' }
      }
      if (!verdict.ok) return [refusedWith(request, site, { by: 'check', verdict }, verdict.answer === 'unscanned' ? 'unscanned' : 'declined'), verdict.answer === 'unscanned' ? 'unscanned' : 'held-back']
    }
    if (signal.aborted) return ['declined', 'declined']
    // The mode's answer is for this call alone, as an unchecked "remember" would be: nothing goes in the book.
    if (answeredBy(request)) return ['go', 'by-mode']
    const named = origin === undefined ? deps.integrationNamed?.(request.caller) : undefined
    const asker: Asker = origin !== undefined ? { origin } : named === undefined ? {} : { integration: named }
    const reply = await deps.ask(sender, confirmSheet(confirmed, asker), signal).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
    if (signal.aborted || reply.clicked !== true || reply.response !== ALLOW) return [signal.aborted ? 'declined' : refusedWith(request, site, { by: 'person' }, 'declined'), 'declined']
    if (keyed !== undefined) deps.yes.remember(site, keyed.address, retired(site), keyed.network)
    return ['go', 'allowed']
  }

  return async (request) => {
    const { confirmed, signal } = request
    const site = request.root ?? request.caller
    const network: YesNetwork = `standard:${confirmed.moduleCode}:${confirmed.group}`
    // An address that holds a line break would run two parts of the book's key together, so it is kept as it is written in a web address.
    const keyed = confirmed.address === undefined ? undefined : { address: encodeURIComponent(confirmed.address), network }
    const say = (ending: Ending): void => { deps.say?.(`[confirm-each-call] ${confirmed.moduleCode} ${confirmed.group}: ${ending}`) }
    // What a call waits on is the call of the same caller, for the same party, at the same site and address: the mode's answer and the check's detail are for the one who asked.
    const key = keyed === undefined ? undefined : JSON.stringify([site, request.caller, request.onBehalfOf ?? null, network, keyed.address])
    for (;;) {
      if (keyed !== undefined && deps.yes.has(site, keyed.address, retired(site), network)) {
        say('remembered')
        return 'go'
      }
      const running = key === undefined ? undefined : asking.get(key)
      if (running === undefined) break
      const verdict = await running.answer
      // A call that ended while it was asked said `declined` for itself alone: a call that waited on it was not asked about, so it is asked for itself.
      if (verdict === 'go' || !running.signal.aborted) return verdict
      if (signal.aborted) return 'declined'
    }
    const asked = decide(request, site, keyed).then(([verdict, ending]) => {
      say(ending)
      return verdict
    }).finally(() => { if (key !== undefined && asking.get(key)?.answer === asked) asking.delete(key) })
    if (key !== undefined) asking.set(key, { answer: asked, signal })
    return await asked
  }
}
