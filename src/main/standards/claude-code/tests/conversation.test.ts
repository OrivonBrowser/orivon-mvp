import { describe, expect, it } from 'vitest'
import { COMMAND_FRAME, asPlainText, replayText, turnText, userLine } from '../conversation.js'
import { assistant, toolResult, user } from './fixture-support.js'

const contentOf = (line: string): string => (JSON.parse(line) as { message: { content: string } }).message.content

describe('asPlainText', () => {
  it('frames a turn whose first character, past white space and invisible characters, is a slash, so the program reads it as words', () => {
    for (const text of ['/config', '  /help', '\n\t/model x=y', '/', '\u00a0/usage', '\u200b/config', '\ufeff/config', '\u2028 /init', '\u0000/compact', ' \u200b \ufeff /goal']) {
      expect(asPlainText(text), JSON.stringify(text)).toBe(`${COMMAND_FRAME}${text}`)
    }
  })

  it('leaves every other turn exactly as it came', () => {
    for (const text of ['hello', '', ' ', 'a /config', 'a/b', '\\/config', 'see /help', '.', '#/x']) {
      expect(asPlainText(text), JSON.stringify(text)).toBe(text)
    }
  })

  it('begins with a letter, so the framed turn is never read as a command', () => {
    expect(COMMAND_FRAME).toMatch(/^[A-Za-z]/)
    expect(asPlainText('/config')).not.toMatch(/^[\s\p{Cf}\p{Cc}]*\//u)
  })
})

describe('userLine', () => {
  it('writes a turn that begins with a slash framed, whatever called it', () => {
    expect(contentOf(userLine('/config permissionMode=acceptEdits'))).toBe('User: /config permissionMode=acceptEdits')
    expect(contentOf(userLine('  /help'))).toBe('User:   /help')
  })

  it('writes any other turn as it is, on one line of stream-json', () => {
    const line = userLine('hello\nthere')
    expect(line.endsWith('\n')).toBe(true)
    expect(line.slice(0, -1)).not.toContain('\n')
    expect(JSON.parse(line)).toEqual({ type: 'user', message: { role: 'user', content: 'hello\nthere' } })
  })
})

describe('the turn a conversation is given as', () => {
  it('is a slash command in its text when the conversation is one message, until it is written to the program', () => {
    expect(replayText([user('/config')])).toBe('/config')
    expect(contentOf(userLine(replayText([user('/config')])))).toBe('User: /config')
  })

  it('frames the continued turns as it frames the first', () => {
    const input = [user('hi'), assistant({ type: 'text', text: 'hello' }), user('/config')]
    expect(turnText(input, 2)).toBe('/config')
    expect(contentOf(userLine(turnText(input, 2)))).toBe('User: /config')
    expect(contentOf(userLine(turnText([user('hi'), assistant({ type: 'text', text: 'x' }), user('  /help'), user('more')], 2)))).toBe('User:   /help\n\nmore')
  })

  it('begins a replay of a longer conversation with words of its own, whatever the last turn says', () => {
    const replay = replayText([user('hi'), assistant({ type: 'text', text: 'hello' }), user('/config')])
    expect(replay.startsWith('This conversation is already under way.')).toBe(true)
    expect(replayText([user('/config'), assistant({ type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{}' }), toolResult('c1', '/help')]).startsWith('This conversation')).toBe(true)
  })
})
