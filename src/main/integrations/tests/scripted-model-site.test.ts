// The scripted model's site (test/apps/integrations/scripted-model/) against the checks an install makes of it, and its engine, run with no
// browser, against the vectors of LLM_0_1: the module's own, which any provider is held to, and the exact items, tool call, `length` and
// `refused` the scripts stand for, which no real model could be held to.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  ASK_CODE, MODEL_CODE, MODEL_SITE, SCRIPT_NAMES, SCRIPTED_MODELS, scriptedModelBundle, scriptedModelFiles, scriptedModelIntegrations, scriptedModelSource
} from '../../../../test/apps/integrations/scripted-model/site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { runConformance } from '../../../standards/conformance.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { BehaviourVector, StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { validateModule } from '../../../standards/validate-module.js'
import { checkStandard } from '../conformance-at-install.js'
import type { BundleFiles } from '../conformance-at-install.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import { REACH_CLASS_BY_TYPE } from '../reach-tables.js'
import { manifestRead, planDeps, standardsWith } from './plan-support.js'

const ORIGIN = `https://${MODEL_SITE}`
const llm = OFFICIAL_MODULES.find((module) => module.code === MODEL_CODE) as StandardModule
const integrations = scriptedModelIntegrations() as unknown as Integration[]
const [standard, a, b, asker] = integrations as [Integration, Integration, Integration, Integration]
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const bundle: BundleFiles = { origin: ORIGIN, read: async (path) => scriptedModelFiles()[path.replace(/^\//, '')] }
const context = (origin: string): Parameters<typeof checkDeclaration>[1] => ({ origin, entries: [], standards: standardsWith([]), revocationFor: () => undefined, skipRunnableGate: true })

type Json = Record<string, any>
interface Context { readonly signal: AbortSignal }
interface Engine {
  readonly respond: (context: Context, request: Json) => AsyncGenerator<Json, Json>
  readonly models: () => unknown[]
  readonly nodeState: () => { started: string[], cancelled: string[], left: string[], requests: Array<Record<string, unknown>> }
  readonly setMode: (mode: string) => string
  readonly queueScripts: (scripts: unknown[]) => number
}

/** A copy of the engine in a window of its own, as the page of copy `name` has it, without the browser's `orivonIntegration`. */
function engine (name = 'a'): Engine {
  const window: Json = { nodeName: name }
  new Function('window', scriptedModelSource())(window)
  return { respond: window.scriptedModel.respond, models: window.scriptedModel.models, nodeState: window.nodeState, setMode: window.setMode, queueScripts: window.queueScripts }
}

/** How the host calls the engine: a plain value for `models`, the stream for `respond`, a rejection carrying the code a failure carried. */
function invokeOf (model: Engine, signal: AbortSignal = new AbortController().signal): ConformanceInvoke {
  return async (fn, args) => fn === 'models' ? model.models() : model.respond({ signal }, args[0] as Json)
}

const user = (text: string): Json => ({ role: 'user', parts: [{ type: 'text', text }] })
const ask = (text: string, extra: Json = {}): Json => ({ input: [user(text)], ...extra })
const tokens = (characters: number): number => Math.max(1, Math.ceil(characters / 4))

/** Reads a stream to its end the way the browser does: the items, the final value, or the code the stream failed with. */
async function read (stream: AsyncGenerator<Json, Json>): Promise<{ items: Json[], final?: Json, error?: string }> {
  const items: Json[] = []
  try {
    for (;;) {
      const step = await stream.next()
      if (step.done === true) return { items, final: step.value }
      items.push(step.value)
    }
  } catch (error) {
    return { items, error: (error as { code?: string }).code ?? String(error) }
  }
}

const respondOf = async (model: Engine, request: Json): Promise<{ items: Json[], final?: Json, error?: string }> => await read(model.respond({ signal: new AbortController().signal }, request))

describe('the scripted model\'s site', () => {
  it('is a manifest this build reads, with a standard, two scripted models and a page that asks', () => {
    const manifest = JSON.parse(scriptedModelBundle()['.well-known/orivon.json'] as string) as { integrations: unknown[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(integrations.map((declaration) => declaration.type)).toEqual(['standard', 'network-node', 'network-node', 'network-node'])
    expect(a).toMatchObject({ codes: [MODEL_CODE], entry: 'a.html' })
    expect(b).toMatchObject({ codes: [MODEL_CODE], entry: 'b.html' })
    expect(asker).toMatchObject({ codes: [ASK_CODE], uses: [{ code: MODEL_CODE }] })
  })

  it('lists every file it ships as an asset, and states the hash of the standard it defines', () => {
    const manifest = JSON.parse(scriptedModelBundle()['.well-known/orivon.json'] as string) as { assets: string[] }
    expect([...manifest.assets, 'index.html'].sort()).toEqual(Object.keys(scriptedModelFiles()).sort())
    expect((standard as { hash: string }).hash).toBe(sha256(scriptedModelFiles()['standards/ask-0-1.json'] as Uint8Array))
  })

  it('reaches no network and holds no key: its providers declare no use and no capability, and the asker uses only the model', () => {
    const manifest = JSON.parse(scriptedModelBundle()['.well-known/orivon.json'] as string) as { capabilities: unknown }
    expect(manifest.capabilities).toEqual({})
    for (const provider of [a, b]) expect(Object.keys(provider).sort()).toEqual(['codes', 'entry', 'id', 'name', 'type'])
    expect(scriptedModelSource()).not.toMatch(/fetch|XMLHttpRequest|WebSocket|orivon\.net/)
  })

  it('defines a standard the browser accepts, from its own .eth name and from no other', async () => {
    const result = validateModule(JSON.parse(new TextDecoder().decode(scriptedModelFiles()['standards/ask-0-1.json'])))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(Object.keys(result.module.functions).sort()).toEqual(['chat', 'describeModels', 'holds'])
    expect((await checkStandard(standard as never, { files: bundle, registry: standardsWith([]).view })).ok).toBe(true)
    expect(checkDeclaration(standard, context(ORIGIN))).toEqual([])
    expect(checkDeclaration(standard, context('https://other.eth')).map((refusal) => refusal.code)).toContain('foreign-definer')
  })

  it('plans each integration with no refusal, the providers as nodes that have the network and the asker with the model in its uses', async () => {
    const result = await buildInstallPlan(planDeps(manifestRead(integrations, ORIGIN)).deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    expect(result.plan.items.map((item) => item.refusals)).toEqual([[], [], [], []])
    for (const declaration of [a, b, asker]) expect(REACH_CLASS_BY_TYPE[declaration.type]).toBe('egress')
    const planned = result.plan.items.find((item) => item.declaration.id === 'asker')
    expect(planned?.uses.map((use) => use.code)).toEqual([MODEL_CODE])
  })
})

describe('the scripted model\'s engine', () => {
  it('lists two models, one that reads images and calls tools and one that only calls tools', () => {
    const models = engine().models() as Array<Json>
    expect(models.map((model) => model.id)).toEqual([...SCRIPTED_MODELS])
    expect(models.map((model) => [model.tools, model.images])).toEqual([[true, false], [true, true]])
  })

  it('reads an image with the small model in copy b only, so a request copy a refuses is one copy b answers', async () => {
    expect((engine('b').models() as Array<Json>).map((model) => [model.tools, model.images])).toEqual([[true, true], [true, true]])
    const request = { model: 'scripted-small', input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }] }
    expect(await respondOf(engine('a'), request)).toMatchObject({ items: [], error: 'invalid' })
    expect((await respondOf(engine('b'), request)).final?.stopReason).toBe('end')
  })

  it('passes the offline vectors LLM_0_1 asks of any provider, and the live ones that need a model behind it', async () => {
    const offline = await runConformance(llm, invokeOf(engine()))
    expect(offline).toMatchObject({ failed: [], ran: 7, passed: 7, answered: 0, skipped: 4 })
    const all = await runConformance(llm, invokeOf(engine()), { includeLive: true })
    expect(all).toMatchObject({ failed: [], ran: 11, passed: 11, skipped: 0 })
  })

  it('passes the exact items, final values and failures the scripts stand for, as vectors of the same kind', async () => {
    const final = (stopReason: string, inputTokens: number, outputTokens: number): Json => ({ stopReason, usage: { inputTokens, outputTokens } })
    const stream = (text: string, items: Json[], last: Json, extra: Json = {}): BehaviourVector =>
      ({ fn: 'respond', args: [ask(text, extra)], expect: { kind: 'stream', items, final: last } })
    const text = (value: string): Json => ({ type: 'text', text: value })
    const vectors: BehaviourVector[] = [
      stream('script:plain', [text('Hello'), text(', '), text('world')], final('end', tokens(12), tokens(12))),
      stream('script:tool', [{ type: 'reasoning', text: 'I should look that up.' }, { type: 'toolCall', id: 'call-1', name: 'get_time', arguments: '{}' }], final('tool', tokens(11), tokens(24)),
        { tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object"}' }] }),
      stream('script:tool', [{ type: 'reasoning', text: 'I should look that up.' }, { type: 'toolCall', id: 'call-1', name: 'lookup', arguments: '{}' }], final('tool', tokens(11), tokens(24)),
        { tools: [{ name: 'lookup', description: 'Looks it up.', parameters: '{"type":"object"}' }] }),
      stream('script:length', [text('It was a long'), text(' story that')], final('length', tokens(13), tokens(24))),
      stream('script:refused', [], final('refused', tokens(14), 1)),
      stream('script:usage', [text('One'), { type: 'usage', usage: { inputTokens: 5, outputTokens: 1 } }, text(' two'), { type: 'usage', usage: { inputTokens: 5, outputTokens: 2 } }], final('end', 5, 2)),
      stream('Anything else', [text('Hello'), text(', '), text('world')], final('end', tokens(13), tokens(12))),
      { fn: 'respond', args: [ask('script:fail-before')], expect: { kind: 'error', code: 'unavailable' } },
      { fn: 'respond', args: [ask('script:fail-after')], expect: { kind: 'error', code: 'unavailable' } },
      { fn: 'respond', args: [ask('hi', { model: 'scripted-small' })], expect: { kind: 'shape' } },
      { fn: 'respond', args: [ask('hi', { model: 'nobody' })], expect: { kind: 'error', code: 'unavailable' } }
    ]
    const exact: StandardModule = { ...llm, behaviour: { text: llm.behaviour.text, vectors } }
    expect(await runConformance(exact, invokeOf(engine()))).toMatchObject({ failed: [], ran: vectors.length, passed: vectors.length })
  })

  it('refuses a request that breaks the rules of the code as invalid, before anything is streamed', async () => {
    const model = engine()
    const bad: Array<[string, Json]> = [
      ['nothing to answer', { input: [] }],
      ['ends on the assistant', { input: [{ role: 'assistant', parts: [{ type: 'text', text: 'Hi' }] }] }],
      ['a text part with no text', { input: [{ role: 'user', parts: [{ type: 'text' }] }] }],
      ['a tool message with no call', { input: [{ role: 'tool', parts: [{ type: 'text', text: 'ok' }] }] }],
      ['an image from the assistant', { input: [{ role: 'assistant', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }, user('hi')] }],
      ['an image with no bytes', { input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png' }] }] }],
      ['a tool call with no arguments', { input: [{ role: 'assistant', parts: [{ type: 'toolCall', id: 'c', name: 'n' }] }, user('hi')] }],
      ['a tool named with spaces', ask('hi', { tools: [{ name: 'not a name', description: 'd', parameters: '{}' }] })],
      ['parameters that are no JSON', ask('hi', { tools: [{ name: 'n', description: 'd', parameters: 'x' }] })],
      ['parameters that are not an object', ask('hi', { tools: [{ name: 'n', description: 'd', parameters: '[]' }] })],
      ['an image for a model that reads none', { model: 'scripted-small', input: [{ role: 'user', parts: [{ type: 'image', mediaType: 'image/png', data: new Uint8Array(1) }] }] }]
    ]
    for (const [name, request] of bad) expect(await respondOf(model, request), name).toMatchObject({ items: [], error: 'invalid' })
    expect(model.nodeState().requests, 'a refused request is not recorded as one it answered').toEqual([])
  })

  it('reads an image and a whole conversation with a tool result, and records what it was asked', async () => {
    const model = engine('b')
    const conversation = {
      model: 'scripted-large',
      instructions: 'Be brief.',
      conversationId: 'c-9',
      tools: [{ name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object"}' }],
      input: [
        { role: 'user', parts: [{ type: 'text', text: 'Look at this.' }, { type: 'image', mediaType: 'image/png', data: new Uint8Array(4) }] },
        { role: 'assistant', parts: [{ type: 'toolCall', id: 'call-1', name: 'get_time', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'call-1', parts: [{ type: 'text', text: 'script:plain' }] }
      ]
    }
    expect((await respondOf(model, conversation)).final?.stopReason).toBe('end')
    expect(model.nodeState().requests).toEqual([{ model: 'scripted-large', messages: 3, last: 'script:plain', lastFull: 'script:plain', allText: 'Look at this.\n\nscript:plain', tools: ['get_time'], toolEnds: { get_time: 'Tells the time.' }, images: 1, instructions: 9, instructionsFull: 'Be brief.', conversationId: 'c-9' }])
  })

  it('answers from the scripts a spec queued, one per call, and then as it would have', async () => {
    const model = engine()
    expect(model.queueScripts([{ steps: [{ text: 'Only' }, { wait: 1 }, { toolCall: { id: 't', name: 'x', arguments: '{}' } }], stop: 'tool', usage: { inputTokens: 1, outputTokens: 1 } }, { steps: [], stop: 'refused' }])).toBe(2)
    expect(await respondOf(model, ask('script:plain'))).toEqual({ items: [{ type: 'text', text: 'Only' }, { type: 'toolCall', id: 't', name: 'x', arguments: '{}' }], final: { stopReason: 'tool', usage: { inputTokens: 1, outputTokens: 1 } } })
    expect((await respondOf(model, ask('script:plain'))).final?.stopReason).toBe('refused')
    expect((await respondOf(model, ask('script:plain'))).items).toHaveLength(3)
  })

  it('fails before its first item in refuse mode and after its first in drop mode, whatever the request says, until it serves again', async () => {
    const model = engine()
    model.setMode('refuse')
    expect(await respondOf(model, ask('script:plain'))).toEqual({ items: [], error: 'unavailable' })
    model.setMode('drop')
    expect(await respondOf(model, ask('script:plain'))).toEqual({ items: [{ type: 'text', text: 'Start' }], error: 'unavailable' })
    model.setMode('serve')
    expect((await respondOf(model, ask('script:plain'))).final?.stopReason).toBe('end')
  })

  it('stops when the browser withdraws the call, from a wait and between items, and says it did', async () => {
    const model = engine()
    const controller = new AbortController()
    const stream = model.respond({ signal: controller.signal }, ask('script:hang'))
    expect((await stream.next()).value).toEqual({ type: 'text', text: 'Starting' })
    const waiting = stream.next()
    controller.abort()
    expect(await waiting).toMatchObject({ done: true, value: { stopReason: 'cancelled' } })
    expect(model.nodeState()).toMatchObject({ started: ['respond'], left: ['respond'] })
  })

  it('names every script it has, so a spec can ask for each', async () => {
    expect(SCRIPT_NAMES).toEqual(['plain', 'tool', 'length', 'refused', 'usage', 'slow', 'hang', 'fail-before', 'fail-after'])
    for (const name of SCRIPT_NAMES.filter((candidate) => !['slow', 'hang'].includes(candidate))) {
      const result = await respondOf(engine(), ask(`script:${name}`))
      expect(result.final !== undefined || result.error !== undefined, name).toBe(true)
    }
  })
})
