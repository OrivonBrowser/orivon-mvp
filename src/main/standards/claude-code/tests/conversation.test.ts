import { describe, expect, it } from 'vitest'
import { COMMAND_FRAME, asPlainText, replayOf, signaturesOf, turnOf, userLine } from '../conversation.js'
import { assistant, picture, toolResult, user, withPictures } from './fixture-support.js'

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
    expect(replayOf([user('/config')])).toBe('/config')
    expect(contentOf(userLine(replayOf([user('/config')])))).toBe('User: /config')
  })

  it('frames the continued turns as it frames the first', () => {
    const input = [user('hi'), assistant({ type: 'text', text: 'hello' }), user('/config')]
    expect(turnOf(input, 2)).toBe('/config')
    expect(contentOf(userLine(turnOf(input, 2)))).toBe('User: /config')
    expect(contentOf(userLine(turnOf([user('hi'), assistant({ type: 'text', text: 'x' }), user('  /help'), user('more')], 2)))).toBe('User:   /help\n\nmore')
  })

  it('begins a replay of a longer conversation with words of its own, whatever the last turn says', () => {
    const replay = replayOf([user('hi'), assistant({ type: 'text', text: 'hello' }), user('/config')])
    expect(replay).toMatch(/^This conversation is already under way\./)
    expect(replayOf([user('/config'), assistant({ type: 'toolCall', id: 'c1', name: 'get_time', arguments: '{}' }), toolResult('c1', '/help')])).toMatch(/^This conversation/)
  })
})

type Block = { type: 'text', text: string } | { type: 'image', source: { type: string, media_type: string, data: string } }
const blocksOf = (line: string): Block[] => (JSON.parse(line) as { message: { content: Block[] } }).message.content
const base64 = (length: number): string => Buffer.from(picture(length).data ?? new Uint8Array()).toString('base64')

describe('a turn that holds pictures', () => {
  it('is written as content blocks, a picture as a base64 image block and the text before it as a text block, in the order the parts were written', () => {
    const turn = turnOf([user('look'), withPictures(user('and this'), picture(5), picture(3, 'image/jpeg'))], 1)
    expect(blocksOf(userLine(turn))).toEqual([
      { type: 'text', text: 'and this' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64(5) } },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: base64(3) } }
    ])
    const between = turnOf([{ role: 'user', parts: [{ type: 'text', text: 'a' }, picture(2), { type: 'text', text: 'b' }] }, user('c')], 0)
    expect(blocksOf(userLine(between)).map((block) => block.type === 'text' ? block.text : 'picture')).toEqual(['a', 'picture', 'b\n\nc'])
  })

  it('has no empty text block, which the service refuses, and keeps a turn of pictures alone', () => {
    const blocks = blocksOf(userLine(turnOf([{ role: 'user', parts: [{ type: 'text', text: '' }, picture(4)] }, { role: 'user', parts: [{ type: 'text', text: '' }] }], 0)))
    expect(blocks.map((block) => block.type)).toEqual(['image'])
  })

  it('frames a text block that begins with a slash whatever its place in the turn, as a turn of text alone is framed', () => {
    const line = userLine(turnOf([{ role: 'user', parts: [picture(1), { type: 'text', text: ' /config x=y' }] }], 0))
    expect(blocksOf(line).filter((block) => block.type === 'text')).toEqual([{ type: 'text', text: 'User:  /config x=y' }])
  })

  it('stays text alone, as before, when no message of it holds a picture', () => {
    expect(turnOf([user('a'), user('b')], 0)).toBe('a\n\nb')
  })
})

describe('the signature of a message', () => {
  it('tells two messages of the same words apart when their pictures differ, and the same picture, even in another buffer, alike', () => {
    const [plain, same, other, longer] = signaturesOf([user('x'), withPictures(user('x'), picture(8)), withPictures(user('x'), picture(8, 'image/jpeg')), withPictures(user('x'), picture(9))])
    const [again] = signaturesOf([withPictures(user('x'), { ...picture(8), data: new Uint8Array([...picture(8).data ?? []]) })])
    expect(new Set([plain, same, other, longer]).size).toBe(4)
    expect(again).toBe(same)
    expect(signaturesOf([toolResult('c1', 'ok'), withPictures(toolResult('c1', 'ok'), picture(2))]).every((signature) => signature.startsWith('tool:'))).toBe(true)
  })
})

describe('a conversation started again from a transcript', () => {
  const call = assistant({ type: 'toolCall', id: 'c1', name: 'shot', arguments: '{}' })

  it('names each picture of an earlier message in words and leaves it out, so the program is never told of one it does not have', () => {
    const replay = replayOf([withPictures(user('first'), picture(2048)), call, withPictures(toolResult('c1', 'page'), picture(10), picture(20, 'image/jpeg')), assistant({ type: 'text', text: 'seen' }), user('next')])
    expect(typeof replay).toBe('string')
    const text = replay as string
    expect(text).toContain('User: first [a picture (image/png, 2 KiB) was here and is not carried into this restarted conversation]')
    expect(text).toContain('Result of the tool call c1: page [a picture (image/png, 10 bytes) was here and is not carried into this restarted conversation] [a picture (image/jpeg, 20 bytes) was here and is not carried into this restarted conversation]')
    expect(text.endsWith('---\n\nnext')).toBe(true)
  })

  it('carries the pictures of the last message as pictures, a user\'s after what it asks and a tool\'s after the transcript, which says they are attached', () => {
    const asked = replayOf([user('hi'), assistant({ type: 'text', text: 'hello' }), withPictures(user('what is this'), picture(6))])
    expect(blocksOf(userLine(asked)).map((block) => block.type)).toEqual(['text', 'image'])
    const result = replayOf([user('hi'), call, withPictures(toolResult('c1', 'page'), picture(7))])
    const blocks = blocksOf(userLine(result))
    expect(blocks.map((block) => block.type)).toEqual(['text', 'image'])
    expect(blocks[0]).toMatchObject({ text: expect.stringContaining('Result of the tool call c1: page [a picture (image/png) is attached below]') })
    expect(blocks[1]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: base64(7) } })
  })

  it('is one turn of its own words and pictures when the conversation is a single user message', () => {
    expect(blocksOf(userLine(replayOf([withPictures(user('look'), picture(3))]))).map((block) => block.type)).toEqual(['text', 'image'])
  })
})
