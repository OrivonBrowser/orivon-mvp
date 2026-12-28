// The store of signed thinking: what finds a turn, what bounds the store, and what clears it. The clock and the secret are the test's own.
import { describe, expect, it } from 'vitest'
import type { FinishedTurn } from '../replay-turns.js'
import { IDLE_MS, MAX_BYTES, MAX_CONVERSATIONS, MAX_TURNS, MAX_TURN_BYTES, createThinkingStore } from '../thinking-store.js'
import type { TurnKey } from '../thinking-store.js'

const KEY: TurnKey = { connection: 'model-0123456789ab', model: 'claude-sonnet-5-5', conversation: 'conversation-a', key: 'sk-store-key-0123456789' }
const turn = (hash: string, bytes = 100): FinishedTurn => ({ hash, bytes, content: [{ type: 'thinking', thinking: `thought ${hash}`, thinkingSignature: `signature ${hash}` }, { type: 'text', text: hash }] })

function rig () {
  let at = 1_000_000
  const store = createThinkingStore(() => at, new Uint8Array(32).fill(7))
  return { store, later: (ms: number) => { at += ms } }
}

describe('finding a turn', () => {
  it('gives back the blocks kept under the hash, and nothing for another hash', async () => {
    const { store } = rig()
    const scope = await store.scope(KEY)
    scope.keep(turn('one'))
    expect(scope.find('one')).toEqual(turn('one').content)
    expect(scope.find('two')).toBeUndefined()
  })

  it.each([
    ['connection', { connection: 'model-ba9876543210' }],
    ['model', { model: 'claude-opus-5-5' }],
    ['conversation', { conversation: 'conversation-b' }]
  ] as const)('finds nothing under another %s', async (_name, other) => {
    const { store } = rig()
    ;(await store.scope(KEY)).keep(turn('one'))
    expect((await store.scope({ ...KEY, ...other })).find('one')).toBeUndefined()
    expect((await store.scope(KEY)).find('one'), 'what was kept is still there').toBeDefined()
  })

  it('keeps a turn kept twice once, and counts it once', async () => {
    const { store } = rig()
    const scope = await store.scope(KEY)
    scope.keep(turn('one', 100))
    scope.keep(turn('one', 150))
    expect(store.held()).toEqual({ conversations: 1, turns: 1, bytes: 150 })
  })
})

describe('what it says it holds', () => {
  it('counts what is kept for one connection apart from the rest, and all of it without a connection', async () => {
    const { store } = rig()
    const other = { ...KEY, connection: 'model-ba9876543210' }
    ;(await store.scope(KEY)).keep(turn('one', 100))
    ;(await store.scope(KEY)).keep(turn('two', 30))
    ;(await store.scope({ ...KEY, conversation: 'second' })).keep(turn('three', 20))
    ;(await store.scope(other)).keep(turn('four', 7))
    expect(store.held(KEY.connection)).toEqual({ conversations: 2, turns: 3, bytes: 150 })
    expect(store.held(other.connection)).toEqual({ conversations: 1, turns: 1, bytes: 7 })
    expect(store.held('model-ffffffffffff')).toEqual({ conversations: 0, turns: 0, bytes: 0 })
    expect(store.held()).toEqual({ conversations: 3, turns: 4, bytes: 157 })
  })
})

