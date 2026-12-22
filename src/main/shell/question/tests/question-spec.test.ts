import { describe, expect, it } from 'vitest'
import { AGENT_ORIGIN } from '../../../../builtin-agent/declaration.js'
import { providerNameShown, QUALIFIER } from '../../../../trust/provider-name.js'
import type { ProviderLook } from '../../../../trust/provider-look.js'
import { changedSpec, cleanText, GUARD_MS, MAX_BUTTONS, MAX_CHOICES, MAX_FACTS, MAX_INPUT, MAX_OPTIONS, needsPanel, normaliseSpec, sanitizePageText, viewOf, type QuestionChange, type QuestionChoice, type QuestionSpec } from '../question-spec.js'

const spec = (over: Partial<QuestionSpec> = {}): QuestionSpec => ({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, ...over })

describe('cleanText', () => {
  it('spells bidi marks and controls, keeps line breaks and draws a tab as a space', () => {
    expect(cleanText('a\u202eb\u0007c\u200fd\r\ne\tf', 100)).toBe('a\\u{202e}b\\u{7}c\\u{200f}d\ne f')
  })

  it('spells the characters that draw as blank instead of deleting them', () => {
    expect(cleanText('a\u2800b\u3164c\u200ed', 100)).toBe('a\\u{2800}b\\u{3164}c\\u{200e}d')
  })

  it('never ends a cut inside a spelling', () => {
    const out = cleanText(`abcd${'\u2800'.repeat(5)}`, 10)
    expect(out.endsWith('...')).toBe(true)
    expect(out).not.toMatch(/\\(?:u(?:\{[0-9a-f]*)?)?\.\.\.$/)
  })

  it('cuts to a length with an ellipsis, counting characters rather than code units', () => {
    expect(cleanText('x'.repeat(30), 10)).toBe(`${'x'.repeat(7)}...`)
    expect(cleanText('\u{1F600}'.repeat(5), 5)).toBe('\u{1F600}'.repeat(5))
  })
})

describe('what the sheet shows of blank-drawing characters', () => {
  it('spells them in the message, the detail and the provider of what the browser asks', () => {
    const out = normaliseSpec(spec({ message: 'M\u2800x', detail: 'D\u3164x', badge: { level: 4, by: 'P\u200ex' } }))
    expect(out.message).toBe('M\\u{2800}x')
    expect(out.detail).toBe('D\\u{3164}x')
    expect(out.badge?.by).toBe('P\\u{200e}x')
  })
})

describe('the words of a page\'s own alert, confirm and prompt', () => {
  const WORDS = '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 \u{1F468}\u200d\u{1F469}\u200d\u{1F467} \u0DC1\u0DCA\u200D\u0DBB\u0DD3'
  const page = (message: string, kind: QuestionSpec['kind'] = 'page-alert'): QuestionSpec => spec({ kind, message, detail: message, buttons: ['OK'], cancelId: 0 })

  it.each(['page-alert', 'page-confirm', 'page-prompt'] as const)('leaves a non-joiner, a joiner and an emoji sequence as the page wrote them in a %s', (kind) => {
    const out = normaliseSpec(page(WORDS, kind))
    expect(out.message).toBe(WORDS)
    expect(out.detail).toBe(WORDS)
    expect(sanitizePageText(WORDS)).toBe(WORDS)
  })

  it('removes a bidirectional override and every control but line feed and tab, as before, and keeps the other characters', () => {
    expect(normaliseSpec(page('pay\u202e 1000\u0007 to\u0090 evil\u2066')).message).toBe('pay 1000 to evil')
    expect(sanitizePageText('a\u061cb\u200ec\u200fd\r\ne\tf\rg')).toBe('abcd\ne\tf\ng')
    expect(sanitizePageText('p\u2800q\u3164r\ufe0fs')).toBe('p\u2800q\u3164r\ufe0fs')
  })

  it('still spells the origin and the title of a page dialog, which the browser writes', () => {
    const out = normaliseSpec({ ...page('hi'), title: 'T\u200d', origin: 'https://a.example\u202e' })
    expect(out).toMatchObject({ title: 'T\\u{200d}', origin: 'https://a.example\\u{202e}' })
  })
})

describe('the box a person edits and the page gets back', () => {
  const prompt = (initial: string): QuestionSpec => spec({ kind: 'page-prompt', buttons: ['OK', 'Cancel'], input: { initial } })

  it('hands the page its own characters: an emoji selector, a joiner, a non-joiner and a tab', () => {
    const initial = 'Coffee \u2615\ufe0f \u{1F468}\u200d\u{1F469}\u200d\u{1F467} \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645\tend'
    expect(normaliseSpec(prompt(initial)).input?.initial).toBe(initial)
    expect(viewOf('id', normaliseSpec(prompt(initial))).input?.initial).toBe(initial)
  })

  it('removes a bidirectional control and every control but line feed and tab, and unifies line ends', () => {
    expect(normaliseSpec(prompt('a\u202eb\u2066c\u061cd\u0007e\u0085f\r\ng\rh\ti')).input?.initial).toBe('abcdef\ng\nh\ti')
  })

  it('cuts at the most a box holds on a whole character', () => {
    const out = normaliseSpec(prompt('\u{1F600}'.repeat(MAX_INPUT + 5))).input?.initial ?? ''
    expect([...out]).toHaveLength(MAX_INPUT)
    expect(out.endsWith('\u{1F600}')).toBe(true)
  })

  it('keeps the page\'s words beside the box as it wrote them, and spells the origin the browser names', () => {
    const out = normaliseSpec({ ...prompt('x'), message: 'Rename\ufe0f', detail: 'd\u200d', origin: 'https://a.example\u200d' })
    expect(out.message).toBe('Rename\ufe0f')
    expect(out.detail).toBe('d\u200d')
    expect(out.origin).toBe('https://a.example\\u{200d}')
  })
})

describe('the badge of a provider that names itself like the browser', () => {
  const CLAIMING_NAMES: ReadonlyArray<readonly [string, string]> = [
    ['seven Braille blanks', `Orivon${'\u2800'.repeat(7)}`],
    ['seven variation selectors', `Orivon${'\ufe0f'.repeat(7)}`],
    ['forty supplement selectors', `Orivon${'\u{e0100}'.repeat(40)}`],
    ['a plain name of seventy characters', `Orivon${'x'.repeat(64)}`]
  ]

  it.each(CLAIMING_NAMES)('keeps the qualifier whole after %s', (_what, name) => {
    const by = normaliseSpec(spec({ badge: { level: 4, by: providerNameShown(name, []) } })).badge?.by ?? ''
    expect(by.endsWith(QUALIFIER)).toBe(true)
    expect(by).toBe(providerNameShown(name, []))
  })
})

describe('the provider named in a badge, as a person reads it before granting', () => {
  const look = (by: string): ProviderLook => ({ by, level: 4, graded: undefined, added: { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined } })

  it('counts a run of white space as one space, so a name padded to be cut short keeps the words after the padding', () => {
    expect(normaliseSpec(spec({ badge: { level: 4, by: `Attila${' '.repeat(60)}Evil Labs` } })).badge?.by).toBe('Attila Evil Labs')
    expect(normaliseSpec(spec({ badge: { level: 4, by: `Attila${'  \t'.repeat(30)}Evil Labs` } })).badge?.by).toBe('Attila Evil Labs')
    const long = normaliseSpec(spec({ badge: { level: 4, by: `Attila ${'x'.repeat(80)}` } })).badge?.by ?? ''
    expect(long).toBe(`Attila ${'x'.repeat(50)}...`)
  })

  it('keeps a qualified name whole, the qualifier included, and never cuts it inside a spelling', () => {
    const qualified = providerNameShown(`Orivon${' '.repeat(40)}Labs`, [])
    expect(normaliseSpec(spec({ badge: { level: 4, by: qualified } })).badge?.by).toBe(qualified)
    expect(qualified).toBe(`Orivon Labs${QUALIFIER}`)
    const spelled = providerNameShown(`Orivon${'⠀'.repeat(6)}`, [])
    expect(normaliseSpec(spec({ badge: { level: 4, by: spelled } })).badge?.by).toBe(spelled)
  })

  it.each([
    ['five Braille blanks', 'Kann⠀⠀⠀⠀⠀x', 'Kann\\u{2800}\\u{2800}\\u{2800}\\u{2800}\\u{2800}x'],
    ['the Hangul filler', 'Kannㅤx', 'Kann\\u{3164}x'],
    ['a left-to-right mark', 'Kann‎x', 'Kann\\u{200e}x'],
    ['an emoji with its presentation selector', 'Kann ❤️', 'Kann ❤\\u{fe0f}']
  ])('spells %s in the provider of an integration asker and keeps the level, as it does for a site', (_what, given, spelled) => {
    const site = normaliseSpec(spec({ badge: { level: 4, by: given } })).badge
    expect(site).toMatchObject({ level: 4, by: spelled })
    const integration = normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: given } } })).badge
    expect(integration).toEqual({ level: 4, by: spelled, integration: { level: 4, by: spelled } })
  })

  it('cuts a run of combining marks in the provider to three, as the confirmation sheet does, for a site and for an integration asker', () => {
    const given = `Orivona${'\u0316'.repeat(32)}`
    const kept = `Orivona${'\u0316'.repeat(3)}`
    expect(normaliseSpec(spec({ badge: { level: 4, by: given } })).badge?.by).toBe(kept)
    const integration = normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: given, look: look(given) } } })).badge
    expect(integration?.integration?.by).toBe(kept)
    expect(integration?.integration?.look).toEqual(look(kept))
  })

  it('keeps the look of an integration asker whose provider has a hidden character in its name', () => {
    const given = 'Kann⠀ㅤx'
    const badge = normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: given, look: look(given) } } })).badge
    expect(badge?.integration?.look).toEqual(look('Kann\\u{2800}\\u{3164}x'))
    expect(badge?.integration?.by).toBe('Kann\\u{2800}\\u{3164}x')
    const other = normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: given, look: look('Kann') } } })).badge
    expect(other?.integration?.look).toBeUndefined()
  })

  it('keeps the whole of an integration asker\'s qualified provider and cuts an unqualified one on a spelling, never inside it', () => {
    const qualified = providerNameShown(`Orivon${'⠀'.repeat(3)}`, [])
    expect(normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: qualified } } })).badge?.integration?.by).toBe(qualified)
    const cut = normaliseSpec(spec({ badge: { level: 4, integration: { level: 4, by: `Kann${'⠀'.repeat(20)}` } } })).badge?.by ?? ''
    expect(cut.endsWith('...')).toBe(true)
    expect(cut).not.toMatch(/\\(?:u(?:\{[0-9a-f]*)?)?\.\.\.$/)
    expect(Array.from(cut).length).toBeLessThanOrEqual(60)
  })
})

