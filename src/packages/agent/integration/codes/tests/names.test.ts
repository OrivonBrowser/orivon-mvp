import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../../../standards/official/index.js'
import { MAX_TOOL_NAME_CHARS, TOOL_NAME_FORM, callLabel, parseToolName, toolNameOf } from '../names.js'

describe('the name of a tool made from a code and a function', () => {
  it('reads as the code, two underscores and the function', () => {
    expect(toolNameOf('WEB_FETCH_0_1', 'fetchText')).toBe('WEB_FETCH_0_1__fetchText')
    expect(toolNameOf('IPFS_0_2', 'add')).toBe('IPFS_0_2__add')
  })

  it('fits the rule of a model API for every function of every official code that fits at all', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const fn of Object.keys(module.functions)) {
        const name = toolNameOf(module.code, fn)
        expect(name, `${module.code} ${fn}`).not.toBeNull()
        expect(TOOL_NAME_FORM.test(name ?? '')).toBe(true)
      }
    }
  })

  it('writes the characters of a definer so they can be read back, and leaves a code that would not fit without a name', () => {
    const name = toolNameOf('TRADE_0_1@bisq.eth', 'quote')
    expect(name).toBe('TRADE_0_1-40-bisq-2e-eth__quote')
    expect(parseToolName(name ?? '')).toEqual({ code: 'TRADE_0_1@bisq.eth', fn: 'quote' })
    expect(toolNameOf('A_0_1@' + 'a'.repeat(50) + '.eth', 'quote')).toBeNull()
  })

  it('never gives two different pairs of code and function one name', () => {
    const codes = ['A_0_1', 'A_0_1_B', 'AB_0_1', 'A_0_1@b.eth', 'A_0_1@b-2e-eth', 'A_0_1@b', 'A_0_1@b-', 'A_0_1@b--', 'A_0_1@bc', 'A_0_1@b.c']
    const fns = ['x', 'xy', 'xyz', 'fetchText', 'fetch']
    const seen = new Map<string, string>()
    for (const code of codes) {
      for (const fn of fns) {
        const name = toolNameOf(code, fn)
        if (name === null) continue
        const pair = `${code}|${fn}`
        expect(seen.get(name) ?? pair, name).toBe(pair)
        seen.set(name, pair)
      }
    }
  })

  it('reads back as the pair it was made from, and reads nothing else as one', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const fn of Object.keys(module.functions)) expect(parseToolName(toolNameOf(module.code, fn) ?? '')).toEqual({ code: module.code, fn })
    }
    for (const other of ['list_files', 'plan', 'WEB_FETCH_0_1__', '__fetchText', 'WEB_FETCH_0_1__fetch__Text', 'a b__c', '']) expect(parseToolName(other), other).toBeNull()
  })

  it('is shown in the panel as the code and the function', () => {
    expect(callLabel('IPFS_0_2__add')).toBe('IPFS_0_2 add')
    expect(callLabel('write_file')).toBe('write_file')
    expect(callLabel('made_up__thing')).toBe('made_up__thing')
  })
})

describe('the bound a name is held to', () => {
  it('is the length the request cuts a name to', async () => {
    const { MAX_TOOL_NAME_CHARS: requestBound } = await import('../../request.js')
    expect(MAX_TOOL_NAME_CHARS).toBe(requestBound)
  })
})
