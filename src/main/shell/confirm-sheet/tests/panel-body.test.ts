import { describe, expect, it } from 'vitest'
import { panelOf, withoutPanel } from '../panel-body.js'
import type { ConfirmBody } from '../confirm-spec.js'

const NAMED = { origin: 'https://keys.eth', path: '/panel.html' }
const STEP = { number: 1, facts: { headline: 'Send 1 ETH', rows: [], chips: [] }, risk: 'low' as const, score: 'not rated' as const, checks: [], gas: '21,000' }
const SERIES: ConfirmBody = { kind: 'series', title: 'Open a position', steps: [STEP] }

describe('the panel a body names', () => {
  it('is the page of an integration body, and the one a series names beside its steps', () => {
    expect(panelOf({ kind: 'integration', ...NAMED })).toEqual(NAMED)
    expect(panelOf({ ...SERIES, panel: NAMED } as ConfirmBody)).toEqual(NAMED)
  })

  it('is none for a series that names none, and for every other body', () => {
    expect(panelOf(SERIES)).toBeUndefined()
    expect(panelOf({ kind: 'shell' })).toBeUndefined()
    expect(panelOf({ kind: 'payment', amount: '1 USD', routes: [], canWaive: false, waived: false, earlier: [] } as unknown as ConfirmBody)).toBeUndefined()
  })
})

describe('the body the sheet draws when the panel is not there', () => {
  it('is the shell\'s own for an integration body, and the series with its steps alone, both the very bodies they were without the panel', () => {
    expect(withoutPanel({ kind: 'integration', ...NAMED })).toEqual({ kind: 'shell' })
    const fallback = withoutPanel({ ...SERIES, panel: NAMED } as ConfirmBody)
    expect(fallback).toEqual(SERIES)
    expect(fallback).not.toHaveProperty('panel')
  })

  it('leaves a body that names no panel as it is', () => {
    expect(withoutPanel(SERIES)).toBe(SERIES)
    const shell: ConfirmBody = { kind: 'shell' }
    expect(withoutPanel(shell)).toBe(shell)
  })
})
