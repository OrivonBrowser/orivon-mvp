import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
/** What stands for the rules of a type this version cannot read: it breaks every route of the type, and only the person setting it aside for one payment lifts it. */
const UNREAD: Rule = { kind: 'unread' }
const IN_DOUBT = { ethereum: [UNREAD], 'bitcoin-onchain': [UNREAD], lightning: [UNREAD] }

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
  it('stay in the file as written through a change of another rule, with the keys of the file, and are never read as rules', () => {
    const userData = profile()
    const future = '{ "kind": "max-slippage",  "limit": 0.50 }'
    const broken = '{"kind":"max-fee","limit":"0","unit":"USD"}'
    const path = write(userData, `{ "version": 1, "note": [1, 2.0], "rules": { "ethereum": [ ${future}, {"kind":"never-custodial"}, ${broken} ], "solana": [ {"kind":"never-custodial"} ], "lightning": "no" } }`)
    const store = open(userData)
    expect(store.rules()).toEqual({ ethereum: [never, UNREAD], 'bitcoin-onchain': [UNREAD], lightning: [UNREAD] })
    expect(store.set('bitcoin-onchain', 'max-fee', fee)).toBe('saved')
    const text = readFileSync(path, 'utf8')
    for (const kept of [future, broken, '"solana":[ {"kind":"never-custodial"} ]', '"lightning":"no"', '"note":[1, 2.0]']) expect(text).toContain(kept)
    expect(open(userData).rules()).toEqual({ ethereum: [never, UNREAD], 'bitcoin-onchain': [fee, UNREAD], lightning: [UNREAD] })
  })

  it('keep a second rule of a kind, which does not hold while the first does, and a rule set or cleared for the kind takes the second with it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}],"lightning":[]}}')
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([fee, UNREAD])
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

  it('keep a rule that has a member this version does not know whole and unread, as written, until the rule is chosen anew', () => {
    const userData = profile()
    const per = '{"kind":"max-fee","limit":"4.50","unit":"USD","per":{"day": 1.0}}'
    write(userData, `{"version":1,"rules":{"ethereum":[${per}]}}`)
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([UNREAD])
    store.set('lightning', 'never-custodial', never)
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain(per)
    expect(store.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '5', unit: 'USD' })).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('"per"')
    expect(open(userData).rules().ethereum).toEqual([{ kind: 'max-fee', limit: '5', unit: 'USD' }])
  })

  it('are kept however many there are, since the size of the file is what bounds it', () => {
    const userData = profile()
    const many = Array.from({ length: 800 }, (_, n) => `{"kind":"future-${String(n)}"}`)
    write(userData, `{"version":1,"rules":{"ethereum":[${many.join(',')}]}}`)
    const store = open(userData)
    store.set('ethereum', 'never-custodial', never)
    expect((fileOf(userData).rules['ethereum'] as unknown[]).length).toBe(801)
    expect(open(userData).rules().ethereum).toEqual([never, UNREAD])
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
  it('whose rules are in a form that is no object is left as it is: every type is in doubt, none is changed, and a report says so', () => {
    const userData = profile()
    const text = '{"version":1,"rules":[{"type":"ethereum","kind":"never-custodial"}]}'
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(IN_DOUBT)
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

describe('a type whose rules this version cannot all read', () => {
  const doubtful: [string, string][] = [
    ['a rule of a kind it does not know', '[{"kind":"max-slippage","limit":"1"}]'],
    ['a rule that does not hold', '[{"kind":"max-fee","limit":"0","unit":"USD"}]'],
    ['a limit that a newer version wrote as a number', '[{"kind":"max-fee","limit":2.5,"unit":"USD"}]'],
    ['a list of 40 facilitators, more than a rule holds', `[{"kind":"only-facilitators","ids":[${Array.from({ length: 40 }, (_, n) => `"id-${String(n)}"`).join(',')}]}]`],
    ['a second rule of a kind', '[{"kind":"never-custodial"},{"kind":"never-custodial"}]'],
    ['a rule with a member it does not know', '[{"kind":"never-custodial","except":["x"]}]'],
    ['an element that is no rule', '[5]'],
    ['a member that holds no list', '"later"']
  ]

  it.each(doubtful)('is in doubt, for that type alone, with %s: an opaque rule breaks every route of it', (_name, list) => {
    const userData = profile()
    write(userData, `{"version":1,"rules":{"ethereum":${list}}}`)
    const rules = open(userData).rules()
    expect(rules.ethereum.at(-1)).toEqual(UNREAD)
    expect(rules['bitcoin-onchain']).toEqual([])
    expect(rules.lightning).toEqual([])
  })

  it('keeps the rules it reads in force beside the opaque rule, and the opaque rule is the last of the type', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"lightning":[{"kind":"max-slippage"},{"kind":"never-custodial"}]}}')
    expect(open(userData).rules().lightning).toEqual([never, UNREAD])
  })

  it('is no doubt when the file keeps only a type it has no payments for, which no route of this version can break', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"solana":[{"kind":"never-custodial"}],"ethereum":[{"kind":"never-custodial"}]}}')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [never] })
  })

  it('is in doubt for every type when the file has a member beside its rules that this version does not know, which may be a rule for all', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{},"everywhere":{"kind":"max-fee","limit":"1"}}')
    expect(open(userData).rules()).toEqual(IN_DOUBT)
  })

  it('is lifted from the type only when the person sets or clears the kind the kept rule names, and only if nothing else is kept in it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"1e3","unit":"USD"}],"lightning":[{"kind":"max-fee","limit":"1e3","unit":"USD"},{"kind":"later"}]}}')
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([UNREAD])
    expect(store.set('ethereum', 'max-fee', fee)).toBe('saved')
    expect(store.rules().ethereum).toEqual([fee])
    expect(store.set('lightning', 'max-fee', fee)).toBe('saved')
    expect(store.rules().lightning).toEqual([fee, UNREAD])
    expect(open(userData).rules()).toEqual({ ethereum: [fee], 'bitcoin-onchain': [], lightning: [fee, UNREAD] })
  })

  it('cannot be set by a page: the opaque rule is no kind a person can choose', () => {
    const userData = profile()
    const store = open(userData)
    expect(store.set('ethereum', 'unread', { kind: 'unread' })).toBe('invalid')
    expect(store.rules()).toEqual(NO_RULES)
  })

  it('says, for the rules page, how many of each type are kept unread, and whether the whole file is in doubt', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"later"},{"kind":"later-still"}],"lightning":"x"}}')
    expect(open(userData).unread()).toEqual({ whole: false, kept: { ethereum: 2, 'bitcoin-onchain': 0, lightning: 1 } })
    expect(open(profile()).unread()).toEqual({ whole: false, kept: { ethereum: 0, 'bitcoin-onchain': 0, lightning: 0 } })
    const everywhere = profile()
    write(everywhere, '{"version":1,"rules":{},"more":1}')
    expect(open(everywhere).unread().whole).toBe(true)
  })
})

