// The rule for what an AI agent reads: an address or reference the browser itself showed the agent in this run is read without a question, and
// one the model composed asks the person, once, with the address in full. What the browser showed is every answer it gave the agent (the address a
// page ended at, the links and references in its text, a name's records, a content id it returned) and, for an agent the browser believes about them,
// the addresses in the person's own words. It lives in memory and ends with the run. In Auto the person has chosen not to be asked about it. No Electron: the question is handed in.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { keysIn, MAX_ANSWER_CHARS, readKey, referenceKeys, type Named } from './address-keys.js'
import { composedReadAsks, DEFAULT_AGENT_MODE, type AgentMode } from './modes.js'
import { addressReadOf, PAGE, readSource, type ReadKind, type ReadShapes } from './read-calls.js'
import { createSeenRecord } from './seen-record.js'

export type { ReadKind }

/** What the person is asked: this agent composed this address, and reading it sends it to `target`. */
export interface ComposedQuestion {
  /** The integration whose call this is. */
  readonly caller: Principal
  readonly kind: ReadKind
  /** The address in full, as it will be sent. */
  readonly shown: string
  /** Who receives it, in words: the website, or the network. */
  readonly target: string
}

export type ReadAnswer = 'allow' | 'refuse' | 'dismissed'
export type ReadOutcome = 'accepted' | 'declined' | 'closed' | 'malformed'

/** One read of an address the agent may have composed. `key` is the address as the record compares it. */
export interface ComposedRead extends ComposedQuestion {
  /** The agent the read serves. */
  readonly agent: Principal
  readonly key: string
  readonly signal: AbortSignal
}

export interface AgentReadsDeps {
  readonly now: () => number
  /** The modules that define the codes, which say where in a call its address is. */
  readonly view: ReadShapes
  /** Whether the `user` messages of `principal`'s requests to its model are taken as the person's own words. Only the agent knows what was typed. */
  readonly believesWords: (principal: Principal) => boolean
  readonly ask: (question: ComposedQuestion, signal: AbortSignal) => Promise<ReadAnswer>
  /** The person's mode for `agent`, read at each read; left out, every agent is in Manual. */
  readonly mode?: (agent: Principal) => AgentMode
}

/**
 * How the questions ended, by kind of read, for the report: counts above zero only, never an address. `malformed` counts the calls ended with no question
 * because the address could not be read as one (`read-calls.ts`). `went` is present only when Auto let a composed address go without the question.
 */
export type ReadCounts = Readonly<Record<ReadOutcome, Readonly<Record<string, number>>>> & { readonly went?: Readonly<Record<string, number>> }

export interface AgentReads {
  /** A call the agent sent: the request to its model names the conversation, and a new one ends what the last one was shown. It carries the person's words too, kept for an agent the browser believes about them. */
  asked (agent: Principal, call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }): void
  /** An answer the browser gave the agent: what it names is shown to it from now on. Returns `value` as it was. */
  heard<T> (agent: Principal, call: { readonly code: string, readonly fn: string, readonly args?: readonly unknown[] }, value: T): T
  /** Resolves `true` when the read may go on, asking the person when the agent was never shown the address; `false` when they refused. Throws `closed` when the call ended or the agent was stopped. */
  admit (read: ComposedRead): Promise<boolean>
  /**
   * A call made for `agent` by `call.caller`: resolves when it may go on to the router, which is at once for a call that sends no address out and for one the
   * agent was shown, and after the person's yes for the rest. Rejects `denied` on their no, and at once, with no question, for an address that cannot be read as
   * one; and `closed` when the call ended or the agent was stopped.
   */
  admitCall (agent: Principal, call: { readonly caller: Principal, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly signal: AbortSignal }): Promise<void>
  /** The run of `agent` is over: Stop, the switch, the browser quitting. The questions it has open close. */
  end (agent: Principal): void
  counts (): ReadCounts
}

/** The model's own words are the one answer that is not the browser's to show: whatever it holds, the model wrote. */
const MODEL_CODE = 'LLM_0_1'

