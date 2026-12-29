import { describe, expect, it } from 'vitest'
import { providerNameShown, QUALIFIER } from '../../../../trust/provider-name.js'
import { MAX_PARAM_ROWS } from '../../../../../test/support/recorded-coin-pins.js'
import { cleanConfirmSpec, cleanLine, cleanPanelName, MAX_EXPLAINED_ITEMS, MAX_EXPLAINED_PARAMS, MAX_ROW_VALUE, MAX_ROWS, needsTwoPresses, viewOf, type ConfirmExplained, type ConfirmSpec } from '../confirm-spec.js'
import { MAX_EARLIER_LENGTH } from '../payment-body.js'
import { MAX_SERIES_STEPS, MAX_STEP_CHECKS } from '../series-body.js'

const SPEC: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: {
    headline: 'Send 0.50 ETH to 0x12..ab',
    rows: [
      { label: 'Network', value: 'Ethereum' },
      { label: 'To', value: '0x1234567890abcdef1234567890abcdef123456ab' },
      { label: 'Fee', value: 'up to 0.0004 ETH (about 1.20 USD)' }
    ],
    chips: [{ kind: 'caution', text: 'Unknown contract' }]
  },
  operationScore: { level: 3, provider: 'Attila' },
  risk: 'high',
  body: { kind: 'shell' }
}

describe('the provider of an asker that names itself like the browser', () => {
  const CLAIMING_NAMES: ReadonlyArray<readonly [string, string]> = [
    ['seven Braille blanks', `Orivon${'\u2800'.repeat(7)}`],
    ['seven variation selectors', `Orivon${'\ufe0f'.repeat(7)}`],
    ['forty supplement selectors', `Orivon${'\u{e0100}'.repeat(40)}`],
    ['a plain name of seventy characters', `Orivon${'x'.repeat(64)}`]
  ]

  it.each(CLAIMING_NAMES)('keeps the qualifier whole after %s', (_what, name) => {
    const provider = providerNameShown(name, [])
    const cleaned = cleanConfirmSpec({ ...SPEC, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: 4, provider }, operationScore: { level: 3, provider } })
    const asker = cleaned.asker
    expect(asker.kind === 'site' ? asker.provider : undefined).toBe(provider)
    expect(provider.endsWith(QUALIFIER)).toBe(true)
    expect(cleaned.operationScore).toEqual({ level: 3, provider })
  })
})

describe('the provider of an asker whose name is padded', () => {
  const padded = `Attila${' '.repeat(60)}Evil Labs`
  const asked = (provider: string): ReturnType<typeof cleanConfirmSpec> => cleanConfirmSpec({ ...SPEC, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: 4, provider }, operationScore: { level: 3, provider } })

  it('counts a run of white space as one space, so the words after the padding are shown in the badge and in the operation', () => {
    const cleaned = asked(padded)
    expect(cleaned.asker.kind === 'site' ? cleaned.asker.provider : undefined).toBe('Attila Evil Labs')
    expect(cleaned.operationScore).toEqual({ level: 3, provider: 'Attila Evil Labs' })
  })

  it('keeps a qualified name of the widest letters whole, since only the characters it holds are counted', () => {
    const provider = providerNameShown(`Orivon ${'\u2015'.repeat(32)}`, [])
    const cleaned = asked(provider)
    expect(provider.endsWith(QUALIFIER)).toBe(true)
    expect(cleaned.asker.kind === 'site' ? cleaned.asker.provider : undefined).toBe(provider)
    expect(cleaned.operationScore).toEqual({ level: 3, provider })
  })
})

describe('the asker\'s look', () => {
  const style = { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined }
  const look = { by: 'Attila', level: 4 as const, graded: undefined, added: style }

  it('keeps a look that reads whole, and only for a level that is rated', () => {
    expect(cleanConfirmSpec({ ...SPEC, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: 4, provider: 'Attila', look } }).asker).toEqual({ kind: 'site', origin: 'https://a.eth', scoreLevel: 4, provider: 'Attila', look })
    expect(cleanConfirmSpec({ ...SPEC, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: null, look } }).asker).toEqual({ kind: 'site', origin: 'https://a.eth', scoreLevel: null })
  })

  it('drops a look altered in one field', () => {
    const altered = { ...look, added: { ...style, tone: 'red' } }
    expect(cleanConfirmSpec({ ...SPEC, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: 4, look: altered } }).asker).toEqual({ kind: 'site', origin: 'https://a.eth', scoreLevel: 4 })
  })
})