describe('sanitizePageText', () => {
  it('caps the number of lines, so a page cannot push the buttons off the panel', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
    const out = sanitizePageText(lines)
    expect(out.split('\n')).toHaveLength(12)
    expect(out.endsWith('\n...')).toBe(true)
  })

  it.each([
    ['a line and paragraph separator', '\u2028'], ['a paragraph separator', '\u2029'], ['a next line', '\u0085'], ['a carriage return', '\r'], ['a carriage return and a line feed', '\r\n']
  ])('counts %s as a line, so a page cannot hide the buttons behind one line of separators', (_name, end) => {
    const out = sanitizePageText(`x${end.repeat(50)}y`)
    expect(out.split('\n')).toHaveLength(12)
    expect(out.endsWith('\n...')).toBe(true)
    expect(sanitizePageText(`a${end}b${end}c`)).toBe('a\nb\nc')
  })

  it('caps the length, with the mark counted within it and a backslash of the page left alone', () => {
    expect(sanitizePageText('y'.repeat(5000)).length).toBe(1000)
    expect(sanitizePageText(`${'y'.repeat(996)}\\u{2`)).toBe(`${'y'.repeat(996)}\\u{2`)
    expect(sanitizePageText(`${'y'.repeat(996)}\\u{200}`)).toBe(`${'y'.repeat(996)}\\...`)
  })
})