describe('what bounds the store', () => {
  it('keeps the newest turns of a conversation and drops the oldest first', async () => {
    const { store } = rig()
    const scope = await store.scope(KEY)
    for (let index = 0; index < MAX_TURNS + 5; index += 1) scope.keep(turn(`turn-${String(index)}`))
    expect(store.held().turns).toBe(MAX_TURNS)
    expect(scope.find('turn-0')).toBeUndefined()
    expect(scope.find('turn-4')).toBeUndefined()
    expect(scope.find('turn-5')).toBeDefined()
    expect(scope.find(`turn-${String(MAX_TURNS + 4)}`)).toBeDefined()
  })

  it('refuses a turn that weighs more than a turn may', async () => {
    const { store } = rig()
    const scope = await store.scope(KEY)
    scope.keep(turn('big', MAX_TURN_BYTES + 1))
    expect(store.held()).toEqual({ conversations: 0, turns: 0, bytes: 0 })
    scope.keep(turn('fits', MAX_TURN_BYTES))
    expect(scope.find('fits')).toBeDefined()
  })

  it('drops the conversation least recently used when the bytes pass their bound, never the one being written', async () => {
    const { store } = rig()
    // Four conversations of a quarter of the bound each fill it exactly; the next turn passes it.
    const quarter = MAX_BYTES / 4 / MAX_TURN_BYTES
    const fill = async (name: string, turns: number): Promise<void> => { for (let index = 0; index < turns; index += 1) (await store.scope({ ...KEY, conversation: name })).keep(turn(`${name}-${String(index)}`, MAX_TURN_BYTES)) }
    for (const name of ['a', 'b', 'c']) await fill(name, quarter)
    // `a` is used, so `b` is now the least recently used.
    expect((await store.scope({ ...KEY, conversation: 'a' })).find('a-0')).toBeDefined()
    await fill('d', quarter)
    expect(store.held().bytes).toBe(MAX_BYTES)
    expect(store.held().conversations, 'nothing went while the bytes were at their bound').toBe(4)
    ;(await store.scope({ ...KEY, conversation: 'd' })).keep(turn('d-last', MAX_TURN_BYTES))
    expect(store.held().bytes).toBeLessThanOrEqual(MAX_BYTES)
    expect((await store.scope({ ...KEY, conversation: 'b' })).find('b-0'), 'the least recently used went whole').toBeUndefined()
    expect((await store.scope({ ...KEY, conversation: 'c' })).find('c-0')).toBeDefined()
    expect((await store.scope({ ...KEY, conversation: 'a' })).find('a-0')).toBeDefined()
    expect((await store.scope({ ...KEY, conversation: 'd' })).find('d-last'), 'the one being written stays').toBeDefined()
  })

  it('drops the oldest turns of a conversation that alone passes the bytes', async () => {
    const { store } = rig()
    const scope = await store.scope(KEY)
    const count = Math.floor(MAX_BYTES / MAX_TURN_BYTES) + 3
    for (let index = 0; index < count; index += 1) scope.keep(turn(`turn-${String(index)}`, MAX_TURN_BYTES))
    expect(store.held().bytes).toBeLessThanOrEqual(MAX_BYTES)
    expect(scope.find('turn-0')).toBeUndefined()
    expect(scope.find(`turn-${String(count - 1)}`)).toBeDefined()
  })

  it('keeps no more conversations than the bound, the least recently used going first', async () => {
    const { store } = rig()
    for (let index = 0; index < MAX_CONVERSATIONS + 3; index += 1) (await store.scope({ ...KEY, conversation: `c-${String(index)}` })).keep(turn('t', 10))
    expect(store.held().conversations).toBe(MAX_CONVERSATIONS)
    expect((await store.scope({ ...KEY, conversation: 'c-0' })).find('t')).toBeUndefined()
    expect((await store.scope({ ...KEY, conversation: `c-${String(MAX_CONVERSATIONS + 2)}` })).find('t')).toBeDefined()
  })

  it('forgets a conversation not used for an hour, and counts a find as a use', async () => {
    const { store, later } = rig()
    ;(await store.scope(KEY)).keep(turn('one'))
    ;(await store.scope({ ...KEY, conversation: 'other' })).keep(turn('two'))
    later(IDLE_MS - 1)
    expect((await store.scope(KEY)).find('one'), 'used just before it would have expired').toBeDefined()
    later(IDLE_MS - 1)
    expect((await store.scope(KEY)).find('one'), 'the use kept it').toBeDefined()
    expect((await store.scope({ ...KEY, conversation: 'other' })).find('two'), 'nothing used it').toBeUndefined()
    expect(store.held().conversations).toBe(1)
    later(IDLE_MS + 1)
    expect((await store.scope(KEY)).find('one')).toBeUndefined()
    expect(store.held()).toEqual({ conversations: 0, turns: 0, bytes: 0 })
  })

  it('counts a keep as a use', async () => {
    const { store, later } = rig()
    ;(await store.scope(KEY)).keep(turn('one'))
    later(IDLE_MS - 1)
    ;(await store.scope(KEY)).keep(turn('two'))
    later(IDLE_MS - 1)
    expect((await store.scope(KEY)).find('one')).toBeDefined()
  })
})

describe('what clears it', () => {
  it('forgets all of a connection and nothing of another', async () => {
    const { store } = rig()
    const other = { ...KEY, connection: 'model-ba9876543210' }
    ;(await store.scope(KEY)).keep(turn('one'))
    ;(await store.scope({ ...KEY, conversation: 'second' })).keep(turn('two'))
    ;(await store.scope(other)).keep(turn('three'))
    store.forget(KEY.connection)
    expect((await store.scope(KEY)).find('one')).toBeUndefined()
    expect((await store.scope({ ...KEY, conversation: 'second' })).find('two')).toBeUndefined()
    expect((await store.scope(other)).find('three')).toBeDefined()
    expect(store.held()).toEqual({ conversations: 1, turns: 1, bytes: 100 })
  })

  it('forgets what a connection kept when it is asked with another key, and keeps what the new key makes', async () => {
    const { store } = rig()
    ;(await store.scope(KEY)).keep(turn('one'))
    const renewed = await store.scope({ ...KEY, key: 'sk-store-another-key-9876543210' })
    expect(renewed.find('one'), 'the turn was signed for a call made with the old key').toBeUndefined()
    renewed.keep(turn('two'))
    expect((await store.scope({ ...KEY, key: 'sk-store-another-key-9876543210' })).find('two')).toBeDefined()
    expect((await store.scope(KEY)).find('two'), 'asked with the old key again, the new key\'s turns are gone as well').toBeUndefined()
  })

  it('does not forget another connection\'s turns when one connection\'s key changes', async () => {
    const { store } = rig()
    const other = { ...KEY, connection: 'model-ba9876543210' }
    ;(await store.scope(other)).keep(turn('three'))
    ;(await store.scope(KEY)).keep(turn('one'))
    ;(await store.scope({ ...KEY, key: 'sk-store-another-key-9876543210' }))
    expect((await store.scope(other)).find('three')).toBeDefined()
  })
})
