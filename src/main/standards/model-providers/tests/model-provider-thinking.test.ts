// Whose conversation a provider keeps signed thinking for: the provider hands the library the turns of a conversation only under the key it makes of the
// caller the router names and the id the caller wrote, so what one caller's call kept no other caller's call finds. The library is the test's own.
import { describe, expect, it } from 'vitest'
import { finishedTurn } from '../replay-turns.js'
import type { FinishedTurn } from '../replay-turns.js'
import type { PiCall } from '../pi-bridge.js'
import { createThinkingStore } from '../thinking-store.js'
import type { ThinkingStore } from '../thinking-store.js'
import { ASK, build, context, fakeRunner, message, read } from './provider-support.js'
import type { PiEvent } from '../stream-mapping.js'

const KEPT = finishedTurn([{ type: 'thinking', thinking: 'Weighing.', thinkingSignature: 'signature' }, { type: 'text', text: 'Hello.' }]) as FinishedTurn
const SECOND = finishedTurn([{ type: 'thinking', thinking: 'Again.', thinkingSignature: 'signature-2' }, { type: 'text', text: 'Hello again.' }]) as FinishedTurn

/** The turns each call of the provider was handed, in order. */
function watching () {
  const runner = fakeRunner()
  const scopes: Array<PiCall['turns']> = []
  const script = runner.script
  runner.script = (call) => { scopes.push(call.turns); return script(call) }
  return { runner, scopes }
}

async function asking (over: { thinking?: ThinkingStore, caller?: () => string, unnamed?: true } = {}) {
  const seen = watching()
  const built = await build({ runner: seen.runner, ...over })
  const respond = async (request: object = {}) => await read(await built.provider.call('LLM_0_1', 'respond', [{ ...ASK, conversationId: 'conversation-1', ...request }], context()))
  return { ...seen, ...built, respond }
}

describe('whose turns a call is handed', () => {
  it('are its own conversation\'s: a turn one call kept is found by the next call of the same caller, the same conversation and the same model', async () => {
    const store = createThinkingStore()
    const { respond, scopes } = await asking({ thinking: store })
    await respond()
    scopes[0]?.keep(KEPT)
    await respond()
    expect(scopes[1]?.find(KEPT.hash)).toEqual(KEPT.content)
  })

  it('are none of another caller that wrote the same conversation id', async () => {
    const store = createThinkingStore()
    let who = 'https://bisq.eth'
    const { respond, scopes } = await asking({ thinking: store, caller: () => who })
    await respond()
    scopes[0]?.keep(KEPT)
    who = 'https://other.eth'
    await respond()
    expect(scopes[1]?.find(KEPT.hash)).toBeUndefined()
    who = 'https://bisq.eth'
    await respond()
    expect(scopes[2]?.find(KEPT.hash), 'the first caller still has its own').toBeDefined()
  })

  it('are none of another conversation of the same caller, nor of another model', async () => {
    const store = createThinkingStore()
    const { respond, scopes } = await asking({ thinking: store })
    await respond({ model: 'large' })
    scopes[0]?.keep(KEPT)
    await respond({ model: 'large', conversationId: 'conversation-2' })
    await respond({ model: 'small' })
    expect(scopes[1]?.find(KEPT.hash)).toBeUndefined()
    expect(scopes[2]?.find(KEPT.hash)).toBeUndefined()
  })

  it('are none when the connection\'s key is not the one they were kept under', async () => {
    const store = createThinkingStore()
    const { respond, scopes, vault, runner } = await asking({ thinking: store })
    await respond()
    scopes[0]?.keep(KEPT)
    await vault.put('model-0123456789ab', 'sk-another-key-0123456789')
    await respond()
    expect(scopes[1]?.find(KEPT.hash)).toBeUndefined()
    expect(runner.calls.at(-1)?.apiKey).toBe('sk-another-key-0123456789')
  })

  it('are none when there is no store, no conversation id, or no caller the router names', async () => {
    const withStore = createThinkingStore()
    const none = await asking()
    await none.respond()
    expect(none.scopes).toEqual([undefined])

    const noId = await asking({ thinking: withStore })
    await noId.respond({ conversationId: undefined })
    expect(noId.scopes).toEqual([undefined])

    const unnamed = await asking({ thinking: withStore, unnamed: true })
    await unnamed.respond()
    expect(unnamed.scopes).toEqual([undefined])
    expect(withStore.held().turns).toBe(0)
  })

  it('are asked of under the key the service is given in place of the id, never the id the caller wrote', async () => {
    const { respond, runner } = await asking({ thinking: createThinkingStore() })
    await respond()
    expect(runner.calls[0]?.request.conversationId).toBeDefined()
    expect(runner.calls[0]?.request.conversationId).not.toBe('conversation-1')
  })
})

describe('what the record of a call says of the thinking it gave back', () => {
  it('holds the number of turns the call was given back beside how it ended, a failed call included, and nothing for a call that gave none', async () => {
    const store = createThinkingStore()
    const { respond, scopes, runner, ledger } = await asking({ thinking: store })
    await respond()
    scopes[0]?.keep(KEPT)
    scopes[0]?.keep(SECOND)
    const asks = async (events: readonly PiEvent[]): Promise<void> => {
      runner.script = (call) => (async function * () {
        call.turns?.find(KEPT.hash)
        call.turns?.find(SECOND.hash)
        call.turns?.find('a turn that is not kept')
        yield * events
      })()
      await respond()
    }
    await asks([{ type: 'start' }, { type: 'done', reason: 'stop', message: message('stop') }])
    await asks([{ type: 'error', reason: 'error', error: message('error', 'the service did not answer') }])
    const [first, answered, failed] = ledger.entries()
    expect(first).not.toHaveProperty('thinkingGiven')
    expect(answered).toMatchObject({ outcome: 'end', thinkingGiven: 2 })
    expect(failed?.outcome).not.toBe('end')
    expect(failed).toMatchObject({ thinkingGiven: 2 })
  })

  it('holds nothing for a call that found no turn, and never a text, a signature, a hash or the key of a conversation', async () => {
    const { respond, scopes, ledger } = await asking({ thinking: createThinkingStore() })
    await respond()
    expect(scopes[0]?.find(KEPT.hash)).toBeUndefined()
    expect(ledger.entries()).toHaveLength(1)
    expect(ledger.entries()[0]).not.toHaveProperty('thinkingGiven')
    expect(JSON.stringify(ledger.entries())).not.toMatch(/Weighing|signature|conversation-1/)
  })
})