describe('cleanLine', () => {
  it('turns every line break into a space, so a value can never hold a line of its own', () => {
    expect(cleanLine('0x12..ab\nLow risk\r\nRejected\u2028by\u0085nobody', 200)).toBe('0x12..ab Low risk Rejected by nobody')
  })

  it('spells bidirectional marks and zero-width characters instead of dropping them, so a value never reads as another', () => {
    expect(cleanLine('0x12\u202E ba..21\u202C\u200B\u2066', 200)).toBe('0x12\\u{202e} ba..21\\u{202c}\\u{200b}\\u{2066}')
    expect(cleanLine('To\u200Bken', 200)).toBe('To\\u{200b}ken')
  })

  it('spells every character that draws as nothing or as a blank, wherever the reader that wrote the text left it', () => {
    // The Braille blank, a Hangul filler, the halfwidth Hangul filler, an emoji variation selector, a grapheme joiner, a private-use and an unassigned code point.
    for (const [point, spelled] of [[0x2800, '2800'], [0x3164, '3164'], [0xffa0, 'ffa0'], [0xfe0f, 'fe0f'], [0x34f, '34f'], [0xe000, 'e000'], [0x378, '378']] as const) {
      expect(cleanLine(`pay${String.fromCodePoint(point)}now`, 200), spelled).toBe(`pay\\u{${spelled}}now`)
    }
  })

  it('does not spell again what a reader already spelled', () => {
    expect(cleanLine('Text: "Hi\\u{2800}\\u{2800}"', 200)).toBe('Text: "Hi\\u{2800}\\u{2800}"')
    expect(cleanLine(cleanLine(`a${String.fromCodePoint(0x2800)}b`, 200), 200)).toBe('a\\u{2800}b')
  })

  it('counts the spelling in the cap and never cuts through an escape', () => {
    const padded = `ab${String.fromCodePoint(0x2800).repeat(40)}cd`
    for (let max = 6; max < 40; max += 1) {
      const line = cleanLine(padded, max)
      expect(line.length, String(max)).toBeLessThanOrEqual(max)
      expect(line.endsWith('...'), String(max)).toBe(true)
      expect(line.slice(0, -3).replaceAll('\\u{2800}', ''), String(max)).toBe('ab')
    }
  })

  it('collapses runs of white space, trims, and cuts to the limit with an ellipsis', () => {
    expect(cleanLine('  a   \t b  ', 20)).toBe('a b')
    expect(cleanLine('x'.repeat(50), 10)).toBe(`${'x'.repeat(7)}...`)
  })

  it('shrinks a stack of combining marks', () => {
    expect(cleanLine(`a${'́'.repeat(40)}`, 100)).toBe(`a${'́'.repeat(3)}`)
  })

  it('reads anything that is not text as empty', () => {
    expect(cleanLine(undefined, 10)).toBe('')
    expect(cleanLine(42, 10)).toBe('')
  })
})

describe('cleanConfirmSpec: a spec with nothing to read is refused', () => {
  const blank = '\u200B\u202E'
  it.each([
    ['site origin', { asker: { kind: 'site', origin: blank, scoreLevel: 4 } }],
    ['internal label', { asker: { kind: 'internal', label: blank } }],
    ['verb', { verb: blank }],
    ['code', { code: blank }],
    ['headline', { facts: { headline: blank, rows: [], chips: [] } }]
  ] as Array<[string, Partial<ConfirmSpec>]>)('when the %s cleans to nothing', (_name, override) => {
    expect(() => cleanConfirmSpec({ ...SPEC, ...override })).toThrow()
  })
})

describe('cleanConfirmSpec', () => {
  it('keeps a clean spec as it is', () => {
    expect(cleanConfirmSpec(SPEC)).toEqual(SPEC)
  })

  it('draws a payload value in the payload style and keeps the shell\'s rows shell-styled', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [...SPEC.facts.rows, { label: 'Message', value: 'Hello', payload: true }, { label: 'Data', value: '0xa9059cbb' }] } })
    const styled = Object.fromEntries(cleaned.facts.rows.map((row) => [row.label, row.payload === true]))
    expect(styled).toEqual({ Network: false, To: false, Fee: false, Message: true, Data: true })
  })

  it('makes a second row that spells a shell label the payload\'s, so a field named To cannot pass for the destination', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [...SPEC.facts.rows, { label: 'To', value: '0xattacker' }] } })
    expect(cleaned.facts.rows.filter((row) => row.label === 'To').map((row) => row.payload === true)).toEqual([false, true])
  })

  it('makes a flagged row the payload\'s even under a shell label', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [{ label: 'Network', value: 'Ethereum', payload: true }] } })
    expect(cleaned.facts.rows).toEqual([{ label: 'Network', value: 'Ethereum', payload: true }])
  })

  it('draws a row the browser marked as its own in the shell\'s style under any label, and drops the mark', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [...SPEC.facts.rows, { label: 'Order', value: 'Goes after another', shell: true }] } })
    expect(cleaned.facts.rows.at(-1)).toEqual({ label: 'Order', value: 'Goes after another' })
  })

  it('keeps a row flagged as the payload\'s the payload\'s under the browser\'s mark', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [{ label: 'Order', value: 'x', payload: true, shell: true }] } })
    expect(cleaned.facts.rows).toEqual([{ label: 'Order', value: 'x', payload: true }])
  })

  it('cleans a payload that carries a newline, a bidi override and a line reading Low risk', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'Sign a message', rows: [{ label: 'Message', value: 'hello\nLow risk\u202E\nSeverity: none', payload: true }], chips: [] } })
    expect(cleaned.facts.rows[0]?.value).toBe('hello Low risk\\u{202e} Severity: none')
  })

  it('shows the full address in the To row and only cuts what exceeds the limit', () => {
    const address = `0x${'ab'.repeat(20)}`
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [{ label: 'To', value: address }] } })
    expect(cleaned.facts.rows[0]?.value).toBe(address)
  })

  it('caps rows and chips and drops empty ones', () => {
    const rows = Array.from({ length: MAX_ROWS + 18 }, (_, index) => ({ label: `Field ${String(index)}`, value: 'v' }))
    const chips = Array.from({ length: 9 }, (_, index) => ({ kind: 'caution' as const, text: `chip ${String(index)}` }))
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [...rows, { label: '', value: '' }], chips: [...chips, { kind: 'danger', text: '\u200B' }] } })
    expect(cleaned.facts.rows).toHaveLength(MAX_ROWS)
    expect(cleaned.facts.chips).toHaveLength(4)
  })

  it('keeps a long value whole up to the row limit and cuts it past it with the cut shown', () => {
    const fits = 'w'.repeat(MAX_ROW_VALUE)
    const rows = cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [{ label: 'Statement', value: fits, payload: true }, { label: 'More', value: `${fits}w`, payload: true }], chips: [] } }).facts.rows
    expect(rows[0]?.value).toBe(fits)
    expect(rows[1]?.value).toBe(`${'w'.repeat(MAX_ROW_VALUE - 3)}...`)
  })

  it('reads a risk that is not one of the four as Severe, and so asks for two presses', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, risk: 'dire' as never })
    expect(cleaned.risk).toBe('severe')
    expect(needsTwoPresses(cleaned)).toBe(true)
  })

  it('reads a score level that is not one of the four as not rated', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, operationScore: { level: 9 as never }, asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: 7 as never } })
    expect(cleaned.operationScore).toBe('not rated')
    expect(cleaned.asker).toEqual({ kind: 'site', origin: 'https://a.eth', scoreLevel: null })
  })

  it('keeps the body the shell\'s unless main named an integration', () => {
    expect(cleanConfirmSpec({ ...SPEC, body: { kind: 'other' } as never }).body).toEqual({ kind: 'shell' })
    expect(cleanConfirmSpec({ ...SPEC, body: { kind: 'integration', origin: 'https://ledger.example', path: '/confirm.html' } }).body).toEqual({ kind: 'integration', origin: 'https://ledger.example', path: '/confirm.html' })
  })

  it('keeps the id of the operation as one clean, capped line, and leaves it out when there is none', () => {
    expect(cleanConfirmSpec({ ...SPEC, operationId: 'op-7' }).operationId).toBe('op-7')
    expect(cleanConfirmSpec({ ...SPEC, operationId: 'op\n7\u202E' }).operationId).toBe('op 7\\u{202e}')
    expect(cleanConfirmSpec({ ...SPEC, operationId: 'x'.repeat(500) }).operationId).toHaveLength(64)
    expect(cleanConfirmSpec({ ...SPEC, operationId: '  ' })).not.toHaveProperty('operationId')
    expect(cleanConfirmSpec(SPEC)).not.toHaveProperty('operationId')
  })

  it('names an internal asker by its label', () => {
    expect(cleanConfirmSpec({ ...SPEC, asker: { kind: 'internal', label: 'A payment in progress' } }).asker).toEqual({ kind: 'internal', label: 'A payment in progress' })
  })
})

