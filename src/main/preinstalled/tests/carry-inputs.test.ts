import { describe, expect, it } from 'vitest'
import { carryInputsOf } from '../carry-inputs.js'

type Args = Parameters<typeof carryInputsOf>

function inputs (integrations: unknown) {
  const ctx = { privateSession: false, broker: undefined, integrations, app: { getPath: () => '/no-profile' } }
  return carryInputsOf(ctx as unknown as Args[0], {} as Args[1], {} as Args[2])
}

describe('the integrations that let one row alone answer them', () => {
  it('are named as the person reads them, each once for a row, and those that chose another row are left out', () => {
    const grants = [
      { principal: 'a', providerOverrides: { LLM_0_1: 'builtin:model-1', LLM_0_2: 'builtin:model-1' } },
      { principal: 'b', providerOverrides: { LLM_0_1: 'builtin:other' } },
      { principal: 'gone', providerOverrides: { LLM_0_1: 'builtin:model-2' } }
    ]
    const held = { entries: () => [{ principal: 'a', name: 'AI agent' }, { principal: 'b', name: 'Another' }], grants: { list: () => grants } }
    expect(inputs(held).chosen(['builtin:model-1', 'builtin:model-2'])).toEqual([{ asker: 'AI agent', row: 'builtin:model-1' }, { asker: 'An integration', row: 'builtin:model-2' }])
    expect(inputs(undefined).chosen(['builtin:model-1'])).toEqual([])
  })
})
