import { describe, expect, it } from 'vitest'
import { viewOf } from '../../../../main/shell/confirm-sheet/confirm-spec.js'
import { asCamera, asPanelBands, escapeOn, explainsCaption, failureWords, GRANTS_POWER_TAG, headlineQuoted, isConfirmView, isFailureKind, MOVES_VALUE_TAG, moreItemsText, moreParamsText, panelNamed, riskWordOf, saysLabel, SERIES_CLOSING, SITE_SERIES_CAPTION, SITE_STEP_CAPTION, stepName, stepScoreText, shownByParts, shownByText, UNPROTECTED_LINE, waitingWords, withoutPanel } from '../view.js'

const VIEW = {
  id: 'c1',
  asker: { kind: 'site', origin: 'https://shop.eth', scoreLevel: 1 },
  verb: 'pay 25.00 USD',
  code: 'PAY_0_1',
  facts: { headline: 'Pay 25.00 USD', rows: [{ label: 'Amount', value: '25.00 USD' }], chips: [] },
  operationScore: 'not rated',
  risk: 'high',
  riskWord: 'High risk',
  body: { kind: 'shell' },
  confirmLabel: 'Pay',
  doublePress: true,
  guardMs: 500,
  doublePressMs: 3000,
  minSecondPressMs: 300,
  phase: 'ask'
}

describe('isConfirmView and who read the facts', () => {
  it('takes a view with no reader, with a named reader with or without a level, and refuses a reader of any other shape', () => {
    expect(isConfirmView({ ...VIEW, readBy: { name: 'Their Crypto', level: 2, quoted: true } })).toBe(true)
    expect(isConfirmView({ ...VIEW, readBy: { name: 'Orivon Nostr', level: null, quoted: false } })).toBe(true)
    for (const bad of [null, 'Their Crypto', {}, { name: 'x', level: 2 }, { name: 'x', level: 9, quoted: true }, { name: 'x', level: 2, quoted: 'yes' }, { name: 4, level: 2, quoted: true }]) expect(isConfirmView({ ...VIEW, readBy: bad })).toBe(false)
  })
})

describe('the facts of a view that holds an installed Crypto\'s words', () => {
  const facts = (over: Record<string, unknown>) => ({ ...VIEW.facts, ...over })

  it('takes a chip marked as the Crypto\'s and a headline marked as the browser\'s, only when each is exactly true', () => {
    expect(isConfirmView({ ...VIEW, facts: facts({ chips: [{ kind: 'danger', text: 'x', quoted: true }], shellHeadline: true }) })).toBe(true)
    for (const bad of [false, 'yes', 1, null]) {
      expect(isConfirmView({ ...VIEW, facts: facts({ chips: [{ kind: 'danger', text: 'x', quoted: bad }] }) })).toBe(false)
      expect(isConfirmView({ ...VIEW, facts: facts({ shellHeadline: bad }) })).toBe(false)
    }
  })

  it('draws the headline as the Crypto\'s quote while the Crypto wrote it, and never once the browser wrote it over the Crypto\'s', () => {
    const readBy = { name: 'Their Crypto', level: 2 as const, quoted: true }
    expect(headlineQuoted({ readBy, facts: VIEW.facts })).toBe(true)
    expect(headlineQuoted({ readBy, facts: { ...VIEW.facts, shellHeadline: true } })).toBe(false)
    expect(headlineQuoted({ readBy: { ...readBy, quoted: false }, facts: VIEW.facts })).toBe(false)
    expect(headlineQuoted({ facts: VIEW.facts })).toBe(false)
  })
})