describe('a rules file that writes a member twice', () => {
  it.each([
    ['the rules', '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]},"rules":{"lightning":[]}}'],
    ['a type', '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}],"ethereum":[]}}']
  ])('is left as it is when it does, since the earlier %s would be gone at the next change: every type is in doubt, and nothing is written', (_name, text) => {
    const userData = profile()
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.set('lightning', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toContain('rules-repeated-member')
  })
})

describe('a rules file that starts with a byte order mark', () => {
  it('is read as the file it is: its rules are in force, nothing is set aside, and the next change writes no mark', () => {
    const userData = profile()
    const path = write(userData, `\ufeff{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]}}`)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(notes).toEqual([])
    expect(existsSync(`${path}.corrupt`)).toBe(false)
    expect(store.set('lightning', 'never-custodial', never)).toBe('saved')
    expect(readFileSync(path, 'utf8').startsWith('{')).toBe(true)
  })
})

describe('a rules file that was set aside', () => {
  it('puts every type in doubt for the launch it was set aside in, keeps a copy, tells a report, and lets the person choose rules over it', () => {
    const userData = profile()
    const path = write(userData, '{ not json')
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe('{ not json')
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.unread().whole).toBe(true)
    expect(notes.map((note) => note.code)).toEqual(['rules-set-aside'])
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(store.rules().ethereum).toEqual([never, UNREAD])
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [never] })
  })
})

describe('a rules file that can be neither read nor copied', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('puts every type in doubt, so no route of any type is payable without the person setting the rule aside', () => {
    const userData = profile()
    write(userData, '{ not json')
    const dir = join(userData, 'payments')
    chmodSync(dir, 0o500)
    try {
      const store = open(userData)
      expect(store.rules()).toEqual(IN_DOUBT)
      expect(store.unread().whole).toBe(true)
    } finally {
      chmodSync(dir, 0o700)
    }
  })
})
