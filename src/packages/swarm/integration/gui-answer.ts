// The node's page answering the package's own page (`../gui/`) over the channel of the origin (`../gui-channel.ts`): what it holds of the node (its state, the batches the node lists, the uploads under way,
// the node the person named) and the person's requests about the node they named, which go to the keeper that holds it. A view is answered from what the page holds and starts nothing; a read starts the
// node when it is asleep and lists its batches within `READ_MS`; a request about the named node is answered by the keeper and then told to the browser, whose gate keeps pages away from that node. A token
// is only in the ask of a check, and is handed to the keeper: nothing this page sends holds it. Plain TypeScript for a Chromium page: it runs under plain vitest with a fake channel.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { BATCH_STATES, batchStateOf, effectiveBytes, fillOf } from '../../../protocols/swarm-node/storage-plan.js'
import type { BatchState, Stamp } from '../../../protocols/swarm-node/storage-plan.js'
import { GUI_CHANGED, LISTED_BATCHES, LISTED_UPLOADS, askOf } from '../gui-channel.js'
import type { GuiAnswer, GuiAsk, GuiBatch, GuiView, NodeState, Said } from '../gui-channel.js'
import type { OwnNodeReply } from '../publisher/own-node/view.js'
import type { JobView } from '../publisher/uploads.js'
import type { OwnNodeKeeper } from './own-node.js'

/** How long a read waits for the node to start and list its batches before the page answers with the list it held. */
export const READ_MS = 10_000
/** What the page says of a node it has not started, or has stopped: it starts when something needs it. */
export const NODE_ASLEEP_WORDS = 'It starts when a Swarm address or a publish needs it.'
export const NOT_ANSWERED = 'The Swarm node\'s page could not answer that.'
const MAX_WHY = 200

/** What the page needs of a channel: a message out, a message in. */
export interface GuiChannel {
  readonly postMessage: (message: GuiAnswer) => void
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void
}

/** How the node stands, as the page itself last saw it. */
export interface NodeFacts {
  readonly starting: () => void
  readonly running: () => void
  readonly failed: (why: string) => void
  readonly stopped: () => void
  readonly now: () => GuiView['node']
}

export function createNodeFacts (onChange: () => void = () => {}): NodeFacts {
  let state: NodeState = 'off'
  let why: string | undefined = NODE_ASLEEP_WORDS
  const set = (next: NodeState, reason?: string): void => {
    if (next === state && reason === why) return
    state = next
    why = reason
    onChange()
  }
  return {
    starting: () => { set('starting', undefined) },
    running: () => { set('ready', undefined) },
    failed: (reason) => { set('failed', reason.slice(0, MAX_WHY)) },
    stopped: () => { set('off', NODE_ASLEEP_WORDS) },
    now: () => ({ state, ...(why === undefined ? {} : { why }) })
  }
}

/** The words of why a start failed: the message of what it threw, or a plain sentence when it threw none. */
export function whyOf (error: unknown): string {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && message !== '' ? message : 'The node could not start.'
}

/** `start` as the node's lifecycle runs it, with each start, and each failure of one, recorded in `facts`: a failure the node told through its own state is worded better than what the start threw, so it stays. */
export function tracked<T> (facts: NodeFacts, start: () => Promise<T>): () => Promise<T> {
  return async () => {
    facts.starting()
    try {
      const running = await start()
      facts.running()
      return running
    } catch (error) {
      if (facts.now().state !== 'failed') facts.failed(whyOf(error))
      throw error
    }
  }
}

const RANK: Readonly<Record<BatchState, number>> = { usable: 0, 'nearly-full': 1, 'nearly-expired': 2, waiting: 3, full: 4, rejected: 5, expired: 6, none: 7 }

/** The batch that stands for the rest in a bug report: the best one there is. */
export function leadState (stamps: readonly Stamp[]): BatchState {
  let lead: BatchState = 'none'
  for (const stamp of stamps) {
    const state = batchStateOf(stamp)
    if (RANK[state] < RANK[lead]) lead = state
  }
  return lead
}

/** The key of the report that tells the browser's side the lead batch's state, for a bug report. */
export const LEAD_KEY = 'batch.lead'

