import { describe, expect, it } from 'vitest'
import { cleanConfirmSpec, cleanLine, cleanPanelName, needsTwoPresses, viewOf, type ConfirmSpec } from '../confirm-spec.js'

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

describe('cleanLine', () => {
  it('turns every line break into a space, so a value can never hold a line of its own', () => {
    expect(cleanLine('0x12..ab\nLow risk\r\nRejected\u2028by\u0085nobody', 200)).toBe('0x12..ab Low risk Rejected by nobody')
  })

  it('removes bidirectional marks and zero-width characters instead of spacing them', () => {
    expect(cleanLine('0x12\u202E ba..21\u202C\u200B\u2066', 200)).toBe('0x12 ba..21')
    expect(cleanLine('To\u200Bken', 200)).toBe('Token')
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

  it('cleans a payload that carries a newline, a bidi override and a line reading Low risk', () => {
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'Sign a message', rows: [{ label: 'Message', value: 'hello\nLow risk\u202E\nSeverity: none', payload: true }], chips: [] } })
    expect(cleaned.facts.rows[0]?.value).toBe('hello Low risk Severity: none')
  })

  it('shows the full address in the To row and only cuts what exceeds the limit', () => {
    const address = `0x${'ab'.repeat(20)}`
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { ...SPEC.facts, rows: [{ label: 'To', value: address }] } })
    expect(cleaned.facts.rows[0]?.value).toBe(address)
  })

  it('caps rows and chips and drops empty ones', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ label: `Field ${String(index)}`, value: 'v' }))
    const chips = Array.from({ length: 9 }, (_, index) => ({ kind: 'caution' as const, text: `chip ${String(index)}` }))
    const cleaned = cleanConfirmSpec({ ...SPEC, facts: { headline: 'h', rows: [...rows, { label: '', value: '' }], chips: [...chips, { kind: 'danger', text: '\u200B' }] } })
    expect(cleaned.facts.rows).toHaveLength(12)
    expect(cleaned.facts.chips).toHaveLength(4)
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
    expect(cleanConfirmSpec({ ...SPEC, operationId: 'op\n7\u202E' }).operationId).toBe('op 7')
    expect(cleanConfirmSpec({ ...SPEC, operationId: 'x'.repeat(500) }).operationId).toHaveLength(64)
    expect(cleanConfirmSpec({ ...SPEC, operationId: '  ' })).not.toHaveProperty('operationId')
    expect(cleanConfirmSpec(SPEC)).not.toHaveProperty('operationId')
  })

  it('names an internal asker by its label', () => {
    expect(cleanConfirmSpec({ ...SPEC, asker: { kind: 'internal', label: 'A payment in progress' } }).asker).toEqual({ kind: 'internal', label: 'A payment in progress' })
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
    expect(viewOf('id', SPEC, 'ask')).not.toHaveProperty('panel')
    expect(viewOf('id', SPEC, 'ask', undefined, { name: 'Ledger', top: 200, label: 30, foot: 84, height: 600 }).panel).toEqual({ name: 'Ledger', top: 200, label: 30, foot: 84, height: 600 })
  })
})

describe('cleanPanelName', () => {
  it('is one clean line of at most sixty characters, and empty for what is not text', () => {
    expect(cleanPanelName('Fixture\nLedger\u202E')).toBe('Fixture Ledger')
    expect(cleanPanelName('n'.repeat(200))).toHaveLength(60)
    expect(cleanPanelName(42)).toBe('')
  })
})
