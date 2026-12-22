// A `native.run` pattern is a program's name: it covers that name alone, and an update that describes the program another way widens it.
import { describe, expect, it } from 'vitest'
import type { Capabilities, NativeProgram } from '../../../contracts/index.js'
import { widenedKinds } from '../manifest-patterns.js'
import { covers } from '../update.js'

const PROGRAM: NativeProgram = { name: 'tool', title: 'Tool', file: 'tool', commands: { run: ['--json'] } }
const native = (...programs: readonly NativeProgram[]): Capabilities => ({ native: { programs } })
const widened = (before: Capabilities, after: Capabilities): readonly string[] => widenedKinds(before, after)

describe('a program name as a pattern', () => {
  it('covers the same name and no other', () => {
    expect(covers('tool', 'tool')).toBe(true)
    expect(covers('tool', 'other-tool')).toBe(false)
    expect(covers('*', 'tool')).toBe(false)
  })
})

describe('an update of the programs a declaration runs', () => {
  it('asks nothing for the same description, or for one program fewer', () => {
    expect(widened(native(PROGRAM), native({ ...PROGRAM }))).toEqual([])
    expect(widened(native(PROGRAM, { ...PROGRAM, name: 'two' }), native(PROGRAM))).toEqual([])
  })

  it.each([
    ['another program', native(PROGRAM, { ...PROGRAM, name: 'two' })],
    ['another file under the same name', native({ ...PROGRAM, file: 'sh' })],
    ['another command line under the same name', native({ ...PROGRAM, commands: { run: ['-c', '{script}'] }, slots: { script: 'word' } })],
    ['another folder looked in', native({ ...PROGRAM, places: ['~/bin'] })],
    ['another variable passed on', native({ ...PROGRAM, env: ['API_KEY'] })]
  ])('asks again for %s', (_what, after) => {
    expect(widened(native(PROGRAM), after)).toEqual(['native.run'])
  })
})