describe('isConfirmView and the Unprotected mark', () => {
  it('takes a view with the mark set to true, or with none, and nothing else', () => {
    expect(isConfirmView(VIEW)).toBe(true)
    expect(isConfirmView({ ...VIEW, unprotected: true })).toBe(true)
    for (const bad of [false, 'yes', 1, null]) expect(isConfirmView({ ...VIEW, unprotected: bad })).toBe(false)
  })

  it('takes the room main sends for the sheet as a number of pixels, or none, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, room: 468 })).toBe(true)
    expect(isConfirmView({ ...VIEW, room: 280 })).toBe(true)
    for (const bad of ['468', -1, Number.NaN, Infinity, 100_000, null, {}]) expect(isConfirmView({ ...VIEW, room: bad })).toBe(false)
  })

  it('takes the words of an AI agent as text, empty or not, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, agentWords: 'Keep the note' })).toBe(true)
    expect(isConfirmView({ ...VIEW, agentWords: '' })).toBe(true)
    for (const bad of [7, null, true, ['x']]) expect(isConfirmView({ ...VIEW, agentWords: bad })).toBe(false)
  })

  it('says what the mark means without naming a cause the sheet cannot know', () => {
    expect(UNPROTECTED_LINE).toContain('plain HTTP')
    expect(UNPROTECTED_LINE).toContain('nothing could check')
  })
})

describe('isConfirmView and the sentences about earlier payments', () => {
  const PAYMENT = { kind: 'payment', amount: '25.00 USD', routes: [], canWaive: false, waived: false, earlier: ['An earlier payment may still arrive.'] }

  it('takes a payment body whose earlier payments are a list of text, empty or not, and nothing else', () => {
    expect(isConfirmView({ ...VIEW, body: PAYMENT })).toBe(true)
    expect(isConfirmView({ ...VIEW, body: { ...PAYMENT, earlier: [] } })).toBe(true)
    for (const bad of [undefined, 'An earlier payment', [1], [null], {}]) expect(isConfirmView({ ...VIEW, body: { ...PAYMENT, earlier: bad } })).toBe(false)
  })
})

describe('isConfirmView and the explanation of a call', () => {
  const EXPLAINED = {
    by: 'Attila',
    signature: 'register(label, owner)',
    sentence: [{ text: 'Buy ' }, { value: 'qaregister' }, { text: ' for good' }],
    params: [{ name: 'label', value: 'qaregister' }],
    more: 0,
    note: 'Takes a price.',
    movesValue: true,
    grantsPower: false
  }

  it('takes a view with an explanation of the shape main sends, or with none', () => {
    expect(isConfirmView({ ...VIEW, explained: EXPLAINED })).toBe(true)
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, note: undefined } })).toBe(true)
    expect(isConfirmView(VIEW)).toBe(true)
  })

  it('takes nothing else for an explanation', () => {
    const { by: _by, ...noProvider } = EXPLAINED
    const bad: unknown[] = [
      null, 'x', [], noProvider,
      { ...EXPLAINED, signature: 3 }, { ...EXPLAINED, sentence: 'Buy' }, { ...EXPLAINED, sentence: [{ text: 1 }] }, { ...EXPLAINED, sentence: [{}] }, { ...EXPLAINED, sentence: [null] },
      { ...EXPLAINED, params: [{ name: 'a' }] }, { ...EXPLAINED, params: {} }, { ...EXPLAINED, more: -1 }, { ...EXPLAINED, more: 1.5 }, { ...EXPLAINED, more: '2' },
      { ...EXPLAINED, note: 4 }, { ...EXPLAINED, movesValue: 'yes' }, { ...EXPLAINED, grantsPower: undefined },
      { ...EXPLAINED, items: 'x' }, { ...EXPLAINED, items: { sentences: 'x', more: 0 } }, { ...EXPLAINED, items: { sentences: ['x'], more: 0 } }, { ...EXPLAINED, items: { sentences: [[{}]], more: 0 } },
      { ...EXPLAINED, items: { sentences: [[{ text: 1 }]], more: 0 } }, { ...EXPLAINED, items: { sentences: [], more: -1 } }, { ...EXPLAINED, items: { sentences: [], more: 1.5 } }, { ...EXPLAINED, items: { sentences: [] } }
    ]
    for (const explained of bad) expect(isConfirmView({ ...VIEW, explained }), JSON.stringify(explained)).toBe(false)
  })

  it('takes the sentences of the calls a call makes', () => {
    const items = { sentences: [[{ text: 'Point ' }, { value: 'alice.eth' }], [{ text: 'Set a text' }]], more: 2 }
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, items } })).toBe(true)
    expect(isConfirmView({ ...VIEW, explained: { ...EXPLAINED, items: { sentences: [], more: 0 } } })).toBe(true)
  })

  it('words the block from the provider\'s name', () => {
    expect(explainsCaption('Attila')).toBe('Attila explains')
    expect(saysLabel('Attila')).toBe('What Attila says')
    expect(MOVES_VALUE_TAG).toBe('Moves value')
    expect(GRANTS_POWER_TAG).toBe('Grants power')
    expect(moreParamsText(4)).toBe('+4 more')
    expect(moreItemsText(2)).toBe('and 2 more')
  })
})