/** The lead batch's state a report holds, or undefined when the report is not this one. */
export function leadOfReport (report: Readonly<Record<string, string | number | boolean>>): BatchState | undefined {
  const lead = report[LEAD_KEY]
  return typeof lead === 'string' && (BATCH_STATES as readonly string[]).includes(lead) ? lead as BatchState : undefined
}

/** Tells the browser's side the lead batch's state; a report that cannot be sent is dropped, since the next read sends it again. */
export async function sendLeadReport (state: BatchState, post: typeof fetch = fetch): Promise<void> {
  await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: { [LEAD_KEY]: state } }) }).catch(() => {})
}

/** A batch as the page words it: what it holds, how much of its fullest part is used, how long it lasts. */
export function batchOf (stamp: Stamp): GuiBatch {
  return { state: batchStateOf(stamp), holds: effectiveBytes(stamp.depth), fill: Math.round(fillOf(stamp) * 100), secondsLeft: stamp.ttlSeconds }
}

export interface GuiAnswerDeps {
  readonly channel: GuiChannel
  readonly keeper: Pick<OwnNodeKeeper, 'view' | 'check' | 'choose' | 'forget'>
  readonly node: () => GuiView['node']
  readonly uploads: () => readonly JobView[]
  /** Starts the node unless it runs, and lists the batches it holds; undefined when it cannot be asked. Held to `READ_MS` by the caller of it. */
  readonly list: (signal: AbortSignal) => Promise<readonly Stamp[] | undefined>
  /** Tells the browser what the page holds of the node the person named, after a request about it. */
  readonly told: () => Promise<void>
  /** Told the lead batch's state each time the batches were read. */
  readonly lead?: (state: BatchState) => void
  readonly readMs?: number
}

export interface GuiAnswerer {
  /** Tells every page that asked, and every page that asks later, what the page holds now. */
  readonly changed: () => void
}

/** Starts answering. */
export function answerGui (deps: GuiAnswerDeps): GuiAnswerer {
  let batches: readonly GuiBatch[] = []
  const view = async (own?: OwnNodeReply): Promise<GuiView> => ({
    node: deps.node(),
    batches,
    uploads: deps.uploads().slice(0, LISTED_UPLOADS).map(({ phase, words, bytes, files }) => ({ phase, words, bytes, files })),
    own: own?.view ?? await deps.keeper.view()
  })

  async function read (): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, deps.readMs ?? READ_MS)
    try {
      const listed = await Promise.race([deps.list(controller.signal), new Promise<undefined>((resolve) => { controller.signal.addEventListener('abort', () => { resolve(undefined) }) })])
      if (listed === undefined) return
      batches = listed.slice(0, LISTED_BATCHES).map(batchOf)
      deps.lead?.(leadState(listed))
    } catch {
      // The node did not list its batches: the page keeps the list it held, and the node's state says why there is none.
    } finally {
      clearTimeout(timer)
    }
  }

  async function answerTo (ask: GuiAsk): Promise<GuiAnswer> {
    if (ask.type === 'view') return { id: ask.id, ok: true, view: await view() }
    if (ask.type === 'read') {
      await read()
      return { id: ask.id, ok: true, view: await view() }
    }
    const reply = ask.type === 'check' ? await deps.keeper.check({ url: ask.url, token: ask.token })
      : ask.type === 'choose' ? await deps.keeper.choose(ask.node) : await deps.keeper.forget()
    // What the browser's gate keeps pages away from follows the node the page holds, so it is told before the answer goes out.
    await deps.told().catch(() => {})
    const said: Said = { ok: reply.ok, words: reply.words }
    return { id: ask.id, ok: true, view: await view(reply), said }
  }

  function tell (): void {
    void view().then((held) => { deps.channel.postMessage({ id: GUI_CHANGED, ok: true, view: held }) }, () => {})
  }

  deps.channel.addEventListener('message', (event) => {
    const ask = askOf(event.data)
    if (ask === undefined) return
    void (async () => {
      const answer = await answerTo(ask).catch((): GuiAnswer => ({ id: ask.id, ok: false, reason: NOT_ANSWERED }))
      deps.channel.postMessage(answer)
      // A page that asked for a change is told by its answer; every other page, by the view the change made.
      if (ask.type === 'check' || ask.type === 'choose' || ask.type === 'forget') tell()
    })().catch((error: unknown) => { console.error('[swarm page] an answer to the package page was not sent:', error) })
  })

  return { changed: tell }
}
