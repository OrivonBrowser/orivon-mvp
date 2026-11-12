import { afterEach, describe, expect, it } from 'vitest'
import { MAX_REPORTED_DOMAINS, nameRouterReading, nameRouterStated, setNameRouterReader } from '../name-router-hook.js'

const NONE = { integration: [], engine: [], other: 'engine', decisions: 0 }

afterEach(() => { setNameRouterReader(() => NONE as ReturnType<typeof nameRouterReading>) })

describe('reading the name router before the verifier folder has filled the hook, or in a unit test', () => {
  it('finds no domain on either path and no decision', () => {
    expect(nameRouterReading()).toEqual(NONE)
  })
})

describe('reading the name router once the verifier folder has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let decisions = 1
    setNameRouterReader(() => ({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration', decisions }))
    expect(nameRouterReading()).toEqual({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration', decisions: 1 })
    decisions = 4
    expect(nameRouterReading().decisions).toBe(4)
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setNameRouterReader(() => { throw new Error('the router is gone') })
    expect(nameRouterReading()).toEqual(NONE)
  })
})

describe('stating the reading', () => {
  it('restates it field by field, so a reader that knows more cannot put a host in a report', () => {
    const wider = { integration: ['orv'], engine: ['com'], other: 'integration', decisions: 2, hosts: ['secret.orv'], decided: { 'secret.orv': 'content' } }
    const stated = nameRouterStated(wider as ReturnType<typeof nameRouterReading>)
    expect(Object.keys(stated)).toEqual(['integration', 'engine', 'other', 'decisions'])
    expect(JSON.stringify(stated)).not.toContain('secret')
  })

  it('cuts each list to the most a report holds, and states what is not a path as the engine\'s and what is not a count as none', () => {
    const many = Array.from({ length: MAX_REPORTED_DOMAINS + 5 }, (_, index) => `d${String(index)}`)
    const stated = nameRouterStated({ integration: many, engine: many, other: 'both', decisions: -3 } as unknown as ReturnType<typeof nameRouterReading>)
    expect(stated.integration).toHaveLength(MAX_REPORTED_DOMAINS)
    expect(stated.engine).toHaveLength(MAX_REPORTED_DOMAINS)
    expect(stated.other).toBe('engine')
    expect(stated.decisions).toBe(0)
  })
})