/** The most questions of one agent waiting for the person at once; the rest are refused as a no. */
export const MAX_WAITING_READS = 4

/** The longest answer text kept whole as something the agent stored (a name, an id). */
const MAX_AUTHORED_CHARS = 128

const WALK_NODES = 2000
const WALK_DEPTH = 6

/** The strings an answer holds, to a bound: text, and the start of what bytes spell. */
function textsOf (value: unknown): string[] {
  const out: string[] = []
  let nodes = 0
  let chars = 0
  const decoder = new TextDecoder('utf-8')
  const walk = (item: unknown, depth: number): void => {
    if (nodes++ > WALK_NODES || chars >= MAX_ANSWER_CHARS || depth > WALK_DEPTH) return
    if (typeof item === 'string') {
      out.push(item)
      chars += item.length
    } else if (item instanceof Uint8Array) {
      const text = decoder.decode(item.subarray(0, 60_000))
      out.push(text)
      chars += text.length
    } else if (Array.isArray(item)) {
      for (const member of item as unknown[]) walk(member, depth + 1)
    } else if (typeof item === 'object' && item !== null) {
      for (const member of Object.values(item)) walk(member, depth + 1)
    }
  }
  walk(value, 0)
  return out
}

/** The conversation and the person's words in a request to the model: the messages it labels `user`. Any other shape holds none. */
function personsWords (request: unknown): { readonly conversation: string, readonly texts: string[] } | undefined {
  if (typeof request !== 'object' || request === null) return undefined
  const { conversationId, input } = request as { conversationId?: unknown, input?: unknown }
  if (!Array.isArray(input)) return undefined
  const texts = (input as unknown[]).flatMap((message): string[] => {
    if (typeof message !== 'object' || message === null || (message as { role?: unknown }).role !== 'user') return []
    const { parts } = message as { parts?: unknown }
    return Array.isArray(parts) ? (parts as unknown[]).flatMap((part) => typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'text' && typeof (part as { text?: unknown }).text === 'string' ? [(part as { text: string }).text] : []) : []
  })
  return { conversation: typeof conversationId === 'string' ? conversationId : '', texts }
}

const everyKey = (named: Named): string[] => [...named.addresses, ...named.references]

/**
 * Whether what the call's answer names is the caller's own: it stores what its caller hands it (it takes arguments, changes something and reads no address out), or it takes nothing
 * and lists what the caller keeps, in a code that both stores content and reads it.
 */
function namesOwn (view: ReadShapes, code: string, fn: string): boolean {
  const module = view.lookup(code)
  const spec = module !== null && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  if (module === null || spec === undefined || spec.sends !== undefined) return false
  const stores = (each: typeof spec): boolean => each.sends === undefined && each.args.length > 0 && (each.effect === 'local' || each.effect === 'network')
  if (spec.args.length > 0) return stores(spec)
  const all = Object.values(module.functions)
  return all.some(stores) && all.some((each) => each.sends !== undefined)
}

/** The keys a read of `source` could be compared by: a reference in every spelling, and the name as it stands. */
const sourceKeys = (source: string): string[] => [...referenceKeys(source.trim()), readKey(source)]

