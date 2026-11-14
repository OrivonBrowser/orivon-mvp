import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ConformanceTimer } from '../../conformance.js'
import { SCHEMES, schemeFile } from '../index.js'
import { runSchemeConformance } from '../run.js'
import { SCHEME_FORMAT, validateScheme, type SchemeFile } from '../scheme.js'

const DIRECTORY = join(import.meta.dirname, '..')

const file = (vectors: unknown[], scheme = 'demo'): unknown => ({ format: SCHEME_FORMAT, scheme, vectors })
const refusal = { fn: 'canonical', args: ['demo', 'bad name'], expect: { kind: 'fields', fields: { name: null }, text: ['refusal'] } }
const spelling = { fn: 'canonical', args: ['demo', 'Name'], expect: { kind: 'equals', value: { name: 'name', refusal: null } } }

const errorsOf = (input: unknown): readonly string[] => {
  const result = validateScheme(input)
  return result.ok ? [] : result.errors
}

describe('the scheme files Orivon defines', () => {
  it('are one JSON file each, named after the scheme, and valid as they stand', () => {
    const names = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')).map((name) => name.replace(/\.json$/, '')).sort()
    expect(SCHEMES.map((one) => one.scheme).sort()).toEqual(names)
    for (const name of names) {
      const text = JSON.parse(readFileSync(join(DIRECTORY, `${name}.json`), 'utf8')) as unknown
      const result = validateScheme(text)
      expect(result.ok, name).toBe(true)
      expect(schemeFile(name)?.scheme).toBe(name)
    }
  })

  it('give a row something to show: an offline vector that expects an answer', () => {
    for (const one of SCHEMES) {
      expect(one.vectors.some((vector) => vector.live !== true && vector.expect.kind !== 'error'), one.scheme).toBe(true)
    }
  })

  it('knows no scheme it has no file for', () => {
    expect(schemeFile('gopher')).toBeUndefined()
    expect(schemeFile('WEB3')).toBeUndefined()
  })
})

describe('validating a scheme file', () => {
  it('accepts the three kinds of expectation and a live vector', () => {
    const valid = file([spelling, refusal, { fn: 'mount', args: ['demo', 'name', 'p'], expect: { kind: 'error', code: 'invalid' }, live: true }])
    expect(errorsOf(valid)).toEqual([])
  })

  it.each([
    ['a scheme with capitals', file([spelling], 'Demo'), 'scheme:'],
    ['a scheme of 32 characters', file([spelling], 'a'.repeat(32)), 'scheme:'],
    ['no vectors', file([]), 'vectors: must be a list'],
    ['a file with only refusals', file([refusal.fn === 'canonical' ? { ...refusal, expect: { kind: 'error', code: 'invalid' } } : refusal]), 'at least one must run offline'],
    ['a file whose only answer is live', file([{ ...spelling, live: true }]), 'at least one must run offline'],
    ['another format', { format: 'orivon-scheme/2', scheme: 'demo', vectors: [spelling] }, 'format:'],
    ['a field it does not know', { format: SCHEME_FORMAT, scheme: 'demo', vectors: [spelling], extra: 1 }, 'unknown field'],
    ['a function that is not one of the three', file([spelling, { ...spelling, fn: 'fetch' }]), 'fn: must be one of'],
    ['a vector for another scheme', file([spelling, { ...spelling, args: ['other', 'x'] }]), 'must be the scheme of the file'],
    ['too few arguments', file([spelling, { ...spelling, args: ['demo'] }]), 'canonical takes 2 arguments'],
    ['a name of 254 characters', file([spelling, { ...spelling, args: ['demo', 'a'.repeat(254)] }]), 'at most 253'],
    ['a read with a length past 1 MiB', file([spelling, { fn: 'read', args: ['m1', '/', '', 0, 1_048_577], expect: { kind: 'error', code: 'invalid' } }]), 'from 0 to 1048576'],
    ['an expectation of another kind', file([spelling, { ...spelling, expect: { kind: 'shape' } }]), 'kind: must be equals, fields or error'],
    ['an error code it does not have', file([spelling, { ...spelling, expect: { kind: 'error', code: 'nope' } }]), 'code: must be one of'],
    ['a field the function does not answer', file([spelling, { ...spelling, expect: { kind: 'fields', fields: { body: 'x' } } }]), 'canonical answers no field body'],
    ['a value with a key that could reach a prototype', file([spelling, { ...spelling, expect: { kind: 'equals', value: JSON.parse('{"__proto__":{"name":"x"}}') } }]), 'is not a field name'],
    ['text that names a stated field', file([spelling, { ...refusal, expect: { kind: 'fields', fields: { name: null }, text: ['name'] } }]), 'is a stated field already'],
    ['text that names a field twice', file([spelling, { ...refusal, expect: { kind: 'fields', fields: { name: null }, text: ['refusal', 'refusal'] } }]), 'listed twice'],
    ['a fraction', file([spelling, { ...spelling, expect: { kind: 'equals', value: { name: 1.5 } } }]), 'numbers are whole'],
    ['a value nested too deep', file([spelling, { ...spelling, expect: { kind: 'equals', value: { name: [[[[[[[[1]]]]]]]] } } }]), 'nested'],
    ['live set to false', file([{ ...spelling, live: false }]), 'live: must be true when present']
  ])('refuses %s', (_label, input, message) => {
    expect(errorsOf(input).join('\n')).toContain(message)
  })

  it('refuses what is not an object, and names every problem at once', () => {
    expect(errorsOf(null)).toEqual(['scheme: must be an object'])
    expect(errorsOf([])).toEqual(['scheme: must be an object'])
    expect(errorsOf({ format: 'x', scheme: 'Y', vectors: 3 }).length).toBeGreaterThanOrEqual(3)
  })
})

