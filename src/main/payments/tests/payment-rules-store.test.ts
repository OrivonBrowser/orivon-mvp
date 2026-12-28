import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { Rule } from '../../../payments/rules.js'
import { createPaymentRulesStore, paymentRulesPath, parseRule } from '../payment-rules-store.js'

const quiet = (): void => {}
const UNREAD: Rule = { kind: 'unread' }
const IN_DOUBT = { ethereum: [UNREAD], 'bitcoin-onchain': [UNREAD], lightning: [UNREAD] }
const profile = (): string => mkdtempSync(join(tmpdir(), 'orivon-payment-rules-'))
const open = (userData: string) => createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet })

const noted: NewProblem[] = []
beforeEach(() => { setProblemNoter((problem) => { noted.push(problem); return `note${String(noted.length)}` }) })
afterEach(() => { setProblemNoter(() => undefined); noted.length = 0 })

const never: Rule = { kind: 'never-custodial' }
const fee: Rule = { kind: 'max-fee', limit: '4.50', unit: 'USD' }

describe('the rules a person sets for each payment type', () => {
  it('start with none, which is what a build that has never stored one has', () => {
    expect(open(profile()).rules()).toEqual(NO_RULES)
  })

  it('are kept in payments/rules.json and read back by another store over the same folder', () => {
    const userData = profile()
    const store = open(userData)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(store.set('bitcoin-onchain', 'max-fee', fee)).toBe('saved')
    expect(JSON.parse(readFileSync(paymentRulesPath(userData), 'utf8'))).toEqual({ version: 1, rules: { ethereum: [never], 'bitcoin-onchain': [fee], lightning: [] } })
    expect(open(userData).rules()).toEqual({ ethereum: [never], 'bitcoin-onchain': [fee], lightning: [] })
  })

  it('replace the rule of the same kind, leave the other kinds and the other types alone, and clear one rule at a time', () => {
    const store = open(profile())
    store.set('ethereum', 'never-custodial', never)
    store.set('ethereum', 'max-fee', fee)
    store.set('lightning', 'never-custodial', never)
    store.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '9', unit: 'USD' })
    expect(store.rules().ethereum).toEqual([never, { kind: 'max-fee', limit: '9', unit: 'USD' }])
    expect(store.set('ethereum', 'never-custodial', undefined)).toBe('saved')
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [{ kind: 'max-fee', limit: '9', unit: 'USD' }], lightning: [never] })
  })

  it('keep the rules of one type in the planner\'s order of kinds, however they were set', () => {
    const store = open(profile())
    store.set('ethereum', 'only-facilitators', { kind: 'only-facilitators', ids: ['builtin:direct-transfer'] })
    store.set('ethereum', 'prefer-lightning', { kind: 'prefer-lightning' })
    store.set('ethereum', 'never-custodial', never)
    expect(store.rules().ethereum.map((rule) => rule.kind)).toEqual(['never-custodial', 'prefer-lightning', 'only-facilitators'])
  })

  it('are handed out as a copy: changing what was read changes nothing', () => {
    const store = open(profile())
    store.set('ethereum', 'only-facilitators', { kind: 'only-facilitators', ids: ['a'] })
    const read = store.rules()
    ;(read.ethereum as Rule[]).push(never)
    ;(read.ethereum[0] as unknown as { ids: string[] }).ids.push('b')
    expect(store.rules().ethereum).toEqual([{ kind: 'only-facilitators', ids: ['a'] }])
  })

  it('are kept in memory and written nowhere when the store has no path, as in a private session', () => {
    const userData = profile()
    const store = createPaymentRulesStore({ path: null, log: quiet })
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(store.rules().ethereum).toEqual([never])
    expect(existsSync(paymentRulesPath(userData))).toBe(false)
  })

  it('do not change, and say so, when the file cannot be written', () => {
    const userData = profile()
    writeFileSync(join(userData, 'payments'), 'a file where the folder should be')
    const store = open(userData)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(store.rules()).toEqual(IN_DOUBT)
  })
})

describe('a rules file past the size it is read at', () => {
  it('is not written over: a change answers not-saved and the file is unchanged', () => {
    const userData = profile()
    const path = paymentRulesPath(userData)
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(path, 'x'.repeat(9 * 1024 * 1024))
    const store = createPaymentRulesStore({ path, log: quiet })
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe('x'.repeat(9 * 1024 * 1024))
    expect(store.rules()).toEqual(IN_DOUBT)
  })
})