describe('isConfirmView and the steps of a series', () => {
  const STEP = {
    number: 1,
    facts: { headline: 'Call register(label) on 0x22..22', rows: [{ label: 'To', value: '0x2222' }, { label: 'label', value: 'qaregister', payload: true }], chips: [{ kind: 'caution', text: 'New contract' }] },
    risk: 'medium',
    score: { level: 3, provider: 'Attila' },
    explained: { by: 'Attila', signature: 'register(label)', sentence: [{ text: 'Buy ' }, { value: 'qaregister' }], params: [], more: 0, movesValue: true, grantsPower: false },
    label: 'Reserve the name',
    checks: ['Sent only if balanceOf on 0xAbCd...1234 still answers your address'],
    gas: '120,000'
  }
  const SERIES = { kind: 'series', title: 'Register qaregister.example', steps: [STEP, { ...STEP, number: 2, score: 'not rated', explained: undefined, label: undefined, checks: [] }] }

  it('takes a series body of the shape main sends, with or without a title, a label, a provider\'s sentence and checks', () => {
    expect(isConfirmView({ ...VIEW, body: SERIES })).toBe(true)
    expect(isConfirmView({ ...VIEW, body: { ...SERIES, title: undefined } })).toBe(true)
  })

  it('takes nothing else for a series: no steps, a step of another shape, a check that is not text', () => {
    const bad: unknown[] = [
      { ...SERIES, steps: [] }, { ...SERIES, steps: 'x' }, { ...SERIES, steps: [null] }, { ...SERIES, title: 4 },
      { ...SERIES, steps: [{ ...STEP, number: '1' }] }, { ...SERIES, steps: [{ ...STEP, facts: 'x' }] }, { ...SERIES, steps: [{ ...STEP, risk: 'fine' }] },
      { ...SERIES, steps: [{ ...STEP, score: { level: 9 } }] }, { ...SERIES, steps: [{ ...STEP, explained: { by: 'Attila' } }] }, { ...SERIES, steps: [{ ...STEP, label: 3 }] },
      { ...SERIES, steps: [{ ...STEP, checks: 'Sent only if x' }] }, { ...SERIES, steps: [{ ...STEP, checks: [1] }] }, { ...SERIES, steps: [{ ...STEP, gas: 120_000 }] }
    ]
    for (const body of bad) expect(isConfirmView({ ...VIEW, body }), JSON.stringify(body)).toBe(false)
  })

  it('takes the panel a series names, a pair of texts, or none, and nothing else', () => {
    const named = { origin: 'https://keys.eth', path: '/panel.html' }
    expect(isConfirmView({ ...VIEW, body: { ...SERIES, panel: named } })).toBe(true)
    expect(isConfirmView({ ...VIEW, body: { ...SERIES, panel: undefined } })).toBe(true)
    for (const bad of [null, 'https://keys.eth/panel.html', 7, [], {}, { origin: 'https://keys.eth' }, { path: '/panel.html' }, { origin: 1, path: '/panel.html' }, { origin: 'https://keys.eth', path: null }]) {
      expect(isConfirmView({ ...VIEW, body: { ...SERIES, panel: bad } }), JSON.stringify(bad)).toBe(false)
    }
  })

  it('names the panel a body asks to have laid under it: an integration body\'s, or a series\', and none for the others', () => {
    const named = { origin: 'https://keys.eth', path: '/panel.html' }
    expect(panelNamed({ kind: 'integration', ...named })).toEqual(named)
    expect(panelNamed({ ...SERIES, panel: named } as never)).toEqual(named)
    expect(panelNamed(SERIES as never)).toBeUndefined()
    expect(panelNamed({ kind: 'shell' })).toBeUndefined()
    expect(panelNamed(VIEW.body as never)).toBeUndefined()
  })

  it('takes the panel away from the body the sheet falls back to when the panel goes, and keeps every step', () => {
    const named = { origin: 'https://keys.eth', path: '/panel.html' }
    expect(withoutPanel({ kind: 'integration', ...named })).toEqual({ kind: 'shell' })
    const fallback = withoutPanel({ ...SERIES, panel: named } as never)
    expect(fallback).toEqual(SERIES)
    expect(fallback).not.toHaveProperty('panel')
    expect(withoutPanel(SERIES as never)).toEqual(SERIES)
    expect(withoutPanel({ kind: 'shell' })).toEqual({ kind: 'shell' })
  })

  it('numbers a step by its place in the whole', () => {
    expect(stepName(1, 6)).toBe('Step 1 of 6')
    expect(stepName(8, 8)).toBe('Step 8 of 8')
  })

  it('words a step\'s contract score like the operation\'s, for the same levels and the same provider', () => {
    expect(stepScoreText({ level: 3, provider: 'Attila' })).toBe('Contract L3 (Attila)')
    expect(stepScoreText({ level: 1 })).toBe('Contract L1')
    expect(stepScoreText('not rated')).toBe('Contract not rated')
  })

  it('words a step\'s risk as the sheet words its own, for all four levels', () => {
    const spec = { asker: { kind: 'internal' as const, label: 'Orivon' }, verb: 'v', code: 'C', facts: { headline: 'h', rows: [], chips: [] }, operationScore: 'not rated' as const, body: { kind: 'shell' as const } }
    for (const risk of ['low', 'medium', 'high', 'severe'] as const) expect(riskWordOf(risk)).toBe(viewOf('id', { ...spec, risk }, 'ask').riskWord)
  })

  it('says whose words the boxes hold, and what the browser does with the series, in the shell\'s own voice', () => {
    expect(SITE_STEP_CAPTION).toBe('The site calls this step')
    expect(SITE_SERIES_CAPTION).toBe('The site calls this series')
    expect(SERIES_CLOSING).toBe('Each step is sent only after the one before is in a block and succeeded. If a step fails or a condition no longer holds, nothing after it is sent.')
  })
})