describe('normaliseSpec', () => {
  it('names the agent that comes with the browser by its name in the header, and every other origin as it is', () => {
    expect(normaliseSpec(spec({ origin: AGENT_ORIGIN })).origin).toBe('Orivon AI agent (comes with Orivon)')
    expect(normaliseSpec(spec({ origin: 'https://agent.example' })).origin).toBe('https://agent.example')
  })

  it('cleans every string and keeps at most MAX_BUTTONS buttons', () => {
    const out = normaliseSpec(spec({ title: 'T‮', message: 'm\u0001', detail: 'd‏', origin: 'https://a.example‮', buttons: ['a', 'b', 'c', 'd', 'e'], cancelId: 3 }))
    expect(out).toMatchObject({ title: 'T\\u{202e}', message: 'm\\u{1}', detail: 'd\\u{200f}', origin: 'https://a.example\\u{202e}' })
    expect(out.buttons).toHaveLength(MAX_BUTTONS)
  })

  it('keeps cancelId, focus and guarded inside the buttons', () => {
    const out = normaliseSpec(spec({ cancelId: 9, focus: 7, guarded: [0, 5, -1, 0, 1.5] }))
    expect(out.cancelId).toBe(1)
    expect(out.focus).toBe('dialog')
    expect(out.guarded).toEqual([0])
  })

  it('starts a consent question on the panel and a notice on its first button', () => {
    expect(normaliseSpec(spec()).focus).toBe('dialog')
    expect(normaliseSpec(spec({ kind: 'notice', buttons: ['OK'], cancelId: 0 })).focus).toBe(0)
  })

  it('sanitises the text of a page kind as a page wrote it', () => {
    const out = normaliseSpec({ kind: 'page-alert', message: Array.from({ length: 30 }, () => 'x').join('\n'), buttons: ['OK'], cancelId: 0 })
    expect(out.message.split('\n')).toHaveLength(12)
  })

  it('refuses a question with no button', () => {
    expect(() => normaliseSpec(spec({ buttons: [] }))).toThrow(/button/)
  })

  describe('the warning levels', () => {
    it('keeps a plain warning as it was: no double press that nobody asked for', () => {
      const out = normaliseSpec(spec({ warning: true }))
      expect(out.warning).toBe(true)
      expect(out.doublePress).toBeUndefined()
      expect(out.guarded).toEqual([])
    })

    it('keeps the highest level, and puts every button but the way out on a double press, guarded', () => {
      const out = normaliseSpec(spec({ warning: 'highest', buttons: ['Allow', 'Allow once', 'Cancel'], cancelId: 2 }))
      expect(out.warning).toBe('highest')
      expect(out.doublePress).toEqual([0, 1])
      expect(out.guarded).toEqual([0, 1])
    })

    it('adds the two presses even when the caller listed none, and keeps the way out on one press', () => {
      const out = normaliseSpec(spec({ warning: 'highest', doublePress: [] }))
      expect(out.doublePress).toEqual([0])
      expect(out.guarded).toEqual([0])
    })

    it('drops a warning that is neither level', () => {
      expect(normaliseSpec(spec({ warning: false })).warning).toBeUndefined()
      expect(normaliseSpec(spec({ warning: 'high' as unknown as 'highest' })).warning).toBeUndefined()
    })

    it('says which level the panel draws', () => {
      expect(viewOf('a', normaliseSpec(spec())).warning).toBe(false)
      expect(viewOf('a', normaliseSpec(spec({ warning: true }))).warning).toBe(true)
      expect(viewOf('a', normaliseSpec(spec({ warning: 'highest' }))).warning).toBe('highest')
    })

    it('puts the focus of the highest level on the way out, whatever the caller asked for, and leaves a warning\'s alone', () => {
      const buttons = ['Allow', "Don't allow"]
      expect(normaliseSpec(spec({ warning: 'highest', buttons, cancelId: 1, focus: 'dialog' })).focus).toBe(1)
      expect(normaliseSpec(spec({ warning: 'highest', buttons, cancelId: 1, focus: 0 })).focus).toBe(1)
      expect(normaliseSpec(spec({ warning: true, buttons, cancelId: 1, focus: 'dialog' })).focus).toBe('dialog')
    })

    it('holds the highest level to the panel alone, and a plain warning to neither', () => {
      expect(needsPanel(normaliseSpec(spec({ warning: 'highest' })))).toBe(true)
      expect(needsPanel(normaliseSpec(spec({ warning: true })))).toBe(false)
      expect(needsPanel(normaliseSpec(spec()))).toBe(false)
      expect(needsPanel(normaliseSpec({ kind: 'page-alert', message: 'x', buttons: ['OK'], cancelId: 0 }))).toBe(true)
    })
  })
})

