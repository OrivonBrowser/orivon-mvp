import { describe, expect, it } from 'vitest'
import { NAME_CALL_CODE_CHANGED } from '../../../wallet/eth/decoders/name-calls.js'
import type { ConfirmFacts } from '../../shell/confirm-sheet/confirm-spec.js'
import { withChangedCodeDanger } from '../name-call-sheet.js'

const FACTS: ConfirmFacts = {
  headline: 'Contract call (unknown function 0x787c7cf2)',
  rows: [{ label: 'Network', value: 'Ethereum (1)' }],
  chips: [{ kind: 'caution', text: 'The network fee is very high' }, { kind: 'caution', text: NAME_CALL_CODE_CHANGED }]
}

describe('what the sheet says of a contract whose code is not the code that was checked', () => {
  it('draws the reader\'s caution as a danger, first, and keeps every other chip as it was', () => {
    expect(withChangedCodeDanger(FACTS).chips).toEqual([{ kind: 'danger', text: NAME_CALL_CODE_CHANGED }, { kind: 'caution', text: 'The network fee is very high' }])
    expect(withChangedCodeDanger(FACTS).rows).toBe(FACTS.rows)
  })

  it('adds nothing to facts that carry no such caution', () => {
    const plain: ConfirmFacts = { ...FACTS, chips: [{ kind: 'caution', text: 'The network fee is very high' }] }
    expect(withChangedCodeDanger(plain)).toBe(plain)
  })
})