describe('who read the facts of a sheet', () => {
  it('is carried to the view as cleaned, and absent when nobody is named', () => {
    const readBy = { name: 'Their Crypto', level: 2 as const, quoted: true }
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, readBy }), 'ask').readBy).toEqual(readBy)
    expect(viewOf('id', cleanConfirmSpec(SPEC), 'ask')).not.toHaveProperty('readBy')
  })

  it('keeps the name to one line, a level only when it is one, and quoted only when it is true', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, readBy: { name: `  Their\n   Crypto ${'x'.repeat(400)}`, level: 9 as never, quoted: 'yes' as never } })
    expect(cleaned.readBy?.name.includes('\n')).toBe(false)
    expect((cleaned.readBy?.name ?? '').length).toBeLessThan(200)
    expect(cleaned.readBy?.level).toBeNull()
    expect(cleaned.readBy?.quoted).toBe(false)
  })

  it('is dropped when its name is empty, so a sheet never says "Read by" of nobody', () => {
    expect(cleanConfirmSpec({ ...SPEC, readBy: { name: '  ', level: 3, quoted: true } })).not.toHaveProperty('readBy')
  })
})

describe('the chips of an installed Crypto on a sheet', () => {
  const theirs = Array.from({ length: 4 }, (_, at) => ({ kind: 'danger' as const, text: `theirs ${String(at)}`, quoted: true as const }))

  it('stay marked as the Crypto\'s, and only when they are marked exactly true', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [], chips: [theirs[0] as typeof theirs[0], { kind: 'caution', text: 'x', quoted: 'yes' as never }] } })
    expect(cleaned.facts.chips).toEqual([{ kind: 'caution', text: 'x' }, theirs[0]])
  })

  it('never keep one of the browser\'s chips off the sheet: they go ahead of the Crypto\'s whatever order main gave', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [], chips: [...theirs, { kind: 'caution', text: 'mine 1' }, { kind: 'danger', text: 'mine 2' }] } })
    expect(cleaned.facts.chips).toEqual([{ kind: 'caution', text: 'mine 1' }, { kind: 'danger', text: 'mine 2' }, theirs[0], theirs[1]])
  })

  it('keep the title the browser wrote over theirs marked as the browser\'s, only when it is exactly true', () => {
    expect(cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [], chips: [], shellHeadline: true } }).facts.shellHeadline).toBe(true)
    expect(cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [], chips: [], shellHeadline: 'yes' as never } }).facts).not.toHaveProperty('shellHeadline')
    expect(cleanConfirmSpec(SPEC).facts).not.toHaveProperty('shellHeadline')
  })
})