describe('a rule the store accepts', () => {
  it.each([
    ['a kind that is not one', { kind: 'always-cheap' }],
    ['a fee limit of zero, which would break every route', { kind: 'max-fee', limit: '0', unit: 'USD' }],
    ['a fee limit of 0.00', { kind: 'max-fee', limit: '0.00', unit: 'USD' }],
    ['a fee limit with a third decimal', { kind: 'max-fee', limit: '1.005', unit: 'USD' }],
    ['a fee limit in exponent form', { kind: 'max-fee', limit: '1e3', unit: 'USD' }],
    ['a fee limit that is a number', { kind: 'max-fee', limit: 4, unit: 'USD' }],
    ['a fee limit with no unit', { kind: 'max-fee', limit: '4' }],
    ['a fee limit in another currency', { kind: 'max-fee', limit: '4', unit: 'EUR' }],
    ['a fee limit in a unit that is not a symbol', { kind: 'max-fee', limit: '4', unit: 'us dollars' }],
    ['no facilitator at all', { kind: 'only-facilitators', ids: [] }],
    ['a facilitator listed twice', { kind: 'only-facilitators', ids: ['a', 'a'] }],
    ['a facilitator id that is not text', { kind: 'only-facilitators', ids: [1] }],
    ['more facilitators than a person can have', { kind: 'only-facilitators', ids: Array.from({ length: 33 }, (_, index) => `f${String(index)}`) }],
    ['a shielding protocol with capitals and a space', { kind: 'always-shield-through', protocol: 'Rail gun' }],
    ['a shielding protocol that is empty', { kind: 'always-shield-through', protocol: '' }],
    ['something that is not an object', 'never-custodial']
  ])('is not %s', (_, candidate) => {
    const store = open(profile())
    const kind = typeof candidate === 'object' && candidate !== null ? (candidate as { kind: string }).kind : 'never-custodial'
    expect(store.set('ethereum', kind as never, candidate)).toBe('invalid')
    expect(store.rules()).toEqual(NO_RULES)
  })

  it('is not one for another kind than the one named, nor for a type that does not exist', () => {
    const store = open(profile())
    expect(store.set('ethereum', 'max-fee', never)).toBe('invalid')
    expect(store.set('monero' as never, 'never-custodial', never)).toBe('invalid')
    expect(store.set('ethereum', 'nothing' as never, undefined)).toBe('invalid')
    expect(store.rules()).toEqual(NO_RULES)
  })

  it('keeps only the fields it knows', () => {
    expect(parseRule({ kind: 'never-custodial', extra: true })).toEqual(never)
    expect(parseRule({ kind: 'max-fee', limit: '2', unit: 'USD', extra: 1 })).toEqual({ kind: 'max-fee', limit: '2', unit: 'USD' })
    expect(parseRule({ kind: 'always-shield-through', protocol: 'railgun' })).toEqual({ kind: 'always-shield-through', protocol: 'railgun' })
  })
})