describe('viewOf', () => {
  it('carries the guard length and the fields the panel draws', () => {
    const view = viewOf('abc', normaliseSpec(spec({ guarded: [0], origin: 'https://a.example' })))
    expect(view).toMatchObject({ id: 'abc', kind: 'consent', origin: 'https://a.example', guarded: [0], guardMs: GUARD_MS, warning: false })
  })

  const occurrences = (text: string, needle: string): number => text.split(needle).length - 1
  const shown = (view: ReturnType<typeof viewOf>): string => [view.origin, view.title, view.message, view.detail].filter((part) => part !== undefined).join('\n')

  it('names the origin once for a consent question that repeated it as title and last detail line', () => {
    const origin = 'http://127.0.0.1:45429'
    const view = viewOf('abc', normaliseSpec(spec({ origin, title: origin, message: 'This Web3site wants to:', detail: `Claims to be "X".\n- Store files\n${origin}` })))
    expect(occurrences(shown(view), origin)).toBe(1)
    expect(view.origin).toBe(origin)
    expect(view.title).toBeUndefined()
    expect(view.detail).toBe('Claims to be "X".\n- Store files')
  })

  it('keeps a title or a detail that says more than the origin', () => {
    const view = viewOf('abc', normaliseSpec(spec({ origin: 'https://a.example', title: 'Install', detail: 'From https://a.example today' })))
    expect(view).toMatchObject({ title: 'Install', detail: 'From https://a.example today' })
  })

  it('leaves a page question and a spec with no origin as written', () => {
    const page = viewOf('abc', normaliseSpec(spec({ kind: 'page-alert', origin: 'https://a.example', title: 'https://a.example', detail: 'https://a.example' })))
    expect(page).toMatchObject({ title: 'https://a.example', detail: 'https://a.example' })
    const bare = viewOf('abc', normaliseSpec(spec({ title: 'https://a.example', detail: 'https://a.example' })))
    expect(bare).toMatchObject({ title: 'https://a.example', detail: 'https://a.example' })
  })

  it('leaves the spec itself whole, so the native box still names the origin', () => {
    const origin = 'https://a.example'
    const whole = normaliseSpec(spec({ origin, title: origin, detail: `x\n${origin}` }))
    viewOf('abc', whole)
    expect(whole).toMatchObject({ title: origin, detail: `x\n${origin}` })
  })
})

