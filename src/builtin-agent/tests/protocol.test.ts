import { describe, expect, it } from 'vitest'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { parseHostMessage, parsePanelMessage } from '../protocol.js'

describe('what the two pages of the built-in agent say to each other', () => {
  it('reads each message the panel can send', () => {
    expect(parsePanelMessage({ type: 'hello' })).toEqual({ type: 'hello' })
    expect(parsePanelMessage({ type: 'stop' })).toEqual({ type: 'stop' })
    expect(parsePanelMessage({ type: 'open', id: 'a' })).toEqual({ type: 'open', id: 'a' })
    expect(parsePanelMessage({ type: 'remove', id: 'a' })).toEqual({ type: 'remove', id: 'a' })
    expect(parsePanelMessage({ type: 'send', id: null, text: 'hi' })).toEqual({ type: 'send', id: null, text: 'hi' })
  })

  it('refuses a send with no words, too many words, or an id that is not one', () => {
    expect(parsePanelMessage({ type: 'send', id: null, text: '   ' })).toBeNull()
    expect(parsePanelMessage({ type: 'send', id: null, text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) })).toBeNull()
    expect(parsePanelMessage({ type: 'send', id: 7, text: 'hi' })).toBeNull()
    expect(parsePanelMessage({ type: 'open' })).toBeNull()
  })

  it('refuses anything else a page posts', () => {
    for (const odd of [null, 'hello', 4, [], { type: 'launch' }, { type: 7 }]) {
      expect(parsePanelMessage(odd)).toBeNull()
      expect(parseHostMessage(odd)).toBeNull()
    }
  })

  it('reads the messages of the hidden page and refuses a list or a failure of the wrong shape', () => {
    expect(parseHostMessage({ type: 'up' })).toEqual({ type: 'up' })
    expect(parseHostMessage({ type: 'delta', id: 'a', text: 'x' })).toEqual({ type: 'delta', id: 'a', text: 'x' })
    expect(parseHostMessage({ type: 'list', conversations: [{ id: 'a', title: 't', updatedAt: 1, messages: 2 }], usage: { conversations: 1, bytes: 10 } })).not.toBeNull()
    expect(parseHostMessage({ type: 'list', conversations: [{ id: 'a' }], usage: { conversations: 1, bytes: 10 } })).toBeNull()
    expect(parseHostMessage({ type: 'failed', id: null, code: 'no-model', message: 'm' })).toEqual({ type: 'failed', id: null, code: 'no-model', message: 'm' })
    expect(parseHostMessage({ type: 'failed', id: null, code: 'other', message: 'm' })).toBeNull()
  })
})