describe('the file', () => {
  const write = (userData: string, text: string): void => {
    mkdirSync(join(userData, 'payments'), { recursive: true })
    writeFileSync(paymentRulesPath(userData), text)
  }

  it('that is not JSON is copied beside itself and read as no rules; the copy read back, a change writes the file anew and the copy keeps the old bytes', () => {
    const userData = profile()
    write(userData, '{ not json')
    const logged: string[] = []
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: (message) => { logged.push(message) } })
    expect(store.rules()).toEqual(NO_RULES)
    expect(readFileSync(`${paymentRulesPath(userData)}.corrupt`, 'utf8')).toBe('{ not json')
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(JSON.parse(readFileSync(paymentRulesPath(userData), 'utf8'))).toEqual({ version: 1, rules: { ethereum: [never], 'bitcoin-onchain': [], lightning: [] } })
    expect(readFileSync(`${paymentRulesPath(userData)}.corrupt`, 'utf8')).toBe('{ not json')
    expect(open(userData).rules().ethereum).toEqual([never])
    expect(logged.join('\n')).toContain('a copy is kept beside it')
    expect(noted).toEqual([expect.objectContaining({ area: 'payments', code: 'set-aside', detail: 'rules.json' })])
  })

  it.each([
    ['is of a version this build does not read', JSON.stringify({ version: 2, rules: { ethereum: [never] } })],
    ['holds no rules object', JSON.stringify({ version: 1, rules: [never] })],
    ['has no rules member', JSON.stringify({ version: 1 })],
    ['is not an object', '[1]']
  ])('that %s is copied beside itself and left as it is: no rules, every change answers not-saved and the file is the bytes it was', (_what, text) => {
    const userData = profile()
    write(userData, text)
    const logged: string[] = []
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: (message) => { logged.push(message) } })
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(store.set('lightning', 'prefer-lightning', undefined)).toBe('not-saved')
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.unread()).toMatchObject({ whole: true, canSetAside: true })
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toBe(text)
    expect(readFileSync(`${paymentRulesPath(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(logged.join('\n')).toContain('not written over')
    expect(noted).toEqual([expect.objectContaining({ area: 'payments', code: 'blocked', detail: 'rules.json' })])
    expect(noted[0]?.summary).toContain('version or a form this build does not read')
    expect(noted[0]?.summary).toContain('left as it is')
    const again = open(userData)
    expect(again.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toBe(text)
    expect(readdirSync(dirname(paymentRulesPath(userData))).sort()).toEqual(['rules.json', 'rules.json.corrupt'])
  })

  it('that is not JSON and has no copy because the sixty-four names for one are used is not written over: a change answers not-saved and the file is the bytes it was', () => {
    const userData = profile()
    write(userData, '{ not json')
    const path = paymentRulesPath(userData)
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    const logged: string[] = []
    const store = createPaymentRulesStore({ path, log: (message) => { logged.push(message) } })
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
    expect(readdirSync(dirname(path))).toHaveLength(65)
    expect(logged.join('\n')).toContain('not written over')
    expect(noted).toEqual([expect.objectContaining({ area: 'payments', code: 'blocked' })])
  })

  it('that could not be copied stays left as it is for the run, also once it is mended: a store opened later does not write it', () => {
    const userData = profile()
    const path = paymentRulesPath(userData)
    write(userData, JSON.stringify({ version: 2 }))
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    expect(open(userData).set('ethereum', 'never-custodial', never)).toBe('not-saved')
    const mended = JSON.stringify({ version: 1, rules: {} })
    writeFileSync(path, mended)
    expect(open(userData).set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(mended)
  })

  it('that was left as it is is read and written again once the person has mended it', () => {
    const userData = profile()
    write(userData, JSON.stringify({ version: 2 }))
    expect(open(userData).set('ethereum', 'never-custodial', never)).toBe('not-saved')
    write(userData, JSON.stringify({ version: 1, rules: { ethereum: [never] } }))
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([never])
    expect(store.set('lightning', 'prefer-lightning', { kind: 'prefer-lightning' })).toBe('saved')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [never], lightning: [{ kind: 'prefer-lightning' }] })
  })

  it('reads the rules that hold, and leaves a rule that does not, a type it does not know and a list that is no list in the file, the types that keep one in doubt', () => {
    const userData = profile()
    const logged: string[] = []
    write(userData, JSON.stringify({ version: 1, rules: { ethereum: [never, { kind: 'max-fee', limit: '0', unit: 'USD' }, { kind: 'never-custodial' }], monero: [never], lightning: 'no' } }))
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: (message) => { logged.push(message) } })
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never, UNREAD], lightning: [UNREAD] })
    expect(logged.join('\n')).toContain('4 records')
  })
})

describe('a facilitator that has another id than the rule names', () => {
  const renamed = new Map([['builtin:swapper', 'https://swapper.orivon.eth#swap']])

  it('is read under the new one, once, and written so at the next change', () => {
    const userData = profile()
    open(userData).set('lightning', 'only-facilitators', { kind: 'only-facilitators', ids: ['builtin:swapper', 'https://swapper.orivon.eth#swap', 'other'] })
    const before = readFileSync(paymentRulesPath(userData), 'utf8')
    const store = createPaymentRulesStore({ path: paymentRulesPath(userData), log: quiet, renamed })
    expect(store.rules().lightning).toEqual([{ kind: 'only-facilitators', ids: ['https://swapper.orivon.eth#swap', 'other'] }])
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toBe(before)
    expect(store.set('lightning', 'never-custodial', never)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('builtin:swapper')
  })
})