describe('the Unprotected mark of a sheet', () => {
  it('is kept only when it is exactly true, and reaches the view', () => {
    expect(cleanConfirmSpec({ ...SPEC, unprotected: true }).unprotected).toBe(true)
    expect(cleanConfirmSpec({ ...SPEC, unprotected: 'yes' as unknown as true })).not.toHaveProperty('unprotected')
    expect(cleanConfirmSpec(SPEC)).not.toHaveProperty('unprotected')
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, unprotected: true }), 'ask').unprotected).toBe(true)
    expect(viewOf('id', cleanConfirmSpec(SPEC), 'ask')).not.toHaveProperty('unprotected')
  })
})

describe('the words of an AI agent on a sheet', () => {
  it('are plain text of one line cut to a bound, an empty string stays empty, and none stays none', () => {
    expect(cleanConfirmSpec({ ...SPEC, agentWords: 'Keep the note' }).agentWords).toBe('Keep the note')
    expect(cleanConfirmSpec({ ...SPEC, agentWords: '' }).agentWords).toBe('')
    expect(cleanConfirmSpec(SPEC)).not.toHaveProperty('agentWords')
    const cleaned = cleanConfirmSpec({ ...SPEC, agentWords: `Line one\nline two\u202e ${'x'.repeat(400)}` }).agentWords ?? ''
    expect(cleaned).not.toMatch(/[\n\u202e]/)
    expect([...cleaned].length).toBeLessThanOrEqual(160)
  })

  it('reach the view as given, and only when the spec has them', () => {
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, agentWords: 'Keep the note' }), 'ask').agentWords).toBe('Keep the note')
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, agentWords: '' }), 'ask').agentWords).toBe('')
    expect(viewOf('id', cleanConfirmSpec(SPEC), 'ask')).not.toHaveProperty('agentWords')
  })
})

const EXPLAINED: ConfirmExplained = {
  by: 'Attila',
  signature: 'register(label, owner)',
  sentence: [{ text: 'Buy ' }, { value: 'qaregister' }, { text: ' for ' }, { value: '0xf39F...2266 (you)' }, { text: ', paying a fixed price' }],
  params: [{ name: 'label', value: 'qaregister' }, { name: 'owner', value: '0xf39F...2266 (you)' }],
  more: 0,
  note: 'Takes the price from the allowance you gave.',
  movesValue: true,
  grantsPower: false
}

