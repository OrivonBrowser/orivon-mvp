import { describe, expect, it } from 'vitest'
import { INITIAL, reduce, shownMessages, usageLine, waiting } from '../panel-model.js'
import type { PanelEvent, PanelState } from '../panel-model.js'
import type { HostMessage } from '../protocol.js'
import type { StoredConversation } from '../bounds.js'

const conversation = (messages: StoredConversation['messages'] = [{ role: 'user', text: 'hi' }]): StoredConversation => ({ id: 'a', title: 'hi', createdAt: 1, updatedAt: 1, messages })
const host = (message: HostMessage): PanelEvent => ({ kind: 'host', message })
const run = (events: readonly PanelEvent[], from: PanelState = INITIAL): PanelState => events.reduce(reduce, from)

describe('what the built-in agent panel shows', () => {
  it('starts not connected, on a conversation that has not begun', () => {
    expect(INITIAL).toMatchObject({ connected: false, view: 'chat', current: null, busy: false })
  })

  it('is connected once the page says it is ready, and busy when an answer is already being written', () => {
    expect(run([host({ type: 'ready', busy: 'a' })])).toMatchObject({ connected: true, busy: true })
  })

  it('shows the message the person sent, then the answer as it is written, then the kept answer', () => {
    let state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(state.busy).toBe(true)
    expect(waiting(state)).toBe(true)
    state = run([host({ type: 'delta', id: 'a', text: 'He' }), host({ type: 'delta', id: 'a', text: 'llo' })], state)
    expect(waiting(state)).toBe(false)
    expect(shownMessages(state)).toEqual([
      { role: 'user', text: 'hi', live: false, cut: false },
      { role: 'assistant', text: 'Hello', live: true, cut: false }
    ])
    state = run([host({ type: 'conversation', conversation: conversation([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }]), streaming: '' }), host({ type: 'done', id: 'a', stopReason: 'end' })], state)
    expect(state).toMatchObject({ busy: false, streaming: null })
    expect(shownMessages(state).map((message) => message.live)).toEqual([false, false])
  })

  it('ignores the words of an answer that belongs to another conversation', () => {
    const state = run([host({ type: 'conversation', conversation: conversation(), streaming: '' }), host({ type: 'delta', id: 'other', text: 'x' })])
    expect(state.streaming).toBeNull()
  })

  it('picks an answer up in the middle when a conversation is opened while it is written', () => {
    const state = run([host({ type: 'conversation', conversation: conversation(), streaming: 'Par' }), host({ type: 'delta', id: 'a', text: 'tial' })])
    expect(shownMessages(state).at(-1)).toMatchObject({ text: 'Partial', live: true })
  })

  it('marks a stopped answer and lets the person send again', () => {
    const stopped = conversation([{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Par', cut: true }])
    const state = run([{ kind: 'sent' }, host({ type: 'conversation', conversation: stopped, streaming: '' }), host({ type: 'done', id: 'a', stopReason: 'cancelled' })])
    expect(state.busy).toBe(false)
    expect(shownMessages(state).at(-1)).toMatchObject({ cut: true })
  })

  it('shows why a request failed, until the person dismisses it or sends again', () => {
    let state = run([{ kind: 'sent' }, host({ type: 'failed', id: 'a', code: 'no-model', message: 'Not allowed.' })])
    expect(state).toMatchObject({ busy: false, error: 'Not allowed.' })
    state = reduce(state, { kind: 'dismiss' })
    expect(state.error).toBeNull()
    state = run([host({ type: 'failed', id: null, code: 'busy', message: 'again' }), { kind: 'sent' }])
    expect(state.error).toBeNull()
  })

  it('drops the conversation on show when the list no longer holds it', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(run([host({ type: 'list', conversations: [], usage: { conversations: 0, bytes: 0 } })], shown).current).toBeNull()
    expect(run([host({ type: 'list', conversations: [{ id: 'a', title: 'hi', updatedAt: 1, messages: 1 }], usage: { conversations: 1, bytes: 40 } })], shown).current).not.toBeNull()
  })

  it('starts a new conversation on New and switches between the list and the conversation', () => {
    const shown = run([host({ type: 'conversation', conversation: conversation(), streaming: '' })])
    expect(reduce(shown, { kind: 'new' })).toMatchObject({ current: null, view: 'chat' })
    expect(reduce(shown, { kind: 'show', view: 'list' }).view).toBe('list')
  })

  it('keeps the notice about deleted conversations until it is dismissed', () => {
    const state = run([host({ type: 'notice', text: '1 of the oldest conversations was deleted.' })])
    expect(state.notice).toContain('deleted')
    expect(reduce(state, { kind: 'dismiss' }).notice).toBeNull()
  })

  it('states how much is kept against the caps', () => {
    expect(usageLine(null)).toBe('')
    expect(usageLine({ conversations: 3, bytes: 2048 })).toBe('3 of 40 conversations, 2.0 KiB of 4 MiB')
  })
})