describe('double-press buttons', () => {
  it('keeps the indexes of buttons that exist, and makes each of them guarded', () => {
    const spec = normaliseSpec({ kind: 'consent', message: 'm', buttons: ['Allow', 'No'], cancelId: 1, doublePress: [0, 7, -1, 0.5] })
    expect(spec.doublePress).toEqual([0])
    expect(spec.guarded).toEqual([0])
  })

  it('reaches the panel as a list and a window, empty when the question has none', () => {
    const spec = normaliseSpec({ kind: 'consent', message: 'm', buttons: ['Allow', 'No'], cancelId: 1, doublePress: [0] })
    expect(viewOf('id', spec)).toMatchObject({ doublePress: [0], doublePressMs: 1500 })
    expect(viewOf('id', normaliseSpec({ kind: 'notice', message: 'm', buttons: ['OK'], cancelId: 0 })).doublePress).toEqual([])
  })
})

describe('choices', () => {
  const rows: NonNullable<QuestionSpec['choices']> = [{ id: 'fs', icon: 'fs', message: 'Store files' }, { id: 'id', icon: 'id', message: 'Know who you are', warning: true }]
  const withChoices = (choices: NonNullable<QuestionSpec['choices']>, over: Partial<QuestionSpec> = {}): QuestionSpec => normaliseSpec(spec({ buttons: ['Grant all', 'Close'], cancelId: 1, choices, ...over }))

  it('keeps the rows in order, with a warning only where it was set, and no row on unless it was', () => {
    expect(withChoices(rows).choices).toEqual([{ id: 'fs', icon: 'fs', message: 'Store files' }, { id: 'id', icon: 'id', message: 'Know who you are', warning: true }])
    expect(withChoices([{ id: 'fs', icon: 'fs', message: 'Store files', on: true }]).choices).toEqual([{ id: 'fs', icon: 'fs', message: 'Store files', on: true }])
  })

  it('keeps a row\'s detail, cleaned, and lets a long row through whole', () => {
    const long = 'x'.repeat(3000)
    expect(withChoices([{ id: 'a', icon: 'fs', message: long, detail: 'reach‮' }]).choices).toEqual([{ id: 'a', icon: 'fs', message: long, detail: 'reach\\u{202e}' }])
  })

  it('cleans the text of every row, drops a row with no id or a repeated id, and caps the count', () => {
    const out = withChoices([{ id: 'a', icon: 'fs', message: 'm‮\u0001' }, { id: '', icon: 'fs', message: 'no id' }, { id: 'a', icon: 'fs', message: 'twice' }])
    expect(out.choices).toEqual([{ id: 'a', icon: 'fs', message: 'm\\u{202e}\\u{1}' }])
    const many = withChoices(Array.from({ length: MAX_CHOICES + 10 }, (_, i) => ({ id: `c${String(i)}`, icon: 'fs', message: 'x' })))
    expect(many.choices).toHaveLength(MAX_CHOICES)
  })

  it('cleans the note, and a question without rows has neither field', () => {
    expect(withChoices(rows, { choicesNote: 'together‮' }).choicesNote).toBe('together\\u{202e}')
    const plain = normaliseSpec(spec())
    expect('choices' in plain).toBe(false)
    expect('choicesNote' in plain).toBe(false)
  })

  it('reaches the panel as written', () => {
    const view = viewOf('id', withChoices(rows, { choicesNote: 'note' }))
    expect(view.choices).toEqual(rows)
    expect(view.choicesNote).toBe('note')
    expect(viewOf('id', normaliseSpec(spec())).choices).toBeUndefined()
  })
})