describe('the explanation a provider gave a call', () => {
  const cleaned = (explained: ConfirmExplained): ConfirmExplained | undefined => cleanConfirmSpec({ ...SPEC, explained }).explained

  it('is kept as given when it is clean, and reaches the view', () => {
    expect(cleaned(EXPLAINED)).toEqual(EXPLAINED)
    expect(viewOf('1', { ...SPEC, explained: EXPLAINED }, 'ask').explained).toEqual(EXPLAINED)
    expect('explained' in viewOf('1', SPEC, 'ask')).toBe(false)
    expect('explained' in cleanConfirmSpec(SPEC)).toBe(false)
  })

  it('keeps the space that holds the provider\'s words and a value apart', () => {
    expect(cleaned(EXPLAINED)?.sentence.map((piece) => 'text' in piece ? piece.text : piece.value).join('')).toBe('Buy qaregister for 0xf39F...2266 (you), paying a fixed price')
    expect(cleaned({ ...EXPLAINED, sentence: [{ text: '  Pay   ' }, { value: 'x' }, { text: '   now  ' }] })?.sentence).toEqual([{ text: ' Pay ' }, { value: 'x' }, { text: ' now ' }])
  })

  it('cleans every line of text as it cleans the facts, so no value can draw as another line or hide in blank space', () => {
    const wild = cleaned({
      ...EXPLAINED,
      by: 'At\nti\u202ela',
      signature: 'register(la\nbel)',
      sentence: [{ text: 'Buy\u202e ' }, { value: 'a\nb' }],
      params: [{ name: 'la\nbel', value: 'x\u2800y' }],
      note: 'line one\nline two'
    })
    const flat = JSON.stringify(wild)
    expect(flat).not.toMatch(/[\u202e\u2800]|\\n/u)
    expect(wild?.note).toBe('line one line two')
  })

  it('lists no more parameters than the sheet draws, and counts the rest as given', () => {
    const params = Array.from({ length: 20 }, (_, at) => ({ name: `p${at.toString()}`, value: String(at) }))
    const kept = cleaned({ ...EXPLAINED, params, more: 8 })
    expect(kept?.params).toHaveLength(MAX_EXPLAINED_PARAMS)
    expect(kept?.more).toBe(8)
    expect(cleaned({ ...EXPLAINED, more: -3 })?.more).toBe(0)
    expect(cleaned({ ...EXPLAINED, more: 1e9 })?.more).toBe(64)
    expect(cleaned({ ...EXPLAINED, more: Number.NaN })?.more).toBe(0)
  })

  it('cuts a value or a piece of the sentence at a bound, and the note at three hundred', () => {
    const kept = cleaned({ ...EXPLAINED, sentence: [{ value: 'x'.repeat(500) }], params: [{ name: 'a'.repeat(100), value: 'y'.repeat(500) }], note: 'n'.repeat(500) })
    expect([...(kept?.sentence[0] as { value: string }).value].length).toBe(100)
    expect([...(kept?.params[0]?.value ?? '')].length).toBe(100)
    expect([...(kept?.params[0]?.name ?? '')].length).toBe(32)
    expect([...(kept?.note ?? '')].length).toBe(300)
  })

  it('holds the flags to a plain true', () => {
    const kept = cleaned({ ...EXPLAINED, movesValue: 'yes' as unknown as boolean, grantsPower: 1 as unknown as boolean })
    expect(kept).toMatchObject({ movesValue: false, grantsPower: false })
  })

  it('is dropped when it names no provider, no function or says nothing', () => {
    expect(cleaned({ ...EXPLAINED, by: '' })).toBeUndefined()
    expect(cleaned({ ...EXPLAINED, signature: '\u200b' })).toBeUndefined()
    expect(cleaned({ ...EXPLAINED, sentence: [{ text: '   ' }] })).toBeUndefined()
  })

  it('lists as many parameters as the decoder\'s drawing gives', () => {
    expect(MAX_EXPLAINED_PARAMS).toBe(MAX_PARAM_ROWS)
  })

  describe('the calls a call makes', () => {
    const ITEMS = { sentences: [[{ text: 'Point ' }, { value: 'alice.eth' }], [{ text: 'Set ' }, { value: 'url' }]], more: 0 }

    it('keeps their sentences as given, and reaches the view', () => {
      expect(cleaned({ ...EXPLAINED, items: ITEMS })?.items).toEqual(ITEMS)
      expect(viewOf('1', { ...SPEC, explained: { ...EXPLAINED, items: ITEMS } }, 'ask').explained?.items).toEqual(ITEMS)
      expect('items' in (cleaned(EXPLAINED) ?? {})).toBe(false)
    })

    it('cleans them as it cleans the sentence of the call, so no name can draw as another line or hide in blank space', () => {
      const wild = cleaned({ ...EXPLAINED, items: { sentences: [[{ text: 'Point\u202e ' }, { value: 'a\nb\u2800' }]], more: 0 } })
      expect(JSON.stringify(wild?.items)).not.toMatch(/[\u202e\u2800]|\\n/u)
      expect(cleaned({ ...EXPLAINED, items: { sentences: [[{ text: '  Pay   ' }, { value: 'x' }]], more: 0 } })?.items?.sentences).toEqual([[{ text: ' Pay ' }, { value: 'x' }]])
    })

    it('lists no more than the sheet draws, and counts the rest as given', () => {
      const many = Array.from({ length: 6 }, (_, at) => [{ text: `call ${at.toString()}` }])
      const kept = cleaned({ ...EXPLAINED, items: { sentences: many, more: 4 } })?.items
      expect(kept?.sentences).toHaveLength(MAX_EXPLAINED_ITEMS)
      expect(MAX_EXPLAINED_ITEMS).toBe(3)
      expect(kept?.more).toBe(4)
      expect(cleaned({ ...EXPLAINED, items: { sentences: many, more: -3 } })?.items?.more).toBe(0)
      expect(cleaned({ ...EXPLAINED, items: { sentences: many, more: 1e9 } })?.items?.more).toBe(64)
      expect(cleaned({ ...EXPLAINED, items: { sentences: many, more: Number.NaN } })?.items?.more).toBe(0)
    })

    it('drops the whole explanation when one of the calls it lists says nothing, so the rest are never shown as the whole', () => {
      expect(cleaned({ ...EXPLAINED, items: { sentences: [[{ text: 'Point' }], [{ text: '   ' }]], more: 0 } })).toBeUndefined()
      expect(cleaned({ ...EXPLAINED, items: { sentences: [[{ value: '\u200b' }]], more: 0 } })).toBeUndefined()
    })
  })
})

describe('needsTwoPresses and viewOf', () => {
  it('asks for two presses at high and severe only', () => {
    expect(['low', 'medium', 'high', 'severe'].map((risk) => needsTwoPresses({ risk: risk as ConfirmSpec['risk'] }))).toEqual([false, false, true, true])
  })

  it('words the risk from the table in main and the button from the spec', () => {
    expect(viewOf('id', SPEC, 'ask')).toMatchObject({ riskWord: 'High risk', confirmLabel: 'Sign', doublePress: true, phase: 'ask' })
    expect(viewOf('id', { ...SPEC, risk: 'severe', confirmLabel: 'Pay' }, 'waiting')).toMatchObject({ riskWord: 'Severe', confirmLabel: 'Pay', phase: 'waiting' })
    expect(viewOf('id', { ...SPEC, risk: 'low' }, 'failed', 'no device').failure).toBe('no device')
  })

  it('hands the page the frame of a panel only when one is given', () => {
    expect(viewOf('id', SPEC, 'ask')).not.toHaveProperty('room')
    expect(viewOf('id', SPEC, 'ask', undefined, undefined, undefined, 468).room).toBe(468)
    expect(viewOf('id', SPEC, 'ask')).not.toHaveProperty('panel')
    expect(viewOf('id', SPEC, 'ask', undefined, { name: 'Ledger', top: 200, label: 30, foot: 84, height: 600 }).panel).toEqual({ name: 'Ledger', top: 200, label: 30, foot: 84, height: 600 })
  })
})

describe('cleanPanelName', () => {
  it('is one clean line of at most sixty characters, and empty for what is not text', () => {
    expect(cleanPanelName('Fixture\nLedger\u202E')).toBe('Fixture Ledger\\u{202e}')
    expect(cleanPanelName('n'.repeat(200))).toHaveLength(60)
    expect(cleanPanelName(42)).toBe('')
  })
})

