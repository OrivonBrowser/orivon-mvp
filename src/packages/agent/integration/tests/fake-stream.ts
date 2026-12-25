// A stream function for the tests of the task runner: each call plays the next script, and records the transcript it was given.
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { AssistantMessage, Message } from '@earendil-works/pi-ai'
import type { AgentTool, StreamFn } from '@earendil-works/pi-agent-core'

export interface Script {
  readonly text?: readonly string[]
  /** A thinking block the step opens with: its words, or '' for the block with none that stands for a thought whose words were not shared. */
  readonly thought?: string
  readonly calls?: ReadonlyArray<{ readonly id: string, readonly name: string, readonly args?: Record<string, unknown> }>
  readonly usage?: { readonly input: number, readonly output: number }
  /** The step waits for this before it ends; it ends at once when the loop aborts. */
  readonly until?: Promise<void>
  /** The model stopped at its output limit. */
  readonly cut?: boolean
  /** The step ends as an error with this message (a code). */
  readonly fail?: string
}

export interface Deferred { readonly promise: Promise<void>, readonly open: () => void }

export function deferred (): Deferred {
  let open: () => void = () => {}
  const promise = new Promise<void>((resolve) => { open = resolve })
  return { promise, open }
}

const waits = async (until: Promise<void> | undefined, signal: AbortSignal | undefined): Promise<boolean> =>
  await new Promise<boolean>((resolve) => {
    if (signal?.aborted === true) { resolve(true); return }
    signal?.addEventListener('abort', () => { resolve(true) }, { once: true })
    if (until === undefined) resolve(false)
    else void until.then(() => { resolve(false) })
  })

export function scripted (scripts: readonly Script[] | ((index: number) => Script)) {
  const seen: Message[][] = []
  const signals: Array<AbortSignal | undefined> = []
  const fn: StreamFn = (model, context, options) => {
    const events = createAssistantMessageEventStream()
    const index = seen.length
    seen.push([...context.messages])
    signals.push(options?.signal)
    const script = typeof scripts === 'function' ? scripts(index) : scripts[index] ?? { text: ['(the script ran out)'] }
    void (async () => {
      const used = script.usage ?? { input: 10, output: 5 }
      const message: AssistantMessage = {
        role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id, stopReason: 'stop', timestamp: Date.now(),
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
      }
      const finish = (reason: 'stop' | 'toolUse' | 'aborted' | 'error', errorMessage?: string, counted = true): void => {
        message.stopReason = reason
        if (counted) message.usage = { ...message.usage, input: used.input, output: used.output, totalTokens: used.input + used.output }
        if (reason === 'aborted' || reason === 'error') events.push({ type: 'error', reason, error: { ...message, errorMessage: errorMessage ?? 'cancelled' } })
        else if (script.cut === true) events.push({ type: 'done', reason: 'length', message: { ...message, stopReason: 'length', rawStopReason: 'length' } })
        else events.push({ type: 'done', reason, message })
      }
      if (options?.signal?.aborted === true) { finish('aborted', 'cancelled', false); return }
      events.push({ type: 'start', partial: message })
      if (script.thought !== undefined) {
        message.content.push({ type: 'thinking', thinking: script.thought })
        events.push({ type: 'thinking_start', contentIndex: 0, partial: message })
        events.push({ type: 'thinking_end', contentIndex: 0, content: script.thought, partial: message })
      }
      if (script.text !== undefined && script.text.length > 0) {
        message.content.push({ type: 'text', text: '' })
        const at = message.content.length - 1
        events.push({ type: 'text_start', contentIndex: at, partial: message })
        for (const piece of script.text) {
          const block = message.content[at]
          if (block?.type === 'text') block.text += piece
          events.push({ type: 'text_delta', contentIndex: at, delta: piece, partial: message })
        }
        events.push({ type: 'text_end', contentIndex: at, content: script.text.join(''), partial: message })
      }
      for (const call of script.calls ?? []) {
        const toolCall = { type: 'toolCall' as const, id: call.id, name: call.name, arguments: (call.args ?? {}) as Record<string, never> }
        message.content.push(toolCall)
        const at = message.content.length - 1
        events.push({ type: 'toolcall_start', contentIndex: at, partial: message })
        events.push({ type: 'toolcall_end', contentIndex: at, toolCall, partial: message })
      }
      if (await waits(script.until, options?.signal)) { finish('aborted', 'cancelled', false); return }
      if (script.fail !== undefined) { finish('error', script.fail, false); return }
      finish((script.calls?.length ?? 0) > 0 ? 'toolUse' : 'stop')
    })()
    return events
  }
  return { fn, seen, signals, calls: () => seen.length }
}

/** A tool that answers `text`, after `until` when it is given, and notes the calls it was made. */
export function fakeTool (name: string, text: string | (() => string), options: { readonly until?: Promise<void>, readonly fails?: boolean, readonly details?: unknown, readonly picture?: string } = {}) {
  const made: Array<{ id: string, aborted: boolean }> = []
  const tool: AgentTool<any> = {
    name,
    label: name,
    description: `The tool ${name}.`,
    parameters: { type: 'object', properties: {} },
    execute: async (id, _args, signal) => {
      made.push({ id, aborted: signal?.aborted === true })
      if (options.until !== undefined) await waits(options.until, signal)
      if (options.fails === true) throw new Error(typeof text === 'function' ? text() : text)
      return { content: [{ type: 'text', text: typeof text === 'function' ? text() : text }, ...options.picture === undefined ? [] : [{ type: 'image' as const, data: options.picture, mimeType: 'image/png' }]], details: options.details ?? {} }
    }
  }
  return { tool, made }
}
