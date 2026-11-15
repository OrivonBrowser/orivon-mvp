import { afterEach, describe, expect, it } from 'vitest'
import { MAX_REPORTED_DOMAINS, nameRouterReading, nameRouterStated, setNameFrontsReader, setNameRouterReader } from '../name-router-hook.js'

const NONE = { integration: [], engine: [], other: 'engine', decisions: 0, table: 'waiting', fronts: [] }

afterEach(() => {
  setNameRouterReader(() => NONE as ReturnType<typeof nameRouterReading>)
  setNameFrontsReader(() => [])
})

describe('reading the name router before the verifier folder has filled the hook, or in a unit test', () => {
  it('finds no domain on either path and no decision', () => {
    expect(nameRouterReading()).toEqual(NONE)
  })
})

describe('reading the name router once the verifier folder has filled the hook', () => {
  it('gives what the reader says, as it is now', () => {
    let decisions = 1
    setNameRouterReader(() => ({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration', decisions, table: 'fed' }))
    expect(nameRouterReading()).toEqual({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration', decisions: 1, table: 'fed', fronts: [] })
    decisions = 4
    expect(nameRouterReading().decisions).toBe(4)
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setNameRouterReader(() => { throw new Error('the router is gone') })
    expect(nameRouterReading()).toEqual(NONE)
  })

  it('gives what each front did beside the table, and the table without the fronts when they cannot be read', () => {
    const front = { label: 'tunnel', content: 2, address: 0, engine: 1, refused: 3, lastRefusal: 'port' } as const
    setNameFrontsReader(() => [front])
    expect(nameRouterReading().fronts).toEqual([front])
    setNameFrontsReader(() => { throw new Error('the fronts are gone') })
    expect(nameRouterReading()).toEqual(NONE)
  })
})

describe('stating the reading', () => {
  it('restates it field by field, so a reader that knows more cannot put a host in a report', () => {
    const wider = { integration: ['orv'], engine: ['com'], other: 'integration', decisions: 2, hosts: ['secret.orv'], decided: { 'secret.orv': 'content' } }
    const stated = nameRouterStated({ ...wider, fronts: [{ label: 'name', content: 1, address: 0, engine: 0, refused: 0, lastRefusal: null, host: 'secret.orv' }] } as unknown as ReturnType<typeof nameRouterReading>)
    expect(Object.keys(stated)).toEqual(['integration', 'engine', 'other', 'decisions', 'table', 'fronts'])
    expect(Object.keys(stated.fronts[0] ?? {})).toEqual(['label', 'content', 'address', 'engine', 'refused', 'lastRefusal'])
    expect(JSON.stringify(stated)).not.toContain('secret')
  })

  it('says which table the router holds: given by the registry, closed, or not given yet, which is also what a word it does not know reads as', () => {
    const of = (table: unknown) => nameRouterStated({ integration: [], engine: [], other: 'engine', decisions: 0, table, fronts: [] } as unknown as ReturnType<typeof nameRouterReading>).table
    expect([of('fed'), of('closed'), of('waiting'), of('registry'), of(undefined)]).toEqual(['fed', 'closed', 'waiting', 'waiting', 'waiting'])
  })

  it('keeps each front\'s own label, and reads one it does not know as the name front\'s', () => {
    const front = (label: string) => ({ label, content: 0, address: 0, engine: 0, refused: 0, lastRefusal: null })
    const stated = nameRouterStated({ integration: [], engine: [], other: 'engine', decisions: 0, fronts: ['name', 'bridge', 'tunnel', 'relay', 'reach', 'other'].map(front) } as unknown as ReturnType<typeof nameRouterReading>)
    expect(stated.fronts.map((one) => one.label)).toEqual(['name', 'bridge', 'tunnel', 'relay', 'reach'])
  })

  it('keeps whether a front is listening as a yes or a no, for the front that has a listener of its own, and adds it to none other', () => {
    const front = (listening: unknown) => ({ label: 'name', content: 0, address: 0, engine: 0, refused: 0, lastRefusal: null, listening })
    const stated = nameRouterStated({ integration: [], engine: [], other: 'engine', decisions: 0, fronts: [front(true), front(false), front('yes'), { ...front(undefined), listening: undefined }] } as unknown as ReturnType<typeof nameRouterReading>)
    expect(stated.fronts.map((one) => one.listening)).toEqual([true, false, true, undefined])
    expect(Object.keys(stated.fronts[3] ?? {})).toEqual(['label', 'content', 'address', 'engine', 'refused', 'lastRefusal'])
  })

  it('cuts each list to the most a report holds, and states what is not a path as the engine\'s and what is not a count as none', () => {
    const many = Array.from({ length: MAX_REPORTED_DOMAINS + 5 }, (_, index) => `d${String(index)}`)
    const stated = nameRouterStated({ integration: many, engine: many, other: 'both', decisions: -3 } as unknown as ReturnType<typeof nameRouterReading>)
    expect(stated.integration).toHaveLength(MAX_REPORTED_DOMAINS)
    expect(stated.engine).toHaveLength(MAX_REPORTED_DOMAINS)
    expect(stated.other).toBe('engine')
    expect(stated.decisions).toBe(0)
    expect(stated.fronts).toEqual([])
  })
})
