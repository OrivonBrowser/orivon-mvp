import { describe, expect, it } from 'vitest'
import { cleanLine } from '../../../shell/confirm-sheet/confirm-spec.js'
import { cleanFacts, isFromDecoderHost, isToDecoderHost } from '../protocol.js'

describe('cleanFacts', () => {
  it('splits at every line break, drops blank lines and trims', () => {
    expect(cleanFacts(' a \r\n\n b\u2028c\u0085 d ')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('spells a character that draws as nothing inside a sentence, so the sheet draws the line the host counted', () => {
    const raw = 'send 5\u200e USDC to the address below'
    expect(cleanFacts(raw)).toEqual(['send 5\\u{200e} USDC to the address below'])
    expect(cleanFacts(raw)).toEqual([cleanLine(raw, 200)])
  })

  it('spells control, format, bidirectional and blank-drawing characters and never deletes one', () => {
    expect(cleanFacts('pay\u202e 5\u0000 \u200bUSDC\u2066')).toEqual(['pay\\u{202e} 5\\u{0} \\u{200b}USDC\\u{2066}'])
    for (const [character, spelling] of [['\u2800', '\\u{2800}'], ['\u3164', '\\u{3164}'], ['\u200e', '\\u{200e}'], ['\u202e', '\\u{202e}']] as const) {
      expect(cleanFacts(`a${character}b`), spelling).toEqual([`a${spelling}b`])
    }
  })

  it('draws a tab as a space and keeps a leading or trailing hidden character, spelled', () => {
    expect(cleanFacts('to\tbob')).toEqual(['to bob'])
    expect(cleanFacts('\ufeffpay 5\u2800')).toEqual(['\\u{feff}pay 5\\u{2800}'])
  })

  it('cuts a line by what is drawn, on a whole spelling, with the mark counted in the 200, at the length the sheet draws it', () => {
    const [line] = cleanFacts(`pay ${'\u200e'.repeat(60)} now`)
    expect(line).toBe(`pay ${'\\u{200e}'.repeat(24)}...`)
    expect(Array.from(line as string)).toHaveLength(199)
    expect(cleanLine(line, 200)).toBe(line)
    expect(cleanFacts(`${'a'.repeat(199)}\u2800`)).toEqual([`${'a'.repeat(197)}...`])
  })

  it('ends every line it cuts in a mark, with no space before it, and a cut line is one the host would write again', () => {
    const [line] = cleanFacts(`${'x'.repeat(196)} tail words`)
    expect(line).toBe(`${'x'.repeat(196)}...`)
    expect(cleanFacts(line as string)).toEqual([line])
  })

  it('shrinks a run of white space before it counts, so padding cannot push a clause off the line', () => {
    const raw = `Send 1 ETH${' '.repeat(195)}to 0xEVIL`
    expect(cleanFacts(raw)).toEqual(['Send 1 ETH to 0xEVIL'])
    expect(cleanFacts(raw)).toEqual([cleanLine(raw, 200)])
    expect(cleanFacts('a \t\u00a0 b\u3000c')).toEqual(['a b c'])
    expect(cleanFacts(`Send 1 ETH${'\t'.repeat(195)}to 0xEVIL`)).toEqual(['Send 1 ETH to 0xEVIL'])
  })

  it('keeps 8 lines of 200 characters and never splits a surrogate pair', () => {
    const lines = cleanFacts(Array.from({ length: 10 }, () => '\u{1F600}'.repeat(250)).join('\n'))
    expect(lines).toHaveLength(8)
    expect(lines[0]).toBe(`${'\u{1F600}'.repeat(197)}...`)
    expect(Array.from(lines[0] as string)).toHaveLength(200)
  })

  it('ends the last line kept in the mark when a later line was left out, so lines of hidden characters cannot push a line away unmarked', () => {
    const padded = `Sign in to example.app\nMessage: hi${'\n\u200b'.repeat(6)}\nAlso approves: unlimited USDC to 0xEVIL`
    const lines = cleanFacts(padded)
    expect(lines).toHaveLength(8)
    expect(lines.slice(0, 7)).toEqual(['Sign in to example.app', 'Message: hi', ...Array.from({ length: 5 }, () => '\\u{200b}')])
    expect(lines[7]).toBe('\\u{200b}...')
    expect(lines.map((line) => cleanLine(line, 200))).toEqual(lines)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines })).toBe(true)
  })

  it('marks the eighth line only when something was left out, and keeps the mark inside 200 characters and outside a spelling', () => {
    const eight = Array.from({ length: 8 }, (_, index) => `line ${index + 1}`)
    expect(cleanFacts(eight.join('\n'))).toEqual(eight)
    expect(cleanFacts(`${eight.join('\n')}\n \n\t\n`)).toEqual(eight)
    expect(cleanFacts(`${eight.join('\n')}\nnine`)).toEqual([...eight.slice(0, 7), 'line 8...'])

    const long = [...eight.slice(0, 7), 'x'.repeat(199)]
    expect(cleanFacts(`${long.join('\n')}\nnine`)[7]).toBe(`${'x'.repeat(197)}...`)
    const spelled = [...eight.slice(0, 7), `${'a'.repeat(190)}\u200e`]
    expect(cleanFacts(spelled.join('\n'))[7]).toBe(`${'a'.repeat(190)}\\u{200e}`)
    expect(cleanFacts(`${spelled.join('\n')}\nnine`)[7]).toBe(`${'a'.repeat(190)}...`)

    const alreadyCut = [...eight.slice(0, 7), 'y'.repeat(300)]
    expect(cleanFacts(`${alreadyCut.join('\n')}\nnine`)[7]).toBe(`${'y'.repeat(197)}...`)
  })

  it('answers nothing for text with no character at all, and shows a line made only of hidden ones as what it is', () => {
    expect(cleanFacts(' \n \r\n')).toEqual([])
    expect(cleanFacts('\u0000\u200e \n')).toEqual(['\\u{0}\\u{200e}'])
  })
})

describe('message checks', () => {
  it('accepts a decode request and refuses malformed ones', () => {
    const good = { type: 'decode', id: 1, module: new Uint8Array(4), export: 'decode', payload: new Uint8Array(2) }
    expect(isToDecoderHost(good)).toBe(true)
    expect(isToDecoderHost({ ...good, export: '../x' })).toBe(false)
    expect(isToDecoderHost({ ...good, payload: [1, 2] })).toBe(false)
    expect(isToDecoderHost({ ...good, id: -1 })).toBe(false)
    expect(isToDecoderHost({ ...good, payload: new Uint8Array(262_145) })).toBe(false)
    expect(isToDecoderHost(null)).toBe(false)
  })

  it('accepts the host\'s answers and refuses a malformed one', () => {
    expect(isFromDecoderHost({ type: 'ready' })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['pay\u202e 5'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['pay\u2800 5', 'pay\u3164 5', 'to\tbob'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['pay\\u{202e} 5', 'pay\\u{2800} 5', 'pay\\u{3164} 5'] })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [' a'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a  b'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [`${'a'.repeat(197)}...`] })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a\nb'] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [''] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a'] })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: false, reason: 'timeout' })).toBe(true)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: false, reason: 'because' })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: new Array(9).fill('a') })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: ['a'.repeat(201)] })).toBe(false)
    expect(isFromDecoderHost({ type: 'result', id: 1, ok: true, lines: [...new Array(7).fill('a'), 'last...'] })).toBe(true)
  })
})