describe('running a scheme file', () => {
  const demo = (validateScheme(file([spelling, refusal, { fn: 'mount', args: ['demo', 'name', 'p'], expect: { kind: 'error', code: 'invalid' } }, { fn: 'canonical', args: ['demo', 'Live'], expect: { kind: 'equals', value: { name: 'live', refusal: null } }, live: true }])) as { file: SchemeFile }).file

  const lowercase = (_fn: string, args: readonly unknown[]): Promise<unknown> => {
    const name = String(args[1])
    return Promise.resolve(name.includes(' ') ? { name: null, refusal: 'No spaces in a name.' } : { name: name.toLowerCase(), refusal: null })
  }
  const invalid = (fn: string, args: readonly unknown[]): Promise<unknown> => (fn === 'mount' ? Promise.reject(Object.assign(new Error('x'), { code: 'invalid' })) : lowercase(fn, args))

  it('counts what passed, what expected an answer, and what it skipped as live', async () => {
    expect(await runSchemeConformance(demo, invalid)).toEqual({ passed: 3, answered: 2, ran: 3, skipped: 1, failed: [] })
    expect(await runSchemeConformance(demo, invalid, { includeLive: true })).toEqual({ passed: 4, answered: 3, ran: 4, skipped: 0, failed: [] })
  })

  it('names the vector that failed and why', async () => {
    const wrong = (fn: string, args: readonly unknown[]): Promise<unknown> => (fn === 'canonical' && args[1] === 'Name' ? Promise.resolve({ name: 'Name', refusal: null }) : invalid(fn, args))
    const report = await runSchemeConformance(demo, wrong)
    expect(report.passed).toBe(2)
    expect(report.failed).toEqual([{ fn: 'canonical', reason: 'answered {"name":"Name","refusal":null}, expected {"name":"name","refusal":null}' }])
  })

  it('compares fields one by one, and holds the text fields to words', async () => {
    const reasons = async (answer: unknown): Promise<string[]> => (await runSchemeConformance(demo, (fn, args) => (fn === 'canonical' && args[1] === 'bad name' ? Promise.resolve(answer) : invalid(fn, args)))).failed.map((one) => one.reason)
    expect(await reasons({ name: 'x', refusal: null })).toEqual(['name answered "x", expected null'])
    expect(await reasons({ name: null, refusal: '' })).toEqual(['refusal is not words of 1 to 140 characters of plain text'])
    expect(await reasons({ name: null, refusal: 'a'.repeat(141) })).toHaveLength(1)
    expect(await reasons({ name: null, refusal: 'bad\u202eevil' })).toHaveLength(1)
    expect(await reasons({ name: null })).toHaveLength(1)
    expect(await reasons('text')).toEqual(['answered something that is not an object'])
    expect(await reasons({ name: null, refusal: 'Words.', extra: 1 })).toEqual([])
  })

  it('treats a refusal where an answer was expected, and an answer where a refusal was, as failures', async () => {
    const refuses = (): Promise<unknown> => Promise.reject(Object.assign(new Error('x'), { code: 'denied' }))
    const report = await runSchemeConformance(demo, refuses)
    expect(report.failed.map((one) => one.reason)).toEqual([
      'rejected with denied, expected an answer',
      'rejected with denied, expected an answer',
      'rejected with denied, expected invalid'
    ])
    const answers = await runSchemeConformance(demo, () => Promise.resolve({ name: 'name', refusal: null }))
    expect(answers.failed.map((one) => one.reason).at(-1)).toBe('answered, expected invalid')
  })

  it('holds each call to its function\'s deadline', async () => {
    const fired: number[] = []
    const timer: ConformanceTimer = (fire, ms) => {
      fired.push(ms)
      queueMicrotask(fire)
      return () => undefined
    }
    const never = (): Promise<unknown> => new Promise(() => undefined)
    const report = await runSchemeConformance(demo, never, { timer })
    expect(fired).toEqual([5_000, 5_000, 30_000])
    expect(report.failed.map((one) => one.reason)).toEqual(['rejected with timeout, expected an answer', 'rejected with timeout, expected an answer', 'rejected with timeout, expected invalid'])
  })
})