describe('the words of a waiting sheet', () => {
  it('are the account\'s own wait, a payment\'s own wait, or the line main put under the sheet', () => {
    expect(waitingWords({ ...VIEW, phase: 'waiting' } as never)).toBe('Waiting for your account...')
    expect(waitingWords({ ...VIEW, phase: 'waiting', body: { kind: 'payment' } } as never)).toBe('Getting your payment ready...')
    expect(waitingWords({ ...VIEW, phase: 'waiting', note: 'Reading alice.eth again...' } as never)).toBe('Reading alice.eth again...')
  })

  it('come from a view that takes the line as text and nothing else', () => {
    expect(isConfirmView({ ...VIEW, phase: 'waiting', note: 'Reading alice.eth again...' })).toBe(true)
    for (const bad of [7, null, true, ['x']]) expect(isConfirmView({ ...VIEW, note: bad })).toBe(false)
  })
})

describe('what Escape does on the sheet', () => {
  it('is the person\'s Cancel while a sheet that offers one waits for the account', () => {
    expect(escapeOn({ phase: 'waiting', cancellable: true })).toBe('cancel')
  })

  it('does nothing while a sheet with no Cancel waits, so the sheet stays until the account answers', () => {
    expect(escapeOn({ phase: 'waiting' })).toBe('keep')
    expect(escapeOn({ phase: 'waiting', cancellable: undefined })).toBe('keep')
  })

  it('is left to the overlay, which closes the sheet as a Reject, in every other phase, and when nothing is shown', () => {
    for (const phase of ['ask', 'failed'] as const) expect(escapeOn({ phase, cancellable: true })).toBe('close')
    expect(escapeOn(undefined)).toBe('close')
  })
})