describe('the rows a question may carry', () => {
  const choice = (over: Record<string, unknown> = {}): QuestionChoice => ({ id: 'send', icon: 'fs', message: 'Send', ...over } as QuestionChoice)

  it('keeps a row\'s risk when it is one of the four levels, drops any other, and cleans its tag', () => {
    const out = normaliseSpec(spec({ choices: [choice({ risk: 'severe', tag: 'ETH_NET_0_1‮', fixed: true }), choice({ id: 'b', risk: 'green' }), choice({ id: 'c', tag: '   ' })] }))
    expect(out.choices).toEqual([
      { id: 'send', icon: 'fs', message: 'Send', risk: 'severe', tag: 'ETH_NET_0_1\\u{202e}', fixed: true },
      { id: 'b', icon: 'fs', message: 'Send' },
      { id: 'c', icon: 'fs', message: 'Send' }
    ])
  })

  it('keeps a question\'s own risk only when it is one of the four levels', () => {
    expect(normaliseSpec(spec({ risk: 'high' })).risk).toBe('high')
    expect(normaliseSpec(spec({ risk: 'green' as never })).risk).toBeUndefined()
  })

  it('keeps the look of a badge when every field of it reads again, and drops a look altered on the way', () => {
    const look = { by: 'Attila', level: 4 as const, graded: undefined, added: { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined } }
    expect(normaliseSpec(spec({ badge: { level: 4, by: 'Attila', look } })).badge).toEqual({ level: 4, by: 'Attila', look })
    const altered = { ...look, added: { ...look.added, tone: 'red' } }
    expect(normaliseSpec(spec({ badge: { level: 4, by: 'Attila', look: altered } })).badge).toEqual({ level: 4, by: 'Attila' })
    expect(normaliseSpec(spec({ badge: { level: null, look } })).badge).toEqual({ level: null })
  })

  it('keeps the mark of an integration asker as the mark reads again, and the level and provider as the mark names them', () => {
    expect(normaliseSpec(spec({ badge: { level: 4, by: 'Attila', integration: { level: 4, by: 'Attila' } } })).badge).toEqual({ level: 4, by: 'Attila', integration: { level: 4, by: 'Attila' } })
    expect(normaliseSpec(spec({ badge: { level: null, integration: { level: null, why: 'no-score' } } })).badge).toEqual({ level: null, integration: { level: null, why: 'no-score' } })
    // The mark speaks for the badge: a level or provider beside it that says otherwise is not kept.
    expect(normaliseSpec(spec({ badge: { level: 1, by: 'Kann', integration: { level: 4, by: 'Attila' } } })).badge).toEqual({ level: 4, by: 'Attila', integration: { level: 4, by: 'Attila' } })
  })

  it('draws no badge for an integration mark that does not read again', () => {
    expect(normaliseSpec(spec({ badge: { level: 4, by: 'Attila', integration: { level: 9, by: 'Attila' } as never } })).badge).toBeUndefined()
    expect(normaliseSpec(spec({ badge: { level: 4, by: 'Attila', integration: { level: null } as never } })).badge).toBeUndefined()
  })

  it('keeps a badge with a level from 1 to 4 or none, and the provider only beside a level', () => {
    expect(normaliseSpec(spec({ badge: { level: 4, by: ' Attila‮ ' } })).badge).toEqual({ level: 4, by: 'Attila\\u{202e}' })
    expect(normaliseSpec(spec({ badge: { level: null, by: 'Attila' } })).badge).toEqual({ level: null })
    expect(normaliseSpec(spec({ badge: { level: 9 as never } })).badge).toBeUndefined()
    expect(normaliseSpec(spec({ badge: { level: 3, by: '   ' } })).badge).toEqual({ level: 3 })
  })

  it('keeps an icon only as the data URL of a type the contract names, in the browser\'s own questions', () => {
    const png = `data:image/png;base64,${'iVBORw0KGgo='}`
    expect(normaliseSpec(spec({ icon: png })).icon).toBe(png)
    for (const kind of ['image/webp', 'image/x-icon', 'image/svg+xml']) expect(normaliseSpec(spec({ icon: `data:${kind};base64,AAAA` })).icon).toBeDefined()
    for (const bad of ['https://a.example/i.png', 'data:text/html;base64,AAAA', 'data:image/jpeg;base64,AAAA', 'data:image/png,%89PNG', 'data:image/png;base64,AAAA"onerror="x', 'data:image/png;base64,', 'javascript:alert(1)', `data:image/png;base64,${'A'.repeat(90_000)}`]) {
      expect(normaliseSpec(spec({ icon: bad })).icon, bad.slice(0, 40)).toBeUndefined()
    }
    expect(normaliseSpec(spec({ kind: 'page-confirm', icon: png })).icon).toBeUndefined()
  })

  it('keeps at most MAX_FACTS facts, cleaned, none empty', () => {
    const out = normaliseSpec(spec({ facts: ['What it learns: addresses‮', '   ', 'b', 'c', 'd', 'e'] }))
    expect(out.facts).toEqual(['What it learns: addresses\\u{202e}', 'b', 'c', 'd'])
    expect(out.facts).toHaveLength(MAX_FACTS)
    expect(normaliseSpec(spec({ facts: ['  '] })).facts).toBeUndefined()
  })

  it('keeps at most MAX_OPTIONS options with unique ids and exactly one selected: the first marked, else the first', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, message: `Option ${i}`, ...(i === 3 || i === 5 ? { selected: true } : {}) }))
    const out = normaliseSpec(spec({ options: [...many, { id: 'o0', message: 'again' }] })).options ?? []
    expect(out).toHaveLength(MAX_OPTIONS)
    expect(out.filter((option) => option.selected === true).map((option) => option.id)).toEqual(['o3'])
    const none = normaliseSpec(spec({ options: [{ id: 'x', message: 'X' }, { id: 'y', message: 'Y', tag: 'L4' }] })).options
    expect(none).toEqual([{ id: 'x', message: 'X', selected: true }, { id: 'y', message: 'Y', tag: 'L4' }])
    expect(normaliseSpec(spec({ options: [{ id: '', message: 'nameless' }] })).options).toBeUndefined()
  })

  it('keeps an option\'s score when it is a level or null, and drops any other', () => {
    const out = normaliseSpec(spec({ options: [{ id: 'a', message: 'A', score: 4 }, { id: 'b', message: 'B', score: null }, { id: 'c', message: 'C', score: 7 as never }, { id: 'd', message: 'D' }] })).options ?? []
    expect(out.map((option) => option.score)).toEqual([4, null, undefined, undefined])
    expect(out[2]).not.toHaveProperty('score')
  })

  it('keeps the buttons that turn double-press inside the buttons, guarded, and not twice', () => {
    const out = normaliseSpec(spec({ buttons: ['Once', 'Allow', 'No'], cancelId: 2, doublePress: [1], doublePressWhenRisky: [0, 1, 7, 0] }))
    expect(out.doublePressWhenRisky).toEqual([0])
    expect(out.guarded).toEqual([1, 0])
    expect(normaliseSpec(spec({ doublePressNote: 'x' })).doublePressNote).toBeUndefined()
    expect(normaliseSpec(spec({ doublePress: [0], doublePressNote: 'Press Allow twice' })).doublePressNote).toBe('Press Allow twice')
  })

  it('keeps a link cleaned and cut to its length, and drops one that is empty or on a page question', () => {
    expect(normaliseSpec(spec({ link: '  Open a preview‮  ' })).link).toBe('Open a preview\\u{202e}')
    expect(normaliseSpec(spec({ link: 'x'.repeat(200) })).link).toHaveLength(80)
    expect(normaliseSpec(spec({ link: '   ' })).link).toBeUndefined()
    expect(normaliseSpec(spec()).link).toBeUndefined()
    expect(normaliseSpec(spec({ kind: 'page-prompt', link: 'Open it' })).link).toBeUndefined()
    expect(viewOf('q', normaliseSpec(spec({ link: 'Open a preview' })))).toMatchObject({ link: 'Open a preview' })
    expect(viewOf('q', normaliseSpec(spec()))).not.toHaveProperty('link')
  })

  it('hands the view every row field, with nothing for a question that has none', () => {
    const plain = viewOf('q', normaliseSpec(spec()))
    expect(plain).toMatchObject({ risk: undefined, badge: undefined, facts: [], options: undefined, doublePressWhenRisky: [], doubleNote: '' })
    const full = viewOf('q', normaliseSpec(spec({ risk: 'high', badge: { level: 4, by: 'Attila' }, facts: ['A: b'], doublePress: [0], doublePressNote: 'Press Allow twice' })))
    expect(full).toMatchObject({ risk: 'high', badge: { level: 4, by: 'Attila' }, facts: ['A: b'], doublePress: [0], doubleNote: 'Press Allow twice' })
  })

  it('hands the view the icon main kept, and none otherwise', () => {
    expect(viewOf('q', normaliseSpec(spec()))).not.toHaveProperty('icon')
    expect(viewOf('q', normaliseSpec(spec({ icon: 'data:image/png;base64,AAAA' }))).icon).toBe('data:image/png;base64,AAAA')
  })
})

describe('what an asker may change in an open question', () => {
  const SWITCH = 'Use a separate address for this site'
  const NONE: QuestionChange = { detail: undefined, facts: undefined, options: undefined, optionsLabel: undefined, checkboxLabel: undefined }

  it('adds the switch of a choice of the person\'s own to a question drawn without one, cleaned as it is when asked', () => {
    const changed = normaliseSpec(changedSpec(spec(), { ...NONE, checkboxLabel: `${SWITCH}\u202e` }))
    expect(changed.checkboxLabel).toBe(`${SWITCH}\\u{202e}`)
    expect(viewOf('q', changed).checkboxLabel).toBe(`${SWITCH}\\u{202e}`)
  })

  it('never takes a switch away: the question that has one keeps it, and its words, whatever the change says', () => {
    const asked = spec({ checkboxLabel: SWITCH })
    expect(changedSpec(asked, NONE).checkboxLabel).toBe(SWITCH)
    expect(changedSpec(asked, { ...NONE, checkboxLabel: 'Another words' }).checkboxLabel).toBe(SWITCH)
  })

  it('adds no switch when the change names none', () => {
    expect(changedSpec(spec(), NONE)).not.toHaveProperty('checkboxLabel')
  })
})
