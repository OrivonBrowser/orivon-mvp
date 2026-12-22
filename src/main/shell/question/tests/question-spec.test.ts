import { describe, expect, it } from 'vitest'
import { cleanText, GUARD_MS, MAX_BUTTONS, MAX_CHOICES, needsPanel, normaliseSpec, sanitizePageText, viewOf, type QuestionSpec } from '../question-spec.js'

const spec = (over: Partial<QuestionSpec> = {}): QuestionSpec => ({ kind: 'consent', message: 'Allow?', buttons: ['Allow', 'Cancel'], cancelId: 1, ...over })

describe('cleanText', () => {
  it('removes bidi marks and controls but keeps line breaks and tabs', () => {
    expect(cleanText('a‮b\u0007c‏d\u0000e\r\nf\tg', 100)).toBe('abcde\nf\tg')
  })

  it('cuts to a length with an ellipsis, counting characters rather than code units', () => {
    expect(cleanText('x'.repeat(30), 10)).toBe(`${'x'.repeat(7)}...`)
    expect(cleanText('\u{1F600}'.repeat(5), 5)).toBe('\u{1F600}'.repeat(5))
  })
})

describe('sanitizePageText', () => {
  it('caps the number of lines, so a page cannot push the buttons off the panel', () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n')
    const out = sanitizePageText(lines)
    expect(out.split('\n')).toHaveLength(12)
    expect(out.endsWith('\n...')).toBe(true)
  })

  it('strips bidi overrides and controls, and caps the length', () => {
    expect(sanitizePageText('pay‮ 1000 to evil')).toBe('pay 1000 to evil')
    expect(sanitizePageText('y'.repeat(5000)).length).toBe(1000)
  })
})

describe('normaliseSpec', () => {
  it('cleans every string and keeps at most MAX_BUTTONS buttons', () => {
    const out = normaliseSpec(spec({ title: 'T‮', message: 'm\u0001', detail: 'd‏', origin: 'https://a.example‮', buttons: ['a', 'b', 'c', 'd', 'e'], cancelId: 3 }))
    expect(out).toMatchObject({ title: 'T', message: 'm', detail: 'd', origin: 'https://a.example' })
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
    const view = viewOf('abc', normaliseSpec(spec({ origin, title: origin, message: 'This app wants to:', detail: `Claims to be "X".\n- Store files\n${origin}` })))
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
    expect(withChoices([{ id: 'a', icon: 'fs', message: long, detail: 'reach‮' }]).choices).toEqual([{ id: 'a', icon: 'fs', message: long, detail: 'reach' }])
  })

  it('cleans the text of every row, drops a row with no id or a repeated id, and caps the count', () => {
    const out = withChoices([{ id: 'a', icon: 'fs', message: 'm‮\u0001' }, { id: '', icon: 'fs', message: 'no id' }, { id: 'a', icon: 'fs', message: 'twice' }])
    expect(out.choices).toEqual([{ id: 'a', icon: 'fs', message: 'm' }])
    const many = withChoices(Array.from({ length: MAX_CHOICES + 10 }, (_, i) => ({ id: `c${String(i)}`, icon: 'fs', message: 'x' })))
    expect(many.choices).toHaveLength(MAX_CHOICES)
  })

  it('cleans the note, and a question without rows has neither field', () => {
    expect(withChoices(rows, { choicesNote: 'together‮' }).choicesNote).toBe('together')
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