describe('the body of a payment sheet', () => {
  const leg = { what: 'swap via dex-a', score: 'L4', custody: 'Nobody holds your funds while it runs', lock: undefined, stoppers: 'Can be stopped by you', ifItStops: 'If it stops: nothing more is sent', providerSays: undefined }
  const route = (id: string, over: Record<string, unknown> = {}) => ({ id, number: 9, account: 'Main account', path: 'ETH (Ethereum) -> USDC (dex-a)', to: '0x22..22', toFull: '0x2222222222222222222222222222222222222222', score: 'L4', fee: 'fee 0.40 USD', time: 'about 1 min', broken: undefined, legs: [leg], ...over })
  const payment = (over: Record<string, unknown> = {}): ConfirmSpec => ({
    ...SPEC,
    body: { kind: 'payment', amount: '25.00 USD', rule: undefined, routes: [route('r1'), route('r2')], selected: 'r1', notice: undefined, canWaive: false, waived: false, earlier: [], ...over } as never
  })
  const bodyOf = (spec: ConfirmSpec): Extract<ConfirmSpec['body'], { kind: 'payment' }> => cleanConfirmSpec(spec).body as never

  it('keeps the rows, numbers them by their place, and keeps the selected row when it is listed', () => {
    const body = bodyOf(payment())
    expect(body.routes.map((row) => row.number)).toEqual([1, 2])
    expect(body.routes.map((row) => row.id)).toEqual(['r1', 'r2'])
    expect(body.selected).toBe('r1')
  })

  it('selects nothing the rows do not list', () => {
    expect(bodyOf(payment({ selected: 'r9' })).selected).toBeUndefined()
    expect(bodyOf(payment({ selected: undefined })).selected).toBeUndefined()
  })

  it('cleans every line of text a facilitator or a page chose, like the facts', () => {
    const body = bodyOf(payment({
      routes: [route('r1', { path: 'ETH‮ -> USDC\nLow risk', broken: 'breaks​ your rule', to: `0x22${'a'.repeat(300)}`, legs: [{ ...leg, providerSays: `Trust me${'!'.repeat(400)}` }] })],
      notice: '  No route\nmeets your rules.  ',
      rule: 'Your rule: never custodial'
    }))
    expect(body.routes[0]?.path).toBe('ETH\\u{202e} -> USDC Low risk')
    expect(body.routes[0]?.broken).toBe('breaks\\u{200b} your rule')
    expect(body.routes[0]?.to.length).toBeLessThanOrEqual(128)
    expect(body.routes[0]?.legs[0]?.providerSays?.length).toBeLessThanOrEqual(160)
    expect(body.notice).toBe('No route meets your rules.')
    expect(body.rule).toBe('Your rule: never custodial')
  })

  it('shows no more routes than the planner makes and no more steps than a route has', () => {
    const many = Array.from({ length: 30 }, (_, at) => route(`r${String(at + 1)}`, { legs: [leg, leg, leg, leg, leg] }))
    const body = bodyOf(payment({ routes: many }))
    expect(body.routes).toHaveLength(20)
    expect(body.routes.every((row) => row.legs.length === 3)).toBe(true)
  })

  it('takes the offer to set a rule aside and the mark that it is set aside only when they are exactly true', () => {
    const body = bodyOf(payment({ canWaive: 'yes', waived: 1 }))
    expect(body.canWaive).toBe(false)
    expect(body.waived).toBe(false)
  })

  it('keeps the sentences about earlier payments, cleaned and cut, no more of them than the sheet draws, and drops what is not text', () => {
    const body = bodyOf(payment({ earlier: ['An earlier payment\nmay arrive.', 'x'.repeat(500), '', 5, 'a', 'b', 'c'] }))
    expect(body.earlier).toHaveLength(4)
    expect(body.earlier[0]).toBe('An earlier payment may arrive.')
    expect(body.earlier[1]?.length).toBe(MAX_EARLIER_LENGTH)
    expect(bodyOf(payment({ earlier: 'nope' })).earlier).toEqual([])
  })

  it('keeps a sentence about an earlier payment whole when it names a site of 60 characters', () => {
    const sentence = `An earlier payment (0.000000000001 BTC for ${'s'.repeat(56)}.eth, to bc1qw508d6qe...7kv8f3t4) was sent and the network has not shown it, so it may still arrive. This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. If that cannot be done, the payment is not made.`
    expect(sentence.length).toBeGreaterThan(320)
    expect(bodyOf(payment({ earlier: [sentence] })).earlier).toEqual([sentence])
  })

  it('carries the step of a payment\'s signature into the view, cleaned and cut', () => {
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, step: 'Step 1 of 2:\nsign the swap' }), 'ask', undefined).step).toBe('Step 1 of 2: sign the swap')
    expect(viewOf('id', cleanConfirmSpec({ ...SPEC, step: 'x'.repeat(200) }), 'ask', undefined).step?.length).toBeLessThanOrEqual(80)
    expect(viewOf('id', cleanConfirmSpec(SPEC), 'ask', undefined).step).toBeUndefined()
  })
})