describe('the words of a failed sheet', () => {
  it('puts the Account first for a failure of the Account, and says a refusal of the browser as it came, alone', () => {
    expect(failureWords('No device', undefined)).toBe('Your account could not sign: No device')
    expect(failureWords(undefined, undefined)).toBe('Your account could not sign: it gave no reason')
    expect(failureWords('Nothing was sent. Look the name up again before you send.', 'browser')).toBe('Nothing was sent. Look the name up again before you send.')
    expect(failureWords(undefined, 'browser')).toBe('Orivon stopped this, and nothing was sent.')
  })

  it('takes the kind of a failure as the one fixed word, or none, and nothing else', () => {
    expect(isFailureKind('browser')).toBe(true)
    expect(isFailureKind(undefined)).toBe(true)
    for (const bad of ['recheck', 'Browser', '', 'could not sign', 1, null, {}]) expect(isFailureKind(bad)).toBe(false)
    expect(isConfirmView({ ...VIEW, phase: 'failed', failure: 'x', failureKind: 'browser' })).toBe(true)
    expect(isConfirmView({ ...VIEW, phase: 'failed', failure: 'x', failureKind: 'sign' })).toBe(false)
    expect(isConfirmView({ ...VIEW, phase: 'failed', failure: 'x', failureKind: 7 })).toBe(false)
  })
})

describe('the line over an Account\'s panel', () => {
  it('names the Account and the origin the browser vouches for, with the camera as a part of its own only while it is on', () => {
    expect(shownByParts('Signer', 'https://signer.example')).toEqual({ name: 'Shown by Signer', origin: '(https://signer.example)' })
    expect(shownByParts('Signer', 'https://signer.example', true)).toEqual({ name: 'Shown by Signer', camera: ', camera on', origin: '(https://signer.example)' })
    expect(shownByText('Signer', 'https://signer.example')).toBe('Shown by Signer (https://signer.example)')
    expect(shownByText('Signer', 'https://signer.example', true)).toBe('Shown by Signer, camera on (https://signer.example)')
  })

  it('takes the camera event main sends and nothing else', () => {
    expect(asCamera({ type: 'camera', id: 'c1', on: true })).toEqual({ id: 'c1', on: true })
    expect(asCamera({ type: 'camera', id: 'c1', on: false })).toEqual({ id: 'c1', on: false })
    for (const bad of [null, 'camera', {}, { type: 'camera', id: 'c1' }, { type: 'camera', id: 1, on: true }, { type: 'camera', id: 'c1', on: 'yes' }, { type: 'camera', id: 'c1', on: true, extra: 1 }, { type: 'strip', id: 'c1', on: true }]) expect(asCamera(bad)).toBeUndefined()
  })
})

describe('the top band and height main gives the sheet that carries a panel', () => {
  it('takes the event main sends when the window or the panel changes them, with numbers no taller than any window, and nothing else', () => {
    expect(asPanelBands({ type: 'panel-bands', id: 'c1', top: 300, height: 820 })).toEqual({ id: 'c1', top: 300, height: 820 })
    expect(asPanelBands({ type: 'panel-bands', id: 'c1', top: 300.5, height: 600.5 })).toEqual({ id: 'c1', top: 300.5, height: 600.5 })
    const ok = { type: 'panel-bands', id: 'c1', top: 300, height: 700 }
    const bad = [null, 'panel-bands', {}, { type: 'panel-bands', id: 'c1', height: 700 }, { type: 'panel-bands', id: 'c1', top: 300 }, { ...ok, id: 1 }, { ...ok, height: '700' }, { ...ok, top: '300' }, { ...ok, height: -1 }, { ...ok, top: -1 },
      { ...ok, height: Number.NaN }, { ...ok, top: Infinity }, { ...ok, height: 2001 }, { ...ok, top: 2001 }, { ...ok, extra: 1 }, { type: 'panel-height', id: 'c1', height: 700 }, { ...ok, type: 'room' }]
    for (const event of bad) expect(asPanelBands(event)).toBeUndefined()
  })
})