export function createAgentReads (deps: AgentReadsDeps): AgentReads {
  const record = createSeenRecord(deps.now)
  /** One agent is asked one thing at a time, and no more than `MAX_WAITING_READS` wait. */
  const lanes = new Map<Principal, { tail: Promise<unknown>, waiting: number }>()

  async function inTurn (agent: Principal, work: () => Promise<boolean>): Promise<boolean> {
    const lane = lanes.get(agent) ?? { tail: Promise.resolve(), waiting: 0 }
    lanes.set(agent, lane)
    if (lane.waiting >= MAX_WAITING_READS) return false
    lane.waiting += 1
    const run = lane.tail.then(work, work)
    lane.tail = run.catch(() => undefined)
    try {
      return await run
    } finally {
      lane.waiting -= 1
      if (lane.waiting === 0) lanes.delete(agent)
    }
  }

  const closed = (): Error => fail('closed', 'the call is no longer wanted')
  const held = new Map<string, number>()
  const note = (outcome: ReadOutcome | 'went', kind: ReadKind): void => { held.set(`${outcome}\n${kind}`, (held.get(`${outcome}\n${kind}`) ?? 0) + 1) }

  /** Ends the questions of an agent when it is stopped: each read admitted since the last Stop listens to the one controller. */
  const stops = new Map<Principal, AbortController>()
  const stopOf = (agent: Principal): AbortController => {
    const stop = stops.get(agent) ?? new AbortController()
    stops.set(agent, stop)
    return stop
  }

  async function admit (read: ComposedRead): Promise<boolean> {
    if (record.has(read.agent, read.key)) return true
    if (!composedReadAsks(deps.mode?.(read.agent) ?? DEFAULT_AGENT_MODE)) {
      note('went', read.kind)
      return true
    }
    const signal = AbortSignal.any([read.signal, stopOf(read.agent).signal])
    return await inTurn(read.agent, async () => {
      if (signal.aborted) throw closed()
      if (record.has(read.agent, read.key)) return true
      const { agent: _agent, key: _key, signal: _signal, ...question } = read
      let answer: ReadAnswer
      try {
        answer = await deps.ask(question, signal)
      } catch {
        answer = signal.aborted ? 'dismissed' : 'refuse'
      }
      if (signal.aborted || answer === 'dismissed') {
        note('closed', read.kind)
        throw closed()
      }
      note(answer === 'allow' ? 'accepted' : 'declined', read.kind)
      return answer === 'allow'
    })
  }

  return {
    asked (agent, call) {
      if (call.code !== MODEL_CODE || call.fn !== 'respond') return
      const words = personsWords(call.args[0])
      if (words === undefined) return
      if (deps.believesWords(agent)) record.say(agent, words.conversation, words.texts.flatMap((text) => everyKey(keysIn(text, { bare: true }))))
      // Any agent is believed about its conversation: a new one only takes away what it may read unasked.
      else if (words.conversation !== '') record.say(agent, words.conversation, [])
    },
    heard (agent, call, value) {
      if (call.code === MODEL_CODE) return value
      const source = call.args === undefined ? undefined : readSource(deps.view, call.code, call.fn, call.args)
      // What the agent stored says nothing the browser can vouch for: the addresses in it are the agent's own words.
      if (source !== undefined && sourceKeys(source).some((key) => record.wrote(agent, key))) return value
      const texts = textsOf(value)
      const keys = texts.flatMap((text) => everyKey(keysIn(text)))
      if (namesOwn(deps.view, call.code, call.fn)) record.author(agent, [...keys, ...texts.filter((text) => text.length <= MAX_AUTHORED_CHARS).map((text) => readKey(text))])
      if (keys.length > 0) record.show(agent, keys)
      return value
    },
    admit,
    async admitCall (agent, call) {
      const found = addressReadOf(deps.view, call.code, call.fn, call.args)
      if (found === undefined) return
      if ('malformed' in found) {
        note('malformed', found.kind)
        throw fail('denied', 'this call is not allowed')
      }
      if (!await admit({ agent, caller: call.caller, ...found, signal: call.signal })) throw fail('denied', 'this call is not allowed')
    },
    end: (agent) => {
      record.end(agent)
      stops.get(agent)?.abort()
      stops.delete(agent)
    },
    counts () {
      const of = (outcome: ReadOutcome | 'went'): Record<string, number> => Object.fromEntries([...held].flatMap(([entry, count]) => {
        const [how, kind = PAGE] = entry.split('\n')
        return how === outcome ? [[kind, count]] : []
      }))
      const went = of('went')
      return { accepted: of('accepted'), declined: of('declined'), closed: of('closed'), malformed: of('malformed'), ...(Object.keys(went).length === 0 ? {} : { went }) }
    }
  }
}
