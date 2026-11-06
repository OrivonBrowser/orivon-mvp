import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import type { Rule } from '../../../payments/rules.js'
import { MAX_FILE_BYTES } from '../../integrations/stored-file.js'
import { createPaymentRulesStore, paymentRulesPath } from '../payment-rules-store.js'
import type { StoreProblem } from '../kept-file.js'

const profile = (): string => mkdtempSync(join(tmpdir(), 'orivon-payment-rules-kept-'))
const never: Rule = { kind: 'never-custodial' }
const fee: Rule = { kind: 'max-fee', limit: '4.50', unit: 'USD' }

function write (userData: string, text: string): string {
  mkdirSync(join(userData, 'payments'), { recursive: true })
  writeFileSync(paymentRulesPath(userData), text)
  return paymentRulesPath(userData)
}

function open (userData: string, notes: StoreProblem[] = []): ReturnType<typeof createPaymentRulesStore> {
  return createPaymentRulesStore({ path: paymentRulesPath(userData), log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
}

const fileOf = (userData: string): { version: number, rules: Record<string, unknown> } & Record<string, unknown> => JSON.parse(readFileSync(paymentRulesPath(userData), 'utf8'))

describe('the rules a build cannot read', () => {
  it('stay in the file as written through a change of another rule, with the keys of the file, and are never in force', () => {
    const userData = profile()
    const future = '{ "kind": "max-slippage",  "limit": 0.50 }'
    const broken = '{"kind":"max-fee","limit":"0","unit":"USD"}'
    const path = write(userData, `{ "version": 1, "note": [1, 2.0], "rules": { "ethereum": [ ${future}, {"kind":"never-custodial"}, ${broken} ], "solana": [ {"kind":"never-custodial"} ], "lightning": "no" } }`)
    const store = open(userData)
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(store.set('bitcoin-onchain', 'max-fee', fee)).toBe('saved')
    const text = readFileSync(path, 'utf8')
    for (const kept of [future, broken, '"solana":[ {"kind":"never-custodial"} ]', '"lightning":"no"', '"note":[1, 2.0]']) expect(text).toContain(kept)
    expect(open(userData).rules()).toEqual({ ethereum: [never], 'bitcoin-onchain': [fee], lightning: [] })
  })

  it('keep a second rule of a kind, which does not hold while the first does, and a rule set or cleared for the kind takes the second with it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}],"lightning":[]}}')
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([fee])
    store.set('lightning', 'never-custodial', never)
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain('"9"')
    expect(store.set('ethereum', 'max-fee', undefined)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('"9"')
    expect(open(userData).rules().ethereum).toEqual([])
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}]}}')
    const again = open(userData)
    expect(again.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '2', unit: 'USD' })).toBe('saved')
    expect(open(userData).rules().ethereum).toEqual([{ kind: 'max-fee', limit: '2', unit: 'USD' }])
    expect(fileOf(userData).rules['ethereum']).toHaveLength(1)
  })

  it('lose the one that names the kind in a form this build cannot read when the kind is set, and keep the one that names a kind it does not know', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"1e3","unit":"USD"},{"kind":"max-slippage","limit":"1"}]}}')
    const store = open(userData)
    expect(store.set('ethereum', 'max-fee', fee)).toBe('saved')
    expect(fileOf(userData).rules['ethereum']).toEqual([{ kind: 'max-slippage', limit: '1' }, fee].sort((a) => a.kind === 'max-fee' ? 1 : -1))
  })

  it('keep the keys of a rule they read that they do not know, until the rule is chosen anew', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD","per":{"day": 1.0}}]}}')
    const store = open(userData)
    store.set('lightning', 'never-custodial', never)
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain('"per":{"day": 1.0}')
    store.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '5', unit: 'USD' })
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('"per"')
  })

  it('are kept however many there are, since the size of the file is what bounds it', () => {
    const userData = profile()
    const many = Array.from({ length: 800 }, (_, n) => `{"kind":"future-${String(n)}"}`)
    write(userData, `{"version":1,"rules":{"ethereum":[${many.join(',')}]}}`)
    const store = open(userData)
    store.set('ethereum', 'never-custodial', never)
    expect((fileOf(userData).rules['ethereum'] as unknown[]).length).toBe(801)
    expect(open(userData).rules().ethereum).toEqual([never])
  })

  it('replace a type that holds no list only when a rule is set for that type, and a clear changes nothing of it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"lightning":{"newer":true}}}')
    const store = open(userData)
    expect(store.set('lightning', 'never-custodial', undefined)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain('"lightning":{"newer":true}')
    expect(store.set('lightning', 'never-custodial', never)).toBe('saved')
    expect(fileOf(userData).rules['lightning']).toEqual([never])
  })

  it('tell a report how many records the file keeps in fixed words that name no path, and a file with none tells nothing', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"nope"},{"kind":"never-custodial"}],"monero":[]}}')
    const notes: StoreProblem[] = []
    open(userData, notes)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ code: 'kept-records' })
    expect(notes[0]?.summary).toContain('2 records')
    expect(notes[0]?.summary).not.toContain(userData)
    const quiet: StoreProblem[] = []
    open(profile(), quiet).set('ethereum', 'never-custodial', never)
    expect(quiet).toEqual([])
  })

  it('refuse a change that would pass the size the file is read at, say so, and drop nothing', () => {
    const userData = profile()
    const head = '{"version":1,"rules":{"ethereum":[{"kind":"future","pad":"'
    const tail = '"}]}}'
    const text = `${head}${'x'.repeat(MAX_FILE_BYTES - 40 - head.length - tail.length)}${tail}`
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    notes.length = 0
    expect(store.set('lightning', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toEqual(['rules-full'])
  })
})

describe('a rules file that cannot be understood as a whole', () => {
  it('whose rules are in a form that is no object is left as it is: no rule is in force, none is changed, and a report says so', () => {
    const userData = profile()
    const text = '{"version":1,"rules":[{"type":"ethereum","kind":"never-custodial"}]}'
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(NO_RULES)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toContain('rules-unreadable-form')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('that cannot be read or copied is left as it is, and a change answers not-saved and is noted', () => {
    const userData = profile()
    const path = write(userData, '{ not json')
    const dir = join(userData, 'payments')
    const notes: StoreProblem[] = []
    chmodSync(dir, 0o500)
    try {
      const store = open(userData, notes)
      expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
    expect(notes.map((note) => note.code)).toContain('rules-blocked')
  })
})