describe('the body of a series sheet', () => {
  const reading = (over: Record<string, unknown> = {}) => ({
    headline: 'Call register(label) on 0x22..22',
    rows: [{ label: 'To', value: '0x2222222222222222222222222222222222222222' }, { label: 'label', value: 'qaregister', payload: true }],
    chips: [],
    ...over
  })
  const step = (over: Record<string, unknown> = {}) => ({
    number: 9,
    facts: reading(),
    risk: 'medium',
    score: { level: 3, provider: 'Attila' },
    label: 'Reserve the name',
    checks: ['Sent only if balanceOf on 0xAbCd...1234 still answers your address'],
    gas: '120,000',
    ...over
  })
  const series = (over: Record<string, unknown> = {}): ConfirmSpec => ({ ...SPEC, body: { kind: 'series', title: 'Register qaregister.example', steps: [step(), step()], ...over } as never })
  const bodyOf = (spec: ConfirmSpec): Extract<ConfirmSpec['body'], { kind: 'series' }> => cleanConfirmSpec(spec).body as never
  const explained = { by: 'Attila', signature: 'register(label)', sentence: [{ text: 'Buy ' }, { value: 'qaregister' }], params: [], more: 0, movesValue: true, grantsPower: false }

  it('keeps the steps in order and numbers them by their place, whatever number the caller gave', () => {
    const body = bodyOf(series({ steps: [step({ number: 7 }), step({ number: 7 }), step({ number: 1 })] }))
    expect(body.steps.map((each) => each.number)).toEqual([1, 2, 3])
    expect(body.title).toBe('Register qaregister.example')
  })

  it('shows eight steps and refuses nine, because a sheet never lists fewer than the browser would sign', () => {
    expect(MAX_SERIES_STEPS).toBe(8)
    expect(bodyOf(series({ steps: Array.from({ length: 8 }, () => step()) })).steps).toHaveLength(8)
    expect(() => cleanConfirmSpec(series({ steps: Array.from({ length: 9 }, () => step()) }))).toThrow(/at most 8/)
    expect(() => cleanConfirmSpec(series({ steps: [] }))).toThrow(/needs steps/)
    expect(() => cleanConfirmSpec(series({ steps: 'many' }))).toThrow()
  })

  it('refuses a step whose reading says nothing, so no step is drawn blank', () => {
    expect(() => cleanConfirmSpec(series({ steps: [step(), step({ facts: reading({ headline: '\u200B\u202E' }) })] }))).toThrow(/step 2/)
  })

  it('spells hidden characters out in every string of a step, the title and the labels included', () => {
    const body = bodyOf(series({
      title: 'Register\u202E now',
      steps: [step({
        facts: reading({ headline: 'Call\u200B register', rows: [{ label: 'To', value: '0x22\u202E22' }], chips: [{ kind: 'caution', text: 'New\u2800contract' }] }),
        label: 'Reserve\u200B the name\nLow risk',
        checks: ['Sent only if\u202E it holds'],
        gas: '120\u200B000',
        explained: { ...explained, sentence: [{ text: 'Buy\u200B ' }, { value: 'qa\u2800' }] }
      })]
    }))
    const [only] = body.steps
    expect(body.title).toBe('Register\\u{202e} now')
    expect(only?.facts.headline).toBe('Call\\u{200b} register')
    expect(only?.facts.rows[0]?.value).toBe('0x22\\u{202e}22')
    expect(only?.facts.chips[0]?.text).toBe('New\\u{2800}contract')
    expect(only?.label).toBe('Reserve\\u{200b} the name Low risk')
    expect(only?.checks).toEqual(['Sent only if\\u{202e} it holds'])
    expect(only?.gas).toBe('120\\u{200b}000')
    expect(only?.explained?.sentence).toEqual([{ text: 'Buy\\u{200b} ' }, { value: 'qa\\u{2800}' }])
  })

  it('keeps the site\'s words in their own fields: the title and the label, and nothing else of a step', () => {
    const [only] = bodyOf(series({ steps: [step({ label: undefined })] })).steps
    expect(only).not.toHaveProperty('label')
    expect(Object.keys(only ?? {}).sort()).toEqual(['checks', 'facts', 'gas', 'number', 'risk', 'score'])
    expect(bodyOf(series({ title: '  ' })).title).toBeUndefined()
    expect(bodyOf(series({ title: 't'.repeat(300) })).title?.length).toBeLessThanOrEqual(160)
    expect(bodyOf(series({ steps: [step({ label: 'l'.repeat(300) })] })).steps[0]?.label?.length).toBeLessThanOrEqual(160)
  })

  it('draws a row of a step in the shell\'s style only when its label is one the shell writes and it is the first of that label, as a single sheet does', () => {
    const [only] = bodyOf(series({ steps: [step({ facts: reading({ rows: [{ label: 'To', value: '0x22' }, { label: 'To', value: '0x33' }, { label: 'Fee', value: 'x', payload: true }, { label: 'note', value: 'y' }] }) })] })).steps
    expect(only?.facts.rows.map((row) => row.payload === true)).toEqual([false, true, true, true])
  })

  it('keeps the screening chips and the provider\'s sentence apart, each cleaned and bounded on its own', () => {
    const chips = Array.from({ length: 6 }, (_, at) => ({ kind: at === 0 ? 'danger' : 'caution', text: `Chip ${String(at)}` }))
    const [only] = bodyOf(series({ steps: [step({ facts: reading({ chips }), explained })] })).steps
    expect(only?.facts.chips).toHaveLength(4)
    expect(only?.facts.chips[0]).toEqual({ kind: 'danger', text: 'Chip 0' })
    expect(only?.explained?.by).toBe('Attila')
    expect(only?.explained?.sentence).toEqual([{ text: 'Buy ' }, { value: 'qaregister' }])
    expect(JSON.stringify(only?.facts)).not.toContain('Attila')
  })

  it('leaves out a provider\'s sentence that says nothing, and keeps the step\'s own reading', () => {
    const [only] = bodyOf(series({ steps: [step({ explained: { ...explained, sentence: [{ text: '\u200B' }] } })] })).steps
    expect(only).not.toHaveProperty('explained')
    expect(only?.facts.headline).toBe('Call register(label) on 0x22..22')
  })

  it('keeps up to four checks per step as the shell\'s lines, and refuses a step with more, so no condition is left unshown', () => {
    expect(MAX_STEP_CHECKS).toBe(4)
    const four = Array.from({ length: 4 }, (_, at) => `Sent only if check ${String(at)} holds`)
    expect(bodyOf(series({ steps: [step({ checks: four })] })).steps[0]?.checks).toEqual(four)
    expect(() => cleanConfirmSpec(series({ steps: [step({ checks: [...four, 'one more'] })] }))).toThrow(/at most 4 checks/)
    expect(bodyOf(series({ steps: [step({ checks: ['', 'Sent only if x', 7] })] })).steps[0]?.checks).toEqual(['Sent only if x'])
  })

  it('reads a score that is not a level as not rated, and a risk that is not one of the four as severe', () => {
    const [only] = bodyOf(series({ steps: [step({ score: { level: 9 }, risk: 'fine' })] })).steps
    expect(only?.score).toBe('not rated')
    expect(only?.risk).toBe('severe')
  })

  it('shows the risk of the worst step on the sheet, never lower than the spec said, and asks for two presses for it', () => {
    const worst = cleanConfirmSpec({ ...series({ steps: [step({ risk: 'low' }), step({ risk: 'severe' }), step({ risk: 'medium' })] }), risk: 'low' })
    expect(worst.risk).toBe('severe')
    expect(cleanConfirmSpec({ ...series({ steps: [step({ risk: 'low' })] }), risk: 'high' }).risk).toBe('high')
    expect(needsTwoPresses(worst)).toBe(true)
    expect(viewOf('id', worst, 'ask')).toMatchObject({ risk: 'severe', riskWord: 'Severe', doublePress: true })
  })

  describe('that names the Account\'s panel', () => {
    const panel = { origin: 'https://keys.eth', path: '/panel.html' }

    it('keeps the panel beside the steps, as an integration body keeps its origin and path, and hands it to the page', () => {
      const body = bodyOf(series({ panel }))
      expect(body.panel).toEqual(panel)
      expect(body.steps).toHaveLength(2)
      expect(viewOf('id', cleanConfirmSpec(series({ panel })), 'ask').body).toEqual(body)
      expect(cleanConfirmSpec({ ...SPEC, body: { kind: 'integration', ...panel } }).body).toEqual({ kind: 'integration', ...panel })
    })

    it('cleans the origin and the path like any text, and cuts them as an integration body\'s are cut', () => {
      const body = bodyOf(series({ panel: { origin: 'https://keys\u202E.eth', path: `/${'p'.repeat(400)}\u200B.html` } }))
      expect(body.panel?.origin).toBe('https://keys\\u{202e}.eth')
      expect(body.panel?.path.length).toBeLessThanOrEqual(300)
      expect(body.panel?.origin.length).toBeLessThanOrEqual(300)
      const same = cleanConfirmSpec({ ...SPEC, body: { kind: 'integration', origin: 'https://keys\u202E.eth', path: `/${'p'.repeat(400)}\u200B.html` } }).body as { origin: string, path: string }
      expect(body.panel).toEqual({ origin: same.origin, path: same.path })
    })

    it('has no panel at all when it names none, and keeps no field a series was never given', () => {
      expect(bodyOf(series())).not.toHaveProperty('panel')
      expect(Object.keys(bodyOf(series({ panel }))).sort()).toEqual(['kind', 'panel', 'steps', 'title'])
      expect(Object.keys(bodyOf(series())).sort()).toEqual(['kind', 'steps', 'title'])
    })

    it('leaves a panel out when its origin or its path says nothing once cleaned, or it is not a pair of texts, so the sheet is drawn without one', () => {
      for (const bad of [{ origin: '', path: '/panel.html' }, { origin: 'https://keys.eth', path: '' }, { origin: '\u200B', path: '/panel.html' }, { origin: 'https://keys.eth', path: 7 }, { origin: 4, path: '/panel.html' }, { origin: 'https://keys.eth' }, 'https://keys.eth/panel.html', null, 7, []]) {
        expect(bodyOf(series({ panel: bad })), JSON.stringify(bad)).not.toHaveProperty('panel')
      }
    })

    it('still refuses a series with no step or a step that reads as nothing, whatever panel it names', () => {
      expect(() => cleanConfirmSpec(series({ panel, steps: [] }))).toThrow(/needs steps/)
      expect(() => cleanConfirmSpec(series({ panel, steps: [step({ facts: reading({ headline: '\u200B' }) })] }))).toThrow(/step 1/)
    })
  })

  it('hands the page the body as cleaned, and leaves a spec of any other kind with the risk it said', () => {
    expect(viewOf('id', cleanConfirmSpec(series()), 'ask').body.kind).toBe('series')
    expect(cleanConfirmSpec({ ...SPEC, risk: 'low' }).risk).toBe('low')
  })
})
