import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { createReportFactStore } from '../report-facts.js'

const ONE = 'https://one.eth#node' as Principal
const TWO = 'https://two.eth#node' as Principal

describe('the report facts the browser keeps', () => {
  it('keeps the latest statement of each integration under one number for the run, until it is removed', () => {
    const lines: string[] = []
    const store = createReportFactStore({ log: (line) => { lines.push(line) } })
    store.report(ONE, { a: 1 }, 'first')
    store.report(TWO, { b: true }, undefined)
    store.report(ONE, { a: 2 }, undefined)
    expect(store.all()).toEqual([{ id: '1', principal: ONE, facts: { a: 2 } }, { id: '2', principal: TWO, facts: { b: true } }])
    store.forget(ONE)
    expect(store.all().map((each) => each.principal)).toEqual([TWO])
    store.report(ONE, { a: 3 }, undefined)
    expect(store.all().find((each) => each.principal === ONE)?.id).toBe('1')
    expect(lines).toEqual([])
  })

  it('drops a statement that breaks a rule whole, keeps the one before and says so', () => {
    const lines: string[] = []
    const store = createReportFactStore({ log: (line) => { lines.push(line) } })
    store.report(ONE, { a: 1 }, undefined)
    store.report(ONE, { a: 2, Bad: 1 }, undefined)
    store.report(ONE, undefined, undefined)
    expect(store.all()).toEqual([{ id: '1', principal: ONE, facts: { a: 1 } }])
    expect(lines.filter((line) => line.includes('report facts were dropped'))).toHaveLength(2)
  })
})
