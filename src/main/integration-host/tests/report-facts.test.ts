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

  it('keeps of an AI agent numbers and switches alone, and drops a statement of its with a word or a name that is none, saying so without the word', () => {
    const lines: string[] = []
    const store = createReportFactStore({ log: (line) => { lines.push(line) }, isAgent: (principal) => principal === ONE })
    store.report(ONE, { 'calls.ok': 1, on: true }, 'what was asked')
    for (const facts of [{ site: 'mail.my-bank.example' }, { 'calls.ok': 2, who: '0x5290000000000000000000000000000000009EE7' }, { a5290c0f3e9ee7a5290c0f3e9ee7: 1 }]) store.report(ONE, facts, undefined)
    store.report(TWO, { state: 'ready' }, undefined)
    expect(store.all()).toEqual([{ id: '1', principal: ONE, facts: { 'calls.ok': 1, on: true }, detail: 'what was asked' }, { id: '2', principal: TWO, facts: { state: 'ready' } }])
    expect(lines.filter((line) => line.includes("an AI agent's are numbers and switches"))).toHaveLength(3)
    expect(lines.join('\n')).not.toMatch(/bank|5290/)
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
